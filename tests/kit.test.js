import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom } from './helpers.js';

const dom = installFakeDom();
const { switchRow: __swr, h, toast, openModal, closeModal, confirmModal, copyValue, setClipboardPolicy, dropdown, pinInput } = await import('../src/ui/kit.js');

const overlays = () => dom.body.children.filter((c) => c.className === 'nb-overlay');
const button = (label) => dom.body.find((n) => n.tag === 'button' && n.textContent === label);

test('openModal shows one dialog and close() removes it with its key listener', () => {
  const m = openModal([h('p', { text: 'hello' })]);
  assert.equal(overlays().length, 1);
  assert.equal(dom.listenerCount('keydown'), 1);
  m.close();
  assert.equal(overlays().length, 0);
  assert.equal(dom.listenerCount('keydown'), 0);
});

test('opening a second dialog closes the first', () => {
  openModal([h('p', { text: 'one' })]);
  openModal([h('p', { text: 'two' })]);
  assert.equal(overlays().length, 1);
  assert.equal(dom.listenerCount('keydown'), 1);
  closeModal();
});

test('closeModal closes whatever is open, and does nothing when nothing is', () => {
  closeModal();
  openModal([h('p', { text: 'x' })]);
  closeModal();
  assert.equal(overlays().length, 0);
  assert.equal(dom.listenerCount('keydown'), 0);
  closeModal();
});

test('Escape closes the dialog', () => {
  openModal([h('p', { text: 'x' })]);
  dom.dispatch('keydown', { key: 'Escape' });
  assert.equal(overlays().length, 0);
});

test('confirmModal answers true on Confirm and false on Cancel', async () => {
  const yes = confirmModal('Sure?', { confirmLabel: 'Do it' });
  button('Do it').click();
  assert.equal(await yes, true);
  const no = confirmModal('Sure?');
  button('Cancel').click();
  assert.equal(await no, false);
  assert.equal(overlays().length, 0);
});

test('confirmModal answers false when Escape, a click outside, or another dialog closes it', async () => {
  const viaEsc = confirmModal('Sure?');
  dom.dispatch('keydown', { key: 'Escape' });
  assert.equal(await viaEsc, false);

  const viaOutside = confirmModal('Sure?');
  const overlay = overlays()[0];
  overlay.dispatch('click', { target: overlay });
  assert.equal(await viaOutside, false);

  const replaced = confirmModal('Sure?');
  openModal([h('p', { text: 'other' })]);
  assert.equal(await replaced, false);
  closeModal();
});

// ---- clipboard clearing (F20) ----

/** A clipboard we can read and set, standing in for navigator.clipboard. */
function fakeClipboard({ canRead = true } = {}) {
  const board = { text: '' };
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (t) => { board.text = t; },
      readText: async () => { if (!canRead) throw new Error('denied'); return board.text; },
    },
  });
  return board;
}
const flush = () => new Promise((r) => setImmediate(r));

// Runs before the other clipboard tests: Node's fake timers mix up leftover toast timers of earlier tests.
test('a page in the background clears the clipboard when the user comes back to it', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const board = fakeClipboard();
  let focused = false;
  const write = navigator.clipboard.writeText;
  navigator.clipboard.writeText = async (t) => { if (!focused) throw new Error('Document is not focused'); return write(t); };
  const win = new EventTarget();
  globalThis.window = win;
  document.hasFocus = () => focused;
  try {
    setClipboardPolicy({ seconds: () => 30, remote: null });
    focused = true;
    await copyValue('s3cret');
    focused = false; // the user went to another tab to paste
    mock.timers.tick(30_000); await flush();
    assert.equal(board.text, 's3cret', 'a page without focus cannot clear it');
    focused = true;
    win.dispatchEvent(new Event('focus')); await flush();
    assert.equal(board.text, '');
    board.text = 'a shopping list';
    win.dispatchEvent(new Event('focus')); await flush();
    assert.equal(board.text, 'a shopping list', 'only once');
  } finally { delete globalThis.window; delete document.hasFocus; mock.timers.reset(); }
});

test('a copied value is cleared after the set time', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const board = fakeClipboard();
  setClipboardPolicy({ seconds: () => 30, remote: null });
  await copyValue('s3cret', 'Password copied');
  assert.equal(board.text, 's3cret');
  mock.timers.tick(29_000); await flush();
  assert.equal(board.text, 's3cret');
  mock.timers.tick(1_000); await flush();
  assert.equal(board.text, '');
  mock.timers.reset();
});

test('something the user copied afterwards is not wiped', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const board = fakeClipboard();
  setClipboardPolicy({ seconds: () => 30, remote: null });
  await copyValue('s3cret');
  board.text = 'a shopping list';
  mock.timers.tick(30_000); await flush();
  assert.equal(board.text, 'a shopping list');
  mock.timers.reset();
});

test('the clipboard is cleared even when the page may not read it', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const board = fakeClipboard({ canRead: false });
  setClipboardPolicy({ seconds: () => 30, remote: null });
  await copyValue('s3cret');
  mock.timers.tick(30_000); await flush();
  assert.equal(board.text, '');
  mock.timers.reset();
});

test('a second copy restarts the clock and only the newest value is cleared', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const board = fakeClipboard();
  setClipboardPolicy({ seconds: () => 30, remote: null });
  await copyValue('first');
  mock.timers.tick(20_000);
  await copyValue('second');
  mock.timers.tick(20_000); await flush();
  assert.equal(board.text, 'second');
  mock.timers.tick(10_000); await flush();
  assert.equal(board.text, '');
  mock.timers.reset();
});

test('the extension is told to clear too, because its popup may be closed by then', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  fakeClipboard();
  const told = [];
  setClipboardPolicy({ seconds: () => 45, remote: (text, secs) => told.push([text, secs]) });
  await copyValue('s3cret');
  assert.deepEqual(told, [['s3cret', 45]]);
  mock.timers.reset();
});

test('recovery words stay on the clipboard, they are the only copy', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const board = fakeClipboard();
  const told = [];
  setClipboardPolicy({ seconds: () => 30, remote: (text, secs) => told.push([text, secs]) });
  await copyValue('word word word', 'Recovery key copied', { clearAfter: false });
  assert.equal(board.text, 'word word word');
  mock.timers.tick(60_000); await flush();
  assert.equal(board.text, 'word word word', 'never cleared');
  assert.deepEqual(told, [], 'the extension is not asked to clear it either');
  mock.timers.reset();
});

test('a newer copy cancels a clear that was waiting for the user to come back', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const board = fakeClipboard({ canRead: false });
  let focused = true;
  const win = new EventTarget();
  globalThis.window = win;
  document.hasFocus = () => focused;
  try {
    setClipboardPolicy({ seconds: () => 30, remote: null });
    await copyValue('first');
    focused = false;
    mock.timers.tick(30_000); await flush();
    focused = true;
    await copyValue('word word word', 'Recovery key copied', { clearAfter: false });
    win.dispatchEvent(new Event('focus')); await flush();
    assert.equal(board.text, 'word word word');
  } finally { delete globalThis.window; delete document.hasFocus; mock.timers.reset(); }
});

test('in the Android app the phone copies and clears, not the page', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const board = fakeClipboard();
  const calls = [];
  setClipboardPolicy({ seconds: () => 45, remote: null, native: async (text, secs) => { calls.push([text, secs]); } });
  await copyValue('s3cret');
  await copyValue('word word word', 'Copied', { clearAfter: false });
  mock.timers.tick(60_000); await flush();
  assert.deepEqual(calls, [['s3cret', 45], ['word word word', 0]]);
  assert.equal(board.text, '', 'the page clipboard is never used');
  setClipboardPolicy({ native: null });
  mock.timers.reset();
});

// ---- dropdown listeners (F25) ----

test('a dropdown holds a document click listener only while it is open', () => {
  const before = dom.listenerCount('click');
  const dd = dropdown({ options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], value: 'a' });
  dom.body.append(dd.el);
  assert.equal(dom.listenerCount('click'), before, 'closed: no listener');

  dd.el.children[0].click(); // open
  assert.equal(dom.listenerCount('click'), before + 1);
  dd.el.children[0].click(); // close
  assert.equal(dom.listenerCount('click'), before);
  dd.el.remove();
});

test('many dropdowns that are never opened leave no listeners behind', () => {
  const before = dom.listenerCount('click');
  for (let i = 0; i < 20; i++) dropdown({ options: [{ value: 'a', label: 'A' }], value: 'a' });
  assert.equal(dom.listenerCount('click'), before);
});

test('an open dropdown closes on a click outside, and cleans up if its screen was replaced', () => {
  const before = dom.listenerCount('click');
  const dd = dropdown({ options: [{ value: 'a', label: 'A' }], value: 'a' });
  dom.body.append(dd.el);
  dd.el.children[0].click(); // open
  dd.el.remove();            // the screen changes while it is open
  dom.dispatch('click', { target: dom.body });
  assert.equal(dom.listenerCount('click'), before);
});

test('a copy that must stay (recovery words) cancels the remote clear of the older copy', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const board = fakeClipboard();
  const calls = [];
  setClipboardPolicy({ seconds: () => 30, remote: () => calls.push('schedule'), cancel: () => calls.push('cancel') });
  await copyValue('password');
  await copyValue('word1 word2', 'Copied', { clearAfter: false });
  assert.deepEqual(calls, ['schedule', 'cancel']);
  mock.timers.tick(30_000); await flush();
  assert.equal(board.text, 'word1 word2');
  mock.timers.reset();
  setClipboardPolicy({ seconds: () => 30, remote: null, cancel: null });
});

// ---- dialog keyboard focus (F74) ----
const keyOn = (key, extra = {}) => { let stopped = false; dom.dispatch('keydown', { key, preventDefault() { stopped = true; }, ...extra }); return stopped; };

test('a dialog takes focus when it opens, traps Tab, and gives focus back on close', () => {
  const opener = h('button', { text: 'open' });
  dom.body.append(opener);
  opener.focus();
  const a = h('button', { text: 'A' });
  const b = h('button', { text: 'B' });
  const m = openModal([a, b]);
  assert.equal(dom.activeElement, a, 'first control has focus');
  b.focus();
  assert.equal(keyOn('Tab'), true, 'Tab on the last control is caught');
  assert.equal(dom.activeElement, a, 'and wraps to the first');
  assert.equal(keyOn('Tab', { shiftKey: true }), true, 'Shift+Tab on the first control is caught');
  assert.equal(dom.activeElement, b, 'and wraps to the last');
  m.close();
  assert.equal(dom.activeElement, opener, 'focus returns to the opener');
});

test('a destructive confirm starts on Cancel, so Enter cannot delete', () => {
  confirmModal('Delete it?', { danger: true, confirmLabel: 'Delete' });
  assert.equal(dom.activeElement.textContent, 'Cancel');
  closeModal();
});

test('h() sets CSS custom properties with setProperty, so --av-hue really applies', () => {
  const real = document.createElement;
  const set = [];
  document.createElement = (t) => { const el = real(t); el.style = { setProperty: (k, v) => set.push([k, v]) }; return el; };
  try { h('div', { style: { '--av-hue': '200', color: 'red' } }); } finally { document.createElement = real; }
  assert.deepEqual(set, [['--av-hue', '200']]);
});

// ---- profile photo (F102) ----
test('the profile photo is asked for with no referrer, and falls back to the first letter if it fails', async () => {
  const { avatarImage } = await import('../src/ui/kit.js');
  const av = avatarImage('https://lh3.googleusercontent.com/a/x', 'M', { class: 'ok-acct-img' });
  const img = av.find((n) => n.tag === 'img');
  assert.equal(img.attrs.referrerpolicy, 'no-referrer', 'Google refuses the image when the page address is sent');
  img.dispatch('error');
  assert.equal(av.find((n) => n.tag === 'img'), null, 'the broken image is gone');
  assert.match(av.textContent + av.children.map((c) => c.text ?? '').join(''), /M/, 'the letter shows instead');
  const plain = avatarImage('', 'Q', { class: 'ok-acct-img' });
  assert.equal(plain.find((n) => n.tag === 'img'), null);
});

// ---- one toast at a time (F112) ----
test('the same message twice gives one pill, and a new message replaces the old one', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const pills = () => dom.body.findAll((n) => n.className?.startsWith?.('nb-toast ')).length;
    dom.body.findAll((n) => n.className?.startsWith?.('nb-toast ')).forEach((n) => n.remove()); // leftovers of earlier tests
    toast('Same', 'error'); toast('Same', 'error');
    assert.equal(pills(), 1, 'same text: one pill');
    toast('Different', 'info');
    assert.equal(pills(), 1, 'a new message replaces the old pill');
    mock.timers.tick(2400); // starts exit animation (400 ms removal delay)
    toast('Again', 'error');
    assert.equal(pills(), 1, 'a rapid click during exit replaces the fading pill');
  } finally { mock.timers.reset(); }
});

test('dialogs have an accessible name: the heading, or the message of a confirm (F111)', () => {
  const m = openModal([h('h3', { text: 'Change master PIN' }), h('p', { text: 'x' })]);
  const heading = m.el.find((n) => n.tag === 'h3');
  assert.ok(heading.id, 'the heading has an id');
  assert.equal(m.el.attrs['aria-labelledby'], heading.id);
  closeModal();
  confirmModal('Delete this login?', { danger: true });
  const dlg = dom.body.find((n) => n.attrs?.role === 'dialog');
  assert.equal(dlg.attrs['aria-label'], 'Delete this login?');
  closeModal();
});

test('timeAgo says how long ago in plain words', async () => {
  const { timeAgo } = await import('../src/ui/kit.js');
  const now = 1_000_000_000;
  assert.equal(timeAgo(now - 20_000, now), 'just now');
  assert.equal(timeAgo(now - 60_000, now), '1 min ago');
  assert.equal(timeAgo(now - 5 * 60_000, now), '5 min ago');
  assert.equal(timeAgo(now - 3 * 3_600_000, now), '3 hours ago');
  assert.equal(timeAgo(now - 3 * 86_400_000, now), '3 days ago');
  assert.equal(timeAgo(0, now), 'never');
});

test('a switch row carries the class the Settings card styles, so it lines up with the other rows (F113)', () => {
  const row = switchRowFor();
  assert.match(row.className, /ok-switch-row/);
  function switchRowFor() { return __swr('Label', true, () => {}, 'hint'); }
});

test('pinInput supports clicking the group gap, ArrowLeft/ArrowRight, and Enter', () => {
  let submits = 0;
  const p = pinInput({ autoFocus: false, onSubmit: () => submits++ });
  p.cells.forEach((c) => { c.value = ''; });
  p.el.dispatch('click', { target: p.el });
  assert.equal(dom.activeElement, p.cells[0], 'clicking gap focuses first empty box');

  p.cells[0].value = '1'; p.cells[0].dispatch('input');
  assert.equal(dom.activeElement, p.cells[1]);
  p.cells[1].dispatch('keydown', { key: 'ArrowLeft', preventDefault() {} });
  assert.equal(dom.activeElement, p.cells[0], 'ArrowLeft moves back');
  p.cells[0].dispatch('keydown', { key: 'ArrowRight', preventDefault() {} });
  assert.equal(dom.activeElement, p.cells[1], 'ArrowRight moves forward');

  p.cells[1].value = '2';
  p.cells[2].value = '3';
  p.cells[3].value = '4';
  p.cells[3].dispatch('keydown', { key: 'Enter', preventDefault() {} });
  assert.equal(submits, 1, 'Enter submits a complete PIN');
});

test('dropdown closes on Escape without closing its enclosing modal', () => {
  const dd = dropdown({ options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], value: 'a', onchange: () => {} });
  let closed = false;
  openModal([dd.el], { onClose: () => { closed = true; }, label: 'Test' });
  const trigger = dd.el.find((n) => n.className === 'nb-select-display');
  const menu = dd.el.find((n) => n.className === 'nb-menu');
  trigger.click();
  assert.equal(menu.hidden, false);
  dom.dispatch('keydown', { key: 'Escape' });
  assert.equal(menu.hidden, true, 'dropdown closes on Escape');
  assert.equal(closed, false, 'modal stays open when dropdown handles Escape');
  closeModal();
});
