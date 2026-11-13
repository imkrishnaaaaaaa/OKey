/**
 * Fill each box once and submit once per session, so a site that clears a box
 * after a failed login does not get the same password pushed in and submitted
 * over and over (which can lock the account).
 *
 * A two-step login has two submits: one after the username, one after the
 * password (or code). Each step may submit once. Only the final step is
 * remembered across page loads, because a reload after it usually means the
 * login failed.
 *
 * @param {{ submitted?: boolean }} [opts] submitted: the final step already
 *   submitted on an earlier page, as stored with the session.
 */
export function createFillGuard({ submitted = false } = {}) {
  let filled = new WeakSet();
  const guard = {
    submitted,
    usernameSubmitted: false,
    canFill: (el) => !filled.has(el),
    markFilled: (el) => { filled.add(el); },
    /** @param {'username'|'final'} [step] */
    canSubmit: (step = 'final') => !(step === 'username' ? guard.usernameSubmitted : guard.submitted),
    markSubmitted: (step = 'final') => { if (step === 'username') guard.usernameSubmitted = true; else guard.submitted = true; },
    /** The user picked a login again: a new session. */
    reset: () => { filled = new WeakSet(); guard.submitted = false; guard.usernameSubmitted = false; },
  };
  return guard;
}

/**
 * May OKey press Next or Sign in after filling? Only when the user turned it on,
 * clicked this login in the picker (a fill on page load never submits), OKey really
 * filled a box, and this step has not been submitted yet.
 */
export function mayAutoSubmit({ enabled, userClicked, filled, allowed }) {
  return enabled === true && userClicked === true && filled === true && allowed === true;
}

const SESSION_MS = 60_000;

/** A fill session lasts 60 seconds from the moment the user picked the login. */
export function sessionWindowOpen(now, pickedAt) {
  return Number.isFinite(pickedAt) && pickedAt > 0 && now - pickedAt >= 0 && now - pickedAt < SESSION_MS;
}

/**
 * What a click on the lock icon does. One exact match on a single click fills (and submits, if the
 * setting is on). A double click, no exact match, two or more, or a locked vault open the search view.
 * @returns {'fill'|'picker'}
 */
export function badgeAction({ locked, exactCount, double }) {
  return !locked && !double && exactCount === 1 ? 'fill' : 'picker';
}
