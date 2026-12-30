/** OKey inside the Android app: the page talks to the OKeyNative plugin (android/app/.../OKeyNativePlugin.java). */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDom, MemoryStorage } from './helpers.js';

const dom = installFakeDom();
globalThis.requestAnimationFrame ??= (f) => f();
const { isNativeApp, nativePlugin } = await import('../src/core/native.js');
const { saveFile } = await import('../src/ui/save-file.js');
const { googleTokenFromPhone } = await import('../src/lib/google-auth.js');
const bio = await import('../src/core/biometric.js');
const { Vault } = await import('../src/core/vault.js');
const { DEFAULT_SETTINGS, STORAGE_KEYS } = await import('../src/core/constants.js');
const { ctx, attachCore, setView, configureShell } = await import('../src/ui/app-core.js');

const flush = () => new Promise((r) => setTimeout(r, 20));
const button = (root, label) => root.find((n) => n.tag === 'button' && n.textContent === label);
const toastText = () => dom.body.find((n) => n.className?.startsWith?.('nb-toast nb-toast-'))?.children.map((c) => c.text ?? '').join('') ?? '';

function phone(plugin) {
  globalThis.Capacitor = { isNativePlatform: () => true, Plugins: { OKeyNative: plugin } };
  plugin.autofillStatus ??= async () => ({ supported: false, enabled: false });
}
afterEach(() => { delete globalThis.Capacitor; });

/** The phone's key store: it seals bytes, and opens them only while the key exists. */
function fakeKeystore() {
  const state = { key: null, prompts: 0, cancel: false };
  return Object.assign(state, {
    async biometricSeal({ dataBase64 }) { state.prompts++; state.key = 'k' + state.prompts; return { iv: state.key, sealed: [...dataBase64].reverse().join('') }; },
    async biometricOpen({ iv, sealed }) {
      state.prompts++;
      if (state.cancel) throw Object.assign(new Error('Cancelled'), { code: 'CANCELLED' });
      if (state.key !== iv) throw Object.assign(new Error('gone'), { code: 'KEY_GONE' });
      return { dataBase64: [...sealed].reverse().join('') };
    },
    async biometricForget() { state.key = null; },
  });
}

test('a browser and the extension are not the app', () => {
  assert.equal(isNativeApp(), false);
  assert.equal(nativePlugin(), null);
  phone({ x: 1 });
  assert.equal(isNativeApp(), true);
  assert.equal(nativePlugin().x, 1);
});

test('fingerprint unlock in the app: the key goes to the phone key store and comes back the same', async () => {
  const store = new MemoryStorage();
  const keystore = fakeKeystore();
  phone(keystore);
  const dek = crypto.getRandomValues(new Uint8Array(32));
  assert.equal(bio.isBiometricSupported(), true);
  await bio.enableBiometricUnlock({ store, dekBytes: dek });
  assert.equal(await bio.hasBiometricUnlock(store), true);
  assert.ok(!JSON.stringify([...store.map]).includes(Buffer.from(dek).toString('base64')), 'the plain key is not saved');
  assert.deepEqual(await bio.unlockWithBiometric({ store }), dek);
  await bio.disableBiometricUnlock(store);
  assert.equal(keystore.key, null, 'the phone forgets its key too');
  assert.equal(await bio.hasBiometricUnlock(store), false);
});

test('a new fingerprint on the phone switches fingerprint unlock off, a cancelled prompt does not', async () => {
  const store = new MemoryStorage();
  const keystore = fakeKeystore();
  phone(keystore);
  await bio.enableBiometricUnlock({ store, dekBytes: new Uint8Array(32) });
  keystore.cancel = true;
  await assert.rejects(bio.unlockWithBiometric({ store }), /cancelled/i);
  assert.equal(await bio.hasBiometricUnlock(store), true);
  keystore.cancel = false;
  keystore.key = null; // Android deletes the key when a fingerprint is added
  await assert.rejects(bio.unlockWithBiometric({ store }), /fingerprints.*changed.*PIN/i);
  assert.equal(await bio.hasBiometricUnlock(store), false);
});

test('in the app a file goes through the "Save as" screen, and a cancel is not called saved', async () => {
  const seen = [];
  let saved = true;
  phone({ saveFile: async (o) => { seen.push(o); return { saved }; } });
  assert.equal(await saveFile('a.txt', 'héllo'), true);
  assert.deepEqual(seen[0], { name: 'a.txt', mime: 'text/plain', dataBase64: Buffer.from('héllo').toString('base64') });
  assert.equal(await saveFile('b.bin', new Uint8Array([0, 255]), 'application/octet-stream'), true);
  assert.equal(seen[1].dataBase64, 'AP8=');
  // Android adds ".txt" to okey-backup.json when it is told the file is plain text.
  await saveFile('okey-backup.json', '{}');
  await saveFile('okey-export.csv', 'a');
  assert.deepEqual(seen.slice(2).map((o) => o.mime), ['application/json', 'text/csv']);
  saved = false;
  assert.equal(await saveFile('a.txt', 'x'), false);
});

test('Google sign-in in the app asks the phone, and refuses a token made for another request', async () => {
  const jwt = (nonce) => `h.${Buffer.from(JSON.stringify({ nonce })).toString('base64url')}.s`;
  const asked = [];
  const good = { googleIdToken: async (o) => { asked.push(o); return { idToken: jwt(o.nonce) }; } };
  assert.equal(await googleTokenFromPhone(good, 'web-client', 'n1'), jwt('n1'));
  assert.deepEqual(asked, [{ clientId: 'web-client', nonce: 'n1' }]);
  await assert.rejects(googleTokenFromPhone({ googleIdToken: async () => ({ idToken: jwt('other') }) }, 'c', 'n1'), /did not match/);
  await assert.rejects(googleTokenFromPhone({ googleIdToken: async () => { throw Object.assign(new Error('x'), { code: 'CANCELLED' }); } }, 'c', 'n1'), /cancelled/);
  await assert.rejects(googleTokenFromPhone({ googleIdToken: async () => { throw Object.assign(new Error('x'), { code: 'NO_ACCOUNT' }); } }, 'c', 'n1'), /email and password/);
});

async function openVault() {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  ctx.user = null;
  await vault.setup('4242');
  await vault.addEntry({ siteName: 'GitHub', domain: 'github.com', username: 'u', password: 'p' });
  return { storage, vault };
}

test('the backup says "saved" only when the file was really saved', async () => {
  await openVault();
  let saved = false;
  phone({ saveFile: async () => ({ saved }) });
  setView('settings');
  const app = dom.getElementById('app');
  button(app, 'Encrypted .json').click();
  await flush();
  assert.doesNotMatch(toastText(), /saved/);
  saved = true;
  button(app, 'Encrypted .json').click();
  await flush();
  assert.match(toastText(), /Encrypted backup saved/);
});

test('Settings in the app offers fingerprint unlock, and the switch turns it on', async () => {
  const { storage } = await openVault();
  const keystore = fakeKeystore();
  phone(keystore);
  configureShell({ webApp: true });
  setView('settings');
  await flush();
  const app = dom.getElementById('app');
  const row = app.find((n) => n.className === 'nb-row ok-switch-row' && n.find((x) => /iometric/.test(x.textContent)));
  assert.ok(row, 'the switch is shown without WebAuthn');
  const input = row.find((n) => n.tag === 'input');
  input.checked = true;
  input.dispatch('change');
  await flush();
  assert.equal(keystore.prompts, 1);
  assert.ok((await storage.get(STORAGE_KEYS.BIOMETRIC_WRAPPED))[STORAGE_KEYS.BIOMETRIC_WRAPPED]);
  configureShell({ webApp: false });
});

test('"Fill in other apps" shows what Android really says, also when the user answers no', async () => {
  await openVault();
  let enabled = false;
  let answer = false;
  phone({
    autofillStatus: async () => ({ supported: true, enabled }),
    autofillEnable: async () => { enabled = answer; return { supported: true, enabled }; },
    autofillDisable: async () => { enabled = false; },
  });
  setView('settings');
  await flush();
  const input = dom.getElementById('app').find((n) => n.className === 'nb-row ok-switch-row' && n.find((x) => x.textContent === 'Fill in other apps')).find((n) => n.tag === 'input');
  const flip = async (on) => { input.checked = on; input.dispatch('change'); await flush(); };
  await flip(true);
  assert.equal(input.checked, false, 'the answer on the Android screen was no');
  answer = true;
  await flip(true);
  assert.equal(input.checked, true);
  await flip(false);
  assert.equal(enabled, false);
});

test('the first unlocked screen is reported once, so the app can ask to keep its storage', async () => {
  await openVault();
  let opened = 0;
  configureShell({ onFirstOpen: () => { opened++; } });
  setView('lock');
  assert.equal(opened, 0);
  setView('list'); setView('settings');
  assert.equal(opened, 1);
  configureShell({});
});

test('every plugin method the page calls exists in the Android code, and every error code too', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const java = read('../android/app/src/main/java/app/okey/vault/OKeyNativePlugin.java');
  const offered = [...java.matchAll(/@PluginMethod\s+public void (\w+)\(/g)].map((m) => m[1]).sort();
  const page = ['../src/core/biometric.js', '../src/lib/google-auth.js', '../src/ui/save-file.js', '../src/pwa/app.js', '../src/extension/ui/views-vault.js', '../src/pwa/views-autofill.js'].map(read).join('\n');
  const called = [...new Set([...page.matchAll(/(?:\bapp|\bplugin|nativePlugin\(\)\??)\.(\w+)\(/g)].map((m) => m[1]))].sort();
  assert.deepEqual(called, offered);
  for (const code of ['CANCELLED', 'UNAVAILABLE', 'KEY_GONE']) assert.ok(java.includes(`"${code}"`), code);
  assert.match(read('../android/app/src/main/java/app/okey/vault/MainActivity.java'), /registerPlugin\(OKeyNativePlugin\.class\);\s+super\.onCreate/);
});

test('Android keeps the vault on the phone: no backup, no copy to a new phone, no screenshots, no http', () => {
  const read = (p) => readFileSync(new URL(`../android/app/src/main/${p}`, import.meta.url), 'utf8');
  const manifest = read('AndroidManifest.xml');
  assert.match(manifest, /allowBackup="false"/);
  assert.match(manifest, /usesCleartextTraffic="false"/);
  assert.match(manifest, /dataExtractionRules="@xml\/data_extraction_rules"/);
  assert.equal(read('res/xml/data_extraction_rules.xml').match(/domain="root" path="\."/g).length, 2);
  assert.match(read('java/app/okey/vault/MainActivity.java'), /FLAG_SECURE/);
});

test('the app never logs plugin calls, because they carry passwords and the vault key', () => {
  const cfg = JSON.parse(readFileSync(new URL('../capacitor.config.json', import.meta.url), 'utf8'));
  assert.equal(cfg.loggingBehavior, 'none');
  assert.equal(cfg.plugins.SystemBars.style, 'LIGHT', 'dark icons on our light screens');
});

test('in the app the camera reads the 2FA code into the form, and a cancel changes nothing', async () => {
  await openVault();
  let answer = { text: 'otpauth://totp/GitHub:alice?secret=JBSWY3DPEHPK3PXP&issuer=GitHub' };
  phone({ scanQr: async () => { if (!answer) throw Object.assign(new Error('x'), { code: 'CANCELLED' }); return answer; } });
  setView('edit');
  const app = dom.getElementById('app');
  const secret = () => app.find((n) => n.tag === 'input' && /otpauth/.test(n.attrs.title || ''));
  button(app, 'Scan with camera').click();
  await flush();
  assert.equal(secret().value, answer.text);
  answer = null;
  button(app, 'Scan with camera').click();
  await flush();
  assert.match(secret().value, /^otpauth/, 'still there');
  assert.doesNotMatch(toastText(), /could not/i);
});

test('in the app many 2FA accounts come in with the camera, one QR code after the other', async () => {
  const { vault } = await openVault();
  const account = (n) => { const f = (no, t) => [no << 3 | 2, t.length, ...Buffer.from(t)]; const a = [...f(1, `secret-${n}`), ...f(2, `me${n}`), ...f(3, `Site${n}`), 48, 2]; return [10, a.length, ...a]; };
  const code = (n) => ({ text: `otpauth-migration://offline?data=${Buffer.from([...account(n), 24, 2, 32, n - 1, 40, 5]).toString('base64')}` });
  const answers = [code(1), { text: 'https://example.com' }, code(2)];
  phone({ scanQr: async () => answers.shift() });
  setView('settings');
  await flush();
  button(dom.getElementById('app'), 'From authenticator…').click();
  const words = () => JSON.stringify(dom.body, (k, v) => (['parent', 'handlers'].includes(k) ? undefined : v));
  const scan = async () => { button(dom.body, 'Scan with camera').click(); await flush(); };
  await scan();
  assert.match(words(), /1 account found/);
  assert.match(words(), /2 QR codes\. Still missing: number 2/);
  await scan();
  assert.match(toastText(), /not a 2FA code/);
  await scan();
  assert.doesNotMatch(words(), /Still missing/);
  const go = button(dom.body, 'Import 2 accounts');
  go.click(); go.click();
  const codes = () => vault.getEntries().filter((e) => e.siteName.startsWith('Site'));
  for (const end = Date.now() + 5000; Date.now() < end && codes().length < 2;) await flush();
  assert.deepEqual(codes().map((e) => [e.siteName, e.username, e.entryType]).sort(), [['Site1', 'me1', 'totp'], ['Site2', 'me2', 'totp']]);
});
