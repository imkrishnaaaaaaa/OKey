/** One test per finding of review.md (2026-12-24). The number in the name is the finding. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage } from './helpers.js';
import { Vault } from '../src/core/vault.js';
import { importChrome } from '../src/core/import-export.js';
import { listSiteCredentials } from '../src/extension/background/credentials.js';

async function openVault(storage = new MemoryStorage()) {
  const vault = new Vault(storage);
  await vault.setup('4242');
  return { storage, vault };
}

test('M7: the picker frame gets every other login, a web page gets none of their names', async () => {
  const { vault } = await openVault();
  await vault.addEntries(Array.from({ length: 30 }, (_, i) => ({ siteName: `Site${i}`, domain: `site${i}.com`, username: 'u', password: 'p' })));
  const forPicker = listSiteCredentials(vault, 'https://bank.com/', { others: true });
  assert.equal(forPicker.others.length, 30);
  assert.ok(forPicker.others.some((o) => o.siteName === 'Site20'));
  assert.deepEqual(listSiteCredentials(vault, 'https://bank.com/').others, []);
});

test('M8: the note of a Chrome export is kept, also next to a long address and in files without the column', () => {
  const [plain, long, old] = [
    importChrome('name,url,username,password,note\nA,https://a.com,u,p,backup codes 1234\n'),
    importChrome('name,url,username,password,note\nA,https://a.com/login?x=1,u,p,backup codes 1234\n'),
    importChrome('name,url,username,password\nA,https://a.com,u,p\n'),
  ];
  assert.equal(plain[0].notes, 'backup codes 1234');
  assert.match(long[0].notes, /backup codes 1234/);
  assert.match(long[0].notes, /Original URL: https:\/\/a\.com\/login\?x=1/);
  assert.equal(old[0].notes, '');
});

test('M10: text over the limit is refused by name in add, edit and import, and never cut', async () => {
  const { vault } = await openVault();
  const base = { siteName: 'Note', entryType: 'note' };
  await assert.rejects(vault.addEntry({ ...base, notes: 'x'.repeat(20_001) }), /Notes.*20,000/);
  const kept = await vault.addEntry({ ...base, notes: 'x'.repeat(20_000) });
  assert.equal(kept.notes.length, 20_000);
  await assert.rejects(vault.updateEntry(kept.id, { notes: 'x'.repeat(20_001) }), /Notes/);
  await assert.rejects(vault.updateEntry(kept.id, { customFields: [{ label: 'a', value: 'x'.repeat(10_001) }] }), /"a".*10,000/);
  await assert.rejects(vault.updateEntry(kept.id, { customFields: Array.from({ length: 51 }, (_, i) => ({ label: `f${i}`, value: 'v' })) }), /50 custom fields/);
  const { added, failed } = await vault.addEntries([{ siteName: 'Long', entryType: 'note', notes: 'x'.repeat(25_000) }, { siteName: 'Fine', entryType: 'note', notes: 'ok' }]);
  assert.equal(added, 1);
  assert.deepEqual(failed.map((f) => f.index), [0]);
  assert.match(failed[0].message, /Notes/);
});

test('N2: when the disk is full the list in memory goes back, and the second try works', async () => {
  const { storage, vault } = await openVault();
  const one = await vault.addEntry({ siteName: 'One', domain: 'one.com', username: 'u', password: 'p' });
  const set = storage.set.bind(storage);
  const full = () => { storage.set = async () => { throw new Error('QuotaExceeded'); }; };
  const names = () => vault.getEntries().map((e) => e.siteName);

  full();
  await assert.rejects(vault.addEntry({ siteName: 'Two', domain: 'two.com', username: 'u', password: 'p' }), /Quota/);
  await assert.rejects(vault.addEntries([{ siteName: 'Three', domain: 'three.com', username: 'u', password: 'p' }]), /Quota/);
  await assert.rejects(vault.updateEntry(one.id, { siteName: 'Changed' }), /Quota/);
  await assert.rejects(vault.deleteEntry(one.id), /Quota/);
  await assert.rejects(vault.deleteEntries([one.id]), /Quota/);
  assert.deepEqual(names(), ['One']);
  assert.equal(vault.getEntries()[0].version, one.version);

  storage.set = set;
  await vault.addEntry({ siteName: 'Two', domain: 'two.com', username: 'u', password: 'p' });
  assert.deepEqual(names().sort(), ['One', 'Two']);
});

test('N2: a failed save does not take back another save that worked', async () => {
  const { storage, vault } = await openVault();
  const set = storage.set.bind(storage);
  let calls = 0;
  storage.set = async (items) => { if (items.okey_vault && ++calls === 1) throw new Error('QuotaExceeded'); return set(items); };
  const [a, b] = await Promise.allSettled([
    vault.addEntry({ siteName: 'Lost', domain: 'lost.com', username: 'u', password: 'p' }),
    vault.addEntry({ siteName: 'Kept', domain: 'kept.com', username: 'u', password: 'p' }),
  ]);
  assert.deepEqual([a.status, b.status], ['rejected', 'fulfilled']);
  const again = new Vault(storage);
  await again.unlock('4242');
  assert.deepEqual(again.getEntries().map((e) => e.siteName), ['Kept']);
  assert.deepEqual(vault.getEntries().map((e) => e.siteName), ['Kept']);
});

test('N13: two windows that save at the same moment both keep their login', async (t) => {
  // Each window has its own storage object, as in a browser, on the same data.
  const disk = new MemoryStorage();
  const slow = () => ({
    get: (k) => disk.get(k),
    set: async (items) => { await new Promise((r) => setTimeout(r, 20)); return disk.set(items); },
    remove: (k) => disk.remove(k),
  });
  // Web Locks: one holder at a time, across windows.
  let line = Promise.resolve();
  const old = Object.getOwnPropertyDescriptor(navigator, 'locks');
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_name, fn) => { const run = line.then(fn); line = run.catch(() => {}); return run; } } });
  t.after(() => { if (old) Object.defineProperty(navigator, 'locks', old); else delete navigator.locks; });

  const a = new Vault(slow());
  await a.setup('4242');
  const b = new Vault(slow());
  await b.unlock('4242');
  await Promise.all([
    a.addEntry({ siteName: 'From A', domain: 'a.com', username: 'u', password: 'p' }),
    b.addEntry({ siteName: 'From B', domain: 'b.com', username: 'u', password: 'p' }),
  ]);
  const c = new Vault(slow());
  await c.unlock('4242');
  assert.deepEqual(c.getEntries().map((e) => e.siteName).sort(), ['From A', 'From B']);
});

const settle = () => new Promise((r) => setTimeout(r, 15));

/* ---------- the extension's worker ---------- */

test('M4: a change in the popup makes the worker sync soon, again later while the popup is open, and a web page cannot ask', async () => {
  const { startWorker } = await import('./fake-worker.js');
  const w = await startWorker();
  assert.equal((await w.fromPage({ type: 'TRIGGER_SYNC' })).success, false);
  assert.equal(w.alarms.has('okey-sync-soon'), false);
  assert.equal((await w.fromPopup({ type: 'TRIGGER_SYNC' })).success, true);
  assert.ok(w.alarms.get('okey-sync-soon').delayInMinutes <= 0.5);
  w.chrome.storage.session.data.set('okey_popup_open', Date.now());
  await w.fire('okey-sync-soon');
  assert.ok(w.alarms.has('okey-sync-soon'), 'the popup is still open: try again');
  w.chrome.storage.session.data.delete('okey_popup_open');
  await w.fire('okey-sync-soon');
  assert.equal(w.alarms.has('okey-sync-soon'), false, 'done');
});

test('N11: a copied password is cleared after 10 seconds, although the shortest Chrome alarm is 30', async (t) => {
  const { startWorker } = await import('./fake-worker.js');
  const w = await startWorker();
  w.chrome.storage.local.data.set('okey_settings', { clipboardClearTimeout: 10 });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const later = async (ms) => { t.mock.timers.tick(ms); for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
  await w.fromPopup({ type: 'COPY_TO_CLIPBOARD' });
  assert.ok(w.alarms.size, 'the alarm stays as the backup');
  await later(9_000);
  assert.equal(w.log.clipboardCleared, 0);
  await later(1_000);
  assert.equal(w.log.clipboardCleared, 1);
  assert.equal(w.alarms.has('okey-clipboard-clear'), false, 'the backup must not wipe a later copy');
  await w.fromPopup({ type: 'COPY_TO_CLIPBOARD' });
  await w.fromPopup({ type: 'CANCEL_CLIPBOARD_CLEAR' });
  await later(20_000);
  assert.equal(w.log.clipboardCleared, 1, 'recovery words stay');
});

test('N14: a switch changed in the popup reaches the open pages, with only the settings a page needs', async () => {
  const { startWorker } = await import('./fake-worker.js');
  const w = await startWorker();
  await w.chrome.storage.local.set({ okey_settings: { autoFillSingleMatch: false, autoSubmitEnabled: true, autoLockTimeout: 30 } });
  await settle();
  assert.deepEqual(w.sentToTabs, [1, 2].map((id) => [id, { type: 'UPDATE_SETTINGS', settings: { autoFillSingleMatch: false, autoSubmitEnabled: true } }]));
  await w.chrome.storage.local.set({ okey_vault: [] });
  await settle();
  assert.equal(w.sentToTabs.length, 2, 'nothing else is sent to pages');
});

/* ---------- the cloud calls ---------- */

test('N17: a cloud call that never answers ends as a network error, also while the answer is being read', async (t) => {
  const { CloudStore } = await import('../src/core/cloud.js');
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  const hang = (signal) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)));
  const store = new CloudStore({ projectId: 'p', getToken: async () => 't', timeoutMs: 20 });
  globalThis.fetch = /** @type {any} */ (async (_u, o) => hang(o.signal));
  await assert.rejects(store.pullMeta('u'), (e) => e.code === 'NETWORK');
  globalThis.fetch = /** @type {any} */ (async (_u, o) => ({ ok: true, status: 200, text: () => hang(o.signal) }));
  await assert.rejects(store.pullMeta('u'), (e) => e.code === 'NETWORK');
});

test('N18: a busy server stops the push after one call, a refused login is still narrowed down', async (t) => {
  const { CloudStore } = await import('../src/core/cloud.js');
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  const store = new CloudStore({ projectId: 'p', getToken: async () => 't' });
  const records = Array.from({ length: 50 }, (_, i) => ({ id: `r${i}`, payload: 'x' }));
  let calls = 0;
  for (const status of [503, 429]) {
    calls = 0;
    globalThis.fetch = /** @type {any} */ (async () => { calls++; return { ok: false, status, json: async () => ({}) }; });
    await assert.rejects(store.pushEntries('u', records));
    assert.equal(calls, 1, `HTTP ${status}`);
  }
  globalThis.fetch = /** @type {any} */ (async (_u, o) => (o.body.includes('/r7"') ? { ok: false, status: 400, json: async () => ({}) } : { ok: true, status: 200, text: async () => '{}' }));
  const skipped = [];
  assert.equal(await store.pushEntries('u', records, { skipped }), 49);
  assert.deepEqual(skipped, ['r7']);
});

test('S10: the Android app is called that in the list of devices', async (t) => {
  const { createCloudSync } = await import('../src/lib/cloud-sync-factory.js');
  t.after(() => { delete globalThis.Capacitor; });
  const sync = createCloudSync({ store: new MemoryStorage(), projectId: 'p', getUser: async () => null });
  assert.match((await sync.getDeviceInfo()).name, /^Web App/);
  globalThis.Capacitor = { isNativePlatform: () => true };
  assert.match((await sync.getDeviceInfo()).name, /^Android App/);
});

test('N12: a session key that cannot be kept does not stop an unlock, a restore or a PIN change', async () => {
  const { setSessionBridge, cacheDek } = await import('../src/ui/session-neutral.js');
  const none = { getCachedDek: async () => null, touchSession() {}, clearSession: async () => {} };
  setSessionBridge({ ...none, cacheDek: async () => { throw new Error('QuotaExceeded'); } });
  await cacheDek(new Uint8Array(32), 60);
  setSessionBridge({ ...none, cacheDek: async () => {} });
});

test('N7: folders go into the Bitwarden file, and what is left out is counted and named', async () => {
  const IE = await import('../src/core/import-export.js');
  const login = { siteName: 'A', domain: 'a.com', username: 'u', password: 'p', entryType: 'password', folder: 'Work', tags: [], matchPatterns: [], customFields: [], attachments: [] };
  const file = JSON.parse(IE.exportBitwardenJson([login, { ...login, siteName: 'B' }, { ...login, siteName: 'C', folder: '' }]));
  assert.deepEqual(file.folders.map((f) => f.name), ['Work']);
  assert.deepEqual(file.items.map((i) => i.folderId), [file.folders[0].id, file.folders[0].id, null]);
  assert.deepEqual(IE.importBitwarden(JSON.stringify(file)).map((e) => e.folder), ['Work', 'Work', '']);

  assert.deepEqual(IE.notExported([{ ...login, folder: '', customFields: [{ label: 'x', value: 'y' }] }], 'csv'), { items: 1, what: ['custom fields'] });
  assert.deepEqual(IE.notExported([login], 'csv'), { items: 1, what: ['folders'] });
  assert.deepEqual(IE.notExported([login], 'bitwarden'), { items: 0, what: [] });
  assert.deepEqual(IE.notExported([{ ...login, tags: ['t'], matchPatterns: ['a.com/*'], attachments: [{}] }, { ...login, tags: ['t'] }], 'bitwarden'), { items: 2, what: ['attachments', 'tags', 'address patterns'] });
});

test('N10: common words, repeats and rows of keys are weak, a generated password is not', async () => {
  const { analyzePassword, generatePassword, generatePassphrase } = await import('../src/core/password-generator.js');
  for (const weak of ['Password123!', 'a'.repeat(20), 'abcabcabcabcabc', 'qwertyuiop12345', '1234567890123456', 'Welcome2024!', 'P@ssw0rd2024', 'iloveyou12345']) {
    assert.ok(analyzePassword(weak).level <= 2, `${weak}: ${analyzePassword(weak).label}`);
  }
  for (let i = 0; i < 50; i++) assert.ok(analyzePassword(generatePassword({ length: 16 })).level >= 3);
  assert.ok(analyzePassword(generatePassphrase({})).level >= 3);
  assert.equal(analyzePassword('').level, 1);
});

test('S1: after a rekey of an empty vault the old key is refused too', async () => {
  const { storage, vault } = await openVault();
  const old = vault.exportDek();
  const { commit } = await vault.prepareRekey('4242');
  await commit();
  const again = new Vault(storage);
  await assert.rejects(again.unlockWithDek(old), /no longer opens/);
  assert.equal(again.isUnlocked(), false);
  await again.unlockWithDek(vault.exportDek());
  assert.equal(again.isUnlocked(), true);
});

test('S1: a vault from before this check still opens with its session key', async () => {
  const { STORAGE_KEYS } = await import('../src/core/constants.js');
  const { storage, vault } = await openVault();
  await storage.remove(STORAGE_KEYS.KEY_CHECK);
  await new Vault(storage).unlockWithDek(vault.exportDek());
  const pin = new Vault(storage);
  await pin.unlock('4242');
  assert.ok((await storage.get(STORAGE_KEYS.KEY_CHECK))[STORAGE_KEYS.KEY_CHECK], 'the next PIN unlock adds it');
});

test('N20: a device that gives its key only at the first sign-in is asked once more instead of refused', async () => {
  const bio = await import('../src/core/biometric.js');
  const store = new MemoryStorage();
  const key = crypto.getRandomValues(new Uint8Array(32));
  const rawId = new Uint8Array([1, 2, 3]).buffer;
  let asked = 0;
  const late = {
    create: async () => ({ rawId, getClientExtensionResults: () => ({ prf: { enabled: true } }) }),
    get: async () => { asked++; return { rawId, getClientExtensionResults: () => ({ prf: { results: { first: key.buffer } } }) }; },
  };
  const dek = crypto.getRandomValues(new Uint8Array(32));
  await bio.enableBiometricUnlock({ store, dekBytes: dek, credentials: /** @type {any} */ (late), isSupported: true });
  assert.equal(asked, 1);
  assert.deepEqual(await bio.unlockWithBiometric({ store, credentials: /** @type {any} */ (late), isSupported: true }), dek);
  const never = { create: async () => ({ rawId, getClientExtensionResults: () => ({ prf: { enabled: false } }) }), get: async () => assert.fail('not asked') };
  await assert.rejects(bio.enableBiometricUnlock({ store, dekBytes: dek, credentials: /** @type {any} */ (never), isSupported: true }), /PIN/);
});

test('S6: "Check again" asks for every password again', async () => {
  const { checkPasswordsForBreaches } = await import('../src/core/breach-check.js');
  const store = new MemoryStorage();
  let calls = 0;
  const fetchFn = async () => { calls++; return { ok: true, text: async () => '' }; };
  const entries = [{ id: '1', entryType: 'password', password: 'p' }];
  await checkPasswordsForBreaches(entries, { store, fetchFn });
  await checkPasswordsForBreaches(entries, { store, fetchFn });
  assert.equal(calls, 1, 'saved for seven days');
  await checkPasswordsForBreaches(entries, { store, fetchFn, again: true });
  assert.equal(calls, 2);
});

test('N15: cloud cannot turn on favicons, and no Google icon permission or address exists', async () => {
  const { readFileSync } = await import('node:fs');
  const { mergeRemoteSettings } = await import('../src/core/settings.js');
  const { DEFAULT_SETTINGS } = await import('../src/core/constants.js');
  assert.equal(mergeRemoteSettings(DEFAULT_SETTINGS, { faviconsEnabled: true }).faviconsEnabled, false);
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.equal(JSON.parse(read('../src/extension/manifest.json')).host_permissions, undefined);
  for (const p of ['../src/pwa/index.html', '../src/pwa/_headers']) assert.doesNotMatch(read(p), /img-src[^;]*www\.google\.com/);
});
