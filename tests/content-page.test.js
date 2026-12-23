/** Runs the real content.js on fake login pages (tests/fake-page.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage, el, shadow, presses } from './fake-page.js';

const LOGIN = { username: 'me@x.com', password: 'S3cret!' };
const WITH_CODE = { ...LOGIN, totpCode: '123456' };
const email = (over = {}) => el('input', { type: 'email', name: 'email', ...over });
const pass = (over = {}) => el('input', { type: 'password', name: 'pw', ...over });
const digits = (n) => Array.from({ length: n }, () => el('input', { type: 'tel', maxlength: '1' }));

test('one form: a click on the icon fills both boxes and presses Sign in once, not the eye icon', async (t) => {
  const user = email(); const pw = pass();
  const eye = el('button', { 'aria-label': 'Toggle password visibility' });
  const go = el('button', { text: 'Sign in' });
  const page = await openPage(t, () => [el('form', {}, user, el('div', {}, pw, eye), go)], { login: LOGIN });
  const eyeLog = presses(eye); const goLog = presses(go);
  await page.clickIcon(user);
  assert.deepEqual([user.value, pw.value], ['me@x.com', 'S3cret!']);
  assert.deepEqual([goLog.count, eyeLog.count], [1, 0]);
  await page.wait(5000);
  assert.equal(goLog.count, 1, 'never pressed a second time');
});

test('auto-submit off: the boxes are filled and nothing is pressed', async (t) => {
  const user = email(); const pw = pass(); const go = el('button', { text: 'Sign in' });
  const page = await openPage(t, () => [el('form', {}, user, pw, go)], { login: LOGIN, settings: { autoSubmitEnabled: false } });
  const log = presses(go);
  await page.clickIcon(user);
  assert.equal(pw.value, 'S3cret!');
  assert.equal(log.count, 0);
});

test('three pages in one tab: email, then password, then the 2FA code, one press on each', async (t) => {
  const tab = {};
  const user = el('input', { type: 'text', name: 'identifier', id: 'identifierId', autocomplete: 'username webauthn' });
  const next1 = el('button', { type: 'button', text: 'Next' });
  const one = await openPage(t, () => [el('div', {}, el('div', {}, user)), el('button', { type: 'button', text: 'Forgot email?' }), next1], { login: WITH_CODE, tab });
  const log1 = presses(next1);
  await one.clickIcon(user);
  assert.deepEqual([user.value, log1.count], ['me@x.com', 1]);

  const pw = pass({ name: 'Passwd' }); const next2 = el('button', { type: 'button', text: 'Next' });
  const two = await openPage(t, () => [el('div', {}, pw), next2], { login: WITH_CODE, tab });
  const log2 = presses(next2);
  await two.wait(1500);
  assert.deepEqual([pw.value, log2.count], ['S3cret!', 1]);

  const code = el('input', { type: 'tel', name: 'totpPin', id: 'totpPin' }); const next3 = el('button', { type: 'button', text: 'Next' });
  const three = await openPage(t, () => [el('div', {}, code), el('button', { type: 'button', text: 'Try another way' }), next3], { login: WITH_CODE, tab });
  const log3 = presses(next3);
  await three.wait(1500);
  assert.deepEqual([code.value, log3.count], ['123456', 1]);
});

test('a failed login that shows the form again is not submitted again', async (t) => {
  const tab = {};
  const build = () => { const f = { user: email(), pw: pass(), go: el('button', { text: 'Sign in' }) }; f.form = el('form', {}, f.user, f.pw, f.go); return f; };
  let first; const one = await openPage(t, () => [(first = build()).form], { login: LOGIN, tab });
  await one.clickIcon(first.user);
  let again; const two = await openPage(t, () => [(again = build()).form], { login: LOGIN, tab });
  const log = presses(again.go);
  await two.wait(3000);
  assert.equal(log.count, 0);
});

test('Sign in that is greyed out until the site reacts is pressed when it turns on', async (t) => {
  const user = email(); const pw = pass(); const go = el('button', { text: 'Sign in', disabled: '' });
  const page = await openPage(t, () => [el('form', {}, user, pw, go)], { login: LOGIN });
  const log = presses(go);
  pw.addEventListener('input', () => setTimeout(() => go.removeAttribute('disabled'), 700));
  await page.clickIcon(user);
  await page.wait(1000);
  assert.equal(log.count, 1);
});

test('six one-digit boxes: no icon on them, one digit in each, Verify pressed once', async (t) => {
  const user = email(); const pw = pass(); const boxes = digits(6); const verify = el('button', { text: 'Verify' });
  const page = await openPage(t, () => [el('form', {}, user, pw, el('button', { text: 'Sign in' }))], { login: WITH_CODE });
  await page.clickIcon(user);
  const log = presses(verify);
  document.body.replaceChildren(el('form', {}, ...boxes, verify));
  await page.wait(1500);
  assert.equal(boxes.map((b) => b.value).join(''), '123456');
  assert.equal(log.count, 1);
  assert.ok(boxes.every((b) => !page.badgeOf(b)));
});

test('four PIN boxes and a six-digit code: OKey asks for the secret once more at most, and fills nothing', async (t) => {
  const user = email(); const pw = pass(); const boxes = digits(4);
  const page = await openPage(t, () => [el('form', {}, user, pw, el('button', { text: 'Sign in' }))], { login: WITH_CODE });
  await page.clickIcon(user);
  const before = page.count('GET_CREDENTIAL_SECRET');
  document.body.replaceChildren(el('div', {}, ...boxes));
  await page.wait(20_000);
  assert.ok(page.count('GET_CREDENTIAL_SECRET') - before <= 1, `asked ${page.count('GET_CREDENTIAL_SECRET') - before} times`);
  assert.ok(boxes.every((b) => b.value === ''));
});

test('a hidden password box is never filled', async (t) => {
  const user = email(); const trap = pass({ style: { opacity: '0' } });
  const page = await openPage(t, () => [el('form', {}, user, trap, el('button', { text: 'Sign in' }))], { login: LOGIN });
  await page.clickIcon(user);
  await page.wait(3000);
  assert.deepEqual([user.value, trap.value], ['me@x.com', '']);
});

test('a click made by the page itself fills nothing', async (t) => {
  const user = email(); const pw = pass();
  const page = await openPage(t, () => [el('form', {}, user, pw)], { login: LOGIN });
  user.focus();
  page.badgeOf(user).click();
  await page.wait(1000);
  assert.equal(pw.value, '');
  assert.equal(page.count('GET_CREDENTIAL_SECRET'), 0);
});

test('a search box and a newsletter box get no icon, even on a site with a saved login', async (t) => {
  const search = el('input', { type: 'text', name: 'q', placeholder: 'Search' });
  const news = email({ name: 'newsletter_email' });
  const page = await openPage(t, () => [search, news], { login: LOGIN });
  for (const box of [search, news]) { box.focus(); await page.wait(100); assert.equal(page.badgeOf(box), null); }
});

// ---- shadow DOM ----

test('a login form inside one open shadow root is found, filled and submitted', async (t) => {
  const user = email(); const pw = pass(); const go = el('button', { type: 'button', text: 'Log in' });
  const page = await openPage(t, () => [shadow('x-login', user, pw, go)], { login: LOGIN });
  const log = presses(go);
  await page.clickIcon(user);
  assert.deepEqual([user.value, pw.value, log.count], ['me@x.com', 'S3cret!', 1]);
});

test('each box and the button in its own shadow root: all are found', async (t) => {
  const user = email(); const pw = pass(); const go = el('button', { type: 'button', text: 'Log in' });
  const page = await openPage(t, () => [shadow('x-app', shadow('x-field', user), shadow('x-field', pw), shadow('x-button', go))], { login: LOGIN });
  const log = presses(go);
  await page.clickIcon(user);
  await page.wait(1500);
  assert.deepEqual([user.value, pw.value, log.count], ['me@x.com', 'S3cret!', 1]);
});

test('a shadow root filled after the page has loaded is found', async (t) => {
  const host = el('x-login');
  const page = await openPage(t, () => [host], { login: LOGIN });
  const user = email(); const pw = pass();
  host.attachShadow({ mode: 'open' }).append(user, pw);
  user.focus();
  await page.wait(100);
  assert.ok(page.badgeOf(user));
});

test('a box inside a shadow root is not filled when its host is see-through', async (t) => {
  const user = email(); const pw = pass();
  const host = shadow('x-field', pw);
  host.style.opacity = '0';
  const page = await openPage(t, () => [user, host], { login: LOGIN });
  await page.clickIcon(user);
  await page.wait(2000);
  assert.equal(pw.value, '');
});

test('a box inside a shadow root is not filled when something inside that root covers it', async (t) => {
  const user = email(); const pw = pass();
  const cover = el('div', { place: { ...pw.place } });
  const page = await openPage(t, () => [user, shadow('x-field', pw, cover)], { login: LOGIN });
  await page.clickIcon(user);
  await page.wait(2000);
  assert.equal(pw.value, '');
});

test('a button component is judged by the words on its host, but an unnamed icon never borrows them', async (t) => {
  const user = email(); const pw = pass();
  const eye = el('button'); const inner = el('button');
  const field = shadow('x-login', user, pw, eye, el('button', { type: 'button', text: 'Help' }));
  field.append(el('span', { text: 'Sign in' }));
  const button = shadow('x-button', inner);
  button.append(el('span', { text: 'Sign in' }));
  const page = await openPage(t, () => [field, button], { login: LOGIN });
  const eyeLog = presses(eye); const innerLog = presses(inner);
  await page.clickIcon(user);
  assert.deepEqual([pw.value, eyeLog.count, innerLog.count], ['S3cret!', 0, 1]);
});

test('the icon stays on a shadow box when other parts of the page change, and goes when the box goes', async (t) => {
  const user = email(); const pw = pass();
  const host = shadow('x-login', user, pw);
  const page = await openPage(t, () => [host], { login: LOGIN });
  user.focus();
  document.body.append(el('div'));
  await page.wait(100);
  assert.ok(page.badgeOf(user));
  host.remove();
  assert.equal(document.querySelectorAll('okey-badge').length, 0);
});

// ---- boxes that change after the page has loaded ----

test('an email box gets its icon when a password box appears later', async (t) => {
  const user = el('input', { type: 'text', name: 'field1' });
  const form = el('form', {}, user);
  const page = await openPage(t, () => [form], { login: LOGIN });
  user.focus();
  await page.wait(100);
  assert.equal(page.badgeOf(user), null, 'nothing says it is a login box yet');
  user.blur();
  form.append(pass());
  user.focus();
  await page.wait(100);
  assert.ok(page.badgeOf(user));
});

test('a box that turns into a code box loses its icon', async (t) => {
  const box = email();
  const page = await openPage(t, () => [el('form', {}, box, pass())], { login: LOGIN });
  box.focus();
  await page.wait(100);
  assert.ok(page.badgeOf(box));
  box.setAttribute('name', 'otp'); box.setAttribute('type', 'tel');
  box.dispatchEvent(new Event('input'));
  assert.equal(page.badgeOf(box), null);
});

test('locked vault: the email box shows the icon, because OKey cannot know yet if it has a login', async (t) => {
  const user = email();
  const page = await openPage(t, () => [user], { locked: true });
  user.focus(); await page.wait(100);
  assert.ok(page.badgeOf(user));
});

test('unlocked and no login for this site: a lone email box gets no icon', async (t) => {
  const user = email();
  const page = await openPage(t, () => [user], { login: null });
  user.focus(); await page.wait(100);
  assert.equal(page.badgeOf(user), null);
});

test('a user name box known only by autocomplete="username" is filled, although OKey changes that mark', async (t) => {
  const user = el('input', { type: 'text', autocomplete: 'username' }); const pw = pass();
  const page = await openPage(t, () => [el('form', {}, user, pw, el('button', { text: 'Sign in' }))], { login: LOGIN });
  await page.clickIcon(user);
  assert.deepEqual([user.value, pw.value], ['me@x.com', 'S3cret!']);
});

test('M5: a password box marked new-password stays empty, so Sign in is not pressed', async (t) => {
  const user = email(); const pw = pass({ autocomplete: 'new-password' }); const go = el('button', { text: 'Sign in' });
  const page = await openPage(t, () => [el('form', {}, user, pw, go)], { login: LOGIN });
  const log = presses(go);
  await page.clickIcon(user);
  await page.wait(5000);
  assert.deepEqual([user.value, pw.value, log.count], ['me@x.com', '', 0]);
});
