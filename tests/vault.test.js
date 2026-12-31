import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vault } from '../src/core/vault.js';
import { MemoryStorage } from './helpers.js';
import { STORAGE_KEYS } from '../src/core/constants.js';

const PIN = '4242';

async function freshVault() {
  const v = new Vault(new MemoryStorage());
  await v.setup(PIN);
  return v;
}

test('setup → lock → unlock round trip', async () => {
  const v = await freshVault();
  const entry = await v.addEntry({ siteName: 'GitHub', domain: 'github.com', username: 'a@b.c', password: 'hunter22' });
  assert.equal(v.isUnlocked(), true);
  v.lock();
  assert.equal(v.isUnlocked(), false);
  assert.equal(v.getEntries().length, 0);

  const v2 = new Vault(v.storage);
  await v2.unlock(PIN);
  assert.equal(v2.getEntry(entry.id).username, 'a@b.c');
});

test('wrong PIN throws DecryptionError and counts attempts', async () => {
  const v = await freshVault();
  v.lock();
  const v2 = new Vault(v.storage);
  for (let i = 0; i < 3; i++) {
    await assert.rejects(() => v2.unlock('0000'), /Incorrect master PIN/);
  }
  // success resets the counter
  await v2.unlock(PIN);
});

test('payloads at rest are ciphertext (no plaintext secrets in storage)', async () => {
  const v = await freshVault();
  await v.addEntry({ siteName: 'Bank', domain: 'bank.com', username: 'me', password: 'SUPERSECRET' });
  v.lock();
  const raw = JSON.stringify([...v.storage.map.entries()]);
  assert.equal(raw.includes('SUPERSECRET'), false);
  assert.equal(raw.includes('bank.com'), false, 'the website is a secret too');
});

test('recovery key unwraps the same vault', async () => {
  const storage = new MemoryStorage();
  const v = new Vault(storage);
  const { recoveryMnemonic } = await v.setup(PIN);
  await v.addEntry({ siteName: 'X', domain: 'x.com', password: 'p' });
  v.lock();

  const v2 = new Vault(storage);
  await v2.recoverWithMnemonic(recoveryMnemonic);
  assert.ok(v2.getEntries().length === 1);

  // old PIN no longer valid after re-wrap to a new one
  await v2.changeMasterPassword('9999');
  v2.lock();
  const v3 = new Vault(storage);
  await assert.rejects(() => v3.unlock(PIN), /Incorrect/);
  await v3.unlock('9999');
});

test('sync engine: two vaults converge through cloud records', async () => {
  // Device A creates + pushes; device B restores with the recovery words and merges.
  const storageA = new MemoryStorage();
  const a = new Vault(storageA);
  const { recoveryMnemonic } = await a.setup(PIN);
  await a.addEntry({ siteName: 'Shared', domain: 'shared.com', username: 'u', password: 'pw' });
  const records = await a.exportRecords();
  // Only what the cloud meta may hold: no PIN wrap.
  const storedA = await storageA.get(['okey_salt', 'okey_kdf_params', 'okey_wrapped_recovery']);
  const meta = { salt: storedA.okey_salt, kdfParams: storedA.okey_kdf_params, wrappedRecovery: storedA.okey_wrapped_recovery };

  const storageB = new MemoryStorage();
  const b = new Vault(storageB);
  await b.restoreWithRecovery(recoveryMnemonic, '9999', meta, records);
  assert.equal(b.getEntries()[0].siteName, 'Shared');

  // B edits → record merge back into A wins by version
  const [entry] = b.getEntries();
  await b.updateEntry(entry.id, { username: 'new@mail' });
  const updatedRecords = await b.exportRecords();
  await a.mergeRemoteRecords(updatedRecords.filter((r) => r.id === entry.id));
  assert.equal(a.getEntry(entry.id).username, 'new@mail');
});

// ---- records we cannot decrypt (F9) ----

/** Vault with entries X and Y, where Y's ciphertext is then damaged on disk. */
async function vaultWithDamagedRecord() {
  const storage = new MemoryStorage();
  const v = new Vault(storage);
  await v.setup(PIN);
  await v.addEntry({ siteName: 'X', domain: 'x.com', username: 'u', password: 'p' });
  const y = await v.addEntry({ siteName: 'Y', domain: 'y.com', username: 'u', password: 'p' });
  v.lock();
  const { [STORAGE_KEYS.VAULT_DATA]: records } = await storage.get(STORAGE_KEYS.VAULT_DATA);
  const good = structuredClone(records.find((r) => r.id === y.id));
  const damaged = records.map((r) => (r.id === y.id ? { ...r, payload: 'AAAA' + r.payload.slice(4) } : r));
  await storage.set({ [STORAGE_KEYS.VAULT_DATA]: damaged });
  const reopened = new Vault(storage);
  await reopened.unlock(PIN);
  return { storage, reopened, good, damagedPayload: damaged.find((r) => r.id === y.id).payload };
}

test('a record that cannot be decrypted survives later saves', async () => {
  const { storage, reopened, damagedPayload } = await vaultWithDamagedRecord();
  assert.equal(reopened.getEntries().length, 1);
  await reopened.addEntry({ siteName: 'Z', domain: 'z.com', username: 'u', password: 'p' }); // saves
  const { [STORAGE_KEYS.VAULT_DATA]: records } = await storage.get(STORAGE_KEYS.VAULT_DATA);
  assert.equal(records.length, 3);
  assert.ok(records.some((r) => r.payload === damagedPayload));
});

test('a good copy replaces the kept record without duplicating it', async () => {
  const { storage, reopened, good } = await vaultWithDamagedRecord();
  await reopened.mergeRemoteRecords([good]);
  assert.equal(reopened.getEntries().length, 2);
  const { [STORAGE_KEYS.VAULT_DATA]: records } = await storage.get(STORAGE_KEYS.VAULT_DATA);
  assert.equal(records.filter((r) => r.id === good.id).length, 1);
  const again = new Vault(storage);
  await again.unlock(PIN);
  assert.equal(again.getEntry(good.id).siteName, 'Y');
  assert.equal(again.takeUndecryptableNotice(), 0);
});

test('the user is told about unreadable records once per unlock', async () => {
  const { reopened } = await vaultWithDamagedRecord();
  assert.equal(reopened.takeUndecryptableNotice(), 1);
  assert.equal(reopened.takeUndecryptableNotice(), 0);
});

test('recovering with the 24 words clears the failed-unlock counter', async () => {
  const storage = new MemoryStorage();
  const v = new Vault(storage);
  const { recoveryMnemonic } = await v.setup(PIN);
  v.lock();
  await storage.set({ [STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS]: 29 });

  const again = new Vault(storage);
  await again.recoverWithMnemonic(recoveryMnemonic);
  assert.equal(storage.map.has(STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS), false);
});

test('a wrong recovery key leaves the counter alone', async () => {
  const storage = new MemoryStorage();
  const v = new Vault(storage);
  await v.setup(PIN);
  v.lock();
  await storage.set({ [STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS]: 29 });
  const { generateRecoveryMnemonic } = await import('../src/core/recovery.js');
  await assert.rejects(new Vault(storage).recoverWithMnemonic(generateRecoveryMnemonic()), (e) => e.code === 'DECRYPTION_FAILED');
  assert.equal(storage.map.get(STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS), 29);
});

// ---- failed-unlock counter (F30) ----

const FAILS = STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS;
async function lockedVault() {
  const storage = new MemoryStorage();
  const v = new Vault(storage);
  await v.setup(PIN);
  v.lock();
  return storage;
}
const wrong = (storage) => new Vault(storage).unlock('0000');

test('each wrong PIN adds one to a real number', async () => {
  const storage = await lockedVault();
  await assert.rejects(wrong(storage), /Incorrect/);
  assert.strictEqual(storage.map.get(FAILS), 1);
  await assert.rejects(wrong(storage), /Incorrect/);
  assert.strictEqual(storage.map.get(FAILS), 2);
});

test('a right PIN after a few wrong ones resets the count', async () => {
  const storage = await lockedVault();
  await assert.rejects(wrong(storage), /Incorrect/);
  await assert.rejects(wrong(storage), /Incorrect/);
  await new Vault(storage).unlock(PIN);
  assert.equal(storage.map.has(FAILS), false);
});

test('the 30th wrong PIN wipes the vault', async () => {
  const storage = await lockedVault();
  await storage.set({ [FAILS]: 29 });
  await assert.rejects(wrong(storage), /wiped/);
  assert.equal(storage.map.has(STORAGE_KEYS.SETUP_COMPLETE), false);
  assert.equal(storage.map.has(STORAGE_KEYS.VAULT_DATA), false);
});

test('from the 25th wrong PIN on, the message says how many tries are left', async () => {
  const storage = await lockedVault();
  await storage.set({ [FAILS]: 24 });
  await assert.rejects(wrong(storage), /5 attempts remaining/);
});

test('a vault already at the limit refuses even the right PIN', async () => {
  const storage = await lockedVault();
  await storage.set({ [FAILS]: 30 });
  await assert.rejects(new Vault(storage).unlock(PIN), /Too many incorrect attempts/);
});

// ---- same version on two devices (F81) ----

async function twoDevicesSameEntry() {
  const storageA = new MemoryStorage();
  const a = new Vault(storageA);
  const { recoveryMnemonic } = await a.setup(PIN);
  const entry = await a.addEntry({ siteName: 'Shared', domain: 'shared.com', username: 'u', password: 'v1' });
  const records = await a.exportRecords();
  const s = await storageA.get(['okey_salt', 'okey_kdf_params', 'okey_wrapped_recovery']);
  const meta = { salt: s.okey_salt, kdfParams: s.okey_kdf_params, wrappedRecovery: s.okey_wrapped_recovery };
  const storageB = new MemoryStorage();
  const b = new Vault(storageB);
  await b.restoreWithRecovery(recoveryMnemonic, '9999', meta, records);
  return { storageA, a, b, id: entry.id };
}

test('two devices edit the same entry to the same version: the loser keeps the winner after unlock', async () => {
  const { storageA, a, b, id } = await twoDevicesSameEntry();
  await a.updateEntry(id, { username: 'A-edit' });
  await new Promise((r) => setTimeout(r, 5)); // B edits later, so B wins
  await b.updateEntry(id, { username: 'B-edit' });
  assert.equal(a.getEntry(id).version, b.getEntry(id).version);
  await a.mergeRemoteRecords((await b.exportRecords()).filter((r) => r.id === id));
  assert.equal(a.getEntry(id).username, 'B-edit');
  a.lock();
  const again = new Vault(storageA);
  await again.unlock(PIN);
  assert.equal(again.getEntry(id).username, 'B-edit', 'still the winner after a re-unlock');
});

test('a save made while a remote record is being decrypted is kept', async () => {
  const { a, b, id } = await twoDevicesSameEntry();
  await new Promise((r) => setTimeout(r, 5));
  await b.updateEntry(id, { username: 'B-edit' });
  const remote = (await b.exportRecords()).filter((r) => r.id === id);
  const real = a._recordToEntry.bind(a);
  a._recordToEntry = async (rec) => {
    const out = await real(rec);
    await a.updateEntry(id, { username: 'A-fresh' }); // the user saves during the slow merge
    return out;
  };
  await a.mergeRemoteRecords(remote);
  assert.equal(a.getEntry(id).username, 'A-fresh');
});

// ---- domain and id are part of the encrypted payload (F82) ----

test('a cloud record with a changed domain still opens with the original domain', async () => {
  const storage = new MemoryStorage();
  const v = new Vault(storage);
  await v.setup(PIN);
  await v.addEntry({ siteName: 'Bank', domain: 'bank.com', username: 'u', password: 'REAL-BANK-PW' });
  v.lock();
  const { [STORAGE_KEYS.VAULT_DATA]: records } = await storage.get(STORAGE_KEYS.VAULT_DATA);
  await storage.set({ [STORAGE_KEYS.VAULT_DATA]: records.map((r) => ({ ...r, domain: 'evil.com', version: r.version + 5 })) });
  const again = new Vault(storage);
  await again.unlock(PIN);
  assert.equal(again.getEntries()[0].domain, 'bank.com');
});

test('two entries with swapped payloads do not open', async () => {
  const storage = new MemoryStorage();
  const v = new Vault(storage);
  await v.setup(PIN);
  await v.addEntry({ siteName: 'Bank', domain: 'bank.com', username: 'u', password: 'p1' });
  await v.addEntry({ siteName: 'Blog', domain: 'blog.com', username: 'u', password: 'p2' });
  v.lock();
  const { [STORAGE_KEYS.VAULT_DATA]: [r1, r2] } = await storage.get(STORAGE_KEYS.VAULT_DATA);
  await storage.set({ [STORAGE_KEYS.VAULT_DATA]: [{ ...r1, payload: r2.payload }, { ...r2, payload: r1.payload }] });
  const again = new Vault(storage);
  await again.unlock(PIN);
  assert.equal(again.getEntries().length, 0, 'neither swapped record is trusted');
});

test('an entry saved before this change (no domain in the payload) still opens and is re-sealed on the next save', async () => {
  const storage = new MemoryStorage();
  const v = new Vault(storage);
  await v.setup(PIN);
  const e = await v.addEntry({ siteName: 'Old', domain: 'old.com', username: 'u', password: 'p' });
  // Rebuild the record the way the older version wrote it: payload without id and domain.
  const { encryptJson, decryptJson } = await import('../src/core/crypto.js');
  const { [STORAGE_KEYS.VAULT_DATA]: [rec] } = await storage.get(STORAGE_KEYS.VAULT_DATA);
  const dekKey = v._dekKey;
  const plain = await decryptJson(rec.payload, dekKey);
  delete plain.id; delete plain.domain;
  v.lock();
  await storage.set({ [STORAGE_KEYS.VAULT_DATA]: [{ ...rec, domain: 'old.com', folder: '', payload: await encryptJson(plain, dekKey) }] });
  const again = new Vault(storage);
  await again.unlock(PIN);
  assert.equal(again.getEntry(e.id).domain, 'old.com');
  await again.updateEntry(e.id, { notes: 'x' });
  const { [STORAGE_KEYS.VAULT_DATA]: [after] } = await storage.get(STORAGE_KEYS.VAULT_DATA);
  assert.equal((await decryptJson(after.payload, dekKey)).domain, 'old.com', 'now sealed inside');
});

test('restore from the cloud ignores weak key settings and uses this device\'s own', async () => {
  const storageA = new MemoryStorage();
  const a = new Vault(storageA);
  const { recoveryMnemonic } = await a.setup(PIN);
  const s = await storageA.get(['okey_salt', 'okey_wrapped_recovery']);
  const b = new Vault(new MemoryStorage());
  await b.restoreWithRecovery(recoveryMnemonic, '9999', { salt: s.okey_salt, wrappedRecovery: s.okey_wrapped_recovery, kdfParams: { type: 'pbkdf2', iterations: 1 } }, []);
  const saved = await b.storage.get('okey_kdf_params');
  assert.notEqual(saved.okey_kdf_params.iterations, 1);
});

test('a login too big to sync is refused with the field named, and nothing is saved', async () => {
  const v = new Vault(new MemoryStorage());
  await v.setup(PIN);
  await assert.rejects(
    () => v.addEntry({
      siteName: 'Big', domain: 'big.com', username: 'u', password: 'p'.repeat(10_000), notes: 'n'.repeat(20_000),
      customFields: Array.from({ length: 8 }, (_, i) => ({ label: `f${i}`, value: 'x'.repeat(10_000) })),
    }),
    (e) => e.name === 'ValidationError' && /too big/i.test(e.message) && /custom fields/i.test(e.message),
  );
  assert.equal(v.getEntries().length, 0);
});

// ---- deleted entries and a wipe (F86) ----

test('a deleted login keeps no username, password, notes or codes, in memory or on disk', async () => {
  const storage = new MemoryStorage();
  const v = new Vault(storage);
  await v.setup(PIN);
  const a = await v.addEntry({ siteName: 'A', domain: 'a.com', username: 'alice', password: 'SECRET-A', notes: 'note-a', totpSecret: 'JBSWY3DPEHPK3PXP' });
  const b = await v.addEntry({ siteName: 'B', domain: 'b.com', username: 'bob', password: 'SECRET-B' });
  await v.deleteEntry(a.id);
  await v.deleteEntries([b.id]);
  for (const id of [a.id, b.id]) {
    const e = v._entries.find((x) => x.id === id);
    assert.equal(e.isDeleted, true);
    for (const k of ['username', 'password', 'notes', 'totpSecret']) assert.equal(e[k], '', `${k} blanked`);
    assert.deepEqual(e.customFields, []);
  }
  // The sealed copy that goes to the cloud and to backups is the blank one.
  const { decryptJson } = await import('../src/core/crypto.js');
  for (const r of await v.exportRecords()) {
    const p = await decryptJson(r.payload, v._dekKey);
    assert.equal(p.password, '');
    assert.equal(p.notes, '');
  }
});

test('a new vault and a wipe forget the sync cursor and ledger of the old one', async () => {
  const storage = new MemoryStorage();
  await storage.set({
    okey_sync_state_keys: ['okey_sync_cursor_u1', 'okey_pushed_u1'],
    okey_sync_cursor_u1: '2026-01-01T00:00:00Z',
    okey_pushed_u1: { x: '1:t' },
  });
  const v = new Vault(storage);
  await v.setup(PIN);
  const left = await storage.get(['okey_sync_cursor_u1', 'okey_pushed_u1', 'okey_sync_state_keys']);
  assert.deepEqual(left, {});
});

test('addEntries saves a whole import once, and reports the rows it refused', async () => {
  const storage = new MemoryStorage();
  const v = new Vault(storage);
  await v.setup(PIN);
  let writes = 0;
  const realSet = storage.set.bind(storage);
  storage.set = async (items) => { if ('okey_vault' in items) writes++; return realSet(items); };
  const { added, failed } = await v.addEntries([
    { siteName: 'A', domain: 'a.com', username: 'u', password: 'p' },
    { siteName: '', domain: '', username: '', password: '' }, // refused
    { siteName: 'C', domain: 'c.com', username: 'u', password: 'p' },
  ]);
  assert.equal(added, 2);
  assert.equal(failed.length, 1);
  assert.equal(failed[0].index, 1);
  assert.equal(v.getEntries().length, 2);
  assert.equal(writes, 1, 'one save for the whole import');
});

// ---- two vault objects on one storage (F94) ----

test('a sync that holds an older list does not erase a login saved by another vault object meanwhile', async () => {
  const storage = new MemoryStorage();
  const first = new Vault(storage);
  await first.setup(PIN);
  await first.addEntry({ siteName: 'Old', domain: 'old.com', username: 'u', password: 'p' });
  // The service worker opens a new vault object per job: one for the sync, one for the save.
  const sync = new Vault(storage); await sync.unlock(PIN);
  const saver = new Vault(storage); await saver.unlock(PIN);
  await saver.addEntry({ siteName: 'New', domain: 'new.com', username: 'u', password: 'p' });
  await sync.exportRecords(); // the sync writes its (older) list
  const check = new Vault(storage); await check.unlock(PIN);
  assert.deepEqual(check.getEntries().map((e) => e.siteName).sort(), ['New', 'Old']);
});

test('two saves started together both land', async () => {
  const storage = new MemoryStorage();
  const v = new Vault(storage);
  await v.setup(PIN);
  const a = new Vault(storage); await a.unlock(PIN);
  const b = new Vault(storage); await b.unlock(PIN);
  await Promise.all([
    a.addEntry({ siteName: 'A', domain: 'a.com', username: 'u', password: 'p' }),
    b.addEntry({ siteName: 'B', domain: 'b.com', username: 'u', password: 'p' }),
  ]);
  const check = new Vault(storage); await check.unlock(PIN);
  assert.deepEqual(check.getEntries().map((e) => e.siteName).sort(), ['A', 'B']);
});

test('older entries are re-sealed once at unlock, with a new version so sync pushes them (F82)', async () => {
  const storage = new MemoryStorage();
  const v = new Vault(storage);
  await v.setup(PIN);
  const e = await v.addEntry({ siteName: 'Old', domain: 'old.com', username: 'u', password: 'p' });
  const { encryptJson, decryptJson } = await import('../src/core/crypto.js');
  const { [STORAGE_KEYS.VAULT_DATA]: [rec] } = await storage.get(STORAGE_KEYS.VAULT_DATA);
  const plain = await decryptJson(rec.payload, v._dekKey);
  delete plain.id; delete plain.domain;
  v.lock();
  await storage.set({ [STORAGE_KEYS.VAULT_DATA]: [{ ...rec, domain: 'old.com', folder: '', payload: await encryptJson(plain, v._dekKey ?? (await (async () => { const t = new Vault(storage); await t.unlock(PIN); return t._dekKey; })())) }] });
  const again = new Vault(storage);
  await again.unlock(PIN);
  const { [STORAGE_KEYS.VAULT_DATA]: [after] } = await storage.get(STORAGE_KEYS.VAULT_DATA);
  assert.equal((await decryptJson(after.payload, again._dekKey)).domain, 'old.com', 'sealed at unlock, with no edit');
  assert.equal(after.version, rec.version + 1, 'new version, so the next sync uploads it');
  const third = new Vault(storage);
  await third.unlock(PIN);
  const { [STORAGE_KEYS.VAULT_DATA]: [later] } = await storage.get(STORAGE_KEYS.VAULT_DATA);
  assert.equal(later.version, after.version, 'only once');
  assert.equal(third.getEntry(e.id).domain, 'old.com');
});
