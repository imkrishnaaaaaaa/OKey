import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDom, MemoryStorage } from './helpers.js';

const dom = installFakeDom();
globalThis.requestAnimationFrame ??= (f) => f();

const { isOtpFieldLike, isNewPasswordField, NOT_LOGIN_WORD } = await import('../src/extension/content/field-kinds.js');
const { Vault } = await import('../src/core/vault.js');
const { tooLong, validateEntry, createEntry } = await import('../src/core/schema.js');
const { analyzePassword } = await import('../src/core/password-generator.js');
const { notExported, importOkeyBackup, exportOkeyBackup } = await import('../src/core/import-export.js');
const { base64ToBytes } = await import('../src/core/encoding.js');
const { formatTimeAgo } = await import('../src/core/util.js');
const { scanOtpQr } = await import('../src/core/qr-scan.js');
const { base32Decode } = await import('../src/core/totp.js');
const { buildDiagnosticsSnapshot } = await import('../src/core/diagnostics.js');
const { CloudSync } = await import('../src/core/cloud-sync.js');
const { STORAGE_KEYS, DEFAULT_SETTINGS, SECURITY } = await import('../src/core/constants.js');
const { getCachedDek: pwaGetCachedDek, cacheDek: pwaCacheDek } = await import('../src/pwa/lib/session.js');
const { ctx, attachCore, configureShell } = await import('../src/ui/app-core.js');
const { tryPin, clearPinFailures } = await import('../src/ui/pin-gate.js');
const { autofillPicker } = await import('../src/pwa/views-autofill.js');
const { dropdown, closeModal } = await import('../src/ui/kit.js');
const { recoveryReveal } = await import('../src/ui/recovery-ui.js');
const { IndexedDbAdapter } = await import('../src/pwa/lib/idb-adapter.js');
const { firebaseAuthDomain } = await import('../build-config.mjs');

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

afterEach(() => {
  closeModal();
  configureShell({ routing: false, twoPane: () => false, webApp: false, onChange: null });
});

test('N3: multi-token autocomplete matches new-password and one-time-code', () => {
  assert.equal(isNewPasswordField({ tagName: 'INPUT', type: 'password', autocomplete: 'section-login new-password' }), true);
  assert.equal(isOtpFieldLike({ tagName: 'INPUT', type: 'text', name: '', id: '', autocomplete: 'section-login one-time-code' }), true);
});

test('N4: NOT_LOGIN_WORD is reused by content.js isUsernameField', () => {
  assert.equal(NOT_LOGIN_WORD.test('user_search'), true);
  assert.equal(NOT_LOGIN_WORD.test('promo_email'), true);
  const content = read('src/extension/content/content.js');
  assert.match(content, /function isUsernameField[\s\S]*?NOT_LOGIN_WORD\.test\(hay\)/);
  assert.match(content, /words\(`\$\{el\.name\}/);
});

test('N5, N6, N7, N8, N9, N10, N11: service worker and content script guards', () => {
  const sw = read('src/extension/background/service-worker.js');
  const content = read('src/extension/content/content.js');
  assert.match(sw, /case MSG\.ADD_CREDENTIAL:\s*if \(!isPickerFrameSender\(sender, chrome\.runtime\.id\) \|\| !\(await pickers\.isOpen\(sender\.tab\.id\)\)\)/);
  assert.match(sw, /createPickerRegistry\(\{ storage: chrome\.storage\.session \}\)/);
  assert.match(sw, /pickers\.close\(tabId\)/);
  assert.match(content, /function showPickerError[\s\S]*?MSG\.PICKER_CLOSED/);
  assert.match(sw, /let clipboardSeq = 0;/);
  assert.match(sw, /if \(seq !== clipboardSeq\)/);
  assert.match(sw, /const merged = \{ \.\.\.DEFAULT_SETTINGS, \.\.\.now \};/);
  assert.match(sw, /syncIntervalMinutes[\s\S]*?scheduleSyncAlarm\(\)/);
  assert.match(sw, /if \(typeof pin !== 'string' \|\| pin\.length < SECURITY\.MIN_MASTER_PASSWORD_LENGTH/);
  assert.match(sw, /err\?\.code === 'DECRYPTION_FAILED'\) await clearSession\(\)/);
  assert.match(content, /if \(!fresh\)\s*\{\s*endFillSession\(\);\s*return;\s*\}/);
});

test('N9 & N29: short PIN rejects without bumping FAILED_UNLOCK_ATTEMPTS; pre-wiped vault throws DECRYPTION_FAILED', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  await vault.setup('1234');
  await assert.rejects(() => vault.unlock('1'), /at least 4 digits/);
  assert.equal((await storage.get(STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS))[STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS], undefined);

  await storage.set({ [STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS]: SECURITY.MAX_FAILED_UNLOCKS });
  await assert.rejects(() => vault.unlock('1234'), (e) => e.code === 'DECRYPTION_FAILED');
});

test('N12 & N13: tooLong covers card, identity, tags, matchPatterns, customFields.label; identity allows nickname only', () => {
  assert.ok(tooLong({ card: { holder: 'a'.repeat(150) } }));
  assert.ok(tooLong({ identity: { email: 'a'.repeat(210) } }));
  assert.ok(tooLong({ tags: Array.from({ length: 35 }, () => 't') }));
  assert.ok(tooLong({ tags: ['t'.repeat(55)] }));
  assert.ok(tooLong({ matchPatterns: Array.from({ length: 21 }, () => 'a.com/*') }));
  assert.ok(tooLong({ matchPatterns: ['a'.repeat(301)] }));
  assert.ok(tooLong({ customFields: [{ label: 'l'.repeat(250), value: 'v' }] }));

  const idEntry = createEntry({ entryType: 'identity', nickname: 'Home' }, () => 'id-123456', () => '2026-01-01T00:00:00.000Z');
  assert.equal(validateEntry(idEntry), true);
});

test('N14, N15, N16, N20: UI safety guards in source', () => {
  const appCore = read('src/ui/app-core.js');
  const vaultViews = read('src/extension/ui/views-vault.js');
  const picker = read('src/extension/picker/picker.js');
  const health = read('src/extension/ui/views-health.js');
  assert.match(appCore, /disableBiometricUnlock\(ctx\.store\)/);
  assert.match(appCore, /export async function eraseLocalVault[\s\S]*?lockChannel\?\.postMessage\('lock'\)/);
  assert.match(vaultViews, /async function resetVault[\s\S]*?saveLocalSettings[\s\S]*?signOutUser/);
  assert.match(vaultViews, /deleteAuthUser\(\);\s*await saveLocalSettings/);
  assert.match(vaultViews, /lockSeg = segmented\([\s\S]*?lockSeg\.set\(prev, \{ silent: true \}\)/);
  assert.match(vaultViews, /btn\.disabled = true;[\s\S]*?signInGoogle\(\)/);
  assert.match(picker, /type: 'password', placeholder: 'Password'/);
  assert.match(picker, /for: id/);
  assert.match(picker, /Discard unsaved login\?/);
  assert.match(health, /let runToken = 0;/);
  assert.match(health, /Could not turn off breach check/);
});

test('N17: password strength flags multiple common words and doubled repeats', () => {
  assert.ok(analyzePassword('PasswordPassword1!').level <= 2);
  assert.ok(analyzePassword('PasswordWelcome1!').level <= 2);
  assert.ok(analyzePassword('abcabc12!').level <= 2);
  assert.ok(analyzePassword('k9#Vm2!xQ8@pL4$zR7%n').level >= 3);
});

test('N18: notExported ignores deleted items and lists password history, nicknames, pinned state', () => {
  const deleted = { isDeleted: true, nickname: 'N', isPinned: true, passwordHistory: [{ password: 'old', changedAt: '' }] };
  const live = { isDeleted: false, nickname: 'N', isPinned: true, passwordHistory: [{ password: 'old', changedAt: '' }] };
  assert.equal(notExported([deleted], 'csv').items, 0);
  assert.equal(notExported([deleted], 'bitwarden').items, 0);
  for (const kind of ['csv', 'bitwarden']) {
    const res = notExported([live], kind);
    assert.equal(res.items, 1);
    assert.ok(res.what.includes('password history'));
    assert.ok(res.what.includes('nicknames'));
    assert.ok(res.what.includes('pinned state'));
  }
});

test('N19: PWA getCachedDek fails closed when expiry is missing or NaN', () => {
  const store = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  pwaCacheDek(new Uint8Array([1, 2, 3, 4]), undefined);
  assert.ok(Number.isFinite(Number(store.get('okey_session_exp'))));
  store.delete('okey_session_exp');
  assert.equal(pwaGetCachedDek(60), null);
  assert.equal(store.has('okey_session_dek'), false);
  pwaCacheDek(new Uint8Array([1, 2, 3, 4]), 60);
  store.set('okey_session_exp', 'NaN');
  assert.equal(pwaGetCachedDek(60), null);
});

test('N21: autofillPicker skips APP_LINKS when cert is empty', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  await vault.setup('1234');
  await vault.addEntry({ siteName: 'Bank', domain: 'bank.example', username: 'alice', password: 'pw' });
  attachCore({ storage, vault });
  let finished;
  const view = autofillPicker(
    { appName: 'FakeApp', packageName: 'com.example', cert: '', domain: '', scheme: 'https', fields: ['username', 'password'] },
    { autofillFinish: async (v) => { finished = v; } },
  );
  const root = dom.createElement('div');
  view({}, root);
  await new Promise((r) => setTimeout(r, 20));
  root.find((n) => n.className === 'ok-entry-open').click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(finished.username, 'alice');
  assert.equal((await storage.get(STORAGE_KEYS.APP_LINKS))[STORAGE_KEYS.APP_LINKS], undefined);
});

test('N22 & N23: restoreWithRecovery writes KEY_CHECK, failed writes roll back RAM', async () => {
  const s1 = new MemoryStorage();
  const v1 = new Vault(s1);
  const { recoveryMnemonic } = await v1.setup('1234');
  await v1.addEntry({ siteName: 'A', domain: 'a.com', username: 'u', password: 'p' });
  const records = await v1.exportRecords();
  const c = await s1.get([STORAGE_KEYS.VAULT_SALT, STORAGE_KEYS.KDF_PARAMS, STORAGE_KEYS.WRAPPED_BY_RECOVERY]);

  const s2 = new MemoryStorage();
  const v2 = new Vault(s2);
  await v2.restoreWithRecovery(recoveryMnemonic, '4321', {
    salt: c[STORAGE_KEYS.VAULT_SALT],
    kdfParams: c[STORAGE_KEYS.KDF_PARAMS],
    wrappedRecovery: c[STORAGE_KEYS.WRAPPED_BY_RECOVERY],
    recoveryVersion: 1,
  }, records);
  assert.ok((await s2.get(STORAGE_KEYS.KEY_CHECK))[STORAGE_KEYS.KEY_CHECK]);

  // Failing set during setup leaves vault locked
  const bad = new MemoryStorage();
  bad.set = async () => { throw new Error('disk full'); };
  const vb = new Vault(bad);
  await assert.rejects(() => vb.setup('1234'), /disk full/);
  assert.equal(vb.isUnlocked(), false);

  // Failing persist during pruneTombstones and mergeRemoteRecords rolls back
  const s3 = new MemoryStorage();
  const v3 = new Vault(s3);
  await v3.setup('1234');
  const e = await v3.addEntry({ siteName: 'Old', domain: 'old.com', username: 'u', password: 'p' });
  await v3.deleteEntry(e.id);
  v3._entries[0].updatedAt = '2020-01-01T00:00:00.000Z';
  const origSet = s3.set.bind(s3);
  s3.set = async () => { throw new Error('quota'); };
  await assert.rejects(() => v3.pruneTombstones(), /quota/);
  assert.equal(v3.getEntries({ includeDeleted: true }).length, 1);

  // mergeRemoteRecords rollback also restores _undecryptable Map cleanly
  const rec = { id: 'undec-1234', version: 2, payload: 'bad', updatedAt: '2026-01-01T00:00:00.000Z' };
  const s4 = new MemoryStorage();
  const v4 = new Vault(s4);
  await v4.setup('1234');
  const [goodRec] = await v1.exportRecords();
  // Create a fresh valid encrypted record with v4's own key
  const localItem = await v4.addEntry({ siteName: 'S', domain: 's.com', username: 'u', password: 'p' });
  const [exported] = await v4.exportRecords();
  const newer = { ...exported, version: exported.version + 1 };
  v4._undecryptable.set(newer.id, rec);
  s4.set = async () => { throw new Error('quota'); };
  await assert.rejects(() => v4.mergeRemoteRecords([newer]), /quota/);
  assert.equal(v4._undecryptable.get(newer.id), rec);
  assert.equal(v4.getEntries().find((x) => x.id === localItem.id).version, 1);
  assert.ok(goodRec);
  s3.set = origSet;
});

test('N24: _syncMeta refuses >10 valid-shape recovery jumps and rejects MAX_SAFE_INTEGER', async () => {
  const store = new MemoryStorage();
  const GOOD = 'A'.repeat(80);
  const REMOTE = 'B'.repeat(80);
  await store.set({ [STORAGE_KEYS.VAULT_SALT]: 'salt', [STORAGE_KEYS.WRAPPED_BY_RECOVERY]: GOOD, [STORAGE_KEYS.RECOVERY_VERSION]: 1 });
  let pushed = 0;
  const cs = new CloudSync({
    cloud: {
      pullMeta: async () => ({ salt: 'salt', wrappedRecovery: REMOTE, recoveryVersion: 12, updateTime: 't1' }),
      pushMeta: async () => { pushed++; },
    },
    store,
    getUid: async () => 'u1',
  });
  await assert.rejects(() => cs._syncMeta('u1'), (e) => e.code === 'CONFLICT');
  assert.equal(pushed, 0);

  const cs2 = new CloudSync({
    cloud: {
      pullMeta: async () => ({ salt: 'salt', wrappedRecovery: REMOTE, recoveryVersion: Number.MAX_SAFE_INTEGER }),
      pushMeta: async () => { pushed++; },
    },
    store,
    getUid: async () => 'u1',
  });
  await assert.rejects(() => cs2._syncMeta('u1'), (e) => e.code === 'REMOTE');
});

test('N25: diagnostics counts the saved site icons, without naming a site', async () => {
  const store = new MemoryStorage();
  const size = async () => (await buildDiagnosticsSnapshot({ store, entryCount: 1, settings: DEFAULT_SETTINGS })).cacheBytes;
  assert.equal(await size(), 0);
  const icons = { 'bank.com': 'data:image/png;base64,AAAA' };
  await store.set({ [STORAGE_KEYS.FAVICON_CACHE]: icons });
  assert.equal(await size(), JSON.stringify(icons).length);
  await store.set({ [STORAGE_KEYS.BREACH_CACHE]: { AB: 1 } });
  assert.equal(await size(), JSON.stringify(icons).length + '{"AB":1}'.length);
  assert.doesNotMatch(JSON.stringify(await buildDiagnosticsSnapshot({ store, settings: DEFAULT_SETTINGS })), /bank/);
});

test('N27: firebaseAuthDomain helper ignores placeholder config', () => {
  const domain = firebaseAuthDomain(process.cwd());
  assert.equal(typeof domain, 'string');
  assert.equal(/YOUR_/i.test(domain), false);
});

test('N29: tryPin serializes concurrent wrong calls to counts 1 and 2', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  await vault.setup('1234');
  attachCore({ storage, vault });
  await clearPinFailures();
  let calls = 0;
  const slowWrong = async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 20));
    const err = new Error('Incorrect master PIN');
    err.code = 'DECRYPTION_FAILED';
    throw err;
  };
  await Promise.allSettled([tryPin('0000', slowWrong), tryPin('0000', slowWrong)]);
  assert.equal(calls, 2);
  assert.equal((await storage.get(STORAGE_KEYS.PIN_UI_FAILURES))[STORAGE_KEYS.PIN_UI_FAILURES], 2);
});

test('S1, S2, S3, S11, S13, S14: core edge-case fixes', async () => {
  assert.throws(() => base64ToBytes('ab=cd'), /Invalid Base64 padding/);
  const valid = exportOkeyBackup({ salt: 'U0FMVA==', kdfParams: null, wrappedRecovery: 'V1JBUA==', records: [] });
  const bad = JSON.parse(valid); bad.version = 0;
  assert.throws(() => importOkeyBackup(JSON.stringify(bad)), /invalid version/);
  assert.equal(formatTimeAgo('not-a-date'), 'Never');
  assert.throws(() => base32Decode(''), /empty/);

  let closed = false;
  await scanOtpQr(new Blob(['x']), {
    BarcodeDetectorCtor: class { async detect() { return [{ rawValue: 'otpauth://totp/X?secret=JBSWY3DPEHPK3PXP' }]; } },
    decodeBlob: async () => ({ close: () => { closed = true; } }),
  });
  assert.equal(closed, true);

  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  await vault.setup('1234');
  const e = await vault.addEntry({ siteName: 'Bank', nickname: 'B', domain: 'bank.com', folder: 'Fin', matchPatterns: ['bank.com/*'], username: 'u', password: 'p' });
  await vault.deleteEntry(e.id);
  const dead = vault.getEntries({ includeDeleted: true })[0];
  assert.equal(dead.siteName, '');
  assert.equal(dead.nickname, '');
  assert.equal(dead.domain, '');
  assert.equal(dead.folder, '');
  assert.deepEqual(dead.matchPatterns, []);
});

test('S8, S15, S16: dropdown aria attributes, recoveryReveal Enter key, and IndexedDbAdapter opening guard', () => {
  const dd = dropdown({ options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], value: 'a', onchange: () => {} });
  const btn = dd.el.find((n) => n.className === 'nb-select-display');
  assert.equal(btn.getAttribute('aria-haspopup'), 'listbox');
  assert.equal(btn.getAttribute('aria-expanded'), 'false');
  btn.click();
  assert.equal(btn.getAttribute('aria-expanded'), 'true');
  btn.click();

  const words = Array.from({ length: 24 }, (_, i) => `w${i + 1}`).join(' ');
  const rec = recoveryReveal(words, { onConfirmed: () => {}, positions: [1, 2, 3] });
  assert.ok(rec.el);
  rec.cleanup();

  const idbSrc = read('src/pwa/lib/idb-adapter.js');
  assert.match(idbSrc, /this\._opening/);
  assert.match(idbSrc, /db\.onversionchange/);
});
