import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, MemoryStorage } from './helpers.js';

const dom = installFakeDom();
globalThis.requestAnimationFrame ??= (f) => f();

const { Vault } = await import('../src/core/vault.js');
const { CloudStore } = await import('../src/core/cloud.js');
const { DEFAULT_SETTINGS, STORAGE_KEYS } = await import('../src/core/constants.js');
const { confirmBoxFor } = await import('../src/extension/content/fill-targets.js');
const { ctx, attachCore, configureShell, saveSettings, setView, relayout, trySync, lockNow, resetIdle } = await import('../src/ui/app-core.js');
const { closeModal } = await import('../src/ui/kit.js');

const flush = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const app = () => dom.getElementById('app');

afterEach(() => {
  closeModal();
  resetIdle.cancel();
  configureShell({ routing: false, twoPane: () => false, webApp: false, onChange: null });
});

test('M1: offline SETTINGS_PENDING for user A is never pushed to user B, and saveSettings calls onChange', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  let changes = 0;
  attachCore({ storage, vault });
  configureShell({ onChange: () => { changes++; } });
  await vault.setup('1234');
  ctx.settings = { ...DEFAULT_SETTINGS, autoLockTimeout: 900 };
  ctx.user = { uid: 'user-A', email: 'a@test' };
  ctx.cloudSync = {
    sync: async () => ({ skipped: [] }),
    pushSettings: async () => { throw new Error('offline'); },
    pullSettings: async (s) => s,
  };
  await saveSettings({ autoLockTimeout: 30 });
  assert.equal(changes, 1, 'saveSettings notifies popup worker via onChange');
  const mark = (await storage.get(STORAGE_KEYS.SETTINGS_PENDING))[STORAGE_KEYS.SETTINGS_PENDING];
  assert.equal(mark.uid, 'user-A');

  // Switch to user B and sync: user A's mark must NOT push to user B.
  let pushedToB = false;
  ctx.user = { uid: 'user-B', email: 'b@test' };
  ctx.cloudSync = {
    sync: async () => ({ skipped: [] }),
    pushSettings: async () => { pushedToB = true; },
    pullSettings: async (s, { apply }) => { apply({ ...s, autoLockTimeout: 300 }); },
  };
  await trySync('manual');
  await flush();
  assert.equal(pushedToB, false, 'user A pending setting must not leak to user B');
  assert.equal(ctx.settings.autoLockTimeout, 300);
});

test('M3: failed rekey commit keeps BIOMETRIC_CRED_ID and BIOMETRIC_WRAPPED', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  await vault.setup('1234');
  await storage.set({
    [STORAGE_KEYS.BIOMETRIC_CRED_ID]: 'cred-1',
    [STORAGE_KEYS.BIOMETRIC_WRAPPED]: 'wrap-1',
  });
  const pending = await vault.prepareRekey('1234');
  const origSet = storage.set.bind(storage);
  storage.set = async (obj) => {
    if (STORAGE_KEYS.VAULT_DATA in obj) throw new Error('QuotaExceeded');
    return origSet(obj);
  };
  await assert.rejects(() => pending.commit(), /QuotaExceeded/);
  assert.equal((await storage.get(STORAGE_KEYS.BIOMETRIC_CRED_ID))[STORAGE_KEYS.BIOMETRIC_CRED_ID], 'cred-1');
  assert.equal((await storage.get(STORAGE_KEYS.BIOMETRIC_WRAPPED))[STORAGE_KEYS.BIOMETRIC_WRAPPED], 'wrap-1');
});

test('M4: CloudStore._request times out while reading non-OK error body and rejects bad OK JSON as REMOTE', async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  const store = new CloudStore({ projectId: 'p', getToken: async () => 't', timeoutMs: 30 });
  globalThis.fetch = /** @type {any} */ (async (_u, o) => ({
    ok: false,
    status: 500,
    text: () => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(o.signal.reason))),
  }));
  await assert.rejects(store.pullMeta('u'), (e) => e.code === 'NETWORK');

  globalThis.fetch = /** @type {any} */ (async () => ({ ok: true, status: 200, text: async () => '{bad json' }));
  await assert.rejects(store.pullMeta('u'), (e) => e.code === 'REMOTE');
});

test('M6: resizing narrow -> wide -> narrow keeps one footer, unsaved text, and restores Back to detail', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  ctx.user = null;
  ctx.cloudSync = null;
  await vault.setup('1234');
  const item = await vault.addEntry({ siteName: 'Acme', domain: 'acme.com', username: 'u', password: 'pw' });

  let wide = false;
  configureShell({ twoPane: () => wide, webApp: true });
  setView('edit', item.id);
  await flush();
  const input = app().find((n) => n.tag === 'form').find((n) => n.tag === 'input');
  input.value = 'AcmeEdited';
  input.dispatch('input');

  wide = true;
  relayout();
  await flush();
  assert.equal(app().findAll((n) => n.className === 'ok-footer').length, 1, 'exactly one footer in wide mode');
  assert.equal(app().find((n) => n.tag === 'form').find((n) => n.tag === 'input').value, 'AcmeEdited');

  wide = false;
  relayout();
  await flush();
  assert.equal(app().findAll((n) => n.className === 'ok-footer').length, 1, 'exactly one footer in narrow mode');
  assert.equal(app().find((n) => n.tag === 'form').find((n) => n.tag === 'input').value, 'AcmeEdited');
  const backBtn = app().find((n) => n.tag === 'button' && n.attrs?.['aria-label'] === 'Back');
  assert.ok(backBtn);
  backBtn.dispatch('click');
  await flush();
  const discard = dom.body.find((n) => n.tag === 'button' && n.textContent === 'Discard');
  discard.dispatch('click');
  await flush();
  assert.equal(ctx.selectedId, item.id, 'Back returns to item detail after Discard');
});

test('M7: lockNow closes open account menu and setView blocks APP_VIEWS while locked', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  ctx.user = { uid: 'u1', email: 'me@example.com' };
  ctx.cloudSync = null;
  await vault.setup('1234');
  setView('list');
  await flush();
  const acct = app().find((n) => n.className === 'ok-acct');
  acct.dispatch('click', { stopPropagation() {} });
  await flush();
  assert.ok(dom.body.find((n) => n.style?.zIndex === 900), 'account menu overlay opened');

  await lockNow({ tell: false });
  await flush();
  assert.equal(dom.body.find((n) => n.style?.zIndex === 900), null, 'account menu closed on lock');
  setView('settings');
  await flush();
  assert.equal(app().find((n) => n.textContent === 'Settings'), null, 'settings does not render while locked');
});

test('N1: mergePreviousKeyRecords removes decrypted record id from _undecryptable', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  await vault.setup('1234');
  const item = await vault.addEntry({ siteName: 'Old', domain: 'old.example', username: 'u', password: 'pw' });
  const [oldRec] = await vault.exportRecords();
  const pending = await vault.prepareRekey('1234');
  await pending.commit();
  vault._undecryptable.set(item.id, oldRec);
  await vault.mergePreviousKeyRecords([{ ...oldRec, version: oldRec.version + 5 }]);
  assert.equal(vault._undecryptable.size, 0, 'decrypted old-key record cleared from _undecryptable');
  const second = await vault.prepareRekey('1234');
  second.discard();
});

test('N2: confirmBoxFor skips hidden password boxes and returns null when clicked box is absent', () => {
  const mk = (pw, vis, value = '') => ({ pw, vis, value });
  const cur = mk(true, true, 'old');
  const nw = mk(true, true, '');
  const hidden = mk(true, false, '');
  const confirm = mk(true, true, '');
  const is = { password: (e) => e.pw, fillable: (e) => e.vis };
  assert.equal(confirmBoxFor(nw, [cur, nw, hidden, confirm], is), confirm);
  assert.equal(confirmBoxFor(mk(true, true), [cur, nw, confirm], is), null);
});
