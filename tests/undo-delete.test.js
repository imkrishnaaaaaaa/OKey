/** A wrong delete can be taken back for a few seconds. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, MemoryStorage } from './helpers.js';

const dom = installFakeDom();
const { Vault } = await import('../src/core/vault.js');
const { toast, clearToast } = await import('../src/ui/kit.js');

const LOGIN = { siteName: 'Bank', domain: 'bank.com', username: 'me', password: 'new', notes: 'n', totpSecret: 'JBSWY3DPEHPK3PXP', isPinned: true, entryType: 'password' };
async function open() {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  await vault.setup('4242');
  await vault.addEntries([LOGIN, { ...LOGIN, siteName: 'Mail', domain: 'mail.com' }]);
  const { id } = vault.getEntries().find((e) => e.siteName === 'Bank');
  await vault.updateEntry(id, { password: 'newer' });
  return { storage, vault, id };
}

test('undo brings back everything in the login, and the other devices see it as the newest change', async () => {
  const { storage, vault, id } = await open();
  const old = vault.getEntry(id);
  await vault.deleteEntry(id);
  const deleted = vault.getEntries({ includeDeleted: true }).find((e) => e.id === id);
  await vault.undoDelete([old]);
  const { version, updatedAt, updatedBy, ...now } = vault.getEntry(id);
  assert.ok(version > deleted.version, 'newer than the delete, which may be in the cloud already');
  for (const [k, v] of Object.entries(now)) assert.deepEqual(v, old[k], k);
  assert.deepEqual(now.passwordHistory.map((x) => x.password), ['new']);
  const again = new Vault(storage);
  await again.unlock('4242');
  assert.equal(again.getEntry(id).password, 'newer', 'it is on the disk');
});

test('undo takes back many at once, leaves live logins alone, and a failed save changes nothing', async () => {
  const { vault } = await open();
  const all = vault.getEntries();
  await vault.deleteEntries(all.map((e) => e.id));
  assert.equal(vault.getEntries().length, 0);
  const set = vault.storage.set;
  vault.storage.set = async () => { throw new Error('Disk is full'); };
  await assert.rejects(vault.undoDelete(all), /Disk is full/);
  assert.equal(vault.getEntries().length, 0);
  vault.storage.set = set;
  await vault.undoDelete(all);
  assert.deepEqual(vault.getEntries().map((e) => e.siteName).sort(), ['Bank', 'Mail']);
  const [first] = vault.getEntries();
  await vault.undoDelete([{ ...first, password: 'stale' }]);
  assert.notEqual(vault.getEntry(first.id).password, 'stale', 'it was not deleted, so there is nothing to undo');
});

test('undo is refused when the same login was added again meanwhile', async () => {
  const { vault, id } = await open();
  const old = vault.getEntry(id);
  await vault.deleteEntry(id);
  await vault.addEntry(LOGIN);
  await assert.rejects(vault.undoDelete([old]), /already exists/);
  assert.equal(vault.getEntries().filter((e) => e.siteName === 'Bank').length, 1);
});

test('the message has an Undo button that works once, and a second delete gets its own', () => {
  const undone = [];
  const buttons = () => { const out = []; dom.body.find((n) => { if (n.tag === 'button' && n.textContent === 'Undo') out.push(n); return false; }); return out; };
  toast('Deleted', 'success', 8000, { text: 'Undo', run: () => undone.push('first') });
  toast('Deleted', 'success', 8000, { text: 'Undo', run: () => undone.push('second') });
  assert.equal(buttons().length, 1);
  const [b] = buttons();
  b.click(); b.click();
  assert.deepEqual(undone, ['second']);
  clearToast();
});

test('another message does not take the Undo button away', () => {
  const texts = () => dom.body.findAll((n) => /^nb-toast nb-toast-/.test(n.className)).map((n) => (n.children || []).map((c) => c.textContent || c.text || c).filter((x) => typeof x === 'string').join(''));
  let undone = 0;
  toast('Deleted', 'success', 8000, { text: 'Undo', run: () => { undone++; } });
  toast('Synced', 'success');
  toast('Password copied', 'success');
  assert.deepEqual(texts(), ['DeletedUndo', 'Password copied'], 'one other message at a time');
  dom.body.find((n) => n.tag === 'button' && n.textContent === 'Undo').click();
  assert.equal(undone, 1);
  toast('Deleted', 'success', 8000, { text: 'Undo', run: () => {} });
  clearToast();
  assert.deepEqual(texts(), [], 'a lock removes all of them');
});
