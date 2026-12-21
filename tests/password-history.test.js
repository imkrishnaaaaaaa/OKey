import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, MemoryStorage } from './helpers.js';

const dom = installFakeDom();
globalThis.requestAnimationFrame ??= (f) => f();

const { Vault } = await import('../src/core/vault.js');
const { APP, DEFAULT_SETTINGS } = await import('../src/core/constants.js');
const { ctx, attachCore, setView, resetIdle } = await import('../src/ui/app-core.js');

const flush = (ms = 40) => new Promise((r) => setTimeout(r, ms));
afterEach(() => resetIdle.cancel());

test('changing password records previous password encrypted in passwordHistory', async () => {
  const store = new MemoryStorage();
  const vault = new Vault(store);
  await vault.setup('1234');
  const added = await vault.addEntry({ siteName: 'Bank', domain: 'bank.example', username: 'u', password: 'old-password-1' });
  assert.deepEqual(added.passwordHistory, []);

  await vault.updateEntry(added.id, { username: 'u2' });
  assert.deepEqual(vault.getEntry(added.id).passwordHistory, [], 'unchanged password adds nothing');

  await vault.updateEntry(added.id, { password: 'new-password-2' });
  const hist = vault.getEntry(added.id).passwordHistory;
  assert.equal(hist.length, 1);
  assert.equal(hist[0].password, 'old-password-1');
  assert.ok(hist[0].changedAt);

  // Confirm old password never appears in cleartext at rest.
  const rec = (await vault.exportRecords()).find((r) => r.id === added.id);
  assert.equal(rec.passwordHistory, undefined);
  assert.equal(JSON.stringify(rec).includes('old-password-1'), false);
});

test('passwordHistory is capped and wiped on delete', async () => {
  const store = new MemoryStorage();
  const vault = new Vault(store);
  await vault.setup('1234');
  const added = await vault.addEntry({ siteName: 'Cap', domain: 'cap.example', username: 'u', password: 'pw0' });
  for (let i = 1; i <= APP.MAX_PASSWORD_HISTORY + 3; i++) {
    await vault.updateEntry(added.id, { password: `pw${i}` });
  }
  const hist = vault.getEntry(added.id).passwordHistory;
  assert.equal(hist.length, APP.MAX_PASSWORD_HISTORY);
  assert.equal(hist[0].password, `pw${APP.MAX_PASSWORD_HISTORY + 2}`, 'most recent old password is first');

  await vault.deleteEntry(added.id);
  const raw = vault._entries.find((e) => e.id === added.id);
  assert.deepEqual(raw.passwordHistory, [], 'tombstone keeps no old passwords');
});

test('Detail view renders collapsible password history when present', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  await vault.setup('1234');
  const e = await vault.addEntry({ siteName: 'GitHub', domain: 'github.com', username: 'u', password: 'first' });
  await vault.updateEntry(e.id, { password: 'second' });

  setView('detail', e.id);
  await flush();
  const text = JSON.stringify(dom.getElementById('app'), (k, v) => (k === 'parent' || k === 'handlers' ? undefined : v));
  assert.ok(text.includes('Password history (1)'));
});
