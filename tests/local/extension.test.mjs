/** The extension in a real browser, on made up login pages from this computer. Run: npm run test:local */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { DIR, PIN, accounts, addLogin, build, cloudDocs, finishSetup, newEmail, serve, typePin } from './lib.mjs';

const PNG = readFileSync(path.join(import.meta.dirname, '../../src/extension/icons/icon-32.png'));
const done = '<p id="done"></p>';
const PAGES = {
  // An eye button inside the password box: it must never be pressed.
  '/login': `<form onsubmit="event.preventDefault(); done.textContent='in: '+u.value+' '+p.value">
    <input id=u name=username autocomplete=username><input id=p type=password autocomplete=current-password>
    <button id=eye aria-label="Show password" onclick="p.type='text'; done.textContent='eye'">o</button>
    <button>Sign in</button></form>${done}`,
  // Email, then password, then a code in six boxes, each on its own page.
  '/step1': '<form action="/step2"><input type=email name=email autocomplete=username><button>Next</button></form>',
  '/step2': '<form action="/step3"><input type=password name=pw autocomplete=current-password><a href="#">Forgot password?</a><button>Next</button></form>',
  '/step3': `<form onsubmit="event.preventDefault(); done.textContent='code: '+[...document.querySelectorAll('input')].map(i=>i.value).join('')">
    <h1>Enter your verification code</h1>${Array.from({ length: 6 }, (_, i) => `<input maxlength=1 inputmode=numeric aria-label="Digit ${i + 1}" style="width:30px">`).join('')}<button>Verify</button></form>${done}`,
  '/shadow': `<x-login></x-login>${done}<script>customElements.define('x-login', class extends HTMLElement { connectedCallback() {
    const r = this.attachShadow({ mode: 'open' }); r.innerHTML = '<form><input autocomplete=username><input type=password><button>Log in</button></form>';
    r.querySelector('form').onsubmit = (e) => { e.preventDefault(); done.textContent = [...r.querySelectorAll('input')].map((i) => i.value).join(' '); }; } });</script>`,
  // A login pop-up like the common libraries make it (LeetCode has one): the rest of the page takes no
  // clicks, and a focus trap pulls the cursor back into the pop-up.
  '/modal': `<button id=behind style="position:fixed;inset:0;pointer-events:auto;opacity:.1" onclick="done.textContent='page clicked'">page</button>
    <div id=box role=dialog style="position:fixed;left:40px;top:40px;width:260px;padding:20px;background:#fff;pointer-events:auto"><form onsubmit="event.preventDefault()">
    <input id=u name=username autocomplete=username><input id=p type=password autocomplete=current-password><button>Sign in</button></form></div>${done}
    <script>document.body.style.pointerEvents = 'none'; let last = u; window.pulls = 0;
    document.addEventListener('focusin', (e) => { if (box.contains(e.target)) last = e.target; else { pulls++; last.focus(); } });
    document.addEventListener('focusout', (e) => { if (e.relatedTarget && !box.contains(e.relatedTarget)) { pulls++; last.focus(); } });</script>`,
  // A site that refuses one password, and one that signs in without loading a new page.
  '/signin': `<form onsubmit="event.preventDefault(); if (p.value === 'wrong-pass') msg.textContent = 'Wrong password'; else location.href = '/welcome'">
    <input id=u name=username><input id=p type=password><button>Sign in</button></form><p id=msg></p>`,
  '/spa': `<form id=f onsubmit="event.preventDefault(); setTimeout(() => f.replaceWith('Welcome'), 300)"><input id=u name=username><input id=p type=password><button>Log in</button></form>`,
  // A name box that says nothing about itself, and a page that changes a password.
  '/nameless': '<form action="/welcome"><input id=a name=f1><input id=p type=password><button>Sign in</button></form>',
  '/change': '<form action="/welcome"><input id=o type=password><input id=n type=password><input id=r type=password><button>Save changes</button></form>',
  '/welcome': '<h1>Welcome</h1>',
  '/plain': '<h1>No login here</h1><input type=search aria-label=Search>',
};
let site, context, id;

before(async () => {
  if (!process.env.OKEY_TEST_BUILT) build();
  site = await serve(DIR, 0, { ...Object.fromEntries(Object.entries(PAGES).map(([k, v]) => [k, `<!doctype html><title>Test site</title><body>${v}`])), '/icon.png': PNG,
    '/icon': '<!doctype html><title>Icon</title><link rel=icon type="image/png" href="/icon.png"><h1>Icon</h1>' });
  const ext = path.join(DIR, 'dist/extension');
  context = await chromium.launchPersistentContext(mkdtempSync(path.join(tmpdir(), 'okey-ext-')), {
    channel: 'chromium', args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--host-resolver-rules=MAP *.test 127.0.0.1'], permissions: ['clipboard-read', 'clipboard-write'],
  });
  context.setDefaultTimeout(8000);
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  id = new URL(worker.url()).host;
  const popup = await openPopup();
  await popup.getByRole('button', { name: 'Use OKey offline for now' }).click();
  await finishSetup(popup);
  await addLogin(popup, { site: 'Test site', domain: 'localhost', user: 'octo@example.com', pass: 'gh-pass-1' });
  await popup.getByRole('button', { name: 'Test site, ' }).click();
  await popup.getByRole('button', { name: 'Edit item' }).click();
  await popup.locator('.nb-float', { hasText: 'TOTP secret' }).locator('input').fill('JBSWY3DPEHPK3PXP');
  await popup.getByRole('button', { name: 'Save changes' }).click();
  await popup.getByRole('button', { name: 'Edit item' }).waitFor();
  await popup.close();
});
after(async () => { await context?.close(); await site?.close(); });

async function openPopup() {
  const page = await context.newPage();
  await page.setViewportSize({ width: 420, height: 600 });
  await page.goto(`chrome-extension://${id}/popup/popup.html`);
  return page;
}
const visit = async (where) => { const page = await context.newPage(); await page.goto(site.url + where); return page; };
const badge = (page) => page.locator('.okey-badge');

test('the fixed extension id is used, so Google sign-in keeps its address', () => {
  assert.equal(id, 'fmegecgpmghgnlbjfanplfnmeoodkcpk');
});

test('one click fills the login and presses "Sign in", not the eye', async () => {
  const page = await visit('/login');
  await page.locator('#u').click();
  await badge(page).first().click();
  await page.getByText('in: octo@example.com gh-pass-1').waitFor();
  await page.close();
});

test('email, password and code on three pages are filled one after the other', async () => {
  const page = await visit('/step1');
  await page.locator('input').click();
  await badge(page).first().click();
  await page.getByText(/^code: \d{6}$/).waitFor({ timeout: 20_000 });
  assert.equal(await badge(page).count(), 0, 'no icon on the small code boxes');
  await page.close();
});

test('on a login pop-up that blocks the rest of the page, the panel can be closed, and a new login saved', async () => {
  const page = await visit('/modal');
  const open = async () => {
    await page.locator('#u').click();
    await badge(page).first().dblclick();
    const frame = page.frameLocator('.okey-picker-frame');
    await frame.getByRole('button', { name: /Add new login/ }).waitFor();
    await page.waitForTimeout(400); // the panel slides in
    return frame;
  };
  let panel = await open();
  // A real mouse click on that spot of the screen, as a person does it. A click inside the frame would skip the page.
  const click = async (what) => { await what.waitFor(); await page.waitForTimeout(300); const r = await what.boundingBox(); await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2); };
  await click(panel.getByRole('button', { name: 'Close' }));
  await page.locator('.okey-picker-frame').waitFor({ state: 'detached' });
  assert.equal(await page.locator('#done').textContent(), '', 'the panel took the click, not the page');

  panel = await open();
  await click(panel.getByRole('button', { name: /Add new login/ }));
  for (const [label, value] of [['Site name', 'Pop-up'], ['Domain', 'popup.example'], ['Username or email', 'new@example.com'], ['Password', 'nw-pass-1']]) {
    await click(panel.getByLabel(label, { exact: true }));
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type(value);
    assert.equal(await panel.getByLabel(label, { exact: true }).inputValue(), value);
  }
  await page.waitForTimeout(400); // a pick counts once the panel was visible for 300 ms
  await click(panel.getByRole('button', { name: 'Save and fill' }));
  await page.waitForFunction(() => p.value === 'nw-pass-1');
  assert.equal(await page.locator('#u').inputValue(), 'new@example.com');
  assert.equal(await page.locator('#done').textContent(), '', 'no click reached the page');
  await page.close();
});

test('login boxes inside a web component are filled', async () => {
  const page = await visit('/shadow');
  await page.locator('input[autocomplete=username]').click();
  await badge(page).first().click();
  await page.getByText('octo@example.com gh-pass-1').waitFor().catch(async (e) => { throw new Error(`${await page.locator('#done').textContent()} | ${e.message}`); });
  await page.close();
});

test('a page without a login gets no icon', async () => {
  const page = await visit('/plain');
  await page.getByLabel('Search').click();
  await page.waitForTimeout(600);
  assert.equal(await badge(page).count(), 0);
  await page.close();
});

test('locked: the icon asks for the PIN in a frame the page cannot read, then fills', async () => {
  const popup = await openPopup();
  await popup.getByLabel('Lock vault').click();
  await popup.getByText('Enter your master PIN to continue').waitFor();
  await popup.close();
  const page = await visit('/login');
  await page.locator('#u').click();
  await badge(page).first().click();
  const frame = page.frameLocator('iframe').first();
  await frame.locator('#pin').pressSequentially(PIN);
  await page.getByText('in: octo@example.com gh-pass-1').waitFor({ timeout: 12_000 }).catch(async () => {
    await badge(page).first().click(); // some settings show the list first
    await page.getByText('in: octo@example.com gh-pass-1').waitFor();
  });
  await page.close();
});

test('the clipboard is cleared after the popup is closed', { timeout: 60_000 }, async () => {
  const popup = await openPopup();
  if (await popup.locator('.nb-pin-cell').count()) await typePin(popup, PIN);
  await popup.getByLabel('Settings').click();
  await popup.locator('.nb-select-display').click();
  await popup.getByRole('option', { name: '10 seconds' }).click();
  await popup.getByLabel('Back').click();
  await popup.locator('.ok-entry').first().hover(); // the copy buttons show on hover
  await popup.getByLabel('Copy password').first().click();
  await popup.getByText('Password copied').waitFor();
  await popup.close();
  const page = await visit('/plain');
  await page.bringToFront();
  const read = () => page.evaluate(() => navigator.clipboard.readText());
  assert.equal(await read(), 'gh-pass-1');
  const end = Date.now() + 45_000;
  while (Date.now() < end && await read() === 'gh-pass-1') await page.waitForTimeout(1000);
  assert.notEqual(await read(), 'gh-pass-1');
  await page.close();
});

test('a login added just before the popup closes still reaches the cloud', { timeout: 90_000 }, async () => {
  const popup = await openPopup();
  if (await popup.locator('.nb-pin-cell').count()) await typePin(popup, PIN);
  await popup.getByLabel('Settings').click();
  await popup.getByRole('button', { name: 'Continue with email' }).click();
  await popup.getByRole('button', { name: 'New here? Create account' }).click();
  const email = newEmail();
  const box = popup.getByRole('dialog');
  await box.getByLabel('Email').fill(email);
  await box.getByLabel('Account password').fill('account-pass-1');
  await box.getByRole('button', { name: 'Create account', exact: true }).click();
  await box.waitFor({ state: 'detached' });
  await popup.getByText('Synced', { exact: true }).first().waitFor();
  const uid = (await accounts()).find((u) => u.email === email).localId;
  const count = async () => (await cloudDocs(uid, 'entries')).length;
  const before = await count();
  await popup.getByLabel('Back').click();
  await addLogin(popup, { site: 'Quick', domain: 'quick.example', user: 'q', pass: 'qk-pass-1' });
  await popup.close();
  assert.equal(await count(), before, 'the popup had no time to sync by itself');
  for (const end = Date.now() + 60_000; Date.now() < end && await count() === before;) await new Promise((r) => setTimeout(r, 1000));
  assert.equal(await count(), before + 1);
});

/** On 127.0.0.1, which is another site than localhost, so the login of the other tests stays the only one there. */
async function signIn(page, where, user, pass) {
  if (where) await page.goto(site.url.replace('localhost', '127.0.0.1') + where);
  await page.locator('#u').fill(user);
  await page.locator('#p').fill(pass);
  await page.locator('form button').click();
}
const offer = (page) => page.locator('.okey-toast-action');
const noOffer = async (page, why) => { await page.waitForTimeout(3500); assert.equal(await offer(page).count(), 0, why); };

test('a typed login is offered after the sign-in, not after a wrong password, and then its new password', { timeout: 60_000 }, async () => {
  const page = await context.newPage();
  await signIn(page, '/signin', 'new@example.com', 'wrong-pass');
  await page.getByText('Wrong password').waitFor();
  await noOffer(page, 'the site refused this password');
  await signIn(page, '', 'new@example.com', 'right-pass-1');
  await page.getByText('Save this login for new@example.com on 127.0.0.1?').waitFor();
  if (process.env.OKEY_SHOTS) await page.screenshot({ path: `${process.env.OKEY_SHOTS}/offer.png` });
  await offer(page).getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Saved a login for 127.0.0.1').waitFor();

  await signIn(page, '/signin', 'new@example.com', 'right-pass-1');
  await page.getByText('Welcome').waitFor();
  await noOffer(page, 'it is saved already');

  await signIn(page, '/signin', 'new@example.com', 'right-pass-2');
  await page.getByText('Update the saved password for new@example.com on 127.0.0.1?').waitFor();
  assert.equal(await offer(page).getByRole('button', { name: /Never/ }).count(), 0);
  await offer(page).getByRole('button', { name: 'Update' }).click();
  await page.getByText('Updated the password for 127.0.0.1').waitFor();
  await page.close();

  const popup = await openPopup();
  await popup.getByRole('button', { name: '127.0.0.1, new@example.com' }).click();
  await popup.getByText('Password history (1)').waitFor();
  await popup.close();
});

test('a site that signs in without a new page gets the offer too, and "Never" stops it there', { timeout: 60_000 }, async () => {
  const page = await context.newPage();
  await page.setViewportSize({ width: 360, height: 640 });
  await signIn(page, '/spa', 'a.very.long.name.for.a.small.phone@example.com', 'spa-pass-1');
  await offer(page).waitFor();
  if (process.env.OKEY_SHOTS) await page.screenshot({ path: `${process.env.OKEY_SHOTS}/offer-small.png` });
  const box = await offer(page).boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 360, `cut off: ${JSON.stringify(box)}`);
  await offer(page).getByRole('button', { name: /Never/ }).click();
  await signIn(page, '/signin', 'someone@example.com', 'other-pass-1');
  await page.getByText('Welcome').waitFor();
  await noOffer(page, 'the user chose Never');
  await page.close();
});

test('a sign-in without a readable user name never touches the login of somebody else', { timeout: 60_000 }, async () => {
  const page = await visit('/nameless');
  await page.locator('#a').fill('bob');
  await page.locator('#p').fill('bobs-pass-1');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('Welcome').waitFor();
  await offer(page).getByText(/Save this login for localhost/).waitFor();
  await offer(page).getByRole('button', { name: 'No thanks' }).click();
  await page.goto(`${site.url}/change`);
  for (const [box, value] of [['#o', 'gh-pass-1'], ['#n', 'changed-1'], ['#r', 'changed-1']]) await page.locator(box).fill(value);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByText('Welcome').waitFor();
  await offer(page).waitFor();
  const said = await offer(page).innerText();
  assert.doesNotMatch(said, /octo/, 'the page can read this box');
  await offer(page).getByRole('button', { name: 'No thanks' }).click();
  await page.close();
});

test('site icons come from the browser, and a page without one keeps its letter', async () => {
  const popup = await openPopup();
  await popup.evaluate(async () => {
    const { okey_settings: s } = await chrome.storage.local.get('okey_settings');
    await chrome.storage.local.set({ okey_settings: { ...s, faviconsEnabled: true } });
  });
  const page = await context.newPage();
  const saved = () => popup.evaluate(async () => Object.keys((await chrome.storage.local.get('okey_favicon_cache')).okey_favicon_cache || {}));
  // Names with a dot, because "localhost" gets no icon. The browser maps *.test to this computer.
  for (const where of ['none.test/welcome', 'icon.test/icon']) {
    const host = where.split('/')[0];
    await page.goto(site.url.replace('localhost', host) + where.slice(host.length));
    await page.bringToFront();
    for (let i = 0; i < 12 && !(await saved()).includes(host); i++) {
      await popup.evaluate((captureFor) => chrome.runtime.sendMessage({ type: 'GET_CURRENT_SITE', captureFor }), host);
      await page.waitForTimeout(250);
    }
  }
  assert.deepEqual(await saved(), ['icon.test']);
  await page.close();
  await popup.close();
});

test('a page that was open while the extension was reloaded says to reload it', async () => {
  const page = await visit('/login');
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const popup = await openPopup();
  await popup.evaluate(() => chrome.runtime.reload()).catch(() => {});
  await page.waitForTimeout(1500);
  await page.locator('#u').click();
  await badge(page).first().click();
  await page.getByText(/Reload this page to use autofill/).waitFor();
  assert.deepEqual(errors, []);
});
