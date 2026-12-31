/** Two windows of OKey share one storage. Each has its own copy of the vault in memory. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage } from './helpers.js';
import { Vault } from '../src/core/vault.js';
import { STORAGE_KEYS } from '../src/core/constants.js';

const PIN = '4242';
const login = (siteName, over = {}) => ({ siteName, domain: `${siteName.toLowerCase()}.com`, username: 'me', password: `pw-${siteName}`, entryType: 'password', ...over });

async function twoWindows(...logins) {
  const storage = new MemoryStorage();
  const a = new Vault(storage);
  const { recoveryMnemonic } = await a.setup(PIN);
  await a.addEntries(logins);
  const b = new Vault(storage);
  await b.unlock(PIN);
  return { storage, a, b, words: recoveryMnemonic };
}
const reopen = async (storage, pin = PIN) => { const v = new Vault(storage); await v.unlock(pin); return v; };
const byName = (v, name) => v.getEntries().find((e) => e.siteName === name);

for (const synced of [false, true]) test(`after a rekey in one window the other cannot write the old key back (cloud ${synced ? 'finished' : 'open'})`, async () => {
  const { storage, a, b } = await twoWindows(login('One'), login('Two'));
  const waiting = await b.prepareRecoveryKey(); // its words are on the screen while the rekey runs
  const waitingRekey = await b.prepareRekey(PIN);
  const { recoveryMnemonic } = await a.rekey(PIN);
  if (synced) await storage.remove(STORAGE_KEYS.REKEY_PREVIOUS_KEYS);
  const before = structuredClone(Object.fromEntries(storage.map));

  const changed = /changed in another window/;
  await assert.rejects(b.changeMasterPassword('9999'), changed);
  await assert.rejects(b.prepareRecoveryKey(), changed);
  await assert.rejects(waiting.commit(), changed);
  await assert.rejects(b.prepareRekey(PIN), changed);
  await assert.rejects(waitingRekey.commit(), changed);

  assert.deepEqual(Object.fromEntries(storage.map), before, 'nothing was written');
  const again = await reopen(storage);
  assert.deepEqual([again.getEntries().length, again.takeUndecryptableNotice()], [2, 0]);
  assert.equal(await again.verifyRecoveryWords(recoveryMnemonic), true);
});

test('a change starts from what another window saved, so neither is lost', async () => {
  const { storage, a, b } = await twoWindows(login('Bank'), login('Mail'), login('Shop'), login('Old'));
  const id = (name) => byName(a, name).id;
  const [bank, mail, shop, old] = ['Bank', 'Mail', 'Shop', 'Old'].map(id);
  await a.updateEntry(bank, { password: 'NEW' });
  await b.updateEntry(bank, { isFavorite: true });

  await a.updateEntry(mail, { password: 'NEW' });
  await b.addEntries([], [{ id: mail, updates: { totpSecret: 'JBSWY3DPEHPK3PXP' } }]);

  await a.updateEntry(shop, { notes: 'x' });
  await b.deleteEntry(shop);

  const gone = b.getEntry(old);
  await a.deleteEntry(old);
  await b.undoDelete([gone]);

  const v = await reopen(storage);
  assert.deepEqual([v.getEntry(bank).password, v.getEntry(bank).isFavorite], ['NEW', true]);
  assert.deepEqual(v.getEntry(bank).passwordHistory.map((x) => x.password), ['pw-Bank']);
  assert.deepEqual([v.getEntry(mail).password, v.getEntry(mail).totpSecret], ['NEW', 'JBSWY3DPEHPK3PXP']);
  assert.equal(v.getEntry(shop), null, 'the delete was the last thing the user did');
  assert.equal(v.getEntry(old).password, 'pw-Old');
});

test('a login of another window counts when a name or an account is checked', async () => {
  const { a, b } = await twoWindows();
  await a.addEntry(login('Bank'));
  await assert.rejects(b.addEntry(login('Bank')), /already exists/);
  assert.equal(b.getEntries().length, 1);
});

test('a sync does not replace what another window just changed', async () => {
  const { storage, a, b } = await twoWindows(login('Bank'));
  const { id } = byName(a, 'Bank');
  const cloud = await b.exportRecords(); // the same version that window a makes now, but older
  await a.updateEntry(id, { password: 'NEW' });
  const [rec] = cloud;
  await b.mergeRemoteRecords([{ ...rec, version: rec.version + 1, updatedAt: '2020-01-01T00:00:00.000Z' }]);
  assert.equal((await reopen(storage)).getEntry(id).password, 'NEW');
});

test('a window that is shown again can take in the changes, and says whether there were any', async () => {
  const { storage, a, b } = await twoWindows(login('Bank'));
  const writes = [];
  const set = storage.set.bind(storage);
  assert.equal(await b.refreshFromDisk(), false);
  await a.updateEntry(byName(a, 'Bank').id, { password: 'NEW' });
  storage.set = async (x) => { writes.push(x); return set(x); };
  assert.equal(await b.refreshFromDisk(), true);
  assert.equal(byName(b, 'Bank').password, 'NEW');
  assert.equal(await b.refreshFromDisk(), false);
  assert.equal(writes.length, 0, 'reading changes nothing on the disk');
});
