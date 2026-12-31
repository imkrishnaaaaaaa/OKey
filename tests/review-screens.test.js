/** Screens that the review of 2026-12-31 found weak: the edit form, imports, PIN steps, messages and switches. */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, MemoryStorage } from './helpers.js';

const dom = installFakeDom();
dom.documentElement = dom.createElement('html');
globalThis.requestAnimationFrame ??= (f) => f();
const { Vault } = await import('../src/core/vault.js');
const { DEFAULT_SETTINGS } = await import('../src/core/constants.js');
const { ctx, attachCore, setView, resetIdle } = await import('../src/ui/app-core.js');
const { closeModal, clearToast, toast } = await import('../src/ui/kit.js');
const { renderOnboarding } = await import('../src/extension/ui/views-auth.js');

const PIN = '4242';
const KEY = 'JBSWY3DPEHPK3PXP';
const flush = (ms = 25) => new Promise((r) => setTimeout(r, ms));
const app = () => dom.getElementById('app');
const dialog = () => dom.body.find((n) => n.className === 'nb-modal');
const button = (root, text) => root?.find((n) => n.tag === 'button' && (n.textContent === text || n.children.some((c) => c.text === text)));
const messages = () => dom.body.findAll((n) => /^nb-toast nb-toast-/.test(n.className)).map((n) => n.children.map((c) => c.text ?? c.textContent ?? '').join(''));
const until = async (ok, what) => { for (let i = 0; i < 300; i++) { if (ok()) return; await flush(10); } assert.fail(`no ${what}`); };
let vault;
let storage;

beforeEach(async () => {
  closeModal(); clearToast();
  storage = new MemoryStorage();
  vault = new Vault(storage);
  attachCore({ storage, vault });
  Object.assign(ctx, { settings: { ...DEFAULT_SETTINGS }, user: null, cloudSync: null });
  await vault.setup(PIN);
});
afterEach(() => { closeModal(); clearToast(); resetIdle.cancel(); });

/* ---------- the edit form while something else changes the login ---------- */

const LOGIN = { siteName: 'Bank', domain: 'bank.com', username: 'me', password: 'old', notes: '', folder: '', entryType: 'password' };
const field = (title) => app().find((n) => n.tag === 'input' && n.attrs.title === title);
const notesBox = () => app().find((n) => n.tag === 'textarea');
async function form(more = {}) {
  const { id } = await vault.addEntry({ ...LOGIN, ...more });
  setView('edit', id);
  await flush();
  return { id, save: async () => { app().find((n) => n.tag === 'form').dispatch('submit'); await flush(60); } };
}

test('saving a form keeps what a sync or another window changed meanwhile', async () => {
  const { id, save } = await form();
  const other = new Vault(storage);
  await other.unlock(PIN);
  await other.updateEntry(id, { notes: 'backup codes', folder: 'Money', password: 'NEW', totpSecret: KEY, totpDigits: 8 });
  field('e.g. GitHub').value = 'My bank';
  await save();
  const e = vault.getEntry(id);
  assert.deepEqual([e.siteName, e.notes, e.folder, e.password, e.totpSecret, e.totpDigits], ['My bank', 'backup codes', 'Money', 'NEW', KEY, 8]);
  assert.equal(dialog(), null, 'no question, because nobody changed the same field');
});

for (const [answer, want] of [['Keep what I typed', 'mine'], ['Keep the other version', 'theirs'], ['Back to the form', null]]) {
  test(`both changed the notes: "${answer}"`, async () => {
    const { id, save } = await form();
    await vault.updateEntry(id, { notes: 'theirs' });
    notesBox().value = 'mine';
    field('e.g. GitHub').value = 'My bank';
    await save();
    assert.ok(dialog().find((n) => /The notes of this item changed somewhere else/.test(n.textContent)));
    button(dialog(), answer).click();
    await flush(60);
    const e = vault.getEntry(id);
    if (want) return assert.deepEqual([e.siteName, e.notes], ['My bank', want]);
    assert.deepEqual([e.siteName, e.notes, notesBox().value], ['Bank', 'theirs', 'mine'], 'nothing is saved and nothing typed is lost');
    await save();
    assert.ok(dialog(), 'Save works again and asks again');
  });
}

test('a login with a 2FA key OKey cannot use can still be edited, and an unchanged form changes nothing', async () => {
  const { id, save } = await form({ totpSecret: 'steam://ABCDEFGH' });
  notesBox().value = 'x';
  await save();
  assert.deepEqual([vault.getEntry(id).notes, vault.getEntry(id).totpSecret], ['x', 'steam://ABCDEFGH']);
  const { version } = vault.getEntry(id);
  setView('edit', id);
  await flush();
  await save();
  assert.equal(vault.getEntry(id).version, version);
});

test('taking the password out of a login with a code makes it a 2FA entry, and putting one in makes it a login', async () => {
  const { id, save } = await form({ totpSecret: KEY });
  const pw = () => app().find((n) => n.tag === 'input' && n.attrs.autocomplete === 'new-password');
  pw().value = '';
  await save();
  assert.equal(vault.getEntry(id).entryType, 'totp');
  setView('edit', id);
  await flush();
  pw().value = 'again';
  await save();
  assert.deepEqual([vault.getEntry(id).entryType, vault.getEntry(id).password], ['password', 'again']);
});

/* ---------- import from a file ---------- */

async function importFile(text) {
  setView('settings');
  await flush();
  button(app(), 'From file…').click();
  await flush();
  dialog().find((n) => n.tag === 'input' && n.attrs.type === 'file').files = [{ text: async () => text }];
  button(dialog(), 'Import').click();
  await until(() => messages().length, 'message');
  return messages().join('');
}

test('2FA links from a file join their login, and the message names the one that was left out', async () => {
  await vault.addEntry({ ...LOGIN, siteName: 'GitHub', domain: 'github.com', username: 'me@x.com' });
  const said = await importFile(`otpauth://totp/GitHub:me%40x.com?secret=${KEY}&issuer=GitHub\notpauth://hotp/Old:me?secret=${KEY}&counter=1`);
  assert.match(said, /Imported 1 account, 1 joined a saved login\. 1 account left out/);
  assert.deepEqual(vault.getEntries().map((e) => [e.siteName, e.totpSecret]), [['GitHub', KEY]]);
  clearToast();
  assert.match(await importFile(`otpauth://hotp/Old:me?secret=${KEY}&counter=1`), /No 2FA codes were imported\. 1 account left out/);
});

test('an import counts only the 2FA keys of the rows that came in', async () => {
  const csv = 'url,username,password,totp,extra,name,grouping,fav\n';
  const said = await importFile(`${csv}https://a.com,u,p,steam://X,,A,,0\nhttps://a.com,u,p,steam://X,,A,,0`);
  assert.match(said, /Imported 1 of 2.*The 2FA key of 1 could not be used/);
});

/* ---------- PIN steps ---------- */

function typePin(root, digits) {
  root.findAll((n) => n.className === 'nb-pin-cell').slice(-4).forEach((c, i) => { c.value = digits[i]; c.dispatch('input'); });
}

test('a typo in the first PIN of a new vault can be corrected', async () => {
  const fresh = new Vault(new MemoryStorage());
  attachCore({ storage: fresh.storage, vault: fresh });
  const root = dom.createElement('div');
  renderOnboarding({}, root);
  typePin(root, '1243'); // the user wanted 1234
  await flush();
  typePin(root, '1234');
  await flush();
  assert.match(messages().join(''), /do not match/);
  button(root, 'Choose another PIN').click();
  await flush();
  typePin(root, '1234'); await flush();
  typePin(root, '1234');
  await until(() => fresh.isUnlocked(), 'vault');
  fresh.lock();
  await fresh.unlock('1234');
});

test('Change PIN has the same way back', async () => {
  setView('settings');
  await flush();
  button(app(), 'Change PIN').click();
  await flush();
  const step = async (pin) => {
    dialog().findAll((n) => n.className === 'nb-pin-cell').forEach((c, i) => { c.value = pin[i]; });
    button(dialog(), 'Continue').click();
    await flush(60);
  };
  const back = () => button(dialog(), 'Choose another PIN');
  assert.ok('hidden' in back().attrs, 'not before there is a first PIN');
  await step(PIN);
  await until(() => dialog().find((n) => /Choose your new PIN/.test(n.textContent)), 'second step');
  await step('1243');
  await step('1234');
  assert.equal(back().hidden, false);
  back().click();
  await flush();
  await step('1234'); await step('1234');
  await until(() => !dialog(), 'end');
  vault.lock();
  await vault.unlock('1234');
});

/* ---------- messages and switches ---------- */

test('the Undo message stays where it is while another message comes and goes', () => {
  toast('Deleted', 'success', 8000, { text: 'Undo', run() {} });
  const undo = dom.body.find((n) => n.className.includes('nb-toast-success'));
  let moved = 0;
  for (const node of [undo, undo.parent]) { const { remove } = node; node.remove = function () { moved++; return remove.call(this); }; }
  toast('Synced', 'info');
  toast('Copied', 'info');
  assert.equal(moved, 0, 'a browser drops the focus of an element that is moved');
  assert.deepEqual(messages(), ['DeletedUndo', 'Copied']);
});

test('a switch that could not be saved goes back and says why', async () => {
  setView('diagnostics');
  await flush();
  const input = () => app().find((n) => n.tag === 'input' && n.attrs.type === 'checkbox');
  const set = storage.set;
  storage.set = async () => { throw new Error('Disk is full'); };
  input().checked = true;
  input().dispatch('change');
  await flush();
  storage.set = set;
  assert.deepEqual([input().checked, ctx.settings.diagnosticsEnabled], [false, false]);
  assert.match(messages().join(''), /Disk is full/);
});
