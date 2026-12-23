import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findSubmitButton } from '../src/extension/content/submit-button.js';

/** A tiny page tree. Each node: { kids, label, type, hidden }. Buttons are nodes with `button: true`. */
function tree(root) {
  const parents = new Map();
  (function link(n) { for (const k of n.kids || []) { parents.set(k, n); link(k); } })(root);
  const all = (n) => (n.kids || []).flatMap((k) => [k, ...all(k)]);
  return {
    parent: (n) => parents.get(n) || null,
    buttons: (n) => all(n).filter((x) => x.button),
    label: (b) => b.label || '',
    type: (b) => b.type || '',
    visible: (b) => !b.hidden,
    sameForm: (anchor, b) => b.formOf === anchor,
  };
}
const btn = (label, over = {}) => ({ button: true, label, type: 'button', ...over });
// Wrap a node in `levels` plain parents, like the deep div nesting real pages use.
const nest = (node, levels) => { let n = node; for (let i = 0; i < levels; i++) n = { kids: [n] }; return n; };

test('Google email step: finds "Next" 13 parents up, skips "Forgot email?" and the hidden captcha button', () => {
  // Shape taken from the real accounts.google.com page: the closer buttons are
  // "Forgot email?" and a hidden "Listen" captcha button, "Next" is far above.
  const email = { kind: 'input' };
  const captcha = btn('Listen and type the numbers you hear', { hidden: true });
  const forgot = btn('Forgot email?');
  const inner = { kids: [nest(email, 4), forgot, nest(captcha, 3)] };
  const next = btn('Next');
  const create = btn('Create account');
  const root = { kids: [nest(inner, 8), { kids: [next] }, { kids: [create] }] };
  assert.equal(findSubmitButton(email, tree(root)), next);
});

test('Google password step: "Next" wins over "Forgot password?" that comes first on the page', () => {
  const pw = { kind: 'input' };
  const forgot = btn('Forgot password?');
  const next = btn('Next');
  const root = { kids: [nest(pw, 6), { kids: [forgot, next] }] };
  assert.equal(findSubmitButton(pw, tree(root)), next);
});

test('2FA code step: "Next" wins over "Try another way"', () => {
  const code = { kind: 'input' };
  const another = btn('Try another way');
  const next = btn('Next');
  const root = { kids: [nest(code, 3), another, next] };
  assert.equal(findSubmitButton(code, tree(root)), next);
});

test('a plain form: the submit button is found even with an odd label', () => {
  const pw = { kind: 'input' };
  const go = btn('→', { type: 'submit', formOf: pw });
  assert.equal(findSubmitButton(pw, tree({ kids: [pw, go] })), go);
});

test('the nearest login button wins over one further up the page', () => {
  const pw = { kind: 'input' };
  const near = btn('Log in');
  const far = btn('Sign in');
  const root = { kids: [{ kids: [pw, near] }, far] };
  assert.equal(findSubmitButton(pw, tree(root)), near);
});

test('buttons OKey must never press for the user are skipped', () => {
  const pw = { kind: 'input' };
  for (const label of ['Sign in with Google', 'Continue with Apple', 'Sign up', 'Create account', 'Show password',
    'Forgot password?', 'Back', 'Cancel', 'Resend code', 'Search', 'Use a passkey', 'Accept all and continue', 'Agree']) {
    assert.equal(findSubmitButton(pw, tree({ kids: [pw, btn(label, { type: 'submit' })] })), null, label);
  }
});

test('no login button anywhere: null, so the caller falls back to one Enter key press', () => {
  const pw = { kind: 'input' };
  assert.equal(findSubmitButton(pw, tree({ kids: [pw, btn('Help')] })), null);
});

test('an icon button beside the box is never pressed, the real login button further up is', () => {
  // A <button> with no type attribute reports type "submit", so the type alone proves nothing.
  for (const label of ['Toggle password visibility', 'Clear', 'Reveal', 'Open menu', 'Close', '', '\u00d7', '\u{1F441}']) {
    const pw = { kind: 'input' };
    const icon = btn(label, { type: 'submit' });
    const go = btn('Sign in');
    assert.equal(findSubmitButton(pw, tree({ kids: [{ kids: [pw, icon] }, go] })), go, JSON.stringify(label));
  }
});

test('a page with no login button presses nothing, however many other buttons it has', () => {
  const pw = { kind: 'input' };
  const root = { kids: [{ kids: [pw] }, btn('Open menu', { type: 'submit' }), btn('', { type: 'submit' }), btn('Delete', { type: 'submit' })] };
  assert.equal(findSubmitButton(pw, tree(root)), null);
});

test('a submit button with other wording is pressed only when it belongs to the box\'s own form', () => {
  const pw = { kind: 'input' };
  const enter = btn('Enter the site', { type: 'submit', formOf: pw });
  assert.equal(findSubmitButton(pw, tree({ kids: [{ kids: [pw, btn('Toggle password', { type: 'submit', formOf: pw })] }, enter] })), enter);
});

test('two unknown submit buttons in one form: OKey does not guess', () => {
  const pw = { kind: 'input' };
  const root = { kids: [pw, btn('Weiter', { type: 'submit', formOf: pw }), btn('Abbrechen', { type: 'submit', formOf: pw })] };
  assert.equal(findSubmitButton(pw, tree(root)), null);
});
