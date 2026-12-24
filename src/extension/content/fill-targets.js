/**
 * Which boxes OKey fills when the user picks a login.
 *
 * Only boxes that are really on screen (`is.fillable`), and only inside the
 * clicked box's own form or container (`scope`), never the whole page. Otherwise
 * a page can show a normal email box and keep a hidden password box beside it,
 * and receive the password without the user ever seeing a field for it.
 *
 * @param {Element} anchorEl the box the user clicked
 * @param {{querySelectorAll: Function}|null} scope its form, or its closest container
 * @param {{username:(el:any)=>boolean,password:(el:any)=>boolean,totp:(el:any)=>boolean,fillable:(el:any)=>boolean}} is
 * @returns {{user: Element|null, password: Element|null, totp: Element|null}}
 */
export function findFillTargets(anchorEl, scope, is) {
  const inputs = scope ? [...scope.querySelectorAll('input')].filter(is.fillable) : [];
  const pick = (test) => (test(anchorEl) && is.fillable(anchorEl) ? anchorEl : inputs.find(test) || null);
  return {
    user: pick(is.username),
    password: pick(is.password),
    totp: inputs.find(is.totp) || null,
  };
}

/**
 * The "confirm password" box that gets the same generated password: the next empty, visible password
 * box after the clicked one. Never one before it, because on a change-password page that is the current password.
 */
export function confirmBoxFor(passwordEl, inputs, is) {
  const idx = inputs.indexOf(passwordEl);
  if (idx < 0) return null;
  const next = inputs.slice(idx + 1).find((el) => is.password(el) && is.fillable(el));
  return next && !next.value ? next : null;
}
