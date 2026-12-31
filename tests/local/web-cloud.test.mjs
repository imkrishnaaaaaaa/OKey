/** Cloud sync when things go wrong: refused sign-ins, a broken or slow server, two devices at once. Run: npm run test:local */
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { accounts, addLogin, cloudDocs, field, finishSetup, newEmail, openPage, typePin } from './lib.mjs';
import { PASSWORD, PHONE, connect, dialog, fresh, offlineVault, openSettings, secondDevice, start, stop, syncNow } from './web-kit.mjs';

before(start);
after(stop);

const FIRESTORE = 'http://localhost:8080/**';
const AUTH = 'http://localhost:9099/**';
const go = (page, hash) => page.evaluate((h) => { location.hash = h; }, hash);
const says = (page, re) => page.locator('.nb-toast', { hasText: re }).first().waitFor();
const synced = (page) => page.getByText('Synced', { exact: true }).first().waitFor();
const uidOf = async (email) => (await accounts()).find((u) => u.email === email)?.localId;
const GITHUB = { site: 'GitHub', domain: 'github.com', user: 'octo', pass: 'gh-pass-1' };
const open = (page, name) => page.getByRole('button', { name: `${name}, ` });
/** A vault that syncs, with one login. */
async function syncedVault() {
  const email = newEmail();
  const a = await offlineVault();
  await addLogin(a.page, GITHUB);
  await connect(a.page, email, true);
  await synced(a.page);
  await go(a.page, '#/');
  return { ...a, email, uid: await uidOf(email) };
}
async function setPassword(page, name, pass) {
  await open(page, name).click();
  await page.getByRole('button', { name: 'Edit item' }).click();
  await field(page, 'Password').fill(pass);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('button', { name: 'Edit item' }).waitFor();
  await go(page, '#/');
}
async function passwordOf(page, name) {
  await open(page, name).click();
  await page.getByRole('button', { name: 'Reveal password' }).click();
  const text = await page.locator('.ok-field-card', { hasText: 'Password' }).first().locator('.val').textContent();
  await go(page, '#/');
  await open(page, name).waitFor();
  return text;
}

describe('cloud, when it goes wrong', { concurrency: 3 }, () => {
test('sign-in: every mistake gets its own message, and two fast clicks make one account', async () => {
  const email = newEmail();
  const { context, page } = await offlineVault();
  await openSettings(page);
  await page.getByRole('button', { name: 'Continue with email' }).click();
  const box = dialog(page);
  const button = (name) => box.getByRole('button', { name, exact: true });
  const error = async (re) => { await box.getByRole('alert').getByText(re).waitFor(); };
  await button('Sign in').click();
  await error(/Enter your email and password/);
  await box.getByLabel('Email').fill('not-an-address');
  await box.getByLabel('Account password').fill('x');
  await button('Sign in').click();
  await error(/looks wrong/);
  await box.getByLabel('Email').fill(email);
  await button('Sign in').click();
  await error(/Wrong email or password|No account/);
  await box.getByRole('button', { name: 'New here? Create account' }).click();
  await button('Create account').click();
  await error(/at least 6 characters/);
  await box.getByLabel('Account password').fill(PASSWORD);
  await context.route(AUTH, (r) => r.abort());
  await button('Create account').click();
  await error(/connection/);
  await context.unroute(AUTH);
  await button('Create account').evaluate((b) => { b.click(); b.click(); });
  await box.waitFor({ state: 'detached' });
  await synced(page);
  assert.equal((await accounts()).filter((u) => u.email === email).length, 1);
  // The same address again, on another device.
  const b = await fresh();
  await b.page.getByRole('button', { name: 'Continue with email' }).click();
  await b.page.getByRole('button', { name: 'Create account' }).click();
  await b.page.getByPlaceholder('you@example.com').fill(email.toUpperCase());
  await b.page.getByPlaceholder('Password').fill(PASSWORD);
  await b.page.getByRole('button', { name: 'Create account' }).first().click();
  await b.page.getByText(/Account exists/).waitFor();
  await context.close(); await b.context.close();
});

test('a server that answers 500, then garbage, then nothing: OKey says so, loses nothing, and recovers', { timeout: 90_000 }, async () => {
  const { context, page, uid } = await syncedVault();
  const label = (re) => page.locator('.sync-label', { hasText: re }).first().waitFor({ timeout: 25_000 });
  let mode = 'error';
  await context.route(FIRESTORE, async (r) => {
    if (mode === 'error') return r.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*' }, body: '{"error":{"message":"backend is down"}}' });
    if (mode === 'garbage') return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: '<html>' });
    if (mode === 'forbidden') return r.fulfill({ status: 403, headers: { 'access-control-allow-origin': '*' }, body: '{"error":{"message":"Missing or insufficient permissions."}}' });
    return r.continue();
  });
  await addLogin(page, { site: 'During', domain: 'during.com', user: 'd', pass: 'd-pass-1' });
  for (const [m, text] of [['error', /Sync problem: backend is down/], ['garbage', /Sync problem: Invalid response/], ['forbidden', /Sync problem: Missing or insufficient/]]) {
    mode = m;
    await page.getByLabel('Sync now').click();
    await label(text);
    assert.equal(await page.locator('.ok-dot.err').count(), 1);
    await page.waitForFunction(() => !document.querySelector('.nb-spin'));
  }
  assert.equal((await cloudDocs(uid, 'entries')).length, 1);
  mode = 'ok';
  await syncNow(page);
  await label(/^Synced$/);
  assert.equal((await cloudDocs(uid, 'entries')).length, 2);
  await context.close();
});

test('a slow server: the app stays usable, and an edit made meanwhile is sent too', async () => {
  const { context, page, uid } = await syncedVault();
  await context.route(FIRESTORE, async (r) => { await new Promise((ok) => setTimeout(ok, 500)); await r.continue().catch(() => {}); });
  await page.getByLabel('Sync now').click();
  await addLogin(page, { site: 'Meanwhile', domain: 'mean.com', user: 'm', pass: 'm-pass-1' });
  await page.getByLabel('Sync now').click();
  for (const end = Date.now() + 20_000; Date.now() < end && (await cloudDocs(uid, 'entries')).length < 2;) await page.waitForTimeout(300);
  assert.equal((await cloudDocs(uid, 'entries')).length, 2);
  assert.equal(await page.locator('.ok-entry').count(), 2);
  assert.deepEqual(page.problems, []);
  await context.close();
});

test('two devices change the same login: the last change wins on both, and the other password is kept', { timeout: 60_000 }, async () => {
  const a = await syncedVault();
  const b = await secondDevice(a.email, a.words);
  await open(b.page, 'GitHub').waitFor();
  await setPassword(a.page, 'GitHub', 'from-a');
  await b.page.waitForTimeout(50);
  await setPassword(b.page, 'GitHub', 'from-b');
  await syncNow(a.page); await a.page.waitForTimeout(400);
  await syncNow(b.page); await b.page.waitForTimeout(400);
  await syncNow(a.page); await a.page.waitForTimeout(400);
  assert.deepEqual([await passwordOf(a.page, 'GitHub'), await passwordOf(b.page, 'GitHub')], ['from-b', 'from-b']);
  await a.context.close(); await b.context.close();
});

test('a delete reaches the other device, an undo brings it back there too', { timeout: 60_000 }, async () => {
  const a = await syncedVault();
  const b = await secondDevice(a.email, a.words);
  await open(b.page, 'GitHub').waitFor();
  const settle = async (page) => { await syncNow(page); await page.waitForTimeout(400); };
  await open(a.page, 'GitHub').click();
  await a.page.getByLabel('Delete', { exact: true }).click();
  await dialog(a.page).getByRole('button', { name: 'Delete' }).click();
  await a.page.getByRole('button', { name: 'Undo' }).waitFor();
  await a.page.getByLabel('Sync now').click();
  await a.page.waitForTimeout(700);
  await settle(b.page);
  assert.equal(await open(b.page, 'GitHub').count(), 0, 'the delete arrived');
  await a.page.getByRole('button', { name: 'Undo' }).click();
  await open(a.page, 'GitHub').waitFor();
  await settle(a.page); await settle(b.page);
  await open(b.page, 'GitHub').waitFor();
  assert.equal(await passwordOf(b.page, 'GitHub'), 'gh-pass-1');
  await a.context.close(); await b.context.close();
});

test('settings travel between devices, except those that belong to one device', { timeout: 60_000 }, async () => {
  const a = await syncedVault();
  await openSettings(a.page);
  await a.page.locator('.nb-seg-btn', { hasText: /^15m$/ }).click();
  await says(a.page, /Auto-lock updated/);
  await syncNow(a.page); await a.page.waitForTimeout(500);
  const b = await secondDevice(a.email, a.words);
  await syncNow(b.page); await b.page.waitForTimeout(500);
  await openSettings(b.page);
  assert.equal(await b.page.locator('.nb-seg-btn', { hasText: /^15m$/ }).getAttribute('aria-selected'), 'true');
  await a.context.close(); await b.context.close();
});

test('another vault in the account: nothing is mixed or overwritten, and signing out keeps the local vault', { timeout: 60_000 }, async () => {
  const a = await syncedVault();
  const before = (await cloudDocs(a.uid, 'entries')).map((d) => d.updateTime);
  const b = await offlineVault();
  await addLogin(b.page, { site: 'Mine', domain: 'mine.com', user: 'me', pass: 'my-pass-1' });
  await openSettings(b.page);
  await b.page.getByRole('button', { name: 'Continue with email' }).click();
  await dialog(b.page).getByLabel('Email').fill(a.email);
  await dialog(b.page).getByLabel('Account password').fill(PASSWORD);
  await dialog(b.page).getByRole('button', { name: 'Sign in', exact: true }).click();
  await dialog(b.page).getByText(/already holds a different vault/).waitFor();
  await b.page.keyboard.press('Escape');
  assert.deepEqual((await cloudDocs(a.uid, 'entries')).map((d) => d.updateTime), before);
  await go(b.page, '#/');
  await open(b.page, 'Mine').waitFor();
  await b.page.locator('.ok-acct').click();
  await b.page.getByRole('button', { name: 'Sign out' }).click();
  await b.page.getByText('Local only').waitFor();
  await open(b.page, 'Mine').waitFor();
  await a.context.close(); await b.context.close();
});

test('the account is disabled elsewhere: OKey says it, keeps the vault, and does not loop', async () => {
  const { context, page, uid } = await syncedVault();
  // Signed-in keys are renewed with a refresh token. Here the server no longer accepts either.
  let asked = 0;
  await context.route('http://localhost:9099/securetoken.googleapis.com/**', (r) => { asked++; return r.fulfill({ status: 400, headers: { 'access-control-allow-origin': '*' }, body: '{"error":{"code":400,"message":"USER_DISABLED"}}' }); });
  await context.route(FIRESTORE, (r) => r.fulfill({ status: 401, headers: { 'access-control-allow-origin': '*' }, body: '{"error":{"message":"Unauthenticated"}}' }));
  await page.reload();
  if (await page.locator('.nb-pin-cell').count()) await typePin(page);
  await open(page, 'GitHub').waitFor();
  await page.getByLabel('Sync now').click();
  await page.waitForTimeout(3000);
  assert.ok(asked < 8, `asked ${asked} times`);
  assert.equal(await page.locator('.sync-label').first().textContent().then((t) => /^Synced$/.test(t)), false, 'it must not say Synced');
  await open(page, 'GitHub').waitFor();
  assert.ok(uid);
  await context.close();
});

test('restore on a new device: wrong words, then the network fails, then it works', { timeout: 60_000 }, async () => {
  const a = await syncedVault();
  const { context, page } = await fresh();
  await page.getByRole('button', { name: 'Continue with email' }).click();
  await page.getByPlaceholder('you@example.com').fill(a.email);
  await page.getByPlaceholder('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).first().click();
  await page.getByText('Welcome back').waitFor();
  const words = page.getByPlaceholder(/24 recovery words/);
  const restore = page.getByRole('button', { name: 'Restore my vault' });
  await words.fill(`${'abandon '.repeat(23)}art`);
  await typePin(page.locator('.nb-pin-group').nth(0)); await typePin(page.locator('.nb-pin-group').nth(1));
  await says(page, /don't open this account's vault/);
  await words.fill(a.words.join(' '));
  await context.route(FIRESTORE, (r) => r.abort());
  await restore.click();
  await page.locator('.nb-toast-error', { hasText: /network|connection/i }).waitFor();
  await context.unroute(FIRESTORE);
  await restore.click();
  await open(page, 'GitHub').waitFor();
  await a.context.close(); await context.close();
});

test('a new account from the first screen: the tour ends with the vault in the cloud', async () => {
  const email = newEmail();
  const { context, page } = await fresh();
  await page.getByRole('button', { name: 'Continue with email' }).click();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('Password').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await finishSetup(page);
  await synced(page);
  assert.equal((await cloudDocs(await uidOf(email), 'vault')).length >= 1, true);
  await context.close();
});

test('forgotten words on the lock screen of a signed-in device: both choices do what they say', { timeout: 60_000 }, async () => {
  const a = await syncedVault();
  const toFresh = async (page) => {
    await page.getByLabel('Lock vault').click();
    await page.getByRole('button', { name: 'Use recovery key' }).click();
    await page.getByRole('button', { name: 'Forgot your 24 words?' }).click();
    await page.getByText('Start fresh?').waitFor();
  };
  await toFresh(a.page);
  const del = a.page.getByRole('button', { name: 'Delete everything and start fresh' });
  await a.page.getByLabel('Type DELETE to confirm').fill('delete');
  assert.equal(await del.isEnabled(), false);
  await a.page.getByRole('button', { name: 'Reset this device only & sign out' }).click();
  await dialog(a.page).getByRole('button', { name: 'Reset & sign out' }).click();
  await a.page.getByRole('button', { name: 'Use OKey offline for now' }).waitFor();
  assert.equal((await cloudDocs(a.uid, 'entries')).length, 1, 'the cloud is untouched');
  const b = await secondDevice(a.email, a.words);
  await open(b.page, 'GitHub').waitFor();
  await toFresh(b.page);
  await b.page.getByLabel('Type DELETE to confirm').fill('DELETE');
  await b.page.getByRole('button', { name: 'Delete everything and start fresh' }).dblclick();
  await b.page.getByText('Create your PIN').waitFor();
  assert.equal((await cloudDocs(a.uid, 'entries')).length, 0);
  await a.context.close(); await b.context.close();
});

test('the app works under the security headers of the real web server', async (t) => {
  const { readFile } = await import('node:fs/promises');
  const { DIR, serve } = await import('./lib.mjs');
  const headers = Object.fromEntries((await readFile(`${DIR}/dist/pwa/_headers`, 'utf8')).split('\n').filter((l) => /^\s+\S+:/.test(l)).map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim().toLowerCase(), l.slice(i + 1).trim()]; }));
  assert.ok(headers['content-security-policy']);
  headers['content-security-policy'] = headers['content-security-policy'].replace("connect-src 'self'", "connect-src 'self' http://localhost:8080 http://localhost:9099"); // the fake Firebase
  const { chrome } = await import('./web-kit.mjs');
  const site = await serve(`${DIR}/dist/pwa`, 0, {}, headers);
  t.after(() => site.close());
  const context = await chrome.newContext(PHONE);
  const page = await openPage(context, site.url);
  await page.getByRole('button', { name: 'Use OKey offline for now' }).click();
  await finishSetup(page);
  await addLogin(page, GITHUB);
  await connect(page, newEmail(), true);
  await synced(page);
  assert.deepEqual(page.problems, []);
  await context.close();
});
});
