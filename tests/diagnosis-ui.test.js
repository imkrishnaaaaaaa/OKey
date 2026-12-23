/** Screen findings of review.md (2026-12-24). The number in the name is the finding. */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, MemoryStorage } from './helpers.js';

const dom = installFakeDom();
dom.documentElement = dom.createElement('html');
globalThis.requestAnimationFrame ??= (f) => f();
globalThis.URL.createObjectURL = () => 'blob:x';
globalThis.URL.revokeObjectURL = () => {};
const { Vault } = await import('../src/core/vault.js');
const { DEFAULT_SETTINGS } = await import('../src/core/constants.js');
const { ctx, attachCore, setView, resetIdle, configureShell, lockNow } = await import('../src/ui/app-core.js');
const { resetVaultViewState, refreshVaultList } = await import('../src/extension/ui/views-vault.js');
const { closeModal } = await import('../src/ui/kit.js');
const { renderWelcome } = await import('../src/extension/ui/views-auth.js');

const flush = (ms = 25) => new Promise((r) => setTimeout(r, ms));
const app = () => dom.getElementById('app');
const byText = (root, label, tag = 'button') => root.find((n) => n.tag === tag && n.textContent === label);
const byLabel = (label) => app().find((n) => n.attrs?.['aria-label'] === label);
const dialog = () => dom.body.find((n) => n.className === 'nb-modal');
const toasts = () => dom.body.findAll((n) => n.className?.startsWith?.('nb-toast nb-toast-')).map((n) => n.children.map((c) => c.text ?? '').join('')).join('|');
const problem = () => app().findAll((n) => n.className === 'nb-field-error').map((n) => n.textContent).join('|');
const fieldBox = (label) => app().find((n) => n.className?.includes?.('nb-field') && n.find((x) => x.tag === 'label' && x.textContent.startsWith(label)))?.find((n) => n.tag === 'input');
const save = async () => { app().find((n) => n.tag === 'form').dispatch('submit'); await flush(60); };
const LOGIN = { siteName: 'GitHub', domain: 'github.com', username: 'octo', password: 'old-pass' };
let vault;

beforeEach(async () => {
  closeModal();
  resetVaultViewState();
  dom.body.findAll((n) => n.className === 'nb-toast-container').forEach((n) => n.replaceChildren());
  const storage = new MemoryStorage();
  vault = new Vault(storage);
  attachCore({ storage, vault });
  Object.assign(ctx, { settings: { ...DEFAULT_SETTINGS }, user: null, cloudSync: null });
  await vault.setup('4242');
  configureShell({});
  resetIdle.cancel();
});

test('N3: a failed favorite, pin or delete is said, and nothing is called done', async () => {
  const e = await vault.addEntry(LOGIN);
  let n = 0;
  const full = async () => { throw new Error(`Disk is full ${++n}`); };
  vault.updateEntry = full;
  vault.deleteEntry = full;
  vault.touchEntry = async () => { throw new Error('Disk is full'); }; // opening the item stays quiet
  for (const label of ['Favorite', 'Pin to top', 'Delete']) {
    setView('detail', e.id); await flush();
    byLabel(label).click(); await flush();
    if (label === 'Delete') { byText(dialog(), 'Delete').click(); await flush(); }
    assert.match(toasts(), new RegExp(`Disk is full ${n}`), label);
    assert.ok(n > 0);
    assert.doesNotMatch(toasts(), /Favorited|Deleted/);
  }
});

test('N4: an empty tab is not called an empty vault, and a tab that is gone goes back to All', async () => {
  const e = await vault.addEntry({ ...LOGIN, folder: 'Work' });
  setView('list'); await flush();
  byText(app(), 'Auth').click(); await flush();
  assert.equal(app().find((n) => n.textContent === 'Your vault is empty'), null);
  assert.ok(app().find((n) => /Nothing in/.test(n.textContent)));
  byText(app(), 'Work').click(); await flush();
  await vault.updateEntry(e.id, { folder: '' });
  refreshVaultList(); await flush();
  assert.equal(byText(app(), 'All').attrs['aria-selected'], 'true');
  assert.equal(app().findAll((n) => n.className?.startsWith?.('ok-entry ')).length, 1);
});

test('N5: a hidden custom field stays masked on the screen and in the form, and keeps its mark', async () => {
  const e = await vault.addEntry({ ...LOGIN, customFields: [{ label: 'Secret answer', value: 'blue', hidden: true }, { label: 'Shop', value: 'main', hidden: false }] });
  setView('detail', e.id); await flush();
  assert.equal(app().find((n) => n.textContent === 'blue'), null);
  assert.ok(app().find((n) => n.textContent === 'main'));
  byLabel('Reveal secret answer').click();
  assert.ok(app().find((n) => n.textContent === 'blue'));
  setView('edit', e.id); await flush();
  assert.equal(app().find((n) => n.tag === 'input' && n.value === 'blue').attrs.type, 'password');
  app().find((n) => n.tag === 'input' && n.value === 'main').value = 'second';
  await save();
  assert.deepEqual(vault.getEntries()[0].customFields, [{ label: 'Secret answer', value: 'blue', hidden: true }, { label: 'Shop', value: 'second', hidden: false }]);
});

test('N6: a custom field with a value but no label is not dropped in silence, an empty row is', async () => {
  setView('edit'); await flush();
  fieldBox('Site name').value = 'A'; fieldBox('Password').value = 'p';
  byText(app(), '+ Add field').click(); byText(app(), '+ Add field').click();
  const boxes = () => app().findAll((n) => n.attrs?.placeholder === 'Value');
  boxes()[0].value = 'lost?';
  await save();
  assert.equal(vault.getEntries().length, 0);
  assert.match(problem(), /name/);
  app().findAll((n) => n.attrs?.placeholder === 'Label')[0].value = 'Kept';
  await save();
  assert.deepEqual(vault.getEntries()[0].customFields.map((f) => f.label), ['Kept']);
});

test('N8: a bulk export warns first, and a cancelled save keeps the selection and says nothing', async () => {
  await vault.addEntry(LOGIN);
  let saved = false;
  globalThis.Capacitor = { isNativePlatform: () => true, Plugins: { OKeyNative: { saveFile: async () => ({ saved }), autofillStatus: async () => ({}) } } };
  try {
    setView('list'); await flush();
    app().find((n) => n.className?.startsWith?.('ok-entry ')).dispatch('contextmenu'); await flush();
    byText(app(), 'Export (1)').click(); await flush();
    assert.match(JSON.stringify(dialog(), (k, v) => (['parent', 'handlers'].includes(k) ? undefined : v)), /not encrypted/i);
    byText(dialog(), 'Export').click(); await flush();
    assert.doesNotMatch(toasts(), /Exported/);
    assert.ok(byText(app(), 'Export (1)'), 'still selected');
    saved = true;
    byText(app(), 'Export (1)').click(); await flush();
    byText(dialog(), 'Export').click(); await flush();
    assert.match(toasts(), /Exported/);
  } finally { delete globalThis.Capacitor; }
});

test('N9: turning a login into a note asks before its password is erased', async () => {
  const e = await vault.addEntry(LOGIN);
  const toNote = async () => {
    setView('edit', e.id); await flush();
    byText(app(), 'Note').click();
    await save();
  };
  await toNote();
  assert.match(dialog().find((n) => /erase/i.test(n.textContent)).textContent, /website, username and password/);
  byText(dialog(), 'Cancel').click(); await flush();
  assert.equal(vault.getEntries()[0].password, 'old-pass');
  await save();
  byText(dialog(), 'Erase and save').click(); await flush(60);
  assert.equal(vault.getEntries()[0].entryType, 'note');
  // A new item has nothing to lose.
  setView('edit'); await flush();
  byText(app(), 'Note').click(); fieldBox('Site name').value = 'Plain note';
  await save();
  assert.equal(dialog(), null);
  assert.equal(vault.getEntries().length, 2);
});

test('N19: every box in the edit form and every switch in Settings has a name for screen readers', async () => {
  const unnamed = () => app().findAll((n) => ['input', 'textarea'].includes(n.tag) && n.attrs.type !== 'file' && !n.attrs['aria-label']).map((n) => n.attrs.placeholder || n.attrs.title || n.attrs.type);
  setView('settings'); await flush();
  assert.deepEqual(unnamed(), []);
  assert.ok(app().find((n) => n.attrs?.['aria-label'] === 'Auto-submit after fill'));
  setView('edit'); await flush();
  byText(app(), '+ Add field').click();
  assert.deepEqual(unnamed(), []);
  assert.equal(fieldBox('Password').attrs['aria-label'], 'Password');
});

test('S3: revealing the password also changes the name that screen readers hear', async () => {
  const e = await vault.addEntry(LOGIN);
  await vault.updateEntry(e.id, { password: 'new-pass' });
  setView('detail', e.id); await flush();
  byLabel('Reveal password').click();
  assert.ok(byLabel('Hide password'));
  byLabel('Reveal old password').click();
  assert.ok(byLabel('Hide old password'));
  assert.ok(app().find((n) => n.textContent === 'old-pass'));
});

test('S5: the line under the welcome form changes together with its button', async () => {
  const root = dom.createElement('div');
  renderWelcome(ctx, root, { ready: () => true, googleReady: () => false, getUser: async () => null });
  byText(root, 'Continue with email').click();
  byText(root, 'Create account').click();
  assert.ok(root.find((n) => n.textContent === 'Have an account?'));
  assert.equal(root.find((n) => n.textContent === 'New here?'), null);
});

test('S8: CVV and card PIN are masked while editing, and a wrong month or a cut CVV is refused', async () => {
  setView('edit'); await flush();
  byText(app(), 'Card').click();
  assert.equal(fieldBox('CVV').attrs.type, 'password');
  assert.equal(fieldBox('Card PIN').attrs.type, 'password');
  fieldBox('Site name').value = 'Visa'; fieldBox('Card number').value = '4111111111111111';
  fieldBox('Expiry month').value = '99';
  await save();
  assert.match(problem(), /month/);
  fieldBox('Expiry month').value = '8'; fieldBox('CVV').value = '12345';
  await save();
  assert.match(problem(), /CVV/);
  assert.equal(vault.getEntries().length, 0);
  fieldBox('CVV').value = '123';
  await save();
  assert.equal(vault.getEntries()[0].card.cvv, '123');
});

test('S11: locking one tab locks the others', async () => {
  const other = new BroadcastChannel('okey-lock');
  const heard = new Promise((r) => { other.onmessage = (e) => r(e.data); });
  await lockNow();
  assert.equal(await heard, 'lock');
  await vault.unlock('4242');
  setView('list');
  other.postMessage('lock');
  await flush(80);
  assert.equal(vault.isUnlocked(), false);
  other.close();
});
