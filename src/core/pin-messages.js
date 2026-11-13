import { SECURITY } from './constants.js';

/**
 * What to tell the user after a wrong PIN. `failures` is the running count.
 * After the warning threshold the text says the vault will be erased.
 */
export function wrongPinMessage(failures, lockedSeconds = 0) {
  const left = Math.max(0, SECURITY.MAX_FAILED_UNLOCKS - failures);
  const wait = lockedSeconds ? ` Wait ${lockedSeconds} seconds.` : '';
  if (failures >= SECURITY.WARN_FAILED_UNLOCKS) {
    return `Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left, then OKey erases the vault on this device.${wait}`;
  }
  return `Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left.${wait}`;
}
