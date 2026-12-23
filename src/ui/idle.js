/**
 * Auto-lock timer. Every activity starts the countdown again, so the vault
 * locks `timeoutMs` after the LAST activity. Only `onTouch` (extending the
 * session) is throttled: skipping the re-arm too would leave no timer at all.
 *
 * The clock on the wall decides, not the timer alone. Timers stand still while
 * a phone or laptop sleeps, so one long timer would leave the vault open for
 * hours. The timer therefore looks at the clock every 10 seconds, and `check`
 * does it at once when the app is shown again.
 */
const LOOK_EVERY_MS = 10_000;

export function createIdleTimer({ isUnlocked, timeoutMs, onTouch, onLock, throttleMs = 4000, now = Date.now }) {
  let timer = null;
  let lastTouch = 0;
  let lockAt = 0; // 0: no countdown is running

  /** @returns {boolean} true when the time was over and the vault got locked */
  function check() {
    clearTimeout(timer);
    if (!lockAt) return false;
    if (!isUnlocked()) { lockAt = 0; return false; }
    const left = lockAt - now();
    if (left > 0) {
      timer = setTimeout(check, Math.min(left, LOOK_EVERY_MS));
      return false;
    }
    lockAt = 0;
    onLock();
    return true;
  }

  function activity() {
    if (check()) return; // the first touch after a sleep locks, it does not extend
    if (!isUnlocked()) return;
    const t = now();
    if (t - lastTouch >= throttleMs) {
      lastTouch = t;
      onTouch();
    }
    lockAt = t + timeoutMs();
    check();
  }
  activity.check = check;
  /** Stop a pending lock, for example after a manual lock. */
  activity.cancel = () => { clearTimeout(timer); lockAt = 0; };
  return activity;
}
