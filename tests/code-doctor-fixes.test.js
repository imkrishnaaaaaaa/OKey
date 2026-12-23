import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, MemoryStorage } from './helpers.js';

const dom = installFakeDom();
globalThis.requestAnimationFrame ??= (f) => f();

const { Vault } = await import('../src/core/vault.js');
const { CloudSync } = await import('../src/core/cloud-sync.js');
const { SYNC_EPOCH } = await import('../src/core/cloud.js');
const { DEFAULT_SETTINGS, STORAGE_KEYS } = await import('../src/core/constants.js');
const { ctx, attachCore, setView, resetIdle } = await import('../src/ui/app-core.js');
const { closeModal } = await import('../src/ui/kit.js');

const flush = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const app = () => dom.getElementById('app');
afterEach(() => { closeModal(); resetIdle.cancel(); });

test('rekey refuses when undecryptable records exist so they are not stranded', async () => {
  const store = new MemoryStorage();
  const vault = new Vault(store);
  await vault.setup('1234');
  vault._undecryptable.set('bad-1', { id: 'bad-1', version: 1, payload: 'corrupt' });
  await assert.rejects(() => vault.rekey('1234'), /unreadable/i);
});

test('rekey bumps entry version and updatedBy so re-encrypted records push cleanly', async () => {
  const store = new MemoryStorage();
  const vault = new Vault(store);
  await vault.setup('1234');
  const added = await vault.addEntry({ siteName: 'GitHub', domain: 'github.com', username: 'u', password: 'pw' });
  assert.equal(added.version, 1);

  await vault.rekey('1234');
  const after = vault.getEntry(added.id);
  assert.equal(after.version, 2);
  assert.ok(after.updatedBy.length > 0);
});

test('openRekeyModal counts wrong PIN attempts toward the vault lockout limit', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  ctx.user = null;
  ctx.cloudSync = null;
  await vault.setup('1234');
  setView('settings');
  await flush();

  app().find((n) => n.tag === 'button' && n.textContent === 'Rekey vault').dispatch('click');
  await flush();

  const dialog = dom.body.find((n) => n.attrs?.role === 'dialog');
  const cells = dialog.findAll((n) => n.className?.includes('nb-pin-cell'));
  '9999'.split('').forEach((d, i) => { cells[i].value = d; });
  const btn = dialog.find((n) => n.tag === 'button' && n.textContent === 'Rekey vault');
  btn.dispatch('click');
  const deadline = Date.now() + 5000;
  let fails;
  while (Date.now() < deadline) {
    fails = (await storage.get(STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS))[STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS];
    if (fails) break;
    await flush(50);
  }
  assert.equal(fails, 1, 'wrong PIN in Rekey modal must increment failed-unlock counter');
});

test('CloudSync.sync keeps a pruned tombstone in the ledger when cloud delete fails', async () => {
  const store = new MemoryStorage();
  const vault = new Vault(store);
  await vault.setup('1234');
  const old = await vault.addEntry({ siteName: 'Old', domain: 'old.example', username: 'u', password: 'p' });
  await vault.deleteEntry(old.id);
  const e = vault._entries.find((x) => x.id === old.id);
  e.updatedAt = new Date(Date.now() - 40 * 86400_000).toISOString();
  await vault._persist();

  await store.set({
    [STORAGE_KEYS.VAULT_SALT]: (await store.get(STORAGE_KEYS.VAULT_SALT))[STORAGE_KEYS.VAULT_SALT],
    'okey_pushed_u1': { [old.id]: `${e.version}:${e.updatedAt}` },
  });

  const fakeCloud = {
    pullMeta: async () => ({ salt: (await store.get(STORAGE_KEYS.VAULT_SALT))[STORAGE_KEYS.VAULT_SALT], recoveryVersion: 1 }),
    pushMeta: async () => {},
    pullEntriesDelta: async () => ({ records: [], cursor: '2026-12-21T00:00:00.000Z' }),
    pushEntries: async () => 0,
    deleteEntry: async () => { throw new Error('offline'); },
  };
  const sync = new CloudSync({
    store, cloud: fakeCloud, getUid: async () => 'u1',
    getLastSyncAt: async () => null, setLastSyncAt: async () => {},
  });
  await sync.sync(vault);
  const ledger = (await store.get('okey_pushed_u1')).okey_pushed_u1;
  assert.ok(ledger[old.id], 'failed cloud delete keeps the tombstone id in the ledger');
});

test('CloudSync.rekeyCloud resets cursor and clears ledger before pushEntries so partial failures retry', async () => {
  const store = new MemoryStorage();
  const vault = new Vault(store);
  await vault.setup('1234');
  await vault.addEntry({ siteName: 'A', domain: 'a.example', username: 'u', password: 'p' });
  await vault.rekey('1234');

  let cursor = '2026-12-20T00:00:00.000Z';
  await store.set({ 'okey_pushed_u1': { stale: '1:old' } });
  const fakeCloud = {
    pullMeta: async () => null,
    pullEntriesDelta: async () => ({ records: [], cursor: null }),
    deleteMeta: async () => {},
    pushMeta: async () => {},
    pushEntries: async () => { throw new Error('network drop'); },
  };
  const sync = new CloudSync({
    store, cloud: fakeCloud, getUid: async () => 'u1',
    getLastSyncAt: async () => cursor, setLastSyncAt: async (iso) => { cursor = iso; },
  });

  await assert.rejects(() => sync.rekeyCloud(vault), /network drop/);
  assert.equal(cursor, SYNC_EPOCH, 'cursor was reset before pushEntries failed');
  assert.deepEqual((await store.get('okey_pushed_u1')).okey_pushed_u1, {}, 'ledger was cleared before pushEntries failed');
});
