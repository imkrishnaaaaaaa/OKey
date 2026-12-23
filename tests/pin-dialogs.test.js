/** Finding M2 of review.md: the PIN dialogs count, wait and warn like the lock screen. */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, MemoryStorage } from './helpers.js';

const dom = installFakeDom();
dom.documentElement = dom.createElement('html');
globalThis.requestAnimationFrame ??= (f) => f();
const { Vault } = await import('../src/core/vault.js');
const { DEFAULT_SETTINGS, STORAGE_KEYS } = await import('../src/core/constants.js');
const { ctx, attachCore, setView, resetIdle } = await import('../src/ui/app-core.js');
const { closeModal } = await import('../src/ui/kit.js');

const flush = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const app = () => dom.getElementById('app');
const dialog = () => dom.body.find((n) => n.className === 'nb-modal');
const toastText = () => dom.body.find((n) => n.className?.startsWith?.('nb-toast nb-toast-'))?.children.map((c) => c.text ?? '').join('') ?? '';
const DIALOGS = [['Change PIN', 'Continue'], ['Make new', 'Continue'], ['Rekey vault', 'Rekey vault']];
let storage;
const fails = async () => Number((await storage.get(STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS))[STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS]) || 0;

beforeEach(async () => {
  closeModal();
  storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  Object.assign(ctx, { settings: { ...DEFAULT_SETTINGS }, user: null, cloudSync: null });
  await vault.setup('4242');
});

/** Open a dialog, type digits, press its button and wait for the answer. */
async function tryIn([opener, go], digits) {
  setView('settings');
  await flush();
  app().find((n) => n.tag === 'button' && n.textContent === opener).click();
  await flush();
  const cells = dialog().findAll((n) => n.className === 'nb-pin-cell');
  cells.forEach((c, i) => { c.value = digits[i] || ''; });
  dialog().find((n) => n.tag === 'button' && n.textContent === go).click();
  for (let i = 0; i < 100 && !toastText(); i++) await flush();
  await flush(60);
  const said = toastText();
  dom.body.findAll((n) => n.className === 'nb-toast-container').forEach((n) => n.replaceChildren());
  resetIdle.cancel();
  return said;
}

for (const d of DIALOGS) {
  test(`${d[0]}: two digits are not a try, try 25 warns, the wait is kept, and an erase opens the welcome screen`, async () => {
    assert.match(await tryIn(d, '12'), /4 digits/);
    assert.equal(await fails(), 0);

    await storage.set({ [STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS]: 24 });
    assert.match(await tryIn(d, '0000'), /5 tries left, then OKey erases the vault/);
    assert.equal(await fails(), 25);

    await storage.set({ [STORAGE_KEYS.PIN_LOCKED_UNTIL]: Date.now() + 30_000 });
    assert.match(await tryIn(d, '4242'), /Wait \d+ seconds/);
    assert.equal(await fails(), 25, 'waiting is not a try');

    await storage.set({ [STORAGE_KEYS.PIN_LOCKED_UNTIL]: 0, [STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS]: 29 });
    assert.match(await tryIn(d, '0000'), /erased the vault/);
    assert.equal(ctx.vault.isUnlocked(), false);
    assert.equal(dialog(), null);
    assert.ok(app().find((n) => n.textContent === 'Restore from a backup file'), 'the welcome screen is up');
  });
}
