import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vault } from '../src/core/vault.js';
import { CloudStore } from '../src/core/cloud.js';
import { CloudSync } from '../src/core/cloud-sync.js';
import { STORAGE_KEYS } from '../src/core/constants.js';
import { MemoryStorage, memoryFirestore } from './helpers.js';

const login = (siteName, over = {}) => ({ siteName, domain: `${siteName.toLowerCase()}.com`, username: 'me', password: `pw-${siteName}`, ...over });
const names = (vault) => vault.getEntries().map((e) => e.siteName).sort();

/** Devices that share one account on one in-memory cloud. `net.down` cuts the cloud off for everyone. */
function account() {
  const fs = memoryFirestore();
  const net = { down: false };
  const device = () => {
    const store = new MemoryStorage();
    let cursor = null;
    const cloud = new CloudStore({ projectId: 'demo', getToken: async () => 't' });
    cloud._request = (...a) => {
      if (net.down) throw Object.assign(new Error('Network error: offline'), { code: 'NETWORK' });
      return fs.request(...a);
    };
    const newSync = () => new CloudSync({
      store, cloud, getUid: async () => 'u1', getLastSyncAt: async () => cursor, setLastSyncAt: async (v) => { cursor = v; },
    });
    return { store, vault: new Vault(store), sync: newSync(), newSync };
  };
  return { fs, net, device };
}

/** Device A with one synced login, and device B restored from the same account. */
async function twoDevices() {
  const acc = account();
  const a = acc.device();
  const b = acc.device();
  const { recoveryMnemonic } = await a.vault.setup('1234');
  await a.vault.addEntry(login('One'));
  await a.sync.sync(a.vault);
  await b.sync.restoreFromCloud(b.vault, recoveryMnemonic, '5678');
  return { ...acc, a, b, words: recoveryMnemonic };
}

async function rekey(d) {
  const p = await d.vault.prepareRekey('1234');
  await p.commit();
  return p.recoveryMnemonic;
}

async function restoreNew(acc, words) {
  const c = acc.device();
  await c.sync.restoreFromCloud(c.vault, words, '9999');
  return c;
}

test('a login another device saved just before the rekey is kept and opens with the new words', async () => {
  const t = await twoDevices();
  await t.b.vault.addEntry(login('AddedOnB'));
  await t.b.sync.sync(t.b.vault);

  const words = await rekey(t.a);
  await t.a.sync.rekeyCloud(t.a.vault);

  assert.deepEqual(names(t.a.vault), ['AddedOnB', 'One']);
  const c = await restoreNew(t, words);
  assert.deepEqual(names(c.vault), ['AddedOnB', 'One']);
  assert.equal(c.vault.takeUndecryptableNotice(), 0);
});

test('a password another device changed just before the rekey is not replaced by the old one', async () => {
  const t = await twoDevices();
  const one = t.b.vault.getEntries()[0];
  await t.b.vault.updateEntry(one.id, { password: 'changed-on-b' });
  await t.b.sync.sync(t.b.vault);

  const words = await rekey(t.a);
  await t.a.sync.rekeyCloud(t.a.vault);

  const c = await restoreNew(t, words);
  assert.equal(c.vault.getEntry(one.id).password, 'changed-on-b');
});

test('a rekey made offline finishes on the next sync and keeps what the other device saved meanwhile', async () => {
  const t = await twoDevices();
  t.net.down = true;
  const words = await rekey(t.a);
  await assert.rejects(() => t.a.sync.rekeyCloud(t.a.vault), /offline/);
  t.net.down = false;
  await t.b.vault.addEntry(login('Meanwhile'));
  await t.b.sync.sync(t.b.vault);

  // A new CloudSync object, as after closing and opening the app.
  await t.a.newSync().sync(t.a.vault);

  assert.deepEqual(names((await restoreNew(t, words)).vault), ['Meanwhile', 'One']);
});

test('two rekeys before the cloud is reached still finish and lose nothing', async () => {
  const t = await twoDevices();
  await t.b.vault.addEntry(login('AddedOnB'));
  await t.b.sync.sync(t.b.vault);
  await rekey(t.a);
  const words = await rekey(t.a);
  await t.a.sync.sync(t.a.vault);
  assert.deepEqual(names((await restoreNew(t, words)).vault), ['AddedOnB', 'One']);
});

test('a rekey never replaces a different vault that lives in the signed-in account', async () => {
  const acc = account();
  const owner = acc.device();
  const { recoveryMnemonic } = await owner.vault.setup('1234');
  await owner.vault.addEntry(login('Theirs'));
  await owner.sync.sync(owner.vault);

  const other = acc.device();
  await other.vault.setup('1234');
  await other.vault.addEntry(login('Mine'));
  await rekey(other);
  await assert.rejects(() => other.sync.rekeyCloud(other.vault), (e) => e.code === 'VAULT_EXISTS');

  assert.deepEqual(names((await restoreNew(acc, recoveryMnemonic)).vault), ['Theirs']);
});

test('an app that is still open on the old key stops syncing after a rekey, instead of uploading unreadable logins', async () => {
  const t = await twoDevices();
  await t.b.sync.sync(t.b.vault);
  const words = await rekey(t.a);
  await t.a.sync.rekeyCloud(t.a.vault);

  await t.b.vault.addEntry(login('TooLate'));
  await assert.rejects(() => t.b.sync.sync(t.b.vault), (e) => e.code === 'VAULT_EXISTS');
  assert.equal((await restoreNew(t, words)).vault.takeUndecryptableNotice(), 0);
});

test('a save that fails during the rekey leaves the old PIN, the old words and every login working', async () => {
  const store = new MemoryStorage();
  const vault = new Vault(store);
  const { recoveryMnemonic: oldWords } = await vault.setup('1234');
  await vault.addEntry(login('One'));
  const p = await vault.prepareRekey('1234');
  const realSet = store.set.bind(store);
  store.set = async (items) => { if (STORAGE_KEYS.VAULT_DATA in items) throw new Error('disk full'); return realSet(items); };
  await assert.rejects(() => p.commit(), /disk full/);
  store.set = realSet;

  // The open vault still saves readable data, and a fresh start opens it.
  await vault.addEntry(login('Two'));
  const again = new Vault(store);
  await again.unlock('1234');
  assert.deepEqual(names(again), ['One', 'Two']);
  assert.equal(await again.verifyRecoveryWords(oldWords), true);
});

test('the new keys and the re-encrypted logins are written in one storage write', async () => {
  const store = new MemoryStorage();
  const vault = new Vault(store);
  await vault.setup('1234');
  await vault.addEntry(login('One'));
  const p = await vault.prepareRekey('1234');
  const writes = [];
  const realSet = store.set.bind(store);
  store.set = async (items) => { writes.push(Object.keys(items)); return realSet(items); };
  await p.commit();
  const keyWrite = writes.find((w) => w.includes(STORAGE_KEYS.WRAPPED_BY_MASTER));
  assert.ok(keyWrite.includes(STORAGE_KEYS.VAULT_DATA), 'closing the popup between two writes would lock the vault');
});

test('a login the service worker saved while the popup was open survives a rekey in the popup', async () => {
  const store = new MemoryStorage();
  const popup = new Vault(store);
  await popup.setup('1234');
  await popup.addEntry(login('One'));
  const worker = new Vault(store);
  const dek = popup.exportDek();
  await worker.unlockWithDek(dek);
  await worker.addEntry(login('FromPicker'));

  await rekey({ vault: popup });
  const again = new Vault(store);
  await again.unlock('1234');
  assert.deepEqual(names(again), ['FromPicker', 'One']);
});

test('the old keys stay on the device only until the cloud holds the new ones', async () => {
  const t = await twoDevices();
  const has = async () => STORAGE_KEYS.REKEY_PREVIOUS_KEYS in await t.a.store.get(STORAGE_KEYS.REKEY_PREVIOUS_KEYS);
  await rekey(t.a);
  assert.equal(await has(), true);
  await t.a.sync.sync(t.a.vault);
  assert.equal(await has(), false);
});

// ---- two windows, locks and stale keys ----

test('a second window that still has the old key refuses to save, instead of writing a login nobody can open', async () => {
  const store = new MemoryStorage();
  const one = new Vault(store);
  await one.setup('1234');
  await one.addEntry(login('One'));
  const two = new Vault(store);
  await two.unlock('1234');
  await rekey({ vault: one });

  await assert.rejects(() => two.addEntry(login('Late')), /another window/i);
  const again = new Vault(store);
  await again.unlock('1234');
  assert.deepEqual([names(again), again.takeUndecryptableNotice()], [['One'], 0]);
});

test('a window whose vault was erased elsewhere does not write it back', async () => {
  const store = new MemoryStorage();
  const one = new Vault(store);
  await one.setup('1234');
  await store.remove(Object.values(STORAGE_KEYS));
  await assert.rejects(() => one.addEntry(login('Ghost')), /another window/i);
  assert.equal(store.map.has(STORAGE_KEYS.VAULT_DATA), false);
});

test('auto-lock in the middle of a rekey leaves the vault as it was, with no key left in memory', async () => {
  for (const lockAt of ['get', 'remove', 'set']) {
    const store = new MemoryStorage();
    const vault = new Vault(store);
    await vault.setup('1234');
    await vault.addEntry(login('One'));
    const p = await vault.prepareRekey('1234');
    const real = store[lockAt].bind(store);
    let locked = false;
    if (lockAt === 'set') {
      // The lock lands while the logins are being encrypted, before the write.
      const realGet = store.get.bind(store);
      store.get = async (k) => { const r = await realGet(k); if (k === STORAGE_KEYS.RECOVERY_VERSION) setTimeout(() => vault.lock(), 0); return r; };
    } else {
      store[lockAt] = async (k) => { const r = await real(k); if (!locked) { locked = true; vault.lock(); } return r; };
    }
    await p.commit().catch(() => {});
    delete store.get; delete store.remove;
    if (vault.isUnlocked()) vault.lock();
    assert.equal(vault._dek, null, lockAt);
    const again = new Vault(store);
    await again.unlock('1234');
    assert.deepEqual([names(again), again.takeUndecryptableNotice()], [['One'], 0], `locked during ${lockAt}`);
  }
});

test('a saved session or fingerprint key from before a rekey does not open an empty looking vault', async () => {
  const store = new MemoryStorage();
  const vault = new Vault(store);
  await vault.setup('1234');
  await vault.addEntry(login('One'));
  const oldKey = vault.exportDek();
  await rekey({ vault });
  const stale = new Vault(store);
  await assert.rejects(() => stale.unlockWithDek(oldKey), (e) => e.code === 'DECRYPTION_FAILED');
  assert.equal(stale.isUnlocked(), false);
});

test('pressing the button again after a failed rekey really does the rekey, so the new words work', async () => {
  const store = new MemoryStorage();
  const vault = new Vault(store);
  const { recoveryMnemonic: oldWords } = await vault.setup('1234');
  await vault.addEntry(login('One'));
  const p = await vault.prepareRekey('1234');
  const realGet = store.get.bind(store);
  store.get = async () => { throw new Error('disk busy'); };
  await assert.rejects(() => p.commit(), /disk busy/);
  store.get = realGet;

  await p.commit();
  const again = new Vault(store);
  await again.unlock('1234');
  assert.equal(await again.verifyRecoveryWords(p.recoveryMnemonic), true);
  assert.equal(await again.verifyRecoveryWords(oldWords), false);
});

test('two quick presses rekey once', async () => {
  const store = new MemoryStorage();
  const vault = new Vault(store);
  await vault.setup('1234');
  const { id } = await vault.addEntry(login('One'));
  const p = await vault.prepareRekey('1234');
  await Promise.all([p.commit(), p.commit()]);
  assert.equal(vault.getEntry(id).version, 2);
});

test('a rekey that was cancelled cannot be finished later', async () => {
  const vault = new Vault(new MemoryStorage());
  await vault.setup('1234');
  const p = await vault.prepareRekey('1234');
  p.discard();
  await assert.rejects(() => p.commit(), /cancelled/);
});

test('two rekeys in a row: a password another device changed before them still wins', async () => {
  const t = await twoDevices();
  const { id } = t.b.vault.getEntries()[0];
  await t.b.vault.updateEntry(id, { password: 'changed-on-b' });
  await t.b.sync.sync(t.b.vault);
  await rekey(t.a);
  const words = await rekey(t.a);
  await t.a.sync.sync(t.a.vault);
  assert.equal(t.a.vault.getEntry(id).password, 'changed-on-b');
  assert.equal((await restoreNew(t, words)).vault.getEntry(id).password, 'changed-on-b');
});

test('a password changed here after the rekey is not replaced by an older change from another device', async () => {
  const t = await twoDevices();
  const { id } = t.b.vault.getEntries()[0];
  await t.b.vault.updateEntry(id, { password: 'changed-on-b' });
  await t.b.sync.sync(t.b.vault);
  await rekey(t.a);
  await t.a.vault.updateEntry(id, { password: 'newest-on-a' });
  await t.a.sync.sync(t.a.vault);
  assert.equal(t.a.vault.getEntry(id).password, 'newest-on-a');
});
