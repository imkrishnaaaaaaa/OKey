/** The extension in a real browser, on made up login pages from this computer. Run: npm run test:local */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { DIR, PIN, addLogin, build, finishSetup, serve, typePin } from './lib.mjs';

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
  '/plain': '<h1>No login here</h1><input type=search aria-label=Search>',
};
let site, context, id;

before(async () => {
  if (!process.env.OKEY_TEST_BUILT) build();
  site = await serve(DIR, 0, Object.fromEntries(Object.entries(PAGES).map(([k, v]) => [k, `<!doctype html><title>Test site</title><body>${v}`])));
  const ext = path.join(DIR, 'dist/extension');
  context = await chromium.launchPersistentContext(mkdtempSync(path.join(tmpdir(), 'okey-ext-')), {
    channel: 'chromium', args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`], permissions: ['clipboard-read', 'clipboard-write'],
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
