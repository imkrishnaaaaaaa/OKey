import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom } from './helpers.js';

const dom = installFakeDom();
const { renderWelcome } = await import('../src/extension/ui/views-auth.js');
// A fake Firebase: the welcome screen takes it as an argument, so these tests run on a fresh clone too.
const fakeAuth = (over = {}) => ({ ready: () => true, getUser: async () => null, googleReady: () => true, google: async () => { throw new Error('Google sign-in is not available here'); }, ...over });
const flush = () => new Promise((r) => setTimeout(r, 20));

test('a failed Google sign-in shows a message and gives the button back', async () => {
  const root = dom.createElement('div');
  renderWelcome({}, root, fakeAuth());
  const google = root.find((n) => n.tag === 'button' && n.children.some((c) => c.text === 'Continue with Google'));
  assert.ok(google, 'Google button is on the welcome screen');

  // Outside a browser the popup sign-in throws, which is the failure path.
  google.click();
  await flush();

  assert.notEqual(google.disabled, true, 'button is usable again');
  const toastBox = dom.body.find((n) => n.className === 'nb-toast-container');
  assert.ok(toastBox?.children.length >= 1, 'the user is told what went wrong');
});

// ---- double submit (F23) ----

import { Vault } from '../src/core/vault.js';
import { DecryptionError } from '../src/core/errors.js';
import { DEFAULT_SETTINGS } from '../src/core/constants.js';
import { MemoryStorage } from './helpers.js';

globalThis.requestAnimationFrame ??= (f) => f();
const { ctx, attachCore } = await import('../src/ui/app-core.js');
const { renderOnboarding, renderLock } = await import('../src/extension/ui/views-auth.js');

/** Type four digits into the first PIN box on screen. The 4th digit submits on its own. */
function typePin(root, digits, { thenEnter = true } = {}) {
  const cells = root.findAll((n) => n.tag === 'input' && n.className === 'nb-pin-cell');
  const group = cells.slice(-4); // the newest PIN group on screen
  group.forEach((cell, i) => { cell.value = digits[i]; cell.dispatch('input'); });
  // A user pressing Enter right after the 4th digit asks to submit a second time.
  if (thenEnter) group[3].dispatch('keydown', { key: 'Enter', preventDefault() {} });
}

function freshCore() {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  return { storage, vault };
}

test('onboarding creates the vault once, even if the PIN is submitted twice', async () => {
  const { vault } = freshCore();
  let setups = 0;
  const realSetup = vault.setup.bind(vault);
  vault.setup = (...a) => { setups++; return realSetup(...a); };

  const root = dom.createElement('div');
  renderOnboarding(ctx, root);
  typePin(root, '1234', { thenEnter: false }); // step 1: choose the PIN
  typePin(root, '1234');                        // step 2: confirm it, then Enter again
  await flush(); await flush();
  assert.equal(setups, 1);
});

test('one wrong PIN is one failed try, even if it is submitted twice', async () => {
  const { vault } = freshCore();
  await vault.setup('4242');
  vault.lock();
  let tries = 0;
  vault.unlock = async () => { tries++; await new Promise((r) => setTimeout(r, 5)); throw new DecryptionError('Incorrect master PIN'); };

  const root = dom.createElement('div');
  renderLock(ctx, root);
  typePin(root, '0000');
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(tries, 1);
});

test('Recover with key asks for the new PIN twice and does nothing if they differ', async () => {
  const { vault } = freshCore();
  await vault.setup('4242');
  vault.lock();
  let recovered = 0;
  vault.recoverWithMnemonic = async () => { recovered++; };
  vault.changeMasterPassword = async () => {};
  const root = dom.createElement('div');
  renderLock(ctx, root);
  root.find((n) => n.tag === 'button' && n.textContent === 'Use recovery key').click();
  root.find((n) => n.tag === 'textarea').value = 'word '.repeat(24).trim();
  const cells = root.findAll((n) => n.tag === 'input' && n.className === 'nb-pin-cell');
  assert.equal(cells.length, 8, 'two PIN boxes: new and confirm');
  const fill = (group, digits) => group.forEach((c, i) => { c.value = digits[i]; c.dispatch('input'); });
  fill(cells.slice(0, 4), '1234');
  fill(cells.slice(4), '1235');
  await flush();
  assert.equal(recovered, 0, 'a typo in the confirm box stops the recovery');
  assert.equal(cells.slice(4).map((c) => c.value).join(''), '', 'the confirm boxes are emptied so it can be retyped');
  assert.equal(cells.slice(0, 4).map((c) => c.value).join(''), '1234', 'the first PIN stays as typed');
});

test('Recover with key: the 4th digit of the new PIN moves the cursor to the first confirm box', async () => {
  const { vault } = freshCore();
  await vault.setup('4242');
  vault.lock();
  const root = dom.createElement('div');
  renderLock(ctx, root);
  root.find((n) => n.tag === 'button' && n.textContent === 'Use recovery key').click();
  const cells = root.findAll((n) => n.tag === 'input' && n.className === 'nb-pin-cell');
  cells.slice(0, 4).forEach((c, i) => { c.value = '1234'[i]; c.dispatch('input'); });
  assert.equal(dom.activeElement, cells[4]);
});

test('Recover with key: repeated clicks on errors keep a single toast pill', async () => {
  const { vault } = freshCore();
  await vault.setup('4242');
  vault.lock();
  const root = dom.createElement('div');
  renderLock(ctx, root);
  root.find((n) => n.tag === 'button' && n.textContent === 'Use recovery key').click();
  root.find((n) => n.tag === 'textarea').value = '';
  const btn = root.find((n) => n.tag === 'button' && n.textContent === 'Recover & set new PIN');
  btn.click(); btn.click(); btn.click();
  await flush();
  const toastBox = dom.body.find((n) => n.className === 'nb-toast-container');
  assert.equal(toastBox?.children.length, 1, 'error toast does not stack');
});

test('Recover with key offers "Forgot your 24 words?" and wipes a local-only vault after DELETE', async () => {
  const { vault } = freshCore();
  ctx.user = null;
  ctx.cloudSync = null;
  await vault.setup('4242');
  vault.lock();
  const root = dom.createElement('div');
  renderLock(ctx, root);
  root.find((n) => n.tag === 'button' && n.textContent === 'Use recovery key').click();
  const link = root.find((n) => n.tag === 'button' && n.textContent === 'Forgot your 24 words?');
  assert.ok(link, 'reset link is shown on Recover with key');
  link.click();
  assert.ok(!root.find((n) => n.tag === 'button' && n.textContent === 'Reset this device only & sign out'), 'no cloud option when offline');
  const del = root.find((n) => n.tag === 'button' && n.textContent === 'Delete everything and start fresh');
  const box = root.find((n) => n.tag === 'input' && n.attrs['aria-label'] === 'Type DELETE to confirm');
  assert.equal(del.disabled, true);
  box.value = 'DELETE'; box.dispatch('input');
  del.click();
  await flush();
  assert.equal((await vault.getState()).isSetup, false, 'local vault is erased');
  assert.match(textOf(dom.getElementById('app')), /Create your PIN/);
});

test('Recover with key (signed in): DELETE clears both cloud and local vault, and Cancel returns to Recover', async () => {
  const { vault } = freshCore();
  let cloudDeletes = 0;
  ctx.user = { uid: 'u1', email: 'a@b.com' };
  ctx.cloudSync = { startFresh: async () => { cloudDeletes++; } };
  await vault.setup('4242');
  vault.lock();
  const root = dom.createElement('div');
  renderLock(ctx, root);
  root.find((n) => n.tag === 'button' && n.textContent === 'Use recovery key').click();
  root.find((n) => n.tag === 'button' && n.textContent === 'Forgot your 24 words?').click();
  assert.ok(root.find((n) => n.tag === 'button' && n.textContent === 'Reset this device only & sign out'));
  root.find((n) => n.tag === 'button' && n.textContent === 'Cancel').click();
  assert.ok(root.find((n) => n.tag === 'button' && n.textContent === 'Recover & set new PIN'), 'Cancel goes back to Recover');
  root.find((n) => n.tag === 'button' && n.textContent === 'Forgot your 24 words?').click();
  const box = root.find((n) => n.tag === 'input' && n.attrs['aria-label'] === 'Type DELETE to confirm');
  const del = root.find((n) => n.tag === 'button' && n.textContent === 'Delete everything and start fresh');
  box.value = 'DELETE'; box.dispatch('input');
  del.click();
  await flush();
  assert.equal(cloudDeletes, 1);
  assert.equal((await vault.getState()).isSetup, false);
  ctx.user = null;
});

test('Recover with key (signed in): "Reset this device only & sign out" keeps cloud vault intact', async () => {
  const { vault } = freshCore();
  let cloudDeletes = 0;
  ctx.user = { uid: 'u1', email: 'a@b.com' };
  ctx.cloudSync = { startFresh: async () => { cloudDeletes++; } };
  await vault.setup('4242');
  vault.lock();
  const root = dom.createElement('div');
  renderLock(ctx, root);
  root.find((n) => n.tag === 'button' && n.textContent === 'Use recovery key').click();
  root.find((n) => n.tag === 'button' && n.textContent === 'Forgot your 24 words?').click();
  root.find((n) => n.tag === 'button' && n.textContent === 'Reset this device only & sign out').click();
  const confirm = dom.body.find((n) => n.tag === 'button' && n.textContent === 'Reset & sign out');
  assert.ok(confirm, 'asks for confirmation first');
  confirm.click();
  await flush();
  assert.equal(cloudDeletes, 0, 'cloud vault is not deleted');
  assert.equal((await vault.getState()).isSetup, false, 'local vault is erased');
  ctx.user = null;
});

// ---- forgot the 24 words: start fresh ----

async function startFreshScreen(over = {}) {
  freshCore();
  let calls = 0;
  ctx.cloudSync = { startFresh: async () => { calls++; if (over.fail) throw new Error('Network error'); }, ...over.sync };
  const { renderRestore } = await import('../src/extension/ui/views-auth.js');
  const root = dom.createElement('div');
  renderRestore(ctx, root);
  const link = root.find((n) => n.tag === 'button' && n.textContent === 'Forgot your 24 words?');
  return { root, link, calls: () => calls };
}
const textOf = (n) => (n.text ?? n.textContent ?? '') + ' ' + (n.children || []).map(textOf).join(' ');

test('Welcome back offers "Forgot your 24 words?", and the backup-file screen does not', async () => {
  const { link } = await startFreshScreen();
  assert.ok(link);
  const { renderRestore } = await import('../src/extension/ui/views-auth.js');
  const r2 = dom.createElement('div');
  renderRestore(ctx, r2, { mode: 'backup' });
  assert.ok(!r2.find((n) => n.tag === 'button' && n.textContent === 'Forgot your 24 words?'));
});

test('start fresh: a clear warning, and the delete button stays off until DELETE is typed', async () => {
  const { root, link, calls } = await startFreshScreen();
  link.click();
  assert.match(textOf(root), /deleted forever/i);
  assert.match(textOf(root), /another device/i, 'points to the safer way first');
  const del = root.find((n) => n.tag === 'button' && n.textContent === 'Delete everything and start fresh');
  const box = root.find((n) => n.tag === 'input' && n.attrs['aria-label'] === 'Type DELETE to confirm');
  assert.equal(del.disabled, true);
  box.value = 'delete'; box.dispatch('input');
  assert.equal(del.disabled, true, 'lower case is not enough');
  del.click(); await flush();
  assert.equal(calls(), 0);
  box.value = 'DELETE'; box.dispatch('input');
  assert.equal(del.disabled, false);
});

test('start fresh: one delete even on a double click, then the new-vault steps', async () => {
  const { root, link, calls } = await startFreshScreen();
  link.click();
  const del = root.find((n) => n.tag === 'button' && n.textContent === 'Delete everything and start fresh');
  const box = root.find((n) => n.tag === 'input' && n.attrs['aria-label'] === 'Type DELETE to confirm');
  box.value = 'DELETE'; box.dispatch('input');
  del.click(); del.click();
  await flush();
  assert.equal(calls(), 1);
  assert.match(textOf(dom.getElementById('app')), /Create your PIN/);
});

test('start fresh: a failed delete says so and lets the user try again', async () => {
  const { root, link, calls } = await startFreshScreen({ fail: true });
  link.click();
  const del = root.find((n) => n.tag === 'button' && n.textContent === 'Delete everything and start fresh');
  const box = root.find((n) => n.tag === 'input' && n.attrs['aria-label'] === 'Type DELETE to confirm');
  box.value = 'DELETE'; box.dispatch('input');
  del.click(); await flush();
  assert.equal(calls(), 1);
  assert.equal(del.disabled, false, 'the button is usable again');
  assert.match(textOf(dom.body), /Could not delete/);
});

// ---- Google sign-in inside the extension (F43) ----

const buttonWith = (root, text) => root.find((n) => n.tag === 'button' && (n.textContent === text || n.children.some((c) => c.text === text)));

test('in the extension, with no Google client id set, the welcome screen hides Google and offers email', () => {
  globalThis.chrome = { runtime: { id: 'x' }, identity: {} };
  try {
    const root = dom.createElement('div');
    renderWelcome({}, root, fakeAuth({ googleReady: () => false })); // what googleSignInReady says with the placeholder id
    assert.equal(buttonWith(root, 'Continue with Google'), null);
    assert.ok(buttonWith(root, 'Continue with email'), 'email stays available');
    assert.ok(buttonWith(root, 'Use OKey offline for now'), 'so does offline');
  } finally {
    delete globalThis.chrome;
  }
});

test('on the web the Google button is still there', () => {
  const root = dom.createElement('div');
  renderWelcome({}, root, fakeAuth());
  assert.ok(buttonWith(root, 'Continue with Google'));
});

test('Welcome: a late "already signed in" answer does not move a user who has left the screen', async () => {
  freshCore();
  let checked = 0;
  ctx.cloudSync = { hasCloudVault: async () => { checked++; return false; } };
  let answer;
  const root = dom.createElement('div');
  dom.body.append(root);
  renderWelcome({}, root, fakeAuth({ getUser: () => new Promise((r) => { answer = r; }) }));
  root.remove(); // the user tapped "Use OKey offline": the screen is gone
  answer({ uid: 'u1' });
  await flush();
  assert.equal(checked, 0);
});

test('the first-run tour shows one slide at a time, with one Next button, and Next then Next then Let\'s go', async () => {
  freshCore();
  const root = dom.createElement('div');
  dom.body.append(root);
  renderOnboarding(ctx, root);
  typePin(root, '1234', { thenEnter: false });
  typePin(root, '1234');
  // Making the vault takes a moment (key stretching). Wait for the recovery screen.
  for (let i = 0; i < 200 && !root.find((n) => n.classList?.contains('ok-word')); i++) await new Promise((r) => setTimeout(r, 50));
  // Recovery words: read them from the screen, type the three that are asked for.
  const wordOf = (n) => n.children.find((c) => c.text !== undefined)?.text;
  const words = root.findAll((n) => n.classList?.contains('ok-word')).map(wordOf);
  assert.equal(words.length, 24);
  const boxes = root.findAll((n) => n.tag === 'input' && /^Word \d+$/.test(n.attrs['aria-label'] || ''));
  boxes.forEach((b) => { b.value = words[Number(b.attrs['aria-label'].split(' ')[1]) - 1]; b.dispatch('input'); });
  root.find((n) => n.tag === 'button' && n.attrs.type === 'submit').click();
  await flush(); await flush();

  const count = (pred) => root.findAll(pred).length;
  const heads = () => count((n) => n.tag === 'h3' && n.className === 'ok-tour-h');
  const next = () => root.findAll((n) => n.tag === 'button' && (n.textContent === 'Next' || n.textContent === "Let's go"));
  assert.equal(heads(), 1, 'first slide');
  next()[0].click();
  next()[0].click();
  assert.equal(heads(), 1, 'one slide after two clicks');
  assert.equal(next().length, 1, 'one Next button');
  assert.equal(next()[0].textContent, "Let's go", 'last slide');
  assert.equal(count((n) => n.tag === 'button' && n.className === 'ok-dot-i'), 3, 'three dots');
  root.findAll((n) => n.className === 'ok-dot-i')[0].click(); // a dot, going back
  assert.equal(heads(), 1, 'a dot click also replaces the slide');
});
