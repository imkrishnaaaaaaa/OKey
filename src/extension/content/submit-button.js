/**
 * Which button does "Next" or "Sign in" for the box OKey just filled?
 *
 * The button's words decide, not where it sits: on Google the "Next" button is
 * 13 parents above the email box, and the closer buttons are "Forgot email?" and
 * a hidden captcha button. The box's own form is searched first, then its parents
 * one by one.
 *
 * The type "submit" alone proves nothing, because a <button> with no type reports
 * it too, and that includes eye icons, clear icons and page menus.
 *
 * `api` lets tests run this without a browser: parent(n), buttons(n) in page
 * order, label(b), type(b), visible(b), sameForm(anchor, b).
 */

import { deepQueryAll, parentAcross } from './deep-dom.js';

const GO = /\b(next|continue|sign ?in|log ?in|login|submit|verify|confirm|proceed|done)\b/i;
// Buttons near a login box that must never be pressed for the user.
const NOT = /(forgot|create|sign ?up|register|back|cancel|help|show|hide|resend|another|learn|listen|search|subscribe|remember|accept|agree|cookie|reject|decline|passkey|google|facebook|apple|microsoft|github|twitter|privacy|terms|toggle|reveal|menu|\b(clear|close|copy|delete|remove|edit|scan|upload|language)\b)/i;
// A label OKey can judge: it has a letter, or it is an arrow. An empty label or a lone symbol is an icon.
const READABLE = /[\p{L}→➔➜›»]/u;

const MAX_LEVELS = 15;

export function findSubmitButton(anchor, api) {
  const parents = [];
  for (let p = api.parent(anchor); p && parents.length < MAX_LEVELS; p = api.parent(p)) parents.push(p);
  if (!parents.length) return null;
  const usable = (p) => api.buttons(p).filter((b) => api.visible(b) && !NOT.test(api.label(b)));
  const go = (list) => list.find((b) => GO.test(api.label(b)));

  const own = usable(parents.at(-1)).filter((b) => api.sameForm(anchor, b));
  // Any other wording ("Weiter", "Enter the site") counts only when the form has exactly one such button.
  const others = own.filter((b) => api.type(b) === 'submit' && READABLE.test(api.label(b)));
  const inForm = go(own) || (others.length === 1 ? others[0] : null);
  if (inForm) return inForm;

  for (const p of parents) {
    const hit = go(usable(p));
    if (hit) return hit;
  }
  return null;
}

/**
 * The words on a button. A button component often has an empty inner button and its words on the
 * host. That host text counts only when this is the one button inside, or it could describe anything.
 */
function labelOf(b) {
  const root = b.getRootNode();
  const hostText = root.host && root.querySelectorAll('button').length === 1 ? root.host.textContent : '';
  const text = (b.tagName === 'INPUT' ? b.value : b.textContent) || b.getAttribute('aria-label') || hostText || '';
  return String(text).replace(/\s+/g, ' ').trim();
}

/** The browser's side of `api`. */
export const pageButtonApi = () => ({
  parent: parentAcross,
  buttons: (n) => deepQueryAll(n, 'button, input[type="submit"], input[type="button"], input[type="image"], [role="button"]'),
  label: labelOf,
  type: (b) => (b.tagName === 'BUTTON' || b.tagName === 'INPUT' ? b.type : ''),
  sameForm: (anchor, b) => !!anchor.form && b.form === anchor.form,
  visible: (b) => b.getClientRects().length > 0 && getComputedStyle(b).visibility !== 'hidden',
});
