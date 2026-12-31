import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vault } from '../src/core/vault.js';
import { CloudStore, SYNC_EPOCH } from '../src/core/cloud.js';
import { CloudSync } from '../src/core/cloud-sync.js';
import { STORAGE_KEYS } from '../src/core/constants.js';
import { MemoryStorage } from './helpers.js';

function mockFetch(routes) {
  const calls = [];
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
    const hit = routes(String(url), init.method || 'GET', init.body ? JSON.parse(init.body) : null, calls);
    const status = hit?.status ?? 200;
    const text = hit?.json === undefined ? '' : JSON.stringify(hit.json);
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => text,
      json: async () => (text ? JSON.parse(text) : {}),
    };
  };
  return { calls, restore: () => { globalThis.fetch = prev; } };
}

test('same version and updatedAt break ties deterministically by updatedBy device id', async () => {
  const s1 = new MemoryStorage();
  const s2 = new MemoryStorage();
  const v1 = new Vault(s1);
  await v1.setup('1234');
  const added = await v1.addEntry({ siteName: 'Example', domain: 'example.com', username: 'u', password: 'pw1' });

  // Clone exact vault state to v2 with a different device id.
  const dump = await s1.get(Object.values(STORAGE_KEYS));
  await s2.set({ ...dump, [STORAGE_KEYS.DEVICE_ID]: 'device-z' });
  await s1.set({ [STORAGE_KEYS.DEVICE_ID]: 'device-a' });

  const v2 = new Vault(s2);
  await v2.unlock('1234');

  const sameTime = '2026-12-01T12:00:00.000Z';
  const recA = (await v1.exportRecords()).find((r) => r.id === added.id);
  const recZ = (await v2.exportRecords()).find((r) => r.id === added.id);
  recA.updatedAt = sameTime;
  recA.updatedBy = 'device-a';
  recZ.updatedAt = sameTime;
  recZ.updatedBy = 'device-z';

  // Edit v2's password in place under the same version/time so we can tell which won.
  await v2.updateEntry(added.id, { password: 'pwZ' });
  const recZ2 = (await v2.exportRecords()).find((r) => r.id === added.id);
  await v1.updateEntry(added.id, { password: 'pwA' });
  const recA2 = (await v1.exportRecords()).find((r) => r.id === added.id);
  const tieA = { ...recA2, version: 2, updatedAt: sameTime, updatedBy: 'device-a' };
  const tieZ = { ...recZ2, version: 2, updatedAt: sameTime, updatedBy: 'device-z' };

  // Set both local entries to version 2 at sameTime with their own device ids.
  v1._entries[0].version = 2; v1._entries[0].updatedAt = sameTime; v1._entries[0].updatedBy = 'device-a';
  v2._entries[0].version = 2; v2._entries[0].updatedAt = sameTime; v2._entries[0].updatedBy = 'device-z';
  await v1._persist(); await v2._persist(); // a merge reads the disk first, so it must hold the same

  await v1.mergeRemoteRecords([tieZ]);
  await v2.mergeRemoteRecords([tieA]);

  assert.equal(v1.getEntry(added.id).password, 'pwZ', 'higher device id wins on v1');
  assert.equal(v2.getEntry(added.id).password, 'pwZ', 'higher device id keeps winning on v2');
});

test('pruneTombstones removes only deleted entries past retention and keeps them gone on disk', async () => {
  const store = new MemoryStorage();
  const v = new Vault(store);
  await v.setup('1234');
  const live = await v.addEntry({ siteName: 'Live', domain: 'live.example', username: 'a', password: 'p' });
  const oldDel = await v.addEntry({ siteName: 'Old', domain: 'old.example', username: 'a', password: 'p' });
  const newDel = await v.addEntry({ siteName: 'New', domain: 'new.example', username: 'a', password: 'p' });
  await v.deleteEntry(oldDel.id);
  await v.deleteEntry(newDel.id);

  // Backdate oldDel to 40 days ago, keep newDel at 5 days ago.
  const now = Date.parse('2026-12-21T00:00:00.000Z');
  const eOld = v._entries.find((e) => e.id === oldDel.id);
  const eNew = v._entries.find((e) => e.id === newDel.id);
  eOld.updatedAt = new Date(now - 40 * 86400_000).toISOString();
  eNew.updatedAt = new Date(now - 5 * 86400_000).toISOString();
  await v._persist();

  const pruned = await v.pruneTombstones({ retentionDays: 30, now });
  assert.deepEqual(pruned, [oldDel.id]);

  const saved = (await store.get(STORAGE_KEYS.VAULT_DATA))[STORAGE_KEYS.VAULT_DATA];
  assert.deepEqual(saved.map((r) => r.id).sort(), [live.id, newDel.id].sort());
});

test('CloudStore.pullMeta preserves updateTime and pushMeta sends compare-and-set precondition', async () => {
  const mock = mockFetch((url, method) => {
    if (method === 'GET' && url.includes('/vault/meta')) {
      return {
        json: {
          updateTime: '2026-12-20T10:00:00.123Z',
          fields: {
            salt: { stringValue: 'SALT' },
            kdfParamsRaw: { stringValue: '{}' },
            wrappedRecovery: { stringValue: 'AAAA' },
            recoveryVersion: { integerValue: '2' },
          },
        },
      };
    }
    return { json: {} };
  });
  try {
    const cloud = new CloudStore({ projectId: 'p', getToken: async () => 'tok' });
    const meta = await cloud.pullMeta('u1');
    assert.equal(meta.updateTime, '2026-12-20T10:00:00.123Z');

    await cloud.pushMeta('u1', { ...meta, recoveryVersion: 3 }, { updateTime: meta.updateTime });
    const patch = mock.calls.find((c) => c.method === 'PATCH');
    assert.ok(patch.url.includes('currentDocument.updateTime=2026-12-20T10%3A00%3A00.123Z'), patch.url);
  } finally {
    mock.restore();
  }
});

test('CloudSync._syncMeta retries once when recovery key meta write hits compare-and-set conflict', async () => {
  const store = new MemoryStorage();
  await store.set({
    [STORAGE_KEYS.VAULT_SALT]: 'SALT',
    [STORAGE_KEYS.KDF_PARAMS]: { t: 3 },
    [STORAGE_KEYS.WRAPPED_BY_RECOVERY]: 'AAAA',
    [STORAGE_KEYS.RECOVERY_VERSION]: 3,
  });
  let pulls = 0;
  let pushes = 0;
  const fakeCloud = {
    pullMeta: async () => {
      pulls++;
      if (pulls === 1) return { salt: 'SALT', wrappedRecovery: 'BBBB', recoveryVersion: 2, updateTime: 't1' };
      return { salt: 'SALT', wrappedRecovery: 'CCCC', recoveryVersion: 4, updateTime: 't2' };
    },
    pushMeta: async (_uid, _meta, opts) => {
      pushes++;
      assert.equal(opts?.updateTime, 't1');
      const err = new Error('conflict'); err.code = 'CONFLICT'; throw err;
    },
  };
  const sync = new CloudSync({
    store, cloud: fakeCloud, getUid: async () => 'u1',
    getLastSyncAt: async () => null, setLastSyncAt: async () => {},
  });
  await sync._syncMeta('u1');
  assert.equal(pulls, 2);
  assert.equal(pushes, 1);
  const after = await store.get([STORAGE_KEYS.WRAPPED_BY_RECOVERY, STORAGE_KEYS.RECOVERY_VERSION]);
  assert.equal(after[STORAGE_KEYS.WRAPPED_BY_RECOVERY], 'CCCC');
  assert.equal(after[STORAGE_KEYS.RECOVERY_VERSION], 4);
});

test('CloudSync.rekeyCloud deletes old meta, writes new meta, clears cursor, and pushes all entries', async () => {
  const store = new MemoryStorage();
  const vault = new Vault(store);
  await vault.setup('1234');
  await vault.addEntry({ siteName: 'GitHub', domain: 'github.com', username: 'u', password: 'pw' });
  const oldSalt = (await store.get(STORAGE_KEYS.VAULT_SALT))[STORAGE_KEYS.VAULT_SALT];
  await vault.rekey('1234');

  const events = [];
  let cursor = '2026-12-01T00:00:00.000Z';
  const fakeCloud = {
    pullMeta: async () => ({ salt: oldSalt }),
    pullEntriesDelta: async () => ({ records: [], cursor: null }),
    deleteMeta: async (uid) => { events.push(['deleteMeta', uid]); },
    pushMeta: async (uid, meta, opts) => { events.push(['pushMeta', uid, opts?.mustNotExist === true, !!meta.salt]); },
    pushEntries: async (uid, recs) => { events.push(['pushEntries', uid, recs.length]); return recs.length; },
  };
  const sync = new CloudSync({
    store, cloud: fakeCloud, getUid: async () => 'u1',
    getLastSyncAt: async () => cursor, setLastSyncAt: async (iso) => { cursor = iso; events.push(['cursor', iso]); },
  });
  await sync.rekeyCloud(vault);
  assert.deepEqual(events[0], ['deleteMeta', 'u1']);
  assert.deepEqual(events[1], ['pushMeta', 'u1', true, true]);
  assert.deepEqual(events[2], ['cursor', SYNC_EPOCH]);
  assert.deepEqual(events[3], ['pushEntries', 'u1', 1]);
});

test('CloudSync.deleteAccount deletes the cloud vault first and then the user doc', async () => {
  const events = [];
  const fakeCloud = {
    deleteVault: async (uid) => { events.push(['deleteVault', uid]); },
    deleteUserDoc: async (uid) => { events.push(['deleteUserDoc', uid]); },
  };
  const sync = new CloudSync({
    store: new MemoryStorage(), cloud: fakeCloud, getUid: async () => 'u1',
    getLastSyncAt: async () => null, setLastSyncAt: async () => {},
  });
  await sync.deleteAccount();
  assert.deepEqual(events, [['deleteVault', 'u1'], ['deleteUserDoc', 'u1']]);
});
