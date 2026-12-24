/**
 * One place that tries a PIN, for the lock screen and for every dialog that asks for it.
 * All of them count towards the same limit that erases the vault, so all of them wait and warn.
 */
import { STORAGE_KEYS } from '../core/constants.js';
import { wrongPinMessage } from '../core/pin-messages.js';
import { Vault } from '../core/vault.js';
import { ctx, eraseLocalVault, setView } from './app-core.js';
import { toast } from './kit.js';

/** `counted`: this was a wrong PIN, not a refusal to try. `erased`: it was the last one. */
class PinError extends Error {
  constructor(message, { counted = false, erased = false } = {}) {
    super(message);
    this.counted = counted;
    this.erased = erased;
  }
}

export const clearPinFailures = () => ctx.store.remove([STORAGE_KEYS.PIN_UI_FAILURES, STORAGE_KEYS.PIN_LOCKED_UNTIL]);

let pinQueue = Promise.resolve();

/**
 * @param {string} pin
 * @param {(pin: string) => Promise<void>} unlock throws DECRYPTION_FAILED for a wrong PIN
 * @throws {PinError} with the text to show. Other errors pass through.
 */
export function tryPin(pin, unlock) {
  const run = pinQueue.then(() => tryPinOnce(pin, unlock));
  pinQueue = run.catch(() => {});
  return run;
}

async function tryPinOnce(pin, unlock) {
  if (pin.length < 4) throw new PinError('Type all 4 digits of your PIN');
  const saved = await ctx.store.get([STORAGE_KEYS.PIN_UI_FAILURES, STORAGE_KEYS.PIN_LOCKED_UNTIL]);
  const left = (Number(saved[STORAGE_KEYS.PIN_LOCKED_UNTIL]) || 0) - Date.now();
  if (left > 0) throw new PinError(`Too many attempts. Wait ${Math.ceil(left / 1000)} seconds.`);
  try {
    await unlock(pin);
  } catch (e) {
    if (e?.code !== 'DECRYPTION_FAILED') throw e;
    const now = await ctx.store.get([STORAGE_KEYS.VAULT_SALT, STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS]);
    if (!now[STORAGE_KEYS.VAULT_SALT]) throw new PinError('Too many wrong PINs. OKey erased the vault on this device.', { counted: true, erased: true });
    const inARow = (Number(saved[STORAGE_KEYS.PIN_UI_FAILURES]) || 0) + 1;
    const secs = inARow >= 10 ? 300 : inARow >= 5 ? 30 : 0;
    await ctx.store.set({
      [STORAGE_KEYS.PIN_UI_FAILURES]: inARow,
      [STORAGE_KEYS.PIN_LOCKED_UNTIL]: secs ? Date.now() + secs * 1000 : 0,
    });
    // The vault's own counter decides about erasing. It also has the wrong tries made on a web page.
    throw new PinError(wrongPinMessage(Number(now[STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS]) || inARow, secs), { counted: true });
  }
  await clearPinFailures();
}

/** For a dialog in an open vault: is this the PIN? A throwaway vault does the check. */
export const checkPin = (pin) => tryPin(pin, async (p) => {
  const probe = new Vault(ctx.store);
  await probe.unlock(p);
  probe.lock();
});

/** Show why the PIN was refused. After an erase nothing is left to show but the welcome screen. */
export async function showPinError(e) {
  if (e?.erased) {
    await eraseLocalVault();
    setView('welcome');
  }
  toast(e?.message || 'That did not work. Try again.', 'error', e?.counted ? 5000 : undefined);
}
