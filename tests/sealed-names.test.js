/** Website addresses and folder names are encrypted too: on the disk, in the cloud and in a backup. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage, memoryFirestore } from './helpers.js';
import { Vault } from '../src/core/vault.js';
import { CloudStore } from '../src/core/cloud.js';
import { CloudSync } from '../src/core/cloud-sync.js';
import { exportOkeyBackup, importOkeyBackup } from '../src/core/import-export.js';
import { decryptJson, encryptJson } from '../src/core/crypto.js';
import { STORAGE_KEYS } from '../src/core/constants.js';

const PIN = '4242';
const LOGIN = { siteName: 'Bank', domain: 'secret-bank.com', folder: 'Money', username: 'me', password: 'p', entryType: 'password' };
const OPEN = /secret-bank|Money/;

async function device(storage = new MemoryStorage(), db = null) {
  const vault = new Vault(storage);
  let cursor = null;
  const cloud = db && new CloudStore({ projectId: 'x', getToken: async () => 't' });
  if (cloud) cloud._request = db.request;
  const sync = db && new CloudSync({ store: storage, cloud, getUid: async () => 'u1', getLastSyncAt: async () => cursor, setLastSyncAt: async (iso) => { cursor = iso; } });
  return { storage, vault, sync, records: async () => (await storage.get(STORAGE_KEYS.VAULT_DATA))[STORAGE_KEYS.VAULT_DATA] };
}
const cloudText = (db) => JSON.stringify([...db.docs].filter(([p]) => p.includes('/entries/')));
/** A record the way OKey wrote it before: address and folder in the open, the folder not inside. */
async function oldStyle(rec, key, { domain, folder }) {
  const inside = await decryptJson(rec.payload, key);
  delete inside.folder;
  return { ...rec, domain, folder, payload: await encryptJson(inside, key) };
}
async function makeOld(d) {
  const recs = await d.records();
  await d.storage.set({ [STORAGE_KEYS.VAULT_DATA]: await Promise.all(recs.map((r) => oldStyle(r, d.vault._dekKey, LOGIN))) });
}

test('nothing on the disk, in the cloud or in a backup names a website or a folder', async () => {
  const db = memoryFirestore();
  const d = await device(undefined, db);
  const { recoveryMnemonic } = await d.vault.setup(PIN);
  await d.vault.addEntry(LOGIN);
  await d.sync.sync(d.vault);
  assert.doesNotMatch(JSON.stringify([...d.storage.map]), OPEN);
  assert.equal(db.docs.size > 1, true);
  assert.doesNotMatch(cloudText(db), OPEN);
  const s = Object.fromEntries(d.storage.map);
  const backup = exportOkeyBackup({ salt: s[STORAGE_KEYS.VAULT_SALT], kdfParams: s[STORAGE_KEYS.KDF_PARAMS], wrappedRecovery: s[STORAGE_KEYS.WRAPPED_BY_RECOVERY], recoveryVersion: 1, records: await d.vault.exportRecords() });
  assert.doesNotMatch(backup, OPEN);

  // Another device still gets both, from the cloud and from the backup.
  const b = await device(undefined, db);
  await b.sync.restoreFromCloud(b.vault, recoveryMnemonic, PIN);
  const c = await device();
  const file = importOkeyBackup(backup);
  await c.vault.restoreWithRecovery(recoveryMnemonic, PIN, file, file.records);
  for (const { vault } of [b, c]) assert.deepEqual(vault.getEntries().map((e) => [e.domain, e.folder]), [['secret-bank.com', 'Money']]);
});

test('a vault saved by the version before is encrypted at the next unlock, and the cloud copy with the next sync', async () => {
  const db = memoryFirestore();
  const d = await device(undefined, db);
  await d.vault.setup(PIN);
  const { id } = await d.vault.addEntry(LOGIN);
  await d.sync.sync(d.vault);
  await makeOld(d);
  const before = d.vault.getEntry(id);
  d.vault.lock();
  await d.vault.unlock(PIN);
  assert.doesNotMatch(JSON.stringify(await d.records()), OPEN);
  const e = d.vault.getEntry(id);
  assert.deepEqual([e.domain, e.folder, e.password], ['secret-bank.com', 'Money', 'p']);
  assert.equal(e.version, before.version + 1, 'newer, so the sync sends it');
  assert.equal(e.updatedAt, before.updatedAt, 'but the user changed nothing');
  await d.sync.sync(d.vault);
  assert.doesNotMatch(cloudText(db), OPEN);
  d.vault.lock();
  await d.vault.unlock(PIN);
  assert.equal(d.vault.getEntry(id).version, e.version, 'only once');
});

test('an old copy in the cloud is encrypted by the first new device that syncs, and it settles', async () => {
  const db = memoryFirestore();
  const a = await device(undefined, db);
  const { recoveryMnemonic } = await a.vault.setup(PIN);
  await a.vault.addEntry(LOGIN);
  await a.sync.sync(a.vault);
  const b = await device(undefined, db);
  await b.sync.restoreFromCloud(b.vault, recoveryMnemonic, PIN);
  // A device with the old version changes the login.
  const [rec] = await a.records();
  const old = await oldStyle({ ...rec, version: rec.version + 5, updatedAt: '2031-01-01T00:00:00.000Z' }, a.vault._dekKey, LOGIN);
  await new CloudStoreLike(db).pushOld(old);
  await b.sync.sync(b.vault);
  assert.doesNotMatch(cloudText(db), OPEN);
  assert.deepEqual(b.vault.getEntries().map((e) => [e.domain, e.folder]), [['secret-bank.com', 'Money']]);
  await a.sync.sync(a.vault); await b.sync.sync(b.vault);
  const writes = db.commitLog.length;
  await a.sync.sync(a.vault); await b.sync.sync(b.vault);
  assert.equal(db.commitLog.length, writes, 'the two devices do not keep sending it to each other');
});

test('the upgrade never beats a real change that another device made and has not sent yet', async () => {
  const db = memoryFirestore();
  const a = await device(undefined, db);
  const { recoveryMnemonic } = await a.vault.setup(PIN);
  const { id } = await a.vault.addEntry(LOGIN);
  await a.sync.sync(a.vault);
  const b = await device(undefined, db);
  await b.sync.restoreFromCloud(b.vault, recoveryMnemonic, PIN);
  await new Promise((r) => setTimeout(r, 5));
  await b.vault.updateEntry(id, { password: 'changed offline on b' });
  await makeOld(a);
  a.vault.lock();
  await a.vault.unlock(PIN); // the upgrade gives it the same version number as the change on b
  await a.sync.sync(a.vault);
  await b.sync.sync(b.vault);
  await a.sync.sync(a.vault);
  assert.deepEqual([a.vault.getEntry(id).password, b.vault.getEntry(id).password], ['changed offline on b', 'changed offline on b']);
});

test('a restore from an old backup encrypts the names at once', async () => {
  const a = await device();
  const { recoveryMnemonic } = await a.vault.setup(PIN);
  await a.vault.addEntry(LOGIN);
  await makeOld(a);
  const s = Object.fromEntries(a.storage.map);
  const b = await device();
  await b.vault.restoreWithRecovery(recoveryMnemonic, PIN, { salt: s[STORAGE_KEYS.VAULT_SALT], wrappedRecovery: s[STORAGE_KEYS.WRAPPED_BY_RECOVERY] }, s[STORAGE_KEYS.VAULT_DATA]);
  assert.doesNotMatch(JSON.stringify([...b.storage.map]), OPEN);
  assert.deepEqual(b.vault.getEntries().map((e) => [e.domain, e.folder]), [['secret-bank.com', 'Money']]);
});

/** Writes a record like the version before did. */
class CloudStoreLike {
  constructor(db) { this.db = db; }
  async pushOld(rec) {
    const str = (v) => ({ stringValue: v });
    const fields = { id: str(rec.id), domain: str(rec.domain), folder: str(rec.folder), entryType: str(rec.entryType), version: { integerValue: String(rec.version) }, isDeleted: { booleanValue: false },
      updatedAt: str(rec.updatedAt), updatedBy: str('old-device'), displayOrder: { integerValue: '0' }, isPinned: { booleanValue: false }, payload: str(rec.payload) };
    await this.db.request(':commit', { body: JSON.stringify({ writes: [{ update: { name: `projects/x/databases/(default)/documents/users/u1/entries/${rec.id}`, fields }, updateTransforms: [{ fieldPath: 'syncedAt' }] }] }) });
  }
}

test('a full disk does not lock the user out when an old vault is converted', async () => {
  const d = await device();
  await d.vault.setup(PIN);
  const { id } = await d.vault.addEntry(LOGIN);
  await makeOld(d);
  d.vault.lock();
  const set = d.storage.set.bind(d.storage);
  d.storage.set = async (items) => {
    if (STORAGE_KEYS.VAULT_DATA in items) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    return set(items);
  };
  await d.vault.unlock(PIN);
  assert.equal(d.vault.getEntry(id).password, 'p');
  d.vault.lock();
  d.storage.set = set;
  await d.vault.unlock(PIN);
  assert.doesNotMatch(JSON.stringify(await d.records()), OPEN, 'the next unlock tries again');
});

for (const converted of [false, true]) test(`a change of another device survives a rekey (${converted ? 'converted' : 'new'} vault)`, async () => {
  const db = memoryFirestore();
  const a = await device(undefined, db);
  const { recoveryMnemonic } = await a.vault.setup(PIN);
  const { id } = await a.vault.addEntry(LOGIN);
  await a.sync.sync(a.vault);
  const b = await device(undefined, db);
  await b.sync.restoreFromCloud(b.vault, recoveryMnemonic, PIN);
  await new Promise((r) => setTimeout(r, 5)); // a later date
  await b.vault.updateEntry(id, { password: 'NEW-from-B' });
  await b.sync.sync(b.vault);
  if (converted) await makeOld(a);
  a.vault.lock();
  await a.vault.unlock(PIN); // offline
  await a.vault.rekey(PIN);
  await a.sync.sync(a.vault);
  assert.equal(a.vault.getEntry(id).password, 'NEW-from-B');
});
