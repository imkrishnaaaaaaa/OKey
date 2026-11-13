/**
 * What kind of box is this? Pure checks on the box's own attributes.
 *
 * A one-time-code box is matched on whole words in its name, id and
 * autocomplete only. "security code" is left out on purpose: it is the card CVV box. Matching letters anywhere (and the class name) made
 * "shipping", "pincode", "postcode", "promo_code" and "author" look like code
 * boxes, so a login code could land in a checkout form.
 */

const OTP_WORD = /(?<![a-z0-9])(totp|2fa|otp|mfa|authenticator)(?![a-z0-9])/;
const OTP_PHRASE = /(?<![a-z0-9])(verification|auth|one[-_ ]?time|login)[-_ ]?(code|token)(?![a-z0-9])/;

/**
 * What the page itself said in `autocomplete`. OKey rewrites that attribute on
 * boxes it badges (to keep the browser's own popup away) and keeps the original
 * in data-okey-autocomplete. Always read the original.
 */
export function pageAutocomplete(el) {
  return el.dataset?.okeyAutocomplete ?? el.autocomplete ?? '';
}

export function isOtpFieldLike(el) {
  if (el.tagName !== 'INPUT') return false;
  if (!['text', 'number', 'tel'].includes(el.type)) return false;
  if (pageAutocomplete(el) === 'one-time-code') return true;
  const hay = `${el.name || ''} ${el.id || ''}`.toLowerCase();
  return OTP_WORD.test(hay) || OTP_PHRASE.test(hay);
}

/** "Choose a new password" boxes must not be filled with the saved one. */
export function isNewPasswordField(el) {
  return pageAutocomplete(el) === 'new-password';
}

const LOGIN_WORD = /(?<![a-z0-9])(user(name)?|login|log-?in|e-?mail|identifier|loginfmt|account|signin|sign-?in)(?![a-z0-9])/;
const NOT_LOGIN_WORD = /(search|query|newsletter|subscribe|subscription|comment|coupon|promo|contact|feedback|invite)/;

/**
 * A box that is probably where you type your login, even with no password box
 * beside it yet (Google, Microsoft and many SSO pages ask for the email first).
 * Search boxes, newsletter boxes and the like do not count.
 */
export function looksLikeLoginBox(el) {
  if (el.tagName !== 'INPUT' || !['text', 'email', 'tel', ''].includes(el.type)) return false;
  const hay = `${el.name || ''} ${el.id || ''} ${el.placeholder || ''} ${el.getAttribute?.('aria-label') || ''}`.toLowerCase();
  if (NOT_LOGIN_WORD.test(hay)) return false;
  if (/(^|\s)username(\s|$)/.test(pageAutocomplete(el).toLowerCase())) return true;
  return LOGIN_WORD.test(hay);
}

/** The login name the user typed on a sign-up form: the first filled email or username box. */
export function guessUsername(inputs) {
  const box = [...inputs].find((el) => el.value && (el.type === 'email' || looksLikeLoginBox(el)));
  return box ? String(box.value).trim() : '';
}
