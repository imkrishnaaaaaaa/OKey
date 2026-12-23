/** Finding M3 of review.md: a half filled form is never thrown away without asking. */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, MemoryStorage } from './helpers.js';

const dom = installFakeDom();
dom.documentElement = dom.createElement('html');
globalThis.requestAnimationFrame ??= (f) => f();
let wide = true;
const pop = [];
globalThis.addEventListener = /** @type {any} */ ((type, f) => { if (type === 'popstate') pop.push(f); });
globalThis.location = /** @type {any} */ ({ hash: '' });
globalThis.history = /** @type {any} */ ({ pushState(_s, _t, u) { location.hash = u; }, replaceState(_s, _t, u) { location.hash = u; } });
const { Vault } = await import('../src/core/vault.js');
const { DEFAULT_SETTINGS } = await import('../src/core/constants.js');
const { ctx, attachCore, setView, configureShell, relayout, rerender, lockNow, resetIdle } = await import('../src/ui/app-core.js');
const { closeModal } = await import('../src/ui/kit.js');

const flush = () => new Promise((r) => setTimeout(r, 25));
const app = () => dom.getElementById('app');
const name = () => app().find((n) => n.tag === 'input' && n.attrs.title === 'e.g. GitHub');
const question = () => dom.body.find((n) => n.className === 'nb-modal' && n.find((x) => /Discard/.test(x.textContent)));
const press = (label) => question().find((n) => n.tag === 'button' && n.textContent === label).click();

beforeEach(async () => {
  closeModal();
  wide = true;
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  Object.assign(ctx, { settings: { ...DEFAULT_SETTINGS }, user: null, cloudSync: null });
  await vault.setup('4242');
  configureShell({ routing: true, twoPane: () => wide });
  setView('list');
  setView('edit');
  await flush();
});
afterEach(() => resetIdle.cancel());

test('without a change nothing is asked', async () => {
  dom.dispatch('keydown', { key: 'Escape' });
  await flush();
  assert.equal(question(), null);
  assert.equal(name(), null, 'the form is closed');
});

test('Escape asks, Cancel keeps the text, Discard leaves', async () => {
  name().value = 'Half typed';
  dom.dispatch('keydown', { key: 'Escape' });
  await flush();
  assert.ok(question());
  press('Cancel');
  await flush();
  assert.equal(name().value, 'Half typed');
  setView('generator'); // any other way out asks too
  await flush();
  press('Discard');
  await flush();
  assert.equal(name(), null);
  assert.ok(app().find((n) => n.textContent === 'Generator'));
});

test('the browser Back button asks, and the address stays that of the form', async () => {
  name().value = 'Half typed';
  location.hash = '#/';
  for (const f of pop) f({});
  await flush();
  assert.ok(question());
  assert.equal(name().value, 'Half typed');
  assert.equal(location.hash, '#/new');
  press('Discard');
  await flush();
  assert.equal(name(), null);
  assert.equal(location.hash, '#/');
});

test('turning a tablet keeps the same form with its text, both ways', async () => {
  const box = name();
  box.value = 'Half typed';
  for (const next of [false, true]) {
    wide = next;
    relayout();
    await flush();
    assert.equal(name(), box, next ? 'wide again' : 'narrow');
    assert.equal(box.value, 'Half typed');
    assert.equal(!!app().find((n) => n.className === 'ok-split'), next);
  }
  wide = false; relayout();
  assert.ok(app().find((n) => n.attrs['aria-label'] === 'Back'), 'a narrow window needs a way back');
  rerender();
  assert.equal(name(), box, 'signing out meanwhile does not redraw it either');
});

test('saving leaves without a question, and so does locking', async () => {
  name().value = 'Saved';
  app().find((n) => n.tag === 'input' && n.attrs.type === 'password').value = 'p';
  app().find((n) => n.tag === 'form').dispatch('submit');
  await flush(); await flush();
  assert.equal(question(), null);
  assert.equal(ctx.vault.getEntries()[0].siteName, 'Saved');
  setView('edit'); await flush();
  name().value = 'Half typed';
  await lockNow();
  assert.equal(question(), null);
  assert.equal(name(), null);
});
