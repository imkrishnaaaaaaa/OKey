/** The small OKey screen that opens over another Android app and hands it one login. */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, MemoryStorage } from './helpers.js';

const dom = installFakeDom();
globalThis.requestAnimationFrame ??= (f) => f();
const { Vault } = await import('../src/core/vault.js');
const { DEFAULT_SETTINGS, STORAGE_KEYS } = await import('../src/core/constants.js');
const { ctx, attachCore, setView, goHome, trySync, configureShell } = await import('../src/ui/app-core.js');
const { autofillPicker } = await import('../src/pwa/views-autofill.js');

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
  configureShell({ webApp: true, picker: autofillPicker(request, plugin) });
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
