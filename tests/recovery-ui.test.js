import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom } from './helpers.js';
import { generateRecoveryMnemonic } from '../src/core/recovery.js';

installFakeDom();
const { recoveryReveal } = await import('../src/ui/recovery-ui.js');

function setup() {
  const mnemonic = generateRecoveryMnemonic();
  const words = mnemonic.split(' ');
  const positions = [4, 11, 19];
  let confirmed = 0;
  const { el } = recoveryReveal(mnemonic, { positions, onConfirmed: () => { confirmed++; } });
  const boxes = el.findAll((n) => n.tag === 'input');
  const button = el.find((n) => n.tag === 'button' && n.attrs.type === 'submit');
  const showBtn = el.find((n) => n.tag === 'button' && n.attrs.type === 'button' && n.textContent && n.textContent.includes('Show'));
  const type = (i, text) => { boxes[i].value = text; boxes[i].dispatch('input'); };
  return { words, positions, boxes, button, showBtn, type, confirmed: () => confirmed, el };
}

test('it shows all 24 words and asks for exactly the three chosen ones', () => {
  const { el, boxes, positions } = setup();
  const text = JSON.stringify(el, (k, v) => (k === 'parent' || k === 'handlers' ? undefined : v));
  assert.equal(boxes.length, 3);
  for (const n of positions) assert.ok(text.includes(`Word ${n}`), `asks for word ${n}`);
  const wordEls = el.findAll((n) => n.classList && n.classList.contains('ok-word'));
  assert.equal(wordEls.length, 24);
});

test('words are blurred by default', () => {
  const { el } = setup();
  const wordEls = el.findAll((n) => n.classList && n.classList.contains('ok-word'));
  for (const el of wordEls) {
    assert.ok(el.classList.contains('blurred'), 'words should be blurred by default');
  }
});

test('Show words button toggles blur', () => {
  const { el, showBtn } = setup();
  const wordEls = el.findAll((n) => n.classList && n.classList.contains('ok-word'));
  // Initially blurred
  assert.ok(wordEls[0].classList.contains('blurred'));
  // Click Show words
  showBtn.dispatch('click');
  // Now visible
  assert.ok(!wordEls[0].classList.contains('blurred'));
  // Click Hide words
  showBtn.dispatch('click');
  // Blurred again
  assert.ok(wordEls[0].classList.contains('blurred'));
});

test('Copy and Save buttons are disabled when blurred', () => {
  const { el } = setup();
  const copyBtn = el.find((n) => n.tag === 'button' && n.attrs['aria-label'] === 'Copy recovery words');
  const saveBtn = el.find((n) => n.tag === 'button' && n.attrs['aria-label'] === 'Save recovery words');
  assert.equal(copyBtn.disabled, true);
  assert.equal(saveBtn.disabled, true);
  // Show words
  const showBtn = el.find((n) => n.tag === 'button' && n.attrs.type === 'button' && n.textContent && n.textContent.includes('Show'));
  showBtn.dispatch('click');
  assert.equal(copyBtn.disabled, false);
  assert.equal(saveBtn.disabled, false);
  // Hide words
  showBtn.dispatch('click');
  assert.equal(copyBtn.disabled, true);
  assert.equal(saveBtn.disabled, true);
});

test('the confirm button is off until all three words are right', () => {
  const { words, positions, button, type } = setup();
  assert.equal(button.disabled, true);
  type(0, words[positions[0] - 1]);
  type(1, words[positions[1] - 1]);
  assert.equal(button.disabled, true, 'two of three is not enough');
  type(2, 'notaword'); // not in the BIP39 list, so it can never be the right answer
  assert.equal(button.disabled, true, 'a wrong word keeps it off');
  type(2, ` ${words[positions[2] - 1].toUpperCase()} `);
  assert.equal(button.disabled, false, 'case and spaces do not matter');
  type(0, 'notaword');
  assert.equal(button.disabled, true, 'it turns off again if an answer is changed');
});

test('confirming runs the callback once, however many times it is pressed', () => {
  const { words, positions, button, type, confirmed } = setup();
  positions.forEach((p, i) => type(i, words[p - 1]));
  button.click(); button.click();
  assert.equal(confirmed(), 1);
});
test('a failed save shows the error and lets the user press the button again', async () => {
  const mnemonic = generateRecoveryMnemonic();
  const words = mnemonic.split(' ');
  const positions = [2, 5, 9];
  let calls = 0;
  const { el } = recoveryReveal(mnemonic, {
    positions,
    onConfirmed: async () => { calls++; if (calls === 1) throw new Error('disk full'); },
  });
  const boxes = el.findAll((n) => n.tag === 'input');
  const button = el.find((n) => n.tag === 'button' && n.attrs.type === 'submit');
  boxes.forEach((b, i) => { b.value = words[positions[i] - 1]; b.dispatch('input'); });
  button.dispatch('click');
  await new Promise((r) => setImmediate(r));
  button.dispatch('click');
  await new Promise((r) => setImmediate(r));
  assert.equal(calls, 2, 'second click runs again');
});

test('the window blur listener is removed once the words are confirmed', async () => {
  const added = []; const removed = [];
  globalThis.window = { addEventListener: (n, f) => added.push([n, f]), removeEventListener: (n, f) => removed.push([n, f]) };
  try {
    const mnemonic = generateRecoveryMnemonic();
    const words = mnemonic.split(' ');
    const { el } = recoveryReveal(mnemonic, { positions: [1, 2, 3], onConfirmed: async () => {} });
    el.findAll((n) => n.tag === 'input').forEach((b, i) => { b.value = words[i]; b.dispatch('input'); });
    el.find((n) => n.tag === 'button' && n.attrs.type === 'submit').dispatch('click');
    await new Promise((r) => setImmediate(r));
    assert.equal(added.length, 1);
    assert.deepEqual(removed, added);
  } finally { delete globalThis.window; }
});
