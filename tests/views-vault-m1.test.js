import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, MemoryStorage } from './helpers.js';

const dom = installFakeDom();
globalThis.requestAnimationFrame ??= (f) => f();

const { Vault } = await import('../src/core/vault.js');
const { DEFAULT_SETTINGS } = await import('../src/core/constants.js');
const { ctx, attachCore, setView, resetIdle } = await import('../src/ui/app-core.js');
const { closeModal } = await import('../src/ui/kit.js');

const flush = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const app = () => dom.getElementById('app');

afterEach(() => { closeModal(); resetIdle.cancel(); });

async function setupUnlocked() {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  ctx.user = null;
  ctx.cloudSync = null;
  await vault.setup('1234');
  return { storage, vault };
}

test('Vault health screen shows issues and clicking a row opens that entry', async () => {
  const { vault } = await setupUnlocked();
  const weak = await vault.addEntry({ siteName: 'OldWeak', domain: '', username: 'a', password: '123' });
  setView('health');
  await flush();

  const text = JSON.stringify(app(), (k, v) => (k === 'parent' || k === 'handlers' ? undefined : v));
  assert.ok(text.includes('Weak passwords'), 'lists weak password section');
  assert.ok(text.includes('Could add 2FA'), 'lists logins without 2FA as a tip');
  assert.ok(text.includes('2 issues across 1 item'), 'weak and no domain count, 2FA does not');
  assert.ok(text.includes('No domain'), 'lists missing domain section');

  const row = app().find((n) => n.className === 'ok-health-row');
  assert.ok(row, 'renders clickable health row');
  row.dispatch('click');
  await flush();
  assert.equal(ctx.selectedId, weak.id, 'row opens the entry detail view');
});

test('Settings shows Vault health count and Rekey vault action', async () => {
  const { vault } = await setupUnlocked();
  await vault.addEntry({ siteName: 'Example', domain: 'example.com', username: 'u', password: 'abc' });
  setView('settings');
  await flush();

  const text = JSON.stringify(app(), (k, v) => (k === 'parent' || k === 'handlers' ? undefined : v));
  assert.ok(text.includes('Vault health'));
  assert.ok(text.includes('1 issue'), 'the weak password counts, the missing 2FA does not');
  assert.ok(!text.includes('1 issues') && !text.includes('2 issues'));
  assert.ok(text.includes('Rekey vault'));
});

test('Rekey modal keeps the vault intact on wrong PIN', async () => {
  const { vault } = await setupUnlocked();
  await vault.addEntry({ siteName: 'Keep', domain: 'keep.example', username: 'u', password: 'pw' });
  const beforeSalt = vault._salt.slice();
  setView('settings');
  await flush();

  const btn = app().find((n) => n.tag === 'button' && n.textContent === 'Rekey vault');
  assert.ok(btn);
  btn.dispatch('click');
  await flush();

  const dialog = dom.body.find((n) => n.attrs?.role === 'dialog');
  assert.ok(dialog);
  const cells = dialog.findAll((n) => n.className?.includes('nb-pin-cell'));
  '9999'.split('').forEach((d, i) => { cells[i].value = d; });
  const go = dialog.find((n) => n.tag === 'button' && n.textContent === 'Rekey vault');
  go.dispatch('click');
  await flush(250);

  assert.deepEqual(vault._salt, beforeSalt, 'salt must not change on wrong PIN');
  assert.equal(vault.getEntries().length, 1);
});
