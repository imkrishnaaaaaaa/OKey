/** The web app, used the way a person can break it: bad input, fast fingers, keyboard only, failures. Run: npm run test:local */
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { addLogin, confirmWords, field, finishSetup, openPage, typePin } from './lib.mjs';
import { PHONE, chrome, dialog, fresh, offlineVault, openSettings, start, stop, web } from './web-kit.mjs';

before(start);
after(stop);

const DESK = { ...PHONE, hasTouch: false };
const home = (page) => page.getByLabel('Search vault').waitFor();
const says = (page, re) => page.locator('.nb-toast', { hasText: re }).first().waitFor();
const go = (page, hash) => page.evaluate((h) => { location.hash = h; }, hash);
const lock = (page) => page.getByLabel('Lock vault').click();
const GITHUB = { site: 'GitHub', domain: 'github.com', user: 'octo', pass: 'gh-pass-1' };
const save = (page) => page.getByRole('button', { name: /^(Add to vault|Save changes)$/ });
/** Click a button that saves a file, and give back the name and the text of the file. */
async function download(page, button) {
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}
const upload = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
async function importFile(page, file) {
  await go(page, '#/settings');
  await page.getByRole('button', { name: 'From file…' }).click();
  await dialog(page).locator('input[type=file]').setInputFiles(file);
  await dialog(page).getByRole('button', { name: 'Import' }).click();
}

describe('web app, broken on purpose', { concurrency: 4 }, () => {
/* ---------- first start ---------- */
test('setup: a wrong repeat of the PIN, wrong recovery words, and a reload in the middle', async () => {
  const { context, page } = await fresh();
  await page.getByRole('button', { name: 'Use OKey offline for now' }).click();
  await typePin(page, '1234');
  await page.getByText('Confirm it').waitFor();
  await typePin(page, '1235');
  await says(page, /PINs do not match/);
  assert.equal(await page.locator('.nb-pin-cell').first().inputValue(), '');
  await typePin(page, '1234');
  await page.getByText('Your recovery key').waitFor();
  await page.getByRole('button', { name: 'Show words' }).click();
  const next = page.getByRole('button', { name: 'I saved it. Continue' });
  for (const box of await page.locator('input[aria-label^="Word "]').all()) await box.fill('zebra');
  assert.equal(await next.isEnabled(), false, 'wrong words do not count');
  // The page is closed before the words are saved. They are gone, so OKey has to say how to get new ones.
  await page.reload();
  if (await page.locator('.nb-pin-cell').count()) await typePin(page, '1234');
  await home(page);
  await page.getByText('Do you still have your 24 words?').waitFor();
  await page.getByRole('button', { name: 'Check now' }).click();
  await dialog(page).getByRole('button', { name: /Make new words/ }).click();
  await typePin(dialog(page), '1234');
  await dialog(page).getByRole('button', { name: 'Continue' }).click();
  const words = await confirmWords(dialog(page));
  await dialog(page).getByRole('button', { name: 'I saved it. Activate the new key' }).click();
  await says(page, /New recovery key is active/);
  await openSettings(page);
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await dialog(page).locator('textarea').fill(words.join(' '));
  await dialog(page).getByRole('button', { name: 'Check', exact: true }).click();
  await says(page, /Your words work/);
  assert.deepEqual(page.problems, []);
  await context.close();
});

test('lock screen: letters, a pasted PIN, wrong PINs with a wait, and the right one after the wait', async () => {
  const context = await chrome.newContext(PHONE);
  await context.clock.install();
  const page = await openPage(context, web.url);
  await page.getByRole('button', { name: 'Use OKey offline for now' }).click();
  await finishSetup(page);
  await lock(page);
  const cells = page.locator('.nb-pin-cell');
  await cells.first().pressSequentially('ab-');
  assert.equal(await cells.first().inputValue(), '');
  for (let i = 1; i <= 5; i++) {
    await typePin(page, '0000');
    await page.getByRole('alert').getByText(new RegExp(`${30 - i} tries left`)).waitFor();
  }
  await typePin(page, '4242');
  await page.getByText(/Too many attempts\. Wait \d+ seconds/).waitFor();
  await context.clock.fastForward(31_000);
  await page.evaluate(() => navigator.clipboard.writeText('4242'));
  await cells.first().focus();
  await page.keyboard.press('ControlOrMeta+V');
  await home(page);
  assert.deepEqual(page.problems, []);
  await context.close();
});

test('forgotten PIN: bad words, words of another vault, then the right ones with a new PIN', async () => {
  const { context, page, words } = await offlineVault();
  await addLogin(page, GITHUB);
  await lock(page);
  await page.getByRole('button', { name: 'Use recovery key' }).click();
  const [one, two] = [page.locator('.nb-pin-group').nth(0), page.locator('.nb-pin-group').nth(1)];
  const box = page.getByLabel('24 recovery words');
  const button = page.getByRole('button', { name: 'Recover & set new PIN' });
  await button.click();
  await says(page, /Paste your recovery key first/);
  await box.fill('not the right words');
  await typePin(one, '9876'); await typePin(two, '9870');
  await says(page, /PINs do not match/);
  await typePin(two, '9876');
  await page.locator('.nb-toast-error').first().waitFor();
  await box.fill(`${'abandon '.repeat(23)}art`); // valid words, but not of this vault
  await typePin(two, '9876').catch(() => {});
  if (await button.isEnabled()) await button.click().catch(() => {});
  await says(page, /did not match this vault/);
  // Pasted from a file: capitals, line breaks and numbers.
  await box.fill(words.map((w, i) => `${i + 1}. ${w.toUpperCase()}`).join('\n'));
  await button.click();
  await home(page);
  await lock(page);
  await typePin(page, '4242');
  await page.getByRole('alert').getByText(/Wrong PIN/).waitFor();
  await typePin(page, '9876');
  await page.getByRole('button', { name: 'GitHub, ' }).waitFor();
  assert.deepEqual(page.problems, []);
  await context.close();
});

/* ---------- add and edit ---------- */
test('the form names every wrong box and saves nothing until it is right', async () => {
  const { context, page } = await offlineVault();
  await page.getByLabel('Add login').first().click();
  await save(page).click();
  await page.getByText('Add a site name or a domain').waitFor();
  await field(page, 'Site name').fill('   ');
  await save(page).click();
  await page.getByText('Add a site name or a domain').waitFor();
  await field(page, 'Site name').fill('Site');
  await save(page).click();
  await says(page, /Password or TOTP/);
  await field(page, 'TOTP').fill('not base32 !!');
  await save(page).click();
  await page.getByText('That secret is not valid Base32').waitFor();
  await field(page, 'TOTP').fill('otpauth://totp/x?secret=');
  await save(page).click();
  await says(page, /no key in that 2FA link/);
  await field(page, 'TOTP').fill('');

  await page.locator('.nb-seg-btn', { hasText: 'Card' }).click();
  for (const [label, bad, good, message] of [['Expiry month', '13', '12', /1 to 12/], ['Expiry year', '203', '2030', /2 or 4 digits/], ['CVV', '12a', '123', /3 or 4 digits/], ['Card PIN', '1', '1234', /3 to 12 digits/]]) {
    await field(page, label).fill(bad);
    await save(page).click();
    await page.getByRole('alert').getByText(message).waitFor();
    assert.equal(await field(page, label).evaluate((b) => b === document.activeElement), true, `${label} has the cursor`);
    await field(page, label).fill(good);
  }
  await field(page, 'Card number').fill('4111 1111 1111 1111');
  await page.locator('summary', { hasText: 'More options' }).click();
  await page.getByRole('button', { name: '+ Add field' }).click();
  await page.getByLabel('Field value').fill('value without a name');
  await save(page).click();
  await page.getByText('Give this field a name').waitFor();
  await page.getByLabel('Field label').fill('Bank');
  await save(page).click();
  await page.getByRole('button', { name: 'Site, Card ending 1111' }).waitFor();
  assert.equal(await page.locator('.ok-entry').count(), 1);
  assert.deepEqual(page.problems, []);
  await context.close();
});

test('fast fingers: two clicks and Enter save once, and the same login or name is refused', async () => {
  const { context, page } = await offlineVault();
  await page.getByLabel('Add login').first().click();
  await field(page, 'Site name').fill('GitHub');
  await field(page, 'Domain').fill('https://www.GitHub.com/login?x=1');
  await field(page, 'Username').fill('octo');
  await field(page, 'Password').fill('  spaces kept  ');
  await save(page).evaluate((b) => { b.click(); b.click(); b.form.requestSubmit(); });
  await home(page);
  await page.waitForTimeout(500);
  assert.equal(await page.locator('.ok-entry').count(), 1);
  await page.getByRole('button', { name: 'GitHub, ' }).click();
  await page.getByRole('button', { name: 'Reveal password' }).click();
  assert.equal(await page.locator('.val', { hasText: 'spaces kept' }).evaluate((v) => v.textContent), '  spaces kept  ');
  await page.getByText('github.com', { exact: true }).waitFor();
  await go(page, '#/new');
  await field(page, 'Site name').fill('github');
  await field(page, 'Password').fill('x');
  await save(page).click();
  await says(page, /Name already exists/);
  await field(page, 'Site name').fill('Other');
  await field(page, 'Domain').fill('github.com');
  await field(page, 'Username').fill('OCTO');
  await save(page).click();
  await says(page, /domain and username already exists/);
  await context.close();
});

test('text that looks like code, right-to-left text and emoji are shown as text everywhere', async () => {
  const { context, page } = await offlineVault();
  const nasty = '<img src=x onerror=window.x=1>';
  await page.getByLabel('Add login').first().click();
  await field(page, 'Site name').fill(nasty);
  await field(page, 'Domain').fill('javascript:alert(1)');
  await field(page, 'Username').fill('مرحبا 👩‍👩‍👧 <b>x</b>');
  await field(page, 'Password').fill('"\'><script>window.x=2</script>');
  await page.locator('summary', { hasText: 'More options' }).click();
  await page.getByPlaceholder('Private notes…').fill(`${nasty}\nsecond line`);
  await page.getByPlaceholder('work, finance…').fill('<i>tag</i>, two');
  await save(page).click();
  await page.getByText(nasty).first().waitFor();
  assert.equal(await page.locator('.ok-entry-launch').count(), 0, 'no button that opens javascript:');
  await page.getByText(nasty).first().click();
  await page.getByRole('button', { name: 'Reveal password' }).click();
  await page.getByText('مرحبا 👩‍👩‍👧 <b>x</b>').waitFor();
  await page.getByLabel('Delete', { exact: true }).click();
  await dialog(page).getByText(nasty).waitFor();
  await page.keyboard.press('Escape');
  await go(page, '#/health');
  await page.waitForTimeout(300);
  await go(page, '#/settings');
  assert.equal(await page.evaluate(() => window.x), undefined);
  assert.deepEqual(page.problems, []);
  await context.close();
});

test('unsaved text survives Escape, Escape again, Back, and browser Back. Only Discard drops it', async () => {
  const { context, page } = await offlineVault(DESK);
  await page.getByLabel('Add login').first().click();
  await field(page, 'Site name').fill('Half typed');
  const kept = async (why) => assert.equal(await field(page, 'Site name').inputValue(), 'Half typed', why);
  await page.keyboard.press('Escape');
  await dialog(page).getByText('Discard your changes?').waitFor();
  await page.keyboard.press('Escape');
  await dialog(page).waitFor({ state: 'detached' });
  await kept('Escape twice');
  await page.getByLabel('Back').click();
  await dialog(page).getByRole('button', { name: 'Cancel' }).dblclick();
  await kept('Cancel twice');
  await page.goBack();
  await dialog(page).waitFor();
  await page.mouse.click(5, 5); // outside
  await dialog(page).waitFor({ state: 'detached' });
  await kept('browser Back');
  assert.match(page.url(), /#\/new$/);
  await page.getByLabel('Back').click();
  await dialog(page).getByRole('button', { name: 'Discard' }).click();
  await home(page);
  assert.equal(await page.locator('.ok-entry').count(), 0);
  assert.deepEqual(page.problems, []);
  await context.close();
});

test('files: too big, too many, a strange name, and the download is the same file', async () => {
  const { context, page } = await offlineVault();
  await page.getByLabel('Add login').first().click();
  await field(page, 'Site name').fill('Files');
  await field(page, 'Password').fill('x');
  await page.locator('summary', { hasText: 'More options' }).click();
  const input = page.locator('.nb-field', { hasText: 'Attachments' }).locator('input[type=file]');
  const bytes = Buffer.from(Array.from({ length: 9000 }, (_, i) => i % 256));
  await input.setInputFiles({ name: 'big.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(40_000) });
  await says(page, /must stay under 32 KB/);
  await input.setInputFiles({ name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) });
  for (const name of ['../../ключ <b>.bin', 'b.bin', 'c.bin']) await input.setInputFiles({ name, mimeType: 'application/octet-stream', buffer: bytes });
  await says(page, /Max 3 attachments/);
  await save(page).click();
  await page.getByRole('button', { name: 'Files, ' }).click();
  await page.getByText('ключ <b>.bin').waitFor();
  const file = await download(page, page.locator('.ok-field-card', { hasText: 'ключ' }).getByRole('button', { name: 'Download' }));
  assert.ok(file.bytes.equals(bytes));
  await download(page, page.locator('.ok-field-card', { hasText: 'empty.txt' }).getByRole('button', { name: 'Download' }));
  assert.deepEqual(page.problems, []);
  await context.close();
});

test('a storage that is full: the login is not lost from the form, and it saves once there is room', async () => {
  const { context, page } = await offlineVault();
  await page.getByLabel('Add login').first().click();
  await field(page, 'Site name').fill('Later');
  await field(page, 'Password').fill('x-pass-1');
  await page.evaluate(() => { const put = IDBObjectStore.prototype.put; window.real = put; IDBObjectStore.prototype.put = function () { throw new DOMException('Quota exceeded', 'QuotaExceededError'); }; });
  await save(page).click();
  await page.locator('.nb-toast-error').waitFor();
  assert.equal(await field(page, 'Site name').inputValue(), 'Later');
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.real; });
  await save(page).click();
  await page.getByRole('button', { name: 'Later, ' }).waitFor();
  await page.reload();
  if (await page.locator('.nb-pin-cell').count()) await typePin(page);
  await page.getByRole('button', { name: 'Later, ' }).waitFor();
  await context.close();
});

/* ---------- list ---------- */
test('the list works with the keyboard alone, and the search takes any sign', async () => {
  const { context, page } = await offlineVault(DESK);
  for (const site of ['Alpha', 'Beta', 'Gamma']) await addLogin(page, { site, domain: `${site.toLowerCase()}.com`, user: 'u', pass: 'p-pass-1' });
  const search = page.getByLabel('Search vault');
  for (const text of ['.*', '(', '[a-', '\\', '%', '  ', '“']) { await search.fill(text); await page.waitForTimeout(60); }
  assert.deepEqual(page.problems, []);
  await search.fill('BETA.com ');
  await page.waitForFunction(() => document.querySelectorAll('.ok-entry').length === 1);
  await search.fill('nothing like this');
  await page.getByText('No matches').waitFor();
  await search.fill('');
  await page.waitForFunction(() => document.querySelectorAll('.ok-entry').length === 3);
  await search.focus();
  const at = () => page.evaluate(() => document.activeElement.closest('.ok-entry')?.querySelector('.ok-entry-title').textContent || document.activeElement.getAttribute('aria-label'));
  await page.keyboard.press('ArrowDown');
  assert.equal(await at(), 'Alpha');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
  assert.equal(await at(), 'Gamma', 'stops at the last one');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await page.getByText('beta.com', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await search.focus();
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowUp');
  assert.equal(await at(), 'Search vault');
  await context.close();
});

test('select many: delete, undo, and export only those', async () => {
  const { context, page } = await offlineVault(DESK);
  for (const site of ['Alpha', 'Beta', 'Gamma']) await addLogin(page, { site, domain: `${site.toLowerCase()}.com`, user: 'u', pass: 'p-pass-1' });
  const row = (name) => page.locator('.ok-entry', { hasText: name });
  await row('Alpha').click({ button: 'right' });
  await page.getByLabel('Select Beta').check();
  await page.getByRole('button', { name: 'Export (2)' }).click();
  const file = await download(page, dialog(page).getByRole('button', { name: 'Export' }));
  assert.match(file.bytes.toString(), /Alpha[\s\S]*Beta/);
  assert.doesNotMatch(file.bytes.toString(), /Gamma/);
  await row('Alpha').click({ button: 'right' });
  await page.getByLabel('Select Beta').check();
  await page.getByRole('button', { name: 'Delete (2)' }).click();
  await dialog(page).getByRole('button', { name: 'Delete' }).dblclick();
  await says(page, /2 items deleted/);
  assert.equal(await page.locator('.ok-entry').count(), 1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.ok-entry').length === 3);
  await page.reload();
  if (await page.locator('.nb-pin-cell').count()) await typePin(page);
  await page.waitForFunction(() => document.querySelectorAll('.ok-entry').length === 3);
  assert.deepEqual(page.problems, []);
  await context.close();
});

test('a folder can have any name, also one that OKey uses itself', async () => {
  const { context, page } = await offlineVault();
  for (const [site, folder] of [['Alpha', 'all'], ['Beta', 'favorites'], ['Gamma', '<b>x</b>']]) {
    await page.getByLabel('Add login').first().click();
    await field(page, 'Site name').fill(site);
    await field(page, 'Password').fill('p-pass-1');
    await page.locator('summary', { hasText: 'More options' }).click();
    await page.locator('.nb-field', { hasText: 'Folder' }).locator('.nb-select-display').click();
    await page.getByRole('option', { name: '+ New folder…' }).click();
    await page.getByPlaceholder('New folder name').fill(folder);
    await save(page).click();
    await home(page);
  }
  for (const [folder, site] of [['all', 'Alpha'], ['favorites', 'Beta'], ['<b>x</b>', 'Gamma']]) {
    await page.getByRole('tab', { name: folder, exact: true }).last().click();
    await page.waitForFunction((n) => document.querySelectorAll('.ok-entry').length === 1 && document.querySelector('.ok-entry-title').textContent === n, site, { timeout: 3000 });
    assert.equal(await page.locator('[role=tab][aria-selected=true]').count(), 1, folder);
  }
  await context.close();
});

test('details: favorite, pin, copy, and a login that was deleted in the meantime', async () => {
  const { context, page } = await offlineVault();
  await addLogin(page, GITHUB);
  await addLogin(page, { site: 'Aaa', domain: 'aaa.com', user: 'a', pass: 'a-pass-1' });
  await page.getByRole('button', { name: 'GitHub, ' }).click();
  await page.getByLabel('Favorite', { exact: true }).click();
  await page.getByLabel('Unfavorite').waitFor();
  await page.getByLabel('Pin to top').click();
  await page.getByLabel('Unpin').waitFor();
  await page.getByLabel('Copy password').click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'gh-pass-1');
  const url = page.url();
  await page.getByLabel('Back').click();
  assert.equal(await page.locator('.ok-entry-title').first().textContent(), 'GitHub', 'pinned to the top');
  await page.getByRole('tab', { name: /Favorites/ }).click();
  await page.waitForFunction(() => document.querySelectorAll('.ok-entry').length === 1);
  await page.getByRole('button', { name: 'GitHub, ' }).click();
  await page.getByLabel('Delete', { exact: true }).click();
  await dialog(page).getByRole('button', { name: 'Delete' }).click();
  await page.getByText('No favorites yet').waitFor();
  for (const hash of [url.split('#')[1], '/edit/nope', '/item/%E0%A4%A', '/what', '/item/']) {
    await go(page, `#${hash}`);
    await page.waitForTimeout(150);
    await home(page);
  }
  assert.deepEqual(page.problems, []);
  await context.close();
});

/* ---------- 2FA and generator ---------- */
test('2FA codes are right for every kind of secret, and change on time', async () => {
  const context = await chrome.newContext(PHONE);
  await context.clock.install({ time: new Date(59_000) });
  const page = await openPage(context, web.url);
  await page.getByRole('button', { name: 'Use OKey offline for now' }).click();
  await finishSetup(page);
  // The test values of RFC 6238, 8 digits.
  const b32 = { SHA1: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', SHA256: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA', SHA512: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA' };
  for (const [algorithm, secret] of Object.entries(b32)) {
    await page.getByLabel('Add login').first().click();
    await field(page, 'Site name').fill(algorithm);
    await field(page, 'TOTP').fill(`otpauth://totp/${algorithm}?secret=${secret}&algorithm=${algorithm}&digits=8`);
    await save(page).click();
    await home(page);
  }
  const code = async (name) => (await page.locator('.ok-entry', { hasText: name }).locator('.nb-totp-code-live').textContent()).replace(/\s/g, '');
  for (const [time, want] of [[1111111109, { SHA1: '07081804', SHA256: '68084774', SHA512: '25091201' }], [1234567890, { SHA1: '89005924', SHA256: '91819424', SHA512: '93441116' }]]) {
    await context.clock.setFixedTime(time * 1000);
    await page.evaluate(() => { location.hash = '#/generator'; });
    await page.waitForTimeout(100);
    if (await page.locator('.nb-pin-cell').count()) await typePin(page);
    await go(page, '#/');
    for (const [name, value] of Object.entries(want)) {
      await page.waitForFunction(([n, v]) => [...document.querySelectorAll('.ok-entry')].some((e) => e.textContent.includes(n) && e.querySelector('.nb-totp-code-live').textContent.replace(/\s/g, '') === v), [name, value], { timeout: 4000 })
        .catch(async () => assert.equal(await code(name), value, `${name} at ${time}`));
    }
  }
  await context.close();
});

test('generator: odd lengths, every type off, passphrases, and the copy is what is shown', async () => {
  const { context, page } = await offlineVault();
  await page.getByLabel('Password generator').click();
  const out = page.locator('.ok-gen-output');
  const num = page.getByLabel('Password length', { exact: true });
  for (const [typed, length] of [['8', 8], ['64', 64], ['0', 64], ['-5', 8], ['999', 64], ['12.6', 13], ['', 13]]) {
    await num.fill(typed); await num.blur();
    assert.equal((await out.textContent()).length, length, `typed ${JSON.stringify(typed)}`);
    assert.equal(await num.inputValue(), String(length));
  }
  for (const name of ['Uppercase', 'Lowercase', 'Numbers']) await page.locator('.ok-switch-row', { hasText: name }).locator('label').click();
  assert.match(await out.textContent(), /^[^A-Za-z0-9]+$/);
  await page.locator('.ok-switch-row', { hasText: 'Symbols' }).locator('label').click();
  await says(page, /Keep at least one type on/);
  assert.match(await out.textContent(), /^[^A-Za-z0-9]+$/);
  await page.locator('.nb-seg-btn', { hasText: 'Passphrase' }).click();
  assert.match(await out.textContent(), /^\w+(-\w+){2,}$/);
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await out.textContent());
  assert.deepEqual(page.problems, []);
  await context.close();
});

/* ---------- settings, files in and out ---------- */
test('change the PIN: wrong old PIN, a typo in the repeat, then the new PIN opens the vault', async () => {
  const { context, page } = await offlineVault();
  await openSettings(page);
  await page.getByRole('button', { name: 'Change PIN' }).click();
  const next = dialog(page).getByRole('button', { name: 'Continue' });
  await typePin(dialog(page), '1111');
  await next.dblclick();
  await says(page, /Wrong PIN\. 29 tries left/);
  await typePin(dialog(page), '4242');
  await next.click();
  await dialog(page).getByText('Choose your new PIN').waitFor();
  await typePin(dialog(page), '5555');
  await next.click();
  await dialog(page).getByText('Once more to confirm').waitFor();
  await typePin(dialog(page), '5556');
  await next.click();
  await says(page, /PINs do not match/);
  await typePin(dialog(page), '5555');
  await next.click();
  await says(page, /Master PIN changed/);
  await lock(page);
  await typePin(page, '4242');
  await page.getByRole('alert').getByText(/Wrong PIN/).waitFor();
  await typePin(page, '5555');
  await page.locator('.ok-footer').waitFor();
  assert.deepEqual(page.problems, []);
  await context.close();
});

test('backup: another browser restores it, with wrong files and words refused in words a person understands', async () => {
  const a = await offlineVault();
  await addLogin(a.page, GITHUB);
  await openSettings(a.page);
  const file = await download(a.page, a.page.getByRole('button', { name: 'Encrypted .json' }));
  assert.equal(file.name, 'okey-backup.json');
  assert.doesNotMatch(file.bytes.toString(), /octo|gh-pass-1/i);

  const { context, page } = await fresh();
  await page.getByRole('button', { name: 'Restore from a backup file' }).click();
  const input = page.getByLabel('Backup file');
  const words = page.getByLabel('24 recovery words');
  const button = page.getByRole('button', { name: 'Restore my vault' });
  await button.click();
  await says(page, /Choose your backup file first/);
  await words.fill(a.words.join(' '));
  await typePin(page.locator('.nb-pin-group').nth(0), '7777');
  await typePin(page.locator('.nb-pin-group').nth(1), '7777');
  for (const [name, text, message] of [['a.json', '', /not valid JSON/], ['b.json', '{"format":"other"}', /not an OKey backup/], ['c.json', file.bytes.toString().slice(0, 200), /not valid JSON/]]) {
    await input.setInputFiles(upload(name, text));
    await button.click();
    await says(page, message);
  }
  await input.setInputFiles({ name: 'okey-backup.json', mimeType: 'application/json', buffer: file.bytes });
  await words.fill(`${'abandon '.repeat(23)}art`);
  await button.click();
  await says(page, /don't open this backup/);
  await words.fill(a.words.join('  \n'));
  await button.click();
  await page.getByRole('button', { name: 'GitHub, ' }).click();
  await page.getByText('octo', { exact: true }).waitFor();
  assert.deepEqual(page.problems, []);
  await context.close(); await a.context.close();
});

test('export and import: everything comes back, and broken files say what is wrong', async () => {
  const a = await offlineVault();
  await addLogin(a.page, { ...GITHUB, pass: '=cmd|"x",\'y;' });
  await addLogin(a.page, { site: 'Ünï "quoted", site', domain: 'uni.example', user: 'a,b', pass: 'line-pass-1' });
  await openSettings(a.page);
  await a.page.getByRole('button', { name: 'Bitwarden / CSV' }).click();
  const json = await download(a.page, dialog(a.page).getByRole('button', { name: 'Bitwarden JSON' }));
  const csv = await download(a.page, dialog(a.page).getByRole('button', { name: 'CSV', exact: true }));
  await a.context.close();
  for (const file of [json, csv]) {
    const { context, page } = await offlineVault();
    await importFile(page, { name: file.name, mimeType: 'text/plain', buffer: file.bytes });
    await says(page, /Imported 2 items/);
    await page.getByRole('button', { name: 'GitHub, ' }).click();
    await page.getByRole('button', { name: 'Reveal password' }).click();
    await page.getByText('=cmd|"x",\'y;', { exact: true }).waitFor();
    await importFile(page, { name: file.name, mimeType: 'text/plain', buffer: file.bytes });
    await says(page, /No logins imported.*already exists/);
    await page.keyboard.press('Escape');
    for (const [text, message] of [['', /No logins found/], ['{"items": 5}', /./], ['{"encrypted":true,"items":[]}', /not supported/], ['\u0000\u0001\u0002', /No logins found/]]) {
      await importFile(page, upload('x.json', text));
      await page.locator('.nb-toast-error', { hasText: message }).waitFor();
      await page.keyboard.press('Escape');
    }
    assert.deepEqual(page.problems, []);
    await context.close();
  }
});

test('an import says when a 2FA key cannot be used, because the old app may hold the only copy', async () => {
  const { context, page } = await offlineVault();
  await importFile(page, upload('x.json', JSON.stringify({ items: [{ type: 1, name: 'Counter', login: { username: 'u', password: 'p-pass-1', totp: 'otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP' } }] })));
  await says(page, /Imported 1 item\. The 2FA key of 1 could not be used/);
  await page.getByRole('button', { name: 'Counter, ' }).waitFor();
  await context.close();
});

test('2,000 logins: import, search and open stay quick', { timeout: 60_000 }, async () => {
  const { context, page } = await offlineVault();
  const rows = Array.from({ length: 2000 }, (_, i) => `Site ${i},https://site${i}.example.com,user${i},pass-${i}`);
  const t0 = Date.now();
  await importFile(page, upload('chrome.csv', `name,url,username,password\n${rows.join('\n')}`));
  await page.locator('.nb-toast', { hasText: 'Imported 2000 items' }).waitFor({ timeout: 30_000 });
  const t1 = Date.now();
  await page.getByLabel('Search vault').fill('site1999');
  await page.waitForFunction(() => document.querySelectorAll('.ok-entry').length === 1);
  const t2 = Date.now();
  await page.getByRole('button', { name: 'Site 1999, ' }).click();
  await page.getByText('user1999', { exact: true }).waitFor();
  const t3 = Date.now();
  await page.getByLabel('Back').click();
  await page.waitForFunction(() => document.querySelectorAll('.ok-entry').length >= 2000);
  const t4 = Date.now();
  console.log(`2,000 logins: import ${t1 - t0} ms, search ${t2 - t1} ms, open ${t3 - t2} ms, back ${t4 - t3} ms`);
  assert.ok(t2 - t1 < 2500 && t4 - t3 < 4000);
  assert.deepEqual(page.problems, []);
  await context.close();
});

test('reset: a cancel keeps everything, a yes leaves nothing on the device', async () => {
  const { context, page } = await offlineVault();
  await addLogin(page, GITHUB);
  await openSettings(page);
  await page.getByRole('button', { name: 'Reset vault…' }).click();
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await go(page, '#/');
  await page.getByRole('button', { name: 'GitHub, ' }).waitFor();
  await openSettings(page);
  await page.getByRole('button', { name: 'Reset vault…' }).click();
  await dialog(page).getByRole('button', { name: 'Erase local vault' }).click();
  await page.getByRole('button', { name: 'Use OKey offline for now' }).waitFor();
  await page.waitForTimeout(300);
  const left = await page.evaluate(async () => {
    const out = [];
    for (const { name } of await indexedDB.databases()) {
      if (/firebase/i.test(name)) continue;
      const db = await new Promise((ok) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); });
      for (const store of db.objectStoreNames) out.push(...await new Promise((ok) => { const r = db.transaction(store).objectStore(store).getAllKeys(); r.onsuccess = () => ok(r.result); }));
      db.close();
    }
    return [out, Object.keys(sessionStorage)];
  });
  assert.deepEqual(left, [['okey_settings'], []]);
  await page.reload();
  await page.getByRole('button', { name: 'Use OKey offline for now' }).waitFor();
  assert.deepEqual(page.problems, []);
  await context.close();
});

test('two tabs: a lock in one locks both, and a reset in one ends the other', async () => {
  const { context, page } = await offlineVault();
  await addLogin(page, GITHUB);
  const other = await openPage(context, web.url);
  await typePin(other);
  await other.getByRole('button', { name: 'GitHub, ' }).waitFor();
  await addLogin(other, { site: 'Second', domain: 'second.com', user: 's', pass: 's-pass-1' });
  await lock(page);
  await other.getByText('Enter your master PIN to continue').waitFor();
  await typePin(page);
  await page.getByRole('button', { name: 'Second, ' }).waitFor();
  await openSettings(page);
  await page.getByRole('button', { name: 'Reset vault…' }).click();
  await dialog(page).getByRole('button', { name: 'Erase local vault' }).click();
  await page.getByRole('button', { name: 'Use OKey offline for now' }).waitFor();
  await typePin(other).catch(() => {});
  await other.waitForTimeout(800);
  assert.equal(await other.getByRole('button', { name: 'GitHub, ' }).count(), 0);
  assert.deepEqual([...page.problems, ...other.problems], []);
  await context.close();
});

/* ---------- how it looks and speaks ---------- */
test('every button and box has a name, and no text or button is cut off, from 320 to 1920 pixels', { timeout: 120_000 }, async () => {
  const long = 'x'.repeat(30);
  for (const size of [{ width: 320, height: 568 }, { width: 844, height: 390 }, { width: 768, height: 1024 }, { width: 1920, height: 1080 }]) {
    const { context, page } = await offlineVault({ ...DESK, viewport: size });
    await addLogin(page, { site: long, domain: `${'sub.'.repeat(12)}example.com`, user: `${'very.long.'.repeat(9)}name@example.com`, pass: 'p'.repeat(100) });
    await page.getByRole('button', { name: `${long}, ` }).click();
    const item = page.url().split('#')[1];
    for (const hash of ['/', item, item.replace('item', 'edit'), '/new', '/generator', '/settings', '/health', '/diagnostics']) {
      await go(page, `#${hash}`);
      await page.waitForTimeout(450);
      const bad = await page.evaluate(() => {
        const out = [];
        if (document.documentElement.scrollWidth > innerWidth) out.push(`page is ${document.documentElement.scrollWidth} wide`);
        for (const el of document.querySelectorAll('button, input:not([hidden]), textarea, a[href]')) {
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height || el.closest('[hidden], details:not([open]) > :not(summary)')) continue;
          const name = el.getAttribute('aria-label') || el.textContent.trim() || el.placeholder?.trim() || el.title || (el.labels?.[0]?.textContent);
          if (!name) out.push(`no name: ${el.outerHTML.slice(0, 90)}`);
          if ((r.left < -1 || r.right > innerWidth + 1) && !el.closest('.ok-chips')) out.push(`cut off: ${name} ${Math.round(r.left)}..${Math.round(r.right)}`);
        }
        return out;
      });
      assert.deepEqual(bad, [], `${size.width}x${size.height} #${hash}`);
      if (process.env.OKEY_SHOTS) await page.screenshot({ path: `${process.env.OKEY_SHOTS}/w${size.width}${hash.replace(/\/[\w-]{20,}$/, '').replace(/\W/g, '_')}.png` });
    }
    assert.deepEqual(page.problems, []);
    await context.close();
  }
});

test('with animations off everything still works', async () => {
  const { context, page } = await offlineVault({ ...PHONE, reducedMotion: 'reduce' });
  await addLogin(page, GITHUB);
  await page.getByRole('button', { name: 'GitHub, ' }).click();
  await page.getByLabel('Back').click();
  await lock(page);
  await typePin(page);
  await page.getByRole('button', { name: 'GitHub, ' }).waitFor();
  assert.deepEqual(page.problems, []);
  await context.close();
});
});

/* ---------- two tabs ---------- */
test('two tabs: a rekey locks the other one, and a change starts from what the other tab saved', { timeout: 60_000 }, async () => {
  const { context, page: a } = await offlineVault(DESK);
  for (const site of ['One', 'Two', 'Three']) await addLogin(a, { site, domain: `${site.toLowerCase()}.example`, user: 'me', pass: `pw-${site}` });
  const b = await openPage(context, web.url);
  await typePin(b);
  await b.getByRole('button', { name: 'One, ' }).click();

  // b changes the password while a has the same login open. Coming back to a shows it, and the star keeps it.
  await a.bringToFront();
  await a.getByRole('button', { name: 'One, ' }).click();
  await b.bringToFront();
  await b.getByRole('button', { name: 'Edit item' }).click();
  await field(b, 'Password').fill('pw-new');
  await b.getByRole('button', { name: 'Save changes' }).click();
  await b.getByRole('button', { name: 'Edit item' }).waitFor();
  await a.bringToFront();
  await a.getByLabel('Favorite', { exact: true }).click();
  await a.getByRole('button', { name: 'Edit item' }).click();
  assert.equal(await field(a, 'Password').inputValue(), 'pw-new');
  await go(a, '#/settings');
  await a.getByRole('button', { name: 'Rekey vault' }).click();
  await typePin(dialog(a));
  await dialog(a).getByRole('button', { name: 'Rekey vault' }).click();
  await confirmWords(dialog(a));
  await dialog(a).locator('button[type=submit]').click();
  await dialog(a).waitFor({ state: 'detached' });
  await b.bringToFront();
  await b.locator('.nb-pin-cell').first().waitFor();
  await typePin(b);
  await b.getByRole('button', { name: 'Edit item' }).waitFor(); // back at the login that was open
  await go(b, '#/');
  for (const site of ['One', 'Two', 'Three']) await b.getByRole('button', { name: `${site}, ` }).waitFor();
  assert.deepEqual([...a.problems, ...b.problems], []);
  await context.close();
});

test('the Undo button keeps the keyboard focus while another message shows', async () => {
  const { context, page } = await offlineVault(DESK);
  await addLogin(page, { ...GITHUB, site: 'GitLab', domain: 'gitlab.com' });
  await addLogin(page, GITHUB);
  await page.getByRole('button', { name: 'GitHub, ' }).click();
  await page.getByLabel('Delete', { exact: true }).click();
  await dialog(page).getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Undo' }).focus();
  // Clicked by script, because a mouse click would move the focus itself.
  await page.evaluate(() => { /** @type {any} */ (document.querySelector('.ok-entry [aria-label^="Copy"]')).click(); });
  await says(page, /copied/i);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Undo');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'GitHub, ' }).waitFor();
  assert.deepEqual(page.problems, []);
  await context.close();
});
