import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, MemoryStorage } from './helpers.js';

const dom = installFakeDom();
globalThis.requestAnimationFrame ??= (f) => f();

const { Vault } = await import('../src/core/vault.js');
const { DEFAULT_SETTINGS, STORAGE_KEYS } = await import('../src/core/constants.js');
const { ctx, attachCore, setView, resetIdle } = await import('../src/ui/app-core.js');
const { openDeleteAccountModal } = await import('../src/extension/ui/views-vault.js');
const { closeModal } = await import('../src/ui/kit.js');

const flush = (ms = 40) => new Promise((r) => setTimeout(r, ms));
afterEach(() => { closeModal(); resetIdle.cancel(); ctx.deletingAccount = false; });

async function setupVault() {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  ctx.user = { uid: 'u1', email: 'test@example.com' };
  await vault.setup('1234');
  await vault.addEntry({ siteName: 'GitHub', domain: 'github.com', username: 'u', password: 'pw' });
  setView('settings');
  await flush();
  return { storage, vault };
}

test('Google user in extension sees notice immediately with no delete button', async () => {
  await setupVault();
  await openDeleteAccountModal({
    isExtension: true,
    getAuthProviders: () => ['google.com'],
    reauthenticateUser: async () => { throw new Error('must not run'); },
    deleteAuthUser: async () => { throw new Error('must not run'); },
  });
  await flush();
  const dialog = dom.body.find((n) => n.attrs?.role === 'dialog');
  assert.ok(dialog);
  const text = JSON.stringify(dialog, (k, v) => (k === 'parent' || k === 'handlers' ? undefined : v));
  assert.ok(text.includes('not available in the extension popup'));
  assert.equal(dialog.find((n) => n.tag === 'button' && n.textContent === 'Delete account forever'), null);
});

test('delete button stays disabled until password and DELETE are entered, and failed re-auth deletes nothing', async () => {
  const { vault } = await setupVault();
  let deletedCloud = false;
  let deletedAuth = false;
  ctx.cloudSync = { deleteAccount: async () => { deletedCloud = true; } };

  await openDeleteAccountModal({
    isExtension: false,
    getAuthProviders: () => ['password'],
    reauthenticateUser: async () => { throw new Error('Wrong password'); },
    deleteAuthUser: async () => { deletedAuth = true; },
  });
  await flush();

  const dialog = dom.body.find((n) => n.attrs?.role === 'dialog');
  const pw = dialog.find((n) => n.tag === 'input' && n.attrs?.type === 'password');
  const confirm = dialog.find((n) => n.tag === 'input' && n.attrs?.placeholder === 'DELETE');
  const del = dialog.find((n) => n.tag === 'button' && n.textContent === 'Delete account forever');

  pw.value = ''; confirm.value = '';
  assert.equal(del.disabled, true);
  confirm.value = 'DELETE'; confirm.dispatch('input');
  assert.equal(del.disabled, true, 'needs password too');
  pw.value = 'bad'; pw.dispatch('input');
  assert.equal(del.disabled, false);

  del.dispatch('click');
  await flush();
  assert.equal(deletedCloud, false, 'cloud untouched on failed re-auth');
  assert.equal(deletedAuth, false, 'auth untouched on failed re-auth');
  assert.equal(vault.getEntries().length, 1, 'local vault untouched on failed re-auth');
  assert.equal(ctx.deletingAccount, false, 'flag reset in finally');
});

test('successful account deletion sets deletingAccount during auth delete and wipes local vault', async () => {
  const { storage, vault } = await setupVault();
  const events = [];
  ctx.cloudSync = { deleteAccount: async () => { events.push(['cloud', ctx.deletingAccount]); } };

  await openDeleteAccountModal({
    isExtension: false,
    getAuthProviders: () => ['password'],
    reauthenticateUser: async () => { events.push(['reauth', ctx.deletingAccount]); },
    deleteAuthUser: async () => { events.push(['auth', ctx.deletingAccount]); },
  });
  await flush();

  const dialog = dom.body.find((n) => n.attrs?.role === 'dialog');
  const pw = dialog.find((n) => n.tag === 'input' && n.attrs?.type === 'password');
  const confirm = dialog.find((n) => n.tag === 'input' && n.attrs?.placeholder === 'DELETE');
  const del = dialog.find((n) => n.tag === 'button' && n.textContent === 'Delete account forever');

  confirm.value = ''; pw.value = 'secret'; pw.dispatch('input');
  confirm.value = 'DELETE'; confirm.dispatch('input');
  del.dispatch('click');
  await flush();

  assert.deepEqual(events, [['reauth', true], ['cloud', true], ['auth', true]]);
  assert.equal(ctx.deletingAccount, false);
  assert.equal((await storage.get(STORAGE_KEYS.SETUP_COMPLETE))[STORAGE_KEYS.SETUP_COMPLETE], undefined);
  assert.equal(vault.isUnlocked(), false);
});
