/** The web app in a real browser, with the fake Firebase. Run: npm run test:local */
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DIR, PIN, accounts, addLogin, browser, build, cloudDocs, confirmWords, field, finishSetup, newEmail, openPage, serve, typePin } from './lib.mjs';

let web, chrome;
before(async () => {
  if (!process.env.OKEY_TEST_BUILT) build();
  web = await serve(path.join(DIR, 'dist/pwa'), 0);
  chrome = await browser();
});
after(async () => { await chrome?.close(); await web?.close(); });

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, permissions: ['clipboard-read', 'clipboard-write'] };
const PASSWORD = 'account-pass-1';
const dialog = (page) => page.getByRole('dialog');
const openSettings = (page) => page.getByLabel('Settings').first().click();

async function fresh(opts = PHONE) {
  const context = await chrome.newContext(opts);
  const page = await openPage(context, web.url);
  return { context, page };
}
/** A vault made offline. */
async function offlineVault(opts) {
  const { context, page } = await fresh(opts);
  await page.getByRole('button', { name: 'Use OKey offline for now' }).click();
  const words = await finishSetup(page);
  return { context, page, words };
}
async function connect(page, email, create) {
  await openSettings(page);
  await page.getByRole('button', { name: 'Continue with email' }).click();
  if (create) await page.getByRole('button', { name: 'New here? Create account' }).click();
  await dialog(page).getByLabel('Email').fill(email);
  await dialog(page).getByLabel('Account password').fill(PASSWORD);
  await dialog(page).getByRole('button', { name: create ? 'Create account' : 'Sign in', exact: true }).click();
  await dialog(page).waitFor({ state: 'detached' });
}
async function syncNow(page) {
  await page.getByLabel('Sync now').first().click();
  await page.locator('.ok-dot.ok, .ok-dot.err').first().waitFor();
}
/** A second device: sign in on the welcome screen and restore with the words. */
async function secondDevice(email, words) {
  const { context, page } = await fresh();
  await page.getByRole('button', { name: 'Continue with email' }).click();
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).first().click();
  await page.getByText('Welcome back').waitFor();
  await page.getByPlaceholder(/24 recovery words/).fill(words.join(' '));
  await typePin(page.locator('.nb-pin-group').nth(0));
  await typePin(page.locator('.nb-pin-group').nth(1));
  await page.getByLabel('Search vault').waitFor();
  return { context, page };
}

describe('web app', { concurrency: 4 }, () => {
test('first visit: the page does not reload while a PIN is typed, and nothing goes wrong', async () => {
  const { context, page } = await fresh();
  let loads = 0;
  page.on('load', () => { loads++; });
  await page.getByRole('button', { name: 'Use OKey offline for now' }).click();
  await page.locator('.nb-pin-cell').first().pressSequentially('4');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await page.waitForTimeout(500);
  assert.equal(loads, 0);
  assert.equal(await page.locator('.nb-pin-cell').first().inputValue(), '4');
  assert.deepEqual(page.problems, []);
  await context.close();
});

test('every kind of item can be added and is found in the list', async () => {
  const { context, page } = await offlineVault();
  await addLogin(page, { site: 'GitHub', domain: 'github.com', user: 'octo', pass: 'gh-pass-1' });
  for (const [kind, fill] of [
    ['Note', async () => { await field(page, 'Site name').fill('Wifi'); }],
    ['Card', async () => { await field(page, 'Site name').fill('Visa'); await field(page, 'Card number').fill('4111111111111111'); }],
    ['Identity', async () => { await field(page, 'Site name').fill('Me'); await field(page, 'Full name').fill('Test Person'); }],
  ]) {
    await page.getByLabel('Add login').first().click();
    await page.locator('.nb-seg-btn', { hasText: kind }).click();
    await fill();
    await page.getByRole('button', { name: 'Add to vault' }).click();
    await page.getByLabel('Search vault').waitFor();
  }
  await page.locator('.ok-entry').nth(3).waitFor();
  assert.equal(await page.locator('.ok-entry').count(), 4);
  await page.getByRole('tab', { name: 'Cards' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.ok-entry').length === 1);
  assert.deepEqual(page.problems, []);
  await context.close();
});

test('a changed password is kept in the history, and Vault health and Diagnostics open', async () => {
  const { context, page } = await offlineVault();
  await addLogin(page, { site: 'GitHub', domain: 'github.com', user: 'octo', pass: 'abc' });
  await page.getByRole('button', { name: 'GitHub, ' }).click();
  await page.getByRole('button', { name: 'Edit item' }).click();
  await field(page, 'Password').fill('N3w-long-password!');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByText(/password history|previous password|old password/i).first().waitFor();
  await page.goto(`${web.url}/#/health`); // same page, new address
  await page.waitForTimeout(100);
  await page.goBack();
  await openSettings(page).catch(() => {});
  await page.goto(`${web.url}/#/settings`);
  await page.getByRole('button', { name: /All clear|issue/ }).click();
  await page.getByText('Vault health').first().waitFor();
  await page.goBack();
  await page.locator('.ok-setting-row', { hasText: 'Diagnostics' }).getByRole('button').click();
  await page.getByText('2.3.0').first().waitFor();
  assert.deepEqual(page.problems, []);
  await context.close();
});

test('breach check: found, server error and slow answer are each shown as what they are', async () => {
  const { context, page } = await offlineVault();
  await addLogin(page, { site: 'GitHub', domain: 'github.com', user: 'octo', pass: 'password' });
  let mode = 'error';
  let asked = 0;
  await context.route('https://api.pwnedpasswords.com/**', async (route) => {
    asked++;
    assert.match(route.request().url(), /\/range\/[0-9A-F]{5}$/, 'only five characters leave the device');
    if (mode === 'error') return route.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*' } });
    await new Promise((r) => setTimeout(r, 600));
    return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: '1E4C9B93F3F0682250B6CF8331B7EE68FD8:52256179\r\n' });
  });
  await openSettings(page);
  await page.getByRole('button', { name: /All clear|issue/ }).click();
  const run = page.getByRole('button', { name: /check|retry|try again/i }).first();
  await run.click();
  const confirm = dialog(page).getByRole('button', { name: /turn on|check/i });
  if (await confirm.count()) await confirm.dblclick();
  await page.getByText(/could not|failed|try again|retry/i).first().waitFor();
  assert.equal(asked, 1, 'a double click asks once');
  mode = 'ok';
  await page.getByRole('button', { name: /check|retry|try again/i }).first().click();
  await page.getByText(/52,?256,?179|breach|leak/i).first().waitFor();
  await context.close();
});

test('dialogs keep the keyboard inside, Escape closes them, and focus goes back', async () => {
  const { context, page } = await offlineVault({ ...PHONE, hasTouch: false });
  await openSettings(page);
  for (const [name, opener] of [['Change master PIN', 'Change PIN'], ['Rekey', 'Rekey vault'], ['Export vault', 'Bitwarden / CSV'], ['Connect cloud sync', 'Continue with email']]) {
    const btn = page.getByRole('button', { name: opener });
    await btn.focus();
    await page.keyboard.press('Enter');
    await dialog(page).waitFor();
    for (let i = 0; i < 12; i++) await page.keyboard.press(i % 5 ? 'Tab' : 'Shift+Tab');
    assert.equal(await page.evaluate(() => !!document.activeElement.closest('[role=dialog]')), true, `${name}: Tab stays inside`);
    await page.keyboard.press('Escape');
    await dialog(page).waitFor({ state: 'detached' });
    assert.equal(await btn.evaluate((b) => b === document.activeElement), true, `${name}: focus is back on the button`);
    assert.match(page.url(), /#\/settings$/, `${name}: Escape closed only the dialog`);
  }
  assert.deepEqual(page.problems, []);
  await context.close();
});

test('two devices: the vault syncs both ways, and the cloud holds no readable text', async () => {
  const email = newEmail();
  const a = await offlineVault();
  await addLogin(a.page, { site: 'GitHub', domain: 'github.com', user: 'octo', pass: 'gh-pass-1' });
  await connect(a.page, email, true);
  await a.page.getByText('Synced', { exact: true }).first().waitFor();
  const uid = (await accounts()).find((u) => u.email === email).localId;
  const stored = await cloudDocs(uid, 'entries');
  assert.equal(stored.length, 1);
  assert.doesNotMatch(JSON.stringify(stored), /octo|gh-pass-1/);

  const b = await secondDevice(email, a.words);
  await b.page.getByRole('button', { name: 'GitHub, ' }).waitFor();
  await addLogin(b.page, { site: 'GitLab', domain: 'gitlab.com', user: 'lab', pass: 'gl-pass-1' });
  await syncNow(b.page);
  await a.page.goto(`${web.url}/#/`);
  await syncNow(a.page);
  await a.page.getByRole('button', { name: 'GitLab, ' }).waitFor();

  await openSettings(a.page);
  await a.page.locator('.ok-setting-row', { hasText: 'Devices' }).getByRole('button').click();
  await dialog(a.page).getByText('This device').waitFor();
  assert.equal(await dialog(a.page).getByText(/Web App/).count(), 2);
  assert.deepEqual([...a.page.problems, ...b.page.problems], []);
  await a.context.close(); await b.context.close();
});

test('a login added offline is synced by itself when the network is back, and the auto-lock time stays', async () => {
  const email = newEmail();
  const { context, page } = await offlineVault();
  await connect(page, email, true);
  await page.getByText('Synced', { exact: true }).first().waitFor();
  const uid = (await accounts()).find((u) => u.email === email).localId;
  const count = async () => (await cloudDocs(uid, 'entries')).length;
  await context.setOffline(true);
  const chosen = page.locator('.nb-seg-btn', { hasText: /^30s$/ });
  await chosen.click();
  await page.goto(`${web.url}/#/`);
  await addLogin(page, { site: 'Train', domain: 'train.example', user: 't', pass: 'tr-pass-1' });
  await page.waitForTimeout(7000); // the sync after a change tries now, and fails
  assert.equal(await count(), 0);
  await context.setOffline(false);
  for (const end = Date.now() + 10_000; Date.now() < end && !(await count());) await page.waitForTimeout(300);
  assert.equal(await count(), 1, 'nobody pressed Sync');
  await openSettings(page);
  assert.equal(await chosen.getAttribute('aria-selected'), 'true');
  await context.close();
});

test('rekey: a login made on the other device survives, and that device stops uploading', async () => {
  const email = newEmail();
  const a = await offlineVault();
  await addLogin(a.page, { site: 'GitHub', domain: 'github.com', user: 'octo', pass: 'gh-pass-1' });
  await connect(a.page, email, true);
  await a.page.getByText('Synced', { exact: true }).first().waitFor();
  const b = await secondDevice(email, a.words);
  await b.page.getByRole('button', { name: 'GitHub, ' }).waitFor();
  await addLogin(b.page, { site: 'GitLab', domain: 'gitlab.com', user: 'lab', pass: 'gl-pass-1' });
  await syncNow(b.page);

  await a.page.getByRole('button', { name: 'Rekey vault' }).click();
  await typePin(dialog(a.page));
  const go = dialog(a.page).getByRole('button', { name: /continue|rekey/i });
  if (await go.count() && await go.isEnabled()) await go.click();
  const words = await confirmWords(dialog(a.page));
  assert.notDeepEqual(words, a.words);
  await dialog(a.page).locator('button[type=submit]').click();
  await dialog(a.page).waitFor({ state: 'detached' });
  await a.page.goto(`${web.url}/#/`);
  await a.page.getByRole('button', { name: 'GitLab, ' }).waitFor();
  await a.page.getByRole('button', { name: 'GitLab, ' }).click();
  await a.page.getByText('lab', { exact: true }).waitFor();

  const uid = (await accounts()).find((u) => u.email === email).localId;
  const before = (await cloudDocs(uid, 'entries')).map((d) => d.updateTime).sort();
  await addLogin(b.page, { site: 'Late', domain: 'late.example', user: 'x', pass: 'y-pass-1' });
  await syncNow(b.page);
  await b.page.getByText('This account has a different vault').first().waitFor();
  assert.deepEqual((await cloudDocs(uid, 'entries')).map((d) => d.updateTime).sort(), before, 'nothing was uploaded');

  const c = await secondDevice(email, words);
  await c.page.getByRole('button', { name: 'GitLab, ' }).waitFor();
  for (const x of [a, b, c]) await x.context.close();
});

test('delete account: a wrong password deletes nothing, the right one deletes everything', async () => {
  const email = newEmail();
  const { context, page } = await offlineVault();
  await addLogin(page, { site: 'GitHub', domain: 'github.com', user: 'octo', pass: 'gh-pass-1' });
  await connect(page, email, true);
  await page.getByText('Synced', { exact: true }).first().waitFor();
  const uid = (await accounts()).find((u) => u.email === email).localId;
  await page.getByRole('button', { name: /Delete account/ }).click();
  const box = dialog(page).locator('input[type=password]');
  const go = dialog(page).getByRole('button', { name: /delete/i }).last();
  await dialog(page).getByLabel('Type DELETE to confirm').fill('DELETE');
  await box.fill('not-the-password');
  await go.click();
  await page.getByText(/wrong/i).first().waitFor();
  assert.equal((await cloudDocs(uid, 'entries')).length, 1);
  await box.fill(PASSWORD);
  await go.click();
  await page.getByRole('button', { name: 'Use OKey offline for now' }).waitFor();
  assert.equal((await accounts()).some((u) => u.email === email), false);
  for (const name of ['entries', 'vault', 'devices']) assert.equal((await cloudDocs(uid, name)).length, 0, name);
  await context.close();
});

test('fingerprint unlock (WebAuthn) opens the vault after a lock', async () => {
  const { context, page } = await offlineVault();
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true } });
  await openSettings(page);
  await page.locator('.ok-switch-row', { hasText: 'Biometric unlock' }).locator('label').click();
  await page.getByText('Biometric unlock enabled').waitFor();
  await page.getByLabel('Lock vault').click();
  await page.getByRole('button', { name: 'Use biometric unlock' }).click();
  await page.locator('.ok-footer').waitFor();
  assert.deepEqual(page.problems, []);
  await context.close();
});

test('offline: the app opens, and the bar does not cover the header buttons', async () => {
  const { context, page } = await offlineVault();
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await typePin(page).catch(() => {}); // a quick reload may still be unlocked
  await page.getByLabel('Search vault').waitFor();
  await page.getByText(/^Offline\./).waitFor();
  const bar = await page.locator('.ok-pwa-offline').boundingBox();
  const header = await page.locator('.ok-header').first().boundingBox();
  assert.ok(header.y >= bar.y + bar.height, 'the header starts under the bar');
  const footer = await page.locator('.ok-footer').boundingBox();
  assert.ok(Math.abs(footer.y + footer.height - 844) < 2, 'the footer is still at the bottom');
  await page.getByLabel('Add login').first().click({ timeout: 2000 });
  await context.close();
});

test('after a long sleep the vault is locked when the page is looked at again', async () => {
  const context = await chrome.newContext(PHONE);
  await context.clock.install();
  const page = await openPage(context, web.url);
  await page.getByRole('button', { name: 'Use OKey offline for now' }).click();
  await finishSetup(page);
  await context.clock.setFixedTime(Date.now() + 8 * 3600_000); // the clock moves on, the timers do not
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.getByText('Enter your master PIN to continue').waitFor();
  await context.close();
});

test('a 2FA QR picture is read, with and without the browser\'s own detector', async () => {
  for (const own of [true, false]) {
    const context = await chrome.newContext(PHONE);
    if (!own) await context.addInitScript(() => { delete window.BarcodeDetector; });
    const page = await openPage(context, web.url);
    await page.getByRole('button', { name: 'Use OKey offline for now' }).click();
    await finishSetup(page);
    await page.getByLabel('Add login').first().click();
    await page.locator('input[type=file][accept="image/*"]').setInputFiles(path.join(import.meta.dirname, 'otp-qr.png'));
    await page.getByText('QR code read').waitFor();
    assert.match(await field(page, 'TOTP').inputValue(), /secret=JBSWY3DPEHPK3PXP/);
    assert.equal(await field(page, 'Site name').inputValue(), 'GitHub');
    await context.close();
  }
});

test('20 accounts from Google Authenticator come in from two QR pictures, and give codes', async () => {
  for (const own of [true, false]) {
    const context = await chrome.newContext(PHONE);
    if (!own) await context.addInitScript(() => { delete window.BarcodeDetector; }); // like the Android app
    const page = await openPage(context, web.url);
    await page.getByRole('button', { name: 'Use OKey offline for now' }).click();
    await finishSetup(page);
    await openSettings(page);
    await page.getByRole('button', { name: 'From authenticator…' }).click();
    const picture = (n) => path.join(import.meta.dirname, n);
    const choose = (...names) => dialog(page).locator('input[type=file]').setInputFiles(names.map(picture));
    await choose('otp-bulk-1.png');
    await dialog(page).getByText('10 accounts found').waitFor();
    await dialog(page).getByText('Still missing: number 2.').waitFor();
    await choose('otp-bulk-2.png', 'otp-bulk-1.png');
    await dialog(page).getByText('20 accounts found').waitFor();
    assert.equal(await dialog(page).getByText('Still missing').count(), 0);
    await dialog(page).getByRole('button', { name: 'Import 20 accounts' }).click();
    await page.getByText('Imported 20 accounts').waitFor();
    await page.getByRole('button', { name: 'Site20, ' }).click();
    await page.getByText(/^\d{3}\s?\d{3}$/).first().waitFor();
    assert.deepEqual(page.problems, []);
    await context.close();
  }
});

test('a 2FA code joins the login of its site, and a deleted login comes back with Undo', async () => {
  const { context, page } = await offlineVault();
  await addLogin(page, { site: 'GitHub', domain: 'github.com', user: 'octo', pass: 'gh-pass-1' });
  await openSettings(page);
  await page.getByRole('button', { name: 'From authenticator…' }).click();
  await dialog(page).getByLabel('2FA links').fill('otpauth://totp/GitHub:octo?secret=JBSWY3DPEHPK3PXP&issuer=GitHub\notpauth://totp/Other:me?secret=GEZDGNBVGY3TQOJQ&issuer=Other');
  await dialog(page).getByText('GitHub · octo (joins your login GitHub)').waitFor();
  await dialog(page).getByText('Other · me (new)').waitFor();
  await dialog(page).getByRole('button', { name: 'Import 2 accounts' }).click();
  await page.getByText('Imported 2 accounts, 1 joined a saved login').waitFor();
  assert.equal(await page.getByRole('button', { name: /^GitHub/ }).count(), 1, 'no second entry');
  await page.getByRole('button', { name: 'GitHub, ' }).click();
  await page.getByText(/^\d{3}\s?\d{3}$/).first().waitFor();

  await page.getByLabel('Delete', { exact: true }).click();
  await dialog(page).getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'GitHub, ' }).waitFor({ state: 'detached' });
  if (process.env.OKEY_SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.OKEY_SHOTS}/undo.png` }); }
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByText('It is back').waitFor();
  await page.getByRole('button', { name: 'GitHub, ' }).click();
  await page.getByText(/^\d{3}\s?\d{3}$/).first().waitFor();
  assert.deepEqual(page.problems, []);
  await context.close();
});

test('an update in one tab does not empty the form in the other', async () => {
  const { context, page } = await offlineVault();
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await page.getByLabel('Add login').first().click();
  await field(page, 'Site name').fill('Half typed');
  // A new version: the same worker with one more line.
  web.pages['/sw.js'] = `${await (await fetch(`${web.url}/sw.js`)).text()}\n// next`;
  const other = await openPage(context, web.url);
  await other.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  const reload = other.getByRole('button', { name: 'Reload' });
  if (await reload.waitFor({ timeout: 8000 }).then(() => true, () => false)) await reload.click();
  else assert.fail('no update was offered');
  await other.waitForLoadState();
  assert.equal(await field(page, 'Site name').inputValue(), 'Half typed');
  await context.close();
});

test('on a phone no screen gets wider than the phone, also not by the slide of a screen change', async () => {
  const { context, page } = await offlineVault({ ...PHONE, isMobile: true });
  for (const screen of ['settings', 'generator', 'health', 'edit', '']) {
    await page.evaluate((to) => { location.hash = `#/${to}`; }, screen);
    await page.waitForTimeout(700);
    assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]), [390, 390], `#/${screen}`);
  }
  await context.close();
});

test('a wide window shows the list and the item side by side', async () => {
  const { context, page } = await offlineVault({ viewport: { width: 1280, height: 800 } });
  await addLogin(page, { site: 'GitHub', domain: 'github.com', user: 'octo', pass: 'gh-pass-1' });
  await page.getByRole('button', { name: 'GitHub, ' }).click();
  const [list, item] = [await page.locator('.ok-pane-list').boundingBox(), await page.locator('.ok-pane-main').boundingBox()];
  assert.ok(item.x >= list.x + list.width - 1 && item.width > 300);
  assert.deepEqual(page.problems, []);
  await context.close();
});
});
