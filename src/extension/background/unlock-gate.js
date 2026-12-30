/**
 * Slows down PIN guessing against the service worker.
 *
 * Tries run one at a time, and the count is raised BEFORE the wait. Without both,
 * many tries sent together all read the same count, all skip the wait, and the
 * slow-down means nothing. The count lives in memory-only session storage.
 * Two wrong tries are free, because people mistype. From the third on each wrong try doubles the wait,
 * up to a minute. The vault counts every wrong try and erases itself at its own limit.
 */

const KEY = 'okey_unlock_attempts';
const FREE_TRIES = 2;
const BASE_MS = 2000;
const MAX_MS = 60_000;
const waitAfter = (attempts, baseMs = BASE_MS, maxMs = MAX_MS) => (attempts > FREE_TRIES ? Math.min(baseMs * 2 ** Math.min(attempts - FREE_TRIES, 6), maxMs) : 0);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** How long the next try will wait, so the unlock screen can say so. @returns {Promise<number>} milliseconds */
export const unlockWait = async (storage) => waitAfter(Number((await storage.get(KEY))[KEY]) || 0);

/**
 * @param {object} opts
 * @param {{get:Function,set:Function,remove:Function}} opts.storage chrome.storage.session or a stand-in
 * @param {(pin: string) => Promise<{success: boolean}>} opts.tryUnlock the real unlock
 * @param {(ms: number) => Promise<any>} [opts.wait] tests replace the real wait
 * @param {number} [opts.baseMs]
 * @param {number} [opts.maxMs]
 * @returns {(pin: string) => Promise<{success: boolean}>}
 */
export function createUnlockGate({ storage, tryUnlock, wait = sleep, baseMs = BASE_MS, maxMs = MAX_MS }) {
  /** @type {Promise<any>} */
  let chain = Promise.resolve();

  async function attempt(pin) {
    const attempts = Number((await storage.get(KEY))[KEY]) || 0;
    await storage.set({ [KEY]: attempts + 1 });
    const ms = waitAfter(attempts, baseMs, maxMs);
    if (ms) await wait(ms);
    const result = await tryUnlock(pin);
    if (result.success) await storage.remove(KEY);
    return result;
  }

  return (pin) => {
    const run = chain.then(() => attempt(pin));
    chain = run.catch(() => {}); // one failed try must not block the next
    return run;
  };
}
