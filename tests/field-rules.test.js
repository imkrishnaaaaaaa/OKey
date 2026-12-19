import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOtpFieldLike, isNewPasswordField, looksLikeLoginBox, guessUsername, isDigitBox } from '../src/extension/content/field-kinds.js';
import { createFillGuard, mayAutoSubmit, sessionWindowOpen, badgeAction } from '../src/extension/content/fill-guard.js';

const input = (over = {}) => ({ tagName: 'INPUT', type: 'text', name: '', id: '', autocomplete: '', ...over });

test('real one-time-code boxes are recognised', () => {
  for (const over of [
    { autocomplete: 'one-time-code' }, { name: 'otp' }, { id: 'user_otp' }, { name: 'totp-input' },
    { name: 'verification_code' }, { id: 'verificationCode' },
    { name: 'authcode' }, { name: 'mfa' }, { id: '2fa' }, { name: 'one_time_code' },
  ]) assert.equal(isOtpFieldLike(input(over)), true, JSON.stringify(over));
});

test('ordinary boxes that only contain the letters are not one-time-code boxes', () => {
  for (const over of [
    { name: 'shipping' }, { name: 'pincode' }, { name: 'postcode' }, { id: 'promo_code' },
    { name: 'author' }, { name: 'zip_code' }, { id: 'coupon-code' }, { name: 'secure_note' },
    { name: 'authentication_method' }, { name: 'phone_pin' },
    // Card boxes: a 2FA code must never go into a payment form.
    { name: 'security_code' }, { id: 'security-code' }, { name: 'cvv' }, { id: 'cvc' }, { name: 'card_cvv' }, { name: 'cc-csc' },
  ]) assert.equal(isOtpFieldLike(input(over)), false, JSON.stringify(over));
});

test('the class name and placeholder are not used, and only text-like boxes count', () => {
  assert.equal(isOtpFieldLike({ ...input({ name: 'q' }), className: 'otp-style', placeholder: 'otp' }), false);
  assert.equal(isOtpFieldLike(input({ type: 'password', name: 'otp' })), false);
  assert.equal(isOtpFieldLike(input({ type: 'checkbox', name: 'otp' })), false);
  assert.equal(isOtpFieldLike({ tagName: 'DIV', name: 'otp' }), false);
});

test('a new-password box is recognised', () => {
  assert.equal(isNewPasswordField(input({ type: 'password', autocomplete: 'new-password' })), true);
  assert.equal(isNewPasswordField(input({ type: 'password', autocomplete: 'current-password' })), false);
  assert.equal(isNewPasswordField(input({ type: 'password' })), false);
});

test('each box is filled once, even if the site clears it', () => {
  const guard = createFillGuard();
  const box = {};
  assert.equal(guard.canFill(box), true);
  guard.markFilled(box);
  assert.equal(guard.canFill(box), false);
  assert.equal(guard.canFill({}), true, 'another box is a different box');
});

test('a session submits at most once, and a new pick starts a new session', () => {
  const guard = createFillGuard();
  assert.equal(guard.canSubmit(), true);
  guard.markSubmitted();
  assert.equal(guard.canSubmit(), false);
  const box = {};
  guard.markFilled(box);
  guard.reset();
  assert.equal(guard.canSubmit(), true);
  assert.equal(guard.canFill(box), true);
});

test('a session restored after a page load remembers that it already submitted', () => {
  const guard = createFillGuard({ submitted: true });
  assert.equal(guard.canSubmit(), false);
  assert.equal(guard.submitted, true);
});

// OKey rewrites the page's autocomplete on boxes it badges and keeps the original in data-okey-autocomplete.
const badged = (original, now) => input({ type: 'password', autocomplete: now, dataset: { okeyAutocomplete: original } });

test('a box OKey has rewritten is judged by what the page originally said', () => {
  assert.equal(isNewPasswordField(badged('current-password', 'new-password')), false);
  assert.equal(isNewPasswordField(badged('', 'new-password')), false);
  assert.equal(isNewPasswordField(badged('new-password', 'new-password')), true);
});

test('a box OKey has not touched is judged by its own autocomplete', () => {
  assert.equal(isNewPasswordField(input({ type: 'password', autocomplete: 'new-password', dataset: {} })), true);
});

test('a one-time-code box is found by its original autocomplete too', () => {
  assert.equal(isOtpFieldLike(input({ autocomplete: 'off', dataset: { okeyAutocomplete: 'one-time-code' } })), true);
});

// ---- two-step logins (F64) ----

test('a username step and a password step each submit once, and never twice', () => {
  const guard = createFillGuard();
  assert.equal(guard.canSubmit('username'), true);
  guard.markSubmitted('username');
  assert.equal(guard.canSubmit('username'), false, 'same step, no second submit');
  assert.equal(guard.canSubmit('final'), true, 'the password step is still allowed');
  guard.markSubmitted('final');
  assert.equal(guard.canSubmit('final'), false, 'a failed login is not submitted again');
  guard.reset();
  assert.equal(guard.canSubmit('username'), true);
  assert.equal(guard.canSubmit('final'), true);
});

test('a restored session blocks only the final submit', () => {
  const guard = createFillGuard({ submitted: true });
  assert.equal(guard.canSubmit('final'), false);
  assert.equal(guard.canSubmit('username'), true);
});

test('email-first login boxes are recognised, search and newsletter boxes are not', () => {
  for (const over of [
    { type: 'email', name: 'identifier', autocomplete: 'username' }, // Google
    { type: 'text', name: 'username' },
    { type: 'text', id: 'login_email' },
    { type: 'email', name: 'loginfmt' },
    { type: 'text', name: 'x', autocomplete: 'username webauthn' },
  ]) assert.equal(looksLikeLoginBox(input(over)), true, JSON.stringify(over));
  for (const over of [
    { type: 'search', name: 'q' },
    { type: 'text', name: 'q', placeholder: 'Search the site' },
    { type: 'email', name: 'newsletter_email' },
    { type: 'text', name: 'coupon' },
    { type: 'number', name: 'user_age' },
    { type: 'email', name: 'subscribe', placeholder: 'Your email' },
    { type: 'text', name: 'comment_author_email' },
  ]) assert.equal(looksLikeLoginBox(input(over)), false, JSON.stringify(over));
});

test('auto-submit needs the setting, a login the user clicked, and a box that was really filled', () => {
  const ok = { enabled: true, userClicked: true, filled: true, allowed: true };
  assert.equal(mayAutoSubmit(ok), true);
  assert.equal(mayAutoSubmit({ ...ok, enabled: false }), false, 'toggle off');
  assert.equal(mayAutoSubmit({ ...ok, userClicked: false }), false, 'a fill on page load (single match) never submits');
  assert.equal(mayAutoSubmit({ ...ok, filled: false }), false, 'nothing was filled');
  assert.equal(mayAutoSubmit({ ...ok, allowed: false }), false, 'this step already submitted');
});

test('the 60 second window counts from the pick, not from the page load (F97)', () => {
  const pickedAt = 1_000_000;
  assert.equal(sessionWindowOpen(pickedAt + 59_000, pickedAt), true);
  assert.equal(sessionWindowOpen(pickedAt + 60_000, pickedAt), false);
  assert.equal(sessionWindowOpen(pickedAt + 5_000, 0), false, 'no pick time means no window');
});

// ---- what the lock icon does on a click (F114) ----

test('the lock icon fills only for one exact match on a single click; everything else opens the search view', () => {
  const ok = { locked: false, exactCount: 1, double: false };
  assert.equal(badgeAction(ok), 'fill');
  assert.equal(badgeAction({ ...ok, exactCount: 2 }), 'picker', 'two exact matches');
  assert.equal(badgeAction({ ...ok, exactCount: 0 }), 'picker', 'no exact match');
  assert.equal(badgeAction({ ...ok, double: true }), 'picker', 'a double click never fills');
  assert.equal(badgeAction({ ...ok, locked: true }), 'picker', 'a locked vault shows the unlock');
});

test('auto-submit is on by default now, and the content script starts the same way', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/constants.js');
  assert.equal(DEFAULT_SETTINGS.autoSubmitEnabled, true);
});

test('the login name on a sign-up form is the first filled email or username box', () => {
  const name = input({ name: 'full_name', value: 'Ada Lovelace' });
  const mail = input({ type: 'email', name: 'e', value: ' ada@x.com ' });
  const empty = input({ type: 'email', name: 'e2', value: '' });
  assert.equal(guessUsername([name, empty, mail]), 'ada@x.com');
  assert.equal(guessUsername([name]), '', 'a name box is not a login name');
  assert.equal(guessUsername([input({ name: 'username', value: 'ada' })]), 'ada');
  assert.equal(guessUsername([]), '');
});

test('camelCase code box names are split into words (Google names its 2FA box totpPin)', () => {
  for (const over of [{ name: 'totpPin', id: 'totpPin' }, { name: 'otpCode' }, { id: 'mfaToken' }, { name: 'loginCode' }])
    assert.equal(isOtpFieldLike(input({ type: 'tel', ...over })), true, JSON.stringify(over));
  for (const over of [{ name: 'promoCode' }, { name: 'securityCode' }, { name: 'authenticationMethod' }, { name: 'phonePin' }])
    assert.equal(isOtpFieldLike(input(over)), false, JSON.stringify(over));
});

test('a box for one or two characters is a digit box: no lock icon, no password', () => {
  assert.equal(isDigitBox(input({ maxLength: 1 })), true, 'one digit of a split code');
  assert.equal(isDigitBox(input({ type: 'password', maxLength: 1 })), true, 'one digit of a PIN');
  assert.equal(isDigitBox(input({ maxLength: -1 })), false, 'no limit set (the browser says -1)');
  assert.equal(isDigitBox(input({ maxLength: 64 })), false);
  assert.equal(isDigitBox(input()), false);
});

test('email, password and 2FA code steps each submit once, so the code step is not blocked by the password step', () => {
  const guard = createFillGuard();
  guard.markSubmitted('username');
  guard.markSubmitted('final');
  assert.equal(guard.canSubmit('code'), true, 'the code page still gets its Next press');
  guard.markSubmitted('code');
  assert.equal(guard.canSubmit('code'), false, 'a wrong code is not sent again');
  guard.reset();
  assert.equal(guard.canSubmit('code'), true);
  assert.equal(createFillGuard({ submitted: true }).canSubmit('code'), true, 'a restored session after the password page still allows the code');
});
