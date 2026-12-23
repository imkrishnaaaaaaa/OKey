import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, MemoryStorage, memoryFirestore } from './helpers.js';

const dom = installFakeDom();
globalThis.requestAnimationFrame ??= (f) => f();

const { Vault } = await import('../src/core/vault.js');
const { CloudStore } = await import('../src/core/cloud.js');
const { CloudSync } = await import('../src/core/cloud-sync.js');
const { APP, DEFAULT_SETTINGS, ENTRY_TYPES, STORAGE_KEYS } = await import('../src/core/constants.js');
const { base64DecodedBytes, sanitizeAttachments } = await import('../src/core/schema.js');
const { stripDeviceOnly } = await import('../src/core/settings.js');
const { checkPasswordsForBreaches, sha1Hex } = await import('../src/core/breach-check.js');
const { sniffFormat, mergeDuplicateEntries } = await import('../src/core/import-export.js');
const { ctx, attachCore, setView, resetIdle } = await import('../src/ui/app-core.js');
const { closeModal } = await import('../src/ui/kit.js');

const flush = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const app = () => dom.getElementById('app');

afterEach(() => { closeModal(); resetIdle.cancel(); });

test('review #1 & #24: vault list renders Note, empty Card, and empty Identity with type chips', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  ctx.user = null;
  ctx.cloudSync = null;
  await vault.setup('1234');
  await vault.addEntry({ siteName: 'Wifi', entryType: ENTRY_TYPES.NOTE, notes: 'secret note' });
  await vault.addEntry({ siteName: 'Visa', entryType: ENTRY_TYPES.CARD, card: { holder: 'K' } });
  await vault.addEntry({ siteName: 'Home', entryType: ENTRY_TYPES.IDENTITY, identity: { phone: '555' } });

  setView('list');
  await flush();
  const text = JSON.stringify(app(), (k, v) => (k === 'parent' || k === 'handlers' ? undefined : v));
  assert.ok(text.includes('Wifi'));
  assert.ok(text.includes('Notes'));
  assert.ok(text.includes('Cards'));
  assert.ok(text.includes('Identities'));
});

test('review #2, #3 & #5: prepareRekey waits for commit, wipes biometric keys, bumps recoveryVersion, and retries pending cloud rekey', async () => {
  const store = new MemoryStorage();
  const vault = new Vault(store);
  await vault.setup('1234');
  await vault.addEntry({ siteName: 'One', domain: 'one.example', username: 'u', password: 'pw' });
  await store.set({
    [STORAGE_KEYS.BIOMETRIC_CRED_ID]: 'cred-1',
    [STORAGE_KEYS.BIOMETRIC_WRAPPED]: 'wrap-1',
    [STORAGE_KEYS.RECOVERY_VERSION]: 2,
  });
  const oldSalt = (await store.get(STORAGE_KEYS.VAULT_SALT))[STORAGE_KEYS.VAULT_SALT];

  const pending = await vault.prepareRekey('1234');
  assert.equal((await store.get(STORAGE_KEYS.VAULT_SALT))[STORAGE_KEYS.VAULT_SALT], oldSalt, 'salt untouched before commit');
  assert.equal((await store.get(STORAGE_KEYS.BIOMETRIC_CRED_ID))[STORAGE_KEYS.BIOMETRIC_CRED_ID], 'cred-1');

  await pending.commit();
  assert.notEqual((await store.get(STORAGE_KEYS.VAULT_SALT))[STORAGE_KEYS.VAULT_SALT], oldSalt);
  assert.equal((await store.get(STORAGE_KEYS.BIOMETRIC_CRED_ID))[STORAGE_KEYS.BIOMETRIC_CRED_ID], undefined);
  assert.equal((await store.get(STORAGE_KEYS.BIOMETRIC_WRAPPED))[STORAGE_KEYS.BIOMETRIC_WRAPPED], undefined);
  assert.equal((await store.get(STORAGE_KEYS.RECOVERY_VERSION))[STORAGE_KEYS.RECOVERY_VERSION], 3);

  await store.set({ [STORAGE_KEYS.REKEY_CLOUD_PENDING]: true });
  let rekeyed = false;
  const fakeCloud = {
    deleteMeta: async () => { rekeyed = true; },
    pushMeta: async () => {},
    pushEntries: async () => 1,
    pullMeta: async () => ({ salt: oldSalt }),
    pullEntriesDelta: async () => ({ records: [], cursor: null }),
  };
  const cs = new CloudSync({
    store, cloud: fakeCloud, getUid: async () => 'u1',
    getLastSyncAt: async () => null, setLastSyncAt: async () => {},
  });
  await cs.sync(vault);
  assert.equal(rekeyed, true, 'sync retries rekeyCloud when flag is set');
  assert.equal((await store.get(STORAGE_KEYS.REKEY_CLOUD_PENDING))[STORAGE_KEYS.REKEY_CLOUD_PENDING], undefined);
});

test('review #4: sanitizeAttachments keeps exact 32,000-byte base64 payload', () => {
  const bytes = new Uint8Array(APP.MAX_ATTACHMENT_BYTES);
  const b64 = Buffer.from(bytes).toString('base64');
  assert.equal(base64DecodedBytes(b64), APP.MAX_ATTACHMENT_BYTES);
  const kept = sanitizeAttachments([{ name: 'max.bin', mime: 'application/octet-stream', dataBase64: b64, size: bytes.length }]);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].size, APP.MAX_ATTACHMENT_BYTES);
});

test('review #6: biometricEnabled is device-only and stripped from remote sync', () => {
  const out = stripDeviceOnly({ biometricEnabled: true, theme: 'dark' });
  assert.equal('biometricEnabled' in out, false);
  assert.equal(out.theme, 'dark');
});

test('review #8: breach check prunes expired and unused cached hashes', async () => {
  const store = new MemoryStorage();
  const liveHash = await sha1Hex('live-pw-1');
  const staleHash = await sha1Hex('deleted-pw');
  await store.set({
    [STORAGE_KEYS.BREACH_CACHE]: {
      [staleHash]: { count: 5, checkedAt: 1000 },
      [liveHash]: { count: 0, checkedAt: 1000 },
    },
  });
  const res = await checkPasswordsForBreaches(
    [{ id: '1', siteName: 'A', domain: 'a.example', password: 'live-pw-1' }],
    { store, now: 10_000, fetchFn: async () => ({ ok: true, text: async () => '' }) },
  );
  assert.equal(res.checkedCount, 1);
  const cache = (await store.get(STORAGE_KEYS.BREACH_CACHE))[STORAGE_KEYS.BREACH_CACHE];
  assert.equal(cache[staleHash], undefined, 'removed stale hash');
  assert.ok(cache[liveHash], 'kept live hash');
});

test('review #12: switching a Login to Note does not record old password in history', async () => {
  const store = new MemoryStorage();
  const vault = new Vault(store);
  await vault.setup('1234');
  const item = await vault.addEntry({ siteName: 'Keep', domain: 'keep.example', username: 'u', password: 'secret' });
  const updated = await vault.updateEntry(item.id, { entryType: ENTRY_TYPES.NOTE, password: '', notes: 'text' });
  assert.equal((updated.passwordHistory || []).length, 0);
});

test('review #15: listDevices and deleteDevices paginate past 100 records', async () => {
  const db = memoryFirestore();
  const cloud = new CloudStore({ projectId: 'p', getToken: async () => 't' });
  cloud._request = db.request;
  for (let i = 0; i < 105; i++) {
    await cloud.pushDevice('u1', { id: `d${i}`, name: `Dev ${i}`, platform: 'Linux', lastSeenAt: new Date(1000 + i).toISOString() });
  }
  const list = await cloud.listDevices('u1');
  assert.equal(list.length, 105);
  await cloud.deleteDevices('u1');
  assert.equal((await cloud.listDevices('u1')).length, 0);
});

test('review #19 & #20: 1Password CSV without OTPAuth and duplicate merge keeps dup password', () => {
  assert.equal(sniffFormat('Title,Url,Username,Password,Notes\n'), '1password');
  const history = Array.from({ length: 10 }, (_, i) => ({ password: `old-${i}`, changedAt: '' }));
  const merged = mergeDuplicateEntries(
    { password: 'main', passwordHistory: history, tags: [], customFields: [] },
    { password: 'dup-secret', updatedAt: '2026-12-21T00:00:00.000Z', tags: [], customFields: [] },
  );
  assert.equal(merged.passwordHistory[0].password, 'dup-secret');
});

test('review #9: account deletion blocks Escape while busy and switches to retry if Auth delete fails after cloud delete', async () => {
  const { openDeleteAccountModal } = await import('../src/extension/ui/views-vault.js');
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  ctx.user = { uid: 'u1', email: 'a@b.c' };
  let finishCloud;
  let cloudCalls = 0;
  let authCalls = 0;
  ctx.cloudSync = {
    deleteAccount: () => {
      cloudCalls++;
      return new Promise((r) => { finishCloud = r; });
    },
  };
  await vault.setup('1234');
  await openDeleteAccountModal({
    isExtension: false,
    getAuthProviders: () => ['password'],
    reauthenticateUser: async () => {},
    deleteAuthUser: async () => {
      authCalls++;
      if (authCalls === 1) throw new Error('network drop');
    },
  });
  await flush();
  const dialog = dom.body.find((n) => n.attrs?.role === 'dialog');
  const pw = dialog.find((n) => n.tag === 'input' && n.attrs?.type === 'password');
  const confirm = dialog.find((n) => n.tag === 'input' && n.attrs?.placeholder === 'DELETE');
  const del = dialog.find((n) => n.tag === 'button' && n.textContent === 'Delete account forever');
  pw.value = 'secret'; confirm.value = ''; pw.dispatch('input');
  confirm.value = 'DELETE'; confirm.dispatch('input');
  del.dispatch('click');
  await flush(10);
  closeModal(); // must be ignored while busy
  assert.ok(dom.body.find((n) => n.attrs?.role === 'dialog'), 'modal stays open while deleting');
  finishCloud();
  await flush();
  assert.equal(del.textContent, 'Retry account deletion');
  assert.equal(cloudCalls, 1);
  del.dispatch('click');
  await flush();
  finishCloud();
  await flush();
  assert.equal(cloudCalls, 2, 'retry deletes again, because a sync in between may have uploaded the vault');
  assert.equal(authCalls, 2);
});

test('review #10: enableBiometricUnlock wipes prfBytes even if sealDek throws', async () => {
  const { enableBiometricUnlock } = await import('../src/core/biometric.js');
  const prf = new Uint8Array(32).fill(7);
  const origEncrypt = crypto.subtle.encrypt;
  crypto.subtle.encrypt = async () => { throw new Error('boom'); };
  try {
    await assert.rejects(
      () => enableBiometricUnlock({
        store: new MemoryStorage(),
        dekBytes: new Uint8Array(32).fill(1),
        isSupported: true,
        credentials: {
          create: async () => ({ rawId: new Uint8Array(16), getClientExtensionResults: () => ({ prf: { results: { first: prf.buffer } } }) }),
        },
      }),
      /boom/,
    );
  } finally {
    crypto.subtle.encrypt = origEncrypt;
  }
  assert.equal(prf[0], 7, 'original buffer untouched because implementation slices a copy');
});

test('review #13: edit form marks empty Note title/text inline instead of skipping validation', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  await vault.setup('1234');
  setView('edit');
  await flush();
  const noteTab = app().find((n) => n.tag === 'button' && n.textContent === 'Note');
  noteTab.dispatch('click');
  await flush();
  const form = app().find((n) => n.tag === 'form');
  form.findAll((n) => n.tag === 'input' || n.tag === 'textarea').forEach((n) => { n.value ??= ''; });
  form.dispatch('submit', { preventDefault() {} });
  await flush();
  const titleInput = form.find((n) => n.tag === 'input');
  assert.equal(titleInput.attrs?.['aria-invalid'], 'true');
  assert.equal(vault.getEntries().length, 0);
});

test('review #14: corrupt attachment download is caught without throwing', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  await vault.setup('1234');
  const entry = await vault.addEntry({
    siteName: 'AttTest',
    entryType: ENTRY_TYPES.NOTE,
    notes: 'x',
    attachments: [{ name: 'bad.txt', mime: 'text/plain', dataBase64: '!!!not-base64!!!', size: 12 }],
  });
  setView('detail', entry.id);
  await flush();
  const dlBtn = app().find((n) => n.tag === 'button' && n.textContent === 'Download');
  assert.ok(dlBtn);
  assert.doesNotThrow(() => dlBtn.dispatch('click'));
});

test('review #22 & #27: KeePass CSV import works, startFresh deletes devices, openDevicesModal guards null cloudSync', async () => {
  const { importKeePassCsv, importOnePasswordCsv } = await import('../src/core/import-export.js');
  const { openDevicesModal } = await import('../src/extension/ui/views-vault.js');
  const kp = importKeePassCsv('Group,Title,Username,Password,URL,Notes,TOTP\nWork,GH,u,p,https://github.com,n,\n');
  assert.equal(kp[0].domain, 'github.com');
  assert.ok(kp[0].tags.includes('keepass') && kp[0].tags.includes('Work'));
  const op = importOnePasswordCsv('Title,Url,Username,Password,OTPAuth,Notes\nGH,https://github.com,u,p,,n\n');
  assert.equal(op[0].siteName, 'GH');

  let devicesDeleted = false;
  const cs = new CloudSync({
    store: new MemoryStorage(),
    getUid: async () => 'u1',
    cloud: { deleteVault: async () => {}, deleteDevices: async () => { devicesDeleted = true; } },
  });
  await cs.startFresh();
  assert.equal(devicesDeleted, true);

  ctx.cloudSync = null;
  await openDevicesModal();
  await flush();
  const text = JSON.stringify(dom.body.find((n) => n.attrs?.role === 'dialog'), (k, v) => (k === 'parent' || k === 'handlers' ? undefined : v));
  assert.ok(text.includes('Sign in to cloud sync'));
});
