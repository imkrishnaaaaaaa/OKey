/**
 * Which button does "Next" or "Sign in" for the box OKey just filled?
 *
 * Climb from the box through its parents. At the nearest parent that holds a
 * visible login button, take it. The button's words decide, not where it sits:
 * on Google the "Next" button is 13 parents above the email box, and the
 * closer buttons are "Forgot email?" and a hidden captcha button.
 *
 * `api` lets tests run this without a browser: parent(n), buttons(n) in page
 * order, label(b), type(b), visible(b).
 */

const GO = /\b(next|continue|sign ?in|log ?in|login|submit|verify|confirm|proceed|done)\b/i;
// Buttons near a login box that must never be pressed for the user.
const NOT = /(forgot|create|sign ?up|register|back|cancel|help|show|hide|resend|another|learn|listen|search|subscribe|remember|accept|agree|cookie|reject|decline|passkey|google|facebook|apple|microsoft|github|twitter|privacy|terms)/i;

const MAX_LEVELS = 15;

export function findSubmitButton(anchor, api) {
  let p = api.parent(anchor);
  for (let i = 0; p && i < MAX_LEVELS; i++, p = api.parent(p)) {
    const ok = api.buttons(p).filter((b) => api.visible(b) && !NOT.test(api.label(b)));
    const hit = ok.find((b) => GO.test(api.label(b))) || ok.find((b) => api.type(b) === 'submit');
    if (hit) return hit;
  }
  return null;
}

/** The browser's side of `api`. */
export const pageButtonApi = () => ({
  parent: (n) => n.parentElement,
  buttons: (n) => [...n.querySelectorAll('button, input[type="submit"], input[type="button"], input[type="image"], [role="button"]')],
  label: (b) => String((b.tagName === 'INPUT' ? b.value : b.textContent) || b.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim(),
  type: (b) => (b.tagName === 'BUTTON' || b.tagName === 'INPUT' ? b.type : ''),
  visible: (b) => b.getClientRects().length > 0 && getComputedStyle(b).visibility !== 'hidden',
});
