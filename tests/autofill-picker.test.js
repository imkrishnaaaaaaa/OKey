/** The small OKey screen that opens over another Android app and hands it one login. */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, MemoryStorage } from './helpers.js';

const dom = installFakeDom();
globalThis.requestAnimationFrame ??= (f) => f();
const { Vault } = await import('../src/core/vault.js');
const { DEFAULT_SETTINGS, STORAGE_KEYS } = await import('../src/core/constants.js');
const { ctx, attachCore, setView, goHome, trySync, configureShell } = await import('../src/ui/app-core.js');
const { autofillPicker, autofillSaver } = await import('../src/pwa/views-autofill.js');

const flush = () => new Promise((r) => setTimeout(r, 20));
const app = () => dom.getElementById('app');
const rows = () => app().findAll((n) => n.className === 'ok-entry-open').map((n) => n.attrs['aria-label']);
const says = (re) => !!app().find((n) => re.test(n.textContent || ''));
const row = (name) => app().find((n) => n.className === 'ok-entry-open' && n.attrs['aria-label'].startsWith(name));

const BROWSER = { appName: 'Chrome', packageName: 'com.android.chrome', cert: 'AA', scheme: 'https', domain: 'github.com', fields: ['username', 'password'] };
const APP = { appName: 'Bank', packageName: 'com.bank', cert: 'BB', domain: '', scheme: '', fields: ['username', 'password'] };

async function open(request, storage = null) {
  const filled = [];
  const plugin = { autofillFinish: async (o) => { filled.push(o); } };
  globalThis.Capacitor = { isNativePlatform: () => true, Plugins: { OKeyNative: plugin } };
  const fresh = !storage;
  storage ||= new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  if (fresh) {
    await vault.setup('4242');
    await vault.addEntry({ siteName: 'GitHub', domain: 'github.com', username: 'octo', password: 'gh-pass', totpSecret: 'JBSWY3DPEHPK3PXP' });
    await vault.addEntry({ siteName: 'My bank', domain: 'bank.example', username: 'me', password: 'bank-pass' });
    await vault.addEntry({ siteName: 'Wifi', entryType: 'note', notes: 'x' });
  } else await vault.unlock('4242');
  configureShell({ webApp: true, picker: request.save ? autofillSaver(request, plugin) : autofillPicker(request, plugin) });
  goHome();
  await flush();
  return { filled, storage, vault };
}
afterEach(() => { configureShell({}); delete globalThis.Capacitor; });

test('in a browser only the logins of the open website are offered, and a tap fills them', async () => {
  const { filled } = await open(BROWSER);
  assert.deepEqual(rows(), ['GitHub, octo']);
  assert.ok(says(/github\.com/), 'the website is named');
  row('GitHub').click(); row('GitHub').click();
  await flush();
  assert.deepEqual(filled, [{ username: 'octo', password: 'gh-pass' }], 'once, and only what was asked for');
});

test('a look-alike website gets no offer', async () => {
  await open({ ...BROWSER, domain: 'github.com.evil.example' });
  assert.deepEqual(rows(), []);
  assert.ok(says(/No login/));
});

test('a website without https gets a warning', async () => {
  await open({ ...BROWSER, scheme: 'http' });
  assert.ok(says(/not encrypted/));
});

test('an unknown app gets a warning and the full list of logins, then the choice is remembered for that exact app', async () => {
  const { filled, storage } = await open(APP);
  assert.ok(says(/Only pick a login that belongs to it/));
  assert.deepEqual(rows(), ['GitHub, octo', 'My bank, me'], 'notes are not logins');
  row('My bank').click();
  await flush();
  assert.equal(filled.length, 1);

  await open(APP, storage);
  assert.deepEqual(rows(), ['My bank, me']);
  assert.ok(!says(/Only pick a login/));
  await open({ ...APP, cert: 'STOLEN-NAME' }, storage);
  assert.equal(rows().length, 2, 'another app with the same package name is unknown again');
  assert.ok(says(/Only pick a login that belongs to it/));
});

test('"Show all logins" and the search work when the right one is not offered', async () => {
  await open({ ...BROWSER, domain: 'other.example' });
  app().find((n) => n.textContent === 'Show all logins').click();
  await flush();
  assert.equal(rows().length, 2);
  const box = app().find((n) => n.tag === 'input');
  box.value = 'bank'; box.dispatch('input');
  assert.deepEqual(rows(), ['My bank, me']);
});

test('a page that asks only for a code gets the live 2FA code', async () => {
  const { filled } = await open({ ...BROWSER, fields: ['code'] });
  row('GitHub').click();
  await flush();
  assert.deepEqual(Object.keys(filled[0]), ['code']);
  assert.match(filled[0].code, /^\d{6}$/);
});

test('the picker shows nothing else of OKey: no settings, no sync, and no new vault', async () => {
  const { vault } = await open(BROWSER);
  setView('settings');
  assert.deepEqual(rows(), ['GitHub, octo']);
  ctx.user = { uid: 'u' };
  ctx.cloudSync = { sync: () => assert.fail('no sync here') };
  await trySync();
  ctx.user = null; ctx.cloudSync = null;
  vault.lock();
  setView('welcome');
  assert.ok(says(/Open OKey first/));
});

test('Cancel gives nothing to the app', async () => {
  const { filled } = await open(BROWSER);
  app().find((n) => n.textContent === 'Cancel').click();
  await flush();
  assert.deepEqual(filled, [{}]);
});

/* ---------- saving a login typed in another app ---------- */
/** The screen closes when the save is done. A busy computer needs longer than any fixed wait. */
const closed = async ({ filled }) => { for (const end = Date.now() + 5000; Date.now() < end && !filled.length;) await flush(); };
const press = (label) => app().find((n) => n.tag === 'button' && n.textContent === label).click();
const typedIn = (request, username, password) => ({ ...request, save: { username, password } });
const passwords = (vault) => vault.getEntries({ type: 'password' }).map((e) => `${e.siteName}: ${e.username} ${e.password}`).sort();

test('a login typed in an app is saved once, and offered there the next time', async () => {
  const { vault, filled, storage } = await open(typedIn(APP, 'anna', 'typed-1'));
  assert.ok(says(/Save login for Bank/));
  press('Save login'); press('Save login');
  await closed({ filled });
  await flush(); // a second save would show now
  assert.deepEqual(passwords(vault), ['Bank: anna typed-1', 'GitHub: octo gh-pass', 'My bank: me bank-pass']);
  assert.deepEqual(filled, [{}], 'the screen closes and hands nothing to the app');
  await open(APP, storage);
  assert.deepEqual(rows(), ['Bank, anna']);
});

test('a new password in that app updates the login, and another user name makes a new one', async () => {
  const first = await open(typedIn(APP, 'anna', 'typed-1'));
  press('Save login');
  await closed(first);
  const second = await open(typedIn(APP, 'Anna', 'typed-2'), first.storage);
  assert.ok(says(/Update login for Bank/));
  press('Update password');
  await closed(second);
  const saved = second.vault.getEntries().find((e) => e.siteName === 'Bank');
  assert.deepEqual([saved.username, saved.password, saved.passwordHistory[0].password], ['anna', 'typed-2', 'typed-1']);
  const third = await open(typedIn(APP, 'ben', 'typed-3'), first.storage);
  press('Save login');
  await closed(third);
  assert.deepEqual(passwords(third.vault).filter((x) => /^Bank/.test(x)), ['Bank (ben): ben typed-3', 'Bank: anna typed-2']);
});

test('an app that only calls itself like a saved login cannot change that login', async () => {
  const { vault, filled } = await open(typedIn({ ...APP, appName: 'GitHub' }, 'octo', 'evil'));
  assert.ok(says(/Save login for GitHub/), 'not "Update"');
  press('Save login');
  await closed({ filled });
  assert.equal(vault.getEntries().find((e) => e.domain === 'github.com').password, 'gh-pass');
});

test('in a browser the website decides, and the user can correct the name first', async () => {
  const { vault, storage, filled } = await open(typedIn(BROWSER, 'wrong box', 'typed-1'));
  assert.ok(says(/Save login for github\.com/));
  const name = app().find((n) => n.tag === 'input' && n.attrs.id === 'ok-save-name');
  name.value = 'octo'; name.dispatch('input');
  await flush();
  assert.ok(says(/Update login for github\.com/));
  press('Update password');
  await closed({ filled });
  assert.equal(vault.getEntries().find((e) => e.domain === 'github.com').password, 'typed-1');
  assert.equal((await storage.get(STORAGE_KEYS.APP_LINKS))[STORAGE_KEYS.APP_LINKS], undefined, 'Chrome itself has no login');
});

test('without a user name the screen shows whose password would change', async () => {
  const { vault } = await open(typedIn(BROWSER, '', 'next-pass'));
  const box = app().find((n) => n.attrs.id === 'ok-save-name');
  assert.equal(box.value, 'octo');
  assert.ok(says(/Update login for github\.com/));
  box.value = 'bob'; box.dispatch('input');
  await flush();
  assert.ok(says(/Save login for github\.com/));
  press('Save login');
  await flush();
  assert.deepEqual(passwords(vault).filter((x) => /octo|bob/.test(x)), ['GitHub: octo gh-pass', 'github.com: bob next-pass']);
});

test('a 2FA code saved without a password gets the password', async () => {
  const { storage, vault } = await open(BROWSER);
  await vault.addEntry({ siteName: 'Code', domain: 'shop.test', username: 'me', totpSecret: 'JBSWY3DPEHPK3PXP', entryType: 'totp' });
  const again = await open(typedIn({ ...BROWSER, domain: 'shop.test' }, 'me', 'typed-1'), storage);
  press('Update password');
  await flush();
  const [e] = again.vault.getEntries({ type: 'password' }).filter((x) => x.siteName === 'Code');
  assert.deepEqual([e.password, e.totpSecret], ['typed-1', 'JBSWY3DPEHPK3PXP']);
});

test('nothing to save: it is saved already, it waited too long, or the user says no', async () => {
  await open(typedIn(BROWSER, 'octo', 'gh-pass'));
  assert.ok(says(/saved in OKey already/));
  await open({ ...APP, save: {} });
  assert.ok(says(/waited too long/));
  const { vault, filled } = await open(typedIn(APP, 'anna', 'typed-1'));
  press('Do not save');
  await flush();
  assert.equal(passwords(vault).length, 2);
  assert.deepEqual(filled, [{}]);
});

test('a failed save says so, and can be tried again', async () => {
  const { vault, filled } = await open(typedIn(APP, 'anna', 'typed-1'));
  const set = vault.storage.set;
  vault.storage.set = async () => { throw new Error('Disk is full'); };
  press('Save login');
  await flush();
  assert.deepEqual(filled, []);
  vault.storage.set = set;
  press('Save login');
  await closed({ filled });
  assert.equal(passwords(vault).length, 3);
});
