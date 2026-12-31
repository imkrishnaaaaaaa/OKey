/** "Save this login?" and "Update the saved password?" after the user signs in with a login they typed. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startWorker } from './fake-worker.js';
import { openPage, el, FakeEvent } from './fake-page.js';
import { Vault } from '../src/core/vault.js';
import { bytesToBase64 } from '../src/core/encoding.js';

/* ---------- the worker: is it worth saving, and what does saving do? ---------- */

async function worker({ logins = [], unlocked = true, settings = {} } = {}) {
  const w = await startWorker();
  const { local, session } = w.chrome.storage;
  const vault = new Vault(local);
  await vault.setup('4242');
  if (logins.length) assert.deepEqual((await vault.addEntries(logins)).failed, []);
  const dek = bytesToBase64(vault.exportDek());
  if (unlocked) await session.set({ okey_session_dek: dek, okey_session_expiry: Date.now() + 600_000 });
  local.data.set('okey_settings', { autoLockTimeout: 600, ...settings });
  const page = (url, tab = 1) => (m) => w.fromPage(m, url, tab);
  const saved = async () => {
    const v = new Vault(local);
    await v.unlock('4242');
    return v.getEntries().map((e) => ({ site: e.siteName, domain: e.domain, user: e.username, pw: e.password, old: e.passwordHistory.map((x) => x.password) }));
  };
  const drafts = () => [...session.data.keys()].filter((k) => k.startsWith('okey_generated_draft_'));
  return { w, page, saved, drafts, session };
}
const typed = (username, password) => ({ type: 'REMEMBER_TYPED', username, password });
const ask = (signingIn = false) => ({ type: 'GET_GENERATED_OFFER', signingIn });
const SAVE = { type: 'SAVE_GENERATED' };
const SHOP = 'https://www.shop.test/login';
const mine = { siteName: 'Shop', domain: 'shop.test', username: 'me@x.com', password: 'old-pass', entryType: 'password' };

test('an unknown login is offered once the sign-in is over, and Save adds it', async () => {
  const { page, saved, drafts } = await worker();
  const shop = page(SHOP);
  assert.equal((await shop(typed('me@x.com', 'typed-pass'))).remembered, true);
  assert.deepEqual(await shop(ask(true)), { success: true, offer: null, wait: true }, 'the password box is still there');
  const { offer } = await shop(ask());
  assert.deepEqual([offer.hostname, offer.username, offer.update], ['shop.test', 'me@x.com', false]);
  assert.equal(JSON.stringify(offer).includes('typed-pass'), false, 'the page gets no password back');
  assert.equal((await shop(SAVE)).success, true);
  assert.deepEqual(await saved(), [{ site: 'shop.test', domain: 'shop.test', user: 'me@x.com', pw: 'typed-pass', old: [] }]);
  assert.deepEqual(drafts(), []);
});

test('a next page that loads before the login is stored still gets the offer', async () => {
  const { page } = await worker();
  const [, answer] = await Promise.all([page(SHOP)(typed('me@x.com', 'typed-pass')), page('https://www.shop.test/home')(ask())]);
  assert.equal(answer.offer?.hostname, 'shop.test');
});

test('a saved login with the same password is not offered', async () => {
  const { page, drafts } = await worker({ logins: [mine] });
  assert.equal((await page(SHOP)(typed('ME@x.com', 'old-pass'))).remembered, undefined);
  assert.equal((await page(SHOP)(ask())).offer, null);
  assert.deepEqual(drafts(), []);
});

test('a new password updates the saved login, and the old one stays in its history', async () => {
  const { page, saved } = await worker({ logins: [mine] });
  await page(SHOP)(typed('me@x.com', 'new-pass'));
  assert.equal((await page(SHOP)(ask())).offer.update, true);
  assert.equal((await page(SHOP)(SAVE)).update, true);
  assert.deepEqual((await saved()).map((e) => [e.site, e.pw, e.old]), [['Shop', 'new-pass', ['old-pass']]]);
});

test('a second account of the same site is a login of its own', async () => {
  const { page, saved } = await worker({ logins: [mine, { ...mine, siteName: 'shop.test', username: 'b' }] });
  await page(SHOP)(typed('c', 'pass-c'));
  assert.equal((await page(SHOP)(SAVE)).success, true);
  assert.deepEqual((await saved()).map((e) => e.user).sort(), ['b', 'c', 'me@x.com']);
});

test('a generated password on a "change password" page updates the one login of the site', async () => {
  const { page, saved } = await worker({ logins: [mine] });
  await page(SHOP)({ type: 'REMEMBER_GENERATED', username: '', password: 'made-by-okey' });
  assert.equal((await page(SHOP)(SAVE)).success, true);
  assert.deepEqual((await saved()).map((e) => [e.user, e.pw]), [['me@x.com', 'made-by-okey']]);
});

test('a generated password is offered on a login page too, also after the form was sent', async () => {
  const { page } = await worker();
  await page(SHOP)({ type: 'REMEMBER_GENERATED', username: '', password: 'made-by-okey' });
  await page(SHOP)(typed('me', 'made-by-okey'));
  assert.equal((await page(SHOP)(ask(true))).offer.username, 'me');
});

test('the user name of the first step is used on the next page of the same site only', async () => {
  const { page } = await worker();
  await page('https://login.shop.test/name')(typed('me@x.com', ''));
  await page('https://other.test/')(typed('', 'pw-other'));
  assert.equal((await page('https://other.test/')(ask())).offer.username, '');
  await page('https://login.shop.test/name')(typed('me@x.com', ''));
  await page('https://pay.shop.test/pw')(typed('', 'pw-shop'));
  assert.equal((await page('https://pay.shop.test/pw')(ask())).offer.username, 'me@x.com');
});

test('a 2FA code saved without a password becomes a full login', async () => {
  const { w, page, saved } = await worker({ logins: [{ siteName: 'Shop', domain: 'shop.test', username: 'me@x.com', totpSecret: 'JBSWY3DPEHPK3PXP', entryType: 'totp' }] });
  await page(SHOP)(typed('Me@x.com', 'typed-pass'));
  assert.equal((await page(SHOP)(ask())).offer.update, true);
  assert.equal((await page(SHOP)(SAVE)).success, true);
  assert.deepEqual((await saved()).map((e) => [e.site, e.user, e.pw]), [['Shop', 'me@x.com', 'typed-pass']]);
  const v = new Vault(w.chrome.storage.local);
  await v.unlock('4242');
  const [e] = v.getEntries({ type: 'password' });
  assert.equal(e.totpSecret, 'JBSWY3DPEHPK3PXP');
});

test('a sign-in without a readable name never changes the login of somebody', async () => {
  const { page, saved } = await worker({ logins: [mine, { ...mine, siteName: 'shop.test', domain: 'other.test', username: 'x' }] });
  await page(SHOP)(typed('', 'bobs-pass'));
  assert.equal((await page(SHOP)(ask())).offer.update, false);
  assert.equal((await page(SHOP)(SAVE)).success, true);
  const now = (await saved()).filter((e) => e.domain === 'shop.test').map((e) => [e.site, e.user, e.pw]).sort();
  assert.deepEqual(now, [['Shop', 'me@x.com', 'old-pass'], ['shop.test (2)', '', 'bobs-pass']]);
  assert.equal((await page(SHOP)(typed('', 'bobs-pass'))).remembered, undefined, 'known by now');
  assert.equal((await page(SHOP)(typed('', 'old-pass'))).remembered, undefined, 'this one too');
  await page(SHOP)(typed('', 'bobs-next'));
  assert.equal((await page(SHOP)(ask())).offer.update, true, 'the one without a name');
});

test('a typed new password on a page that changes it updates the only login of the site', async () => {
  const { page, saved } = await worker({ logins: [mine] });
  await page(SHOP)({ ...typed('', 'new-pass'), changing: true });
  assert.equal((await page(SHOP)(ask())).offer.update, true);
  await page(SHOP)(SAVE);
  assert.deepEqual((await saved()).map((e) => [e.user, e.pw, e.old]), [['me@x.com', 'new-pass', ['old-pass']]]);
});

test('nothing is kept while OKey is locked, when the switch is off, or on a page without https', async () => {
  for (const [options, url] of [[{ unlocked: false }, SHOP], [{ settings: { offerToSave: false } }, SHOP], [{}, 'http://shop.test/']]) {
    const { page, drafts } = await worker(/** @type {any} */ (options));
    await page(url)(typed('me', 'secret-1'));
    await page(url)(typed('me', ''));
    assert.deepEqual(drafts(), [], JSON.stringify(options) + url);
  }
});

test('turning the switch off also drops what is waiting', async () => {
  const { w, page, drafts } = await worker();
  await page(SHOP)(typed('me', 'secret-1'));
  w.chrome.storage.local.data.set('okey_settings', { offerToSave: false });
  assert.equal((await page(SHOP)(ask())).offer, null);
  assert.deepEqual(drafts(), []);
});

test('it is gone after "No thanks", after a lock, and after 10 minutes', async (t) => {
  const { w, page, drafts, session } = await worker();
  await page(SHOP)(typed('me', 'secret-1'));
  await page(SHOP)({ type: 'DISMISS_GENERATED' });
  assert.deepEqual(drafts(), []);

  await page(SHOP)(typed('me', ''));
  await page(SHOP)(typed('me', 'secret-1'));
  session.data.set('okey_session_expiry', Date.now() - 1);
  await w.fire('okey-auto-lock');
  assert.deepEqual(drafts(), [], 'locked');

  const start = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: start }); // before the worker starts, because it keeps the clock it finds
  const again = await worker();
  await again.page(SHOP)(typed('me', ''));
  await again.page(SHOP)(typed('me', 'secret-1'));
  assert.equal(again.w.alarms.get('okey-draft-sweep').periodInMinutes, 1);
  t.mock.timers.setTime(start + 9 * 60_000);
  await again.w.fire('okey-draft-sweep');
  assert.equal(again.drafts().length, 2, 'still there after 9 minutes');
  t.mock.timers.setTime(start + 10 * 60_000 + 1000);
  await again.w.fire('okey-draft-sweep');
  assert.deepEqual(again.drafts(), [], 'no page has to ask for it');
});

/* ---------- the page: when does the user sign in? ---------- */

const box = (type, name, value = '', more = {}) => { const b = el('input', { type, name, ...more }); b.value = value; return b; };
const click = (n) => n.dispatchEvent(new FakeEvent('click', { bubbles: true, composed: true, isTrusted: true }));
const enter = (n) => n.dispatchEvent(new FakeEvent('keydown', { bubbles: true, composed: true, isTrusted: true, key: 'Enter' }));
const notes = (page) => page.sent.filter((m) => m.type === 'REMEMBER_TYPED').map((m) => [m.username, m.password]);

test('the login button reports the login once, the eye icon and page scripts report nothing', async (t) => {
  const user = box('email', 'email', 'me@x.com'); const pw = box('password', 'pw', 'secret-1');
  const eye = el('button', { 'aria-label': 'Show password' }); const go = el('button', { text: 'Sign in' });
  const form = el('form', {}, user, pw, eye, go);
  const page = await openPage(t, () => [form]);
  click(eye);
  go.click(); // a script, not a person
  assert.deepEqual(notes(page), []);
  click(go);
  form.dispatchEvent(new FakeEvent('submit', { bubbles: true, isTrusted: true }));
  assert.deepEqual(notes(page), [['me@x.com', 'secret-1']]);
});

test('Enter works on a page without a form', async (t) => {
  const user = box('text', 'username', 'me'); const pw = box('password', 'pw', 'secret-1');
  const page = await openPage(t, () => [el('div', {}, user, pw)]);
  enter(pw);
  assert.deepEqual(notes(page), [['me', 'secret-1']]);
});

test('a change form reports the new password, or nothing when it was not repeated right', async (t) => {
  const boxes = ['old-1234', 'new-1234', 'new-1234'].map((v, i) => box('password', `p${i}`, v));
  const page = await openPage(t, () => [el('form', {}, ...boxes)]);
  enter(boxes[2]);
  assert.deepEqual(notes(page), [['', 'new-1234']]);
  boxes[2].value = 'typo-1234';
  enter(boxes[2]);
  assert.equal(notes(page).length, 1);
});

test('a card code, a short PIN and a search box are no login', async (t) => {
  const cvv = box('password', 'cvv', '123', { maxlength: '4' });
  const card = box('password', 'code', '123456', { autocomplete: 'cc-csc' });
  const search = box('text', 'search', 'shoes');
  const page = await openPage(t, () => [el('form', {}, cvv), el('form', {}, card), el('form', {}, search)]);
  for (const b of [cvv, card, search]) enter(b);
  assert.deepEqual(notes(page), []);
});

test('the offer shows only after the password box is gone, and only a real click saves', async (t) => {
  const user = box('text', 'username', 'me'); const pw = box('password', 'pw', 'secret-1');
  const form = el('form', {}, user, pw);
  const reply = (m) => {
    if (m.type === 'REMEMBER_TYPED') return { success: true, remembered: true };
    if (m.type === 'GET_GENERATED_OFFER') return m.signingIn ? { success: true, wait: true } : { success: true, offer: { hostname: 'site.test', username: 'me', update: false } };
    return null;
  };
  let armed = false;
  const page = await openPage(t, () => [form], { reply: (m) => (armed ? reply(m) : null) });
  armed = true;
  const offer = () => document.querySelectorAll('div').find((d) => /okey-toast-action/.test(d.className));
  enter(pw);
  await page.wait(5000);
  assert.equal(offer(), undefined, 'the site may have refused the password');
  form.style.display = 'none';
  await page.wait(1500);
  assert.match(offer().textContent, /Save this login for me on site\.test\?/);
  const save = offer().querySelectorAll('button').find((b) => b.textContent === 'Save');
  save.click();
  assert.equal(page.count('SAVE_GENERATED'), 0);
  click(save);
  await page.wait(100);
  assert.equal(page.count('SAVE_GENERATED'), 1);
});

/* ---------- "Never" ---------- */

test('"Never" stops the offer for the whole site, and the list on disk names no site', async () => {
  const { w, page, drafts } = await worker();
  await page(SHOP)(typed('me', 'secret-1'));
  assert.equal((await page(SHOP)(ask())).offer.canStop, true);
  await page(SHOP)({ type: 'DISMISS_GENERATED', never: true });
  await page('https://login.shop.test/')(typed('me', 'secret-2'));
  assert.deepEqual(drafts(), []);
  await page('https://other.test/')(typed('me', 'secret-3'));
  assert.equal((await page('https://other.test/')(ask())).offer.hostname, 'other.test');
  const list = w.chrome.storage.local.data.get('okey_never_save');
  assert.equal(list.length, 1);
  assert.doesNotMatch(JSON.stringify(list), /shop/);
});

test('"Never" does not stop the offer for a password OKey made, because nobody else knows it', async () => {
  const { page } = await worker();
  await page(SHOP)({ type: 'DISMISS_GENERATED', never: true }); // nothing was offered: no mark
  await page(SHOP)(typed('me', 'secret-1'));
  await page(SHOP)({ type: 'DISMISS_GENERATED', never: true });
  await page(SHOP)({ type: 'REMEMBER_GENERATED', username: 'me', password: 'made-by-okey' });
  const { offer } = await page(SHOP)(ask());
  assert.deepEqual([offer.hostname, offer.canStop], ['shop.test', false]);
});
