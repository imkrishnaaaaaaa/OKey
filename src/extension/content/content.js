/**
 * OKey Extension — Content script (autofill)
 *
 * Injects an unobtrusive OKey badge into username AND password fields,
 * positioned via getBoundingClientRect and scaled to the input (feedback
 * #16–19). Credentials are fetched from the service worker on demand (never
 * proactively); filling a credential fills both the username and password.
 *
 * Bundled to a classic IIFE — no runtime ES imports in the page context.
 */

import { confirmBoxFor, findFillTargets } from './fill-targets.js';
import { isOtpFieldLike, isNewPasswordField, pageAutocomplete, looksLikeLoginBox, guessUsername, isDigitBox, NOT_LOGIN_WORD, words } from './field-kinds.js';
import { findSplitOtpBoxes, fillSplitOtpBoxes } from './split-otp.js';
import { findSubmitButton, pageButtonApi } from './submit-button.js';
import { createFillGuard, mayAutoSubmit, sessionWindowOpen, badgeAction } from './fill-guard.js';
import { isReallyVisible, pageApi, badgeLooksIntact, visibleLongEnough } from './visibility.js';
import { createBadgeHost, setHostStyle } from './badge-host.js';
import { deepQueryAll, openShadowRoots, parentAcross } from './deep-dom.js';
import { latestOnly } from '../../ui/latest.js';
import { generatePassword } from '../../core/password-generator.js';
import { MSG } from '../lib/messages.js';
import { PICKER_MSG, createChannel, frameMessage, isExtensionOrigin, isPickerMessage } from '../lib/frame-protocol.js';

const PANEL = 'okey-panel';

/**
 * After the extension is reloaded without refreshing open tabs, Chrome drops
 * `chrome.runtime` (it becomes undefined) or throws "Extension context invalidated".
 */
function runtimeReady() {
  return typeof chrome !== 'undefined' && !!chrome.runtime?.id && typeof chrome.runtime.sendMessage === 'function';
}
function sendMsg(message) {
  if (!runtimeReady()) return Promise.resolve(null);
  try {
    return Promise.resolve(chrome.runtime.sendMessage(message)).catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
}

const allInputs = () => deepQueryAll(document, 'input');
/** document.activeElement stops at a shadow host, so ask the box's own root. */
const hasFocus = (el) => el.getRootNode().activeElement === el;

const tracked = new WeakMap(); // el → reposition fn
const repositionRegistry = new Set(); // all active reposition fns for global reposition
const removalCleanups = new Map(); // el → cleanup fn (shared observer per root)
const observedRemovalRoots = new WeakSet();
const sharedRemovalObserver = new MutationObserver(() => {
  for (const [el, cleanup] of removalCleanups) {
    if (!el.isConnected) {
      removalCleanups.delete(el);
      cleanup();
    }
  }
});
let panelEl = null;
let panelFrame = null;
let panelChannel = '';
let panelFrameOrigin = '';
let panelBadge = null;
let panelAnchor = null;
let panelMessageHandler = null;
let panelUnlockHandler = null;
let panelReadyTimer = null;
let settings = { autoSubmitEnabled: true, autoFillSingleMatch: false };
let activeSessionCred = null;
let activeSessionPicked = false; // from the "Other logins" list: the worker may release it on a different site
let activeSessionUserClicked = false; // the user clicked this login in the picker (not a fill on page load)
const guard = createFillGuard(); // fill each box once, submit once per session
let activeSessionTime = 0;
let singleMatchAttempted = false;
let panelVisibleSince = null; // when the browser last reported the picker frame visible (0/null: not visible)
let panelVisibilityObserver = null;

/**
 * A field is only fillable if the user can really see and click it: the box and every parent are
 * laid out and not hidden, not clipped away, not far off the page, and nothing is drawn over it.
 */
function isVisiblyFillable(el) {
  if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') return false;
  return isReallyVisible(el, pageApi());
}

async function triggerSingleMatchAutofill() {
  if (singleMatchAttempted || activeSessionCred) return;

  const anchorEl = allInputs().find(el => (isUsernameField(el) || isPasswordField(el)) && isVisiblyFillable(el) && !el.value);
  if (!anchorEl) return;

  singleMatchAttempted = true;

  const res = await sendMsg({ type: MSG.GET_SITE_CREDENTIALS });
  // Only an exact host fills by itself. A sibling subdomain still shows in the list but needs a click.
  if (res && !res.locked && res.matches && res.matches.length === 1 && res.matches[0].exact === true) {
    // Never silently fill an invisible field.
    if (isVisiblyFillable(anchorEl)) {
      fillAndRememberCredential(anchorEl, res.matches[0].id, false, false);
    }
  }
}

// Keyhole orb mark matching the extension icon and UI header logo.
const SVG_KEY =
  '<svg viewBox="0 0 24 24" fill="none" width="14" height="14">' +
  '<circle cx="12" cy="12" r="10.4" stroke="#6d5efc" stroke-opacity=".4" stroke-width="1"/>' +
  '<circle cx="12" cy="12" r="8.6" stroke="#6d5efc" stroke-width="1.9"/>' +
  '<circle cx="12" cy="12" r="6.4" fill="#6d5efc" fill-opacity=".16"/>' +
  '<path d="M12 8.1a2.1 2.1 0 0 1 .8 4.03L13.6 15.9H10.4l.8-3.77A2.1 2.1 0 0 1 12 8.1z" fill="#6d5efc"/>' +
  '</svg>';

function isPasswordField(el) {
  return el.tagName === 'INPUT' && el.type === 'password' && !isDigitBox(el);
}
function isUsernameField(el) {
  if (el.tagName !== 'INPUT') return false;
  if (!['text', 'email', 'tel', ''].includes(el.type)) return false;
  const aria = el.getAttribute('aria-label') || '';
  const jsname = el.getAttribute('jsname') || '';
  const said = pageAutocomplete(el); // what the page wrote, not what attach() put there
  const hay = words(`${el.name} ${el.id} ${said} ${el.placeholder} ${aria} ${jsname}`);
  if (NOT_LOGIN_WORD.test(hay)) return false;
  return /(?<![a-z0-9])(user(name)?|e-?mail|login|log-?in|loginfmt|account|phone|mobile|identifier)(?![a-z0-9])/.test(hay);
}
function isTotpField(el) { return isOtpFieldLike(el); }

function isButtonLike(el) {
  if (el.tagName !== 'INPUT') return false;
  if (el.type === 'password') return false;
  if (['submit', 'button', 'image', 'reset'].includes(el.type)) return true;
  const val = (el.value || '').trim().toLowerCase();
  if (!val) return false;
  const buttonKeywords = ['login', 'log in', 'signin', 'sign in', 'submit', 'continue', 'next', 'proceed', 'go', 'ok', 'verify', 'confirm'];
  return buttonKeywords.includes(val) || /log\s*in|sign\s*in|submit|continue|next|proceed|verify|confirm/i.test(val);
}

function submitForm(anchorEl, triesLeft = 10) {
  const btn = findSubmitButton(anchorEl, pageButtonApi());
  if (btn) {
    // A disabled button is the site saying "not yet". Many sites enable it a moment after
    // the value arrives, so wait up to 1.5 seconds for that. Never force it open.
    if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') {
      if (triesLeft > 0) setTimeout(() => submitForm(anchorEl, triesLeft - 1), 150);
      return;
    }
    btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    btn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    btn.click();
    return;
  }

  // No button: one Enter key press on the password box (or the box we filled). Never
  // form.submit() or a made-up submit event: they post the form past the page's own checks.
  const pwField = isPasswordField(anchorEl) ? anchorEl : anchorEl.form?.querySelector('input[type=password]');
  const targetInput = pwField || anchorEl;
  const opts = { bubbles: true, cancelable: true, key: 'Enter', code: 'Enter', keyCode: 13, which: 13 };
  targetInput.dispatchEvent(new KeyboardEvent('keydown', opts));
  targetInput.dispatchEvent(new KeyboardEvent('keypress', opts));
  targetInput.dispatchEvent(new KeyboardEvent('keyup', opts));
}

/**
 * Auto-submit once per step of a login. 'username' is the email-first step (no
 * password box yet). 'final' is the password step, remembered for later pages of
 * the session. 'code' is the 2FA code step.
 * @param {HTMLInputElement} el
 * @param {'username'|'final'|'code'} [step]
 */
function submitOnce(el, step = 'final') {
  if (!mayAutoSubmit({ enabled: settings.autoSubmitEnabled, userClicked: activeSessionUserClicked, filled: true, allowed: guard.canSubmit(step) })) return;
  guard.markSubmitted(step);
  if (step === 'final' && activeSessionCred) {
    sendMsg({ type: MSG.SET_ACTIVE_FILLING_SESSION, cred: activeSessionCred, submitted: true, picked: activeSessionPicked, userClicked: activeSessionUserClicked });
  }
  setTimeout(() => submitForm(el), 150);
}

function repositionAll() {
  repositionRegistry.forEach((fn) => { try { fn(); } catch (e) {} });
}

// Does OKey have a login for this site? Asked once in a while, and only the count is used.
let siteLoginAt = 0;
let siteLoginAnswer = null;
function siteHasLogin() {
  if (!siteLoginAnswer || Date.now() - siteLoginAt > 10_000) {
    siteLoginAt = Date.now();
    siteLoginAnswer = sendMsg({ type: MSG.GET_SITE_CREDENTIALS })
      // Locked: OKey cannot tell yet, so show the icon. A click on it asks for the PIN.
      .then((r) => !!r && !r.insecure && (r.locked || (r.matches?.length || 0) > 0));
  }
  return siteLoginAnswer;
}

function attach(el, vouched = false) {
  if (tracked.has(el) || el.dataset.okeyIgnore) return;
  if (isButtonLike(el)) return;

  // Never badge a 2FA code box or one digit of a split code. OKey fills codes by itself
  // during a fill session, and a lock icon on a small code box covers the digits.
  if (isTotpField(el) || isDigitBox(el)) { el.dataset.okeyIgnore = '1'; return; }

  // Usernames only matter inside forms that also hold a password, which leaves out
  // search bars, newsletter boxes and comment fields. The exception is a box that
  // looks like a login and a site OKey has a login for: the first step of a
  // two-step login (Google, Microsoft) has no password box yet.
  if (!isPasswordField(el) && !hasPasswordSibling(el)) {
    if (vouched !== true) {
      if (looksLikeLoginBox(el)) siteHasLogin().then((yes) => { if (yes) attach(el, true); });
      return;
    }
  }

  tracked.set(el, null); // placeholder; updated below

  // Prevent browser's native password/autofill manager popup from overlapping.
  // Keep what the page said (field-kinds reads it back), and never touch a box
  // that asks for passkeys: overwriting "username webauthn" hides passkey suggestions.
  const pageValue = el.getAttribute('autocomplete') || '';
  el.dataset.okeyAutocomplete = pageValue;
  if (!/webauthn/i.test(pageValue)) {
    el.setAttribute('autocomplete', isPasswordField(el) ? 'new-password' : 'off');
  }

  const badge = createBadgeHost(document, SVG_KEY);
  badge.title = 'OKey';
  badgeObserver?.observe(badge);

  if (document.body) {
    document.body.appendChild(badge);
  } else {
    document.addEventListener('DOMContentLoaded', () => {
      try { document.body.appendChild(badge); reposition(); } catch (e) {}
    });
  }

  const reposition = () => {
    const r = el.getBoundingClientRect();
    const offscreen = r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth;
    // Narrower than 80 px: the icon would cover what is typed, so leave the box alone.
    // Some pages reuse one box for the email and then the code, so the kind is checked each time.
    if (offscreen || isTotpField(el) || isDigitBox(el) || r.width < 80 || r.height < 12 || (!el.offsetParent && getComputedStyle(el).position !== 'fixed')) {
      setHostStyle(badge, [['display', 'none']]);
      return;
    }
    const size = r.height < 30 ? 18 : 22; // scale to input — sized for circle badge
    setHostStyle(badge, [
      ['width', `${size}px`], ['height', `${size}px`],
      ['left', `${Math.round(r.right - size - 6)}px`],
      ['top', `${Math.round(r.top + (r.height - size) / 2)}px`],
    ]);
    // Generate-on-empty only for password fields (feedback #19)
    badge.dataset.mode = isPasswordField(el) && !el.value ? 'generate' : 'fill';
    
    const focused = hasFocus(el);
    const shouldShow = focused || el.value === '' || isUsernameField(el);
    setHostStyle(badge, [['display', shouldShow ? 'block' : 'none']]);

    // Visibility discipline: quiet until the field earns attention.
    const hovered = el.matches(':hover') || badge.matches(':hover');
    const peekGenerate = isPasswordField(el) && !el.value && formInteracted(el);
    badge.classList.toggle('okey-badge-live', focused || hovered || peekGenerate);

    // Single-match autofill still respects visibility rules upstream.
    if (settings.autoFillSingleMatch && !singleMatchAttempted && !activeSessionCred) {
      triggerSingleMatchAutofill();
    }
  };

  // Register in global registry so repositionAll() can reach this badge
  tracked.set(el, reposition);
  repositionRegistry.add(reposition);

  const show = () => { reposition(); };
  const hideSoon = () => setTimeout(() => reposition(), 150);

  el.addEventListener('focus', show);
  el.addEventListener('blur', hideSoon);
  el.addEventListener('input', reposition); // hide generate when typed (feedback #19)
  window.addEventListener('scroll', reposition, true);
  window.addEventListener('resize', reposition);

  // ResizeObserver for reliable dynamic layout rendering in SPAs
  const ro = new ResizeObserver(() => { reposition(); });
  ro.observe(el);

  // When the input leaves the page (single-page apps do this constantly), drop
  // everything we attached for it, or listeners and observers pile up.
  removalCleanups.set(el, () => {
    repositionRegistry.delete(reposition);
    el.removeEventListener('focus', show);
    el.removeEventListener('blur', hideSoon);
    el.removeEventListener('input', reposition);
    window.removeEventListener('scroll', reposition, true);
    window.removeEventListener('resize', reposition);
    ro.disconnect();
    badgeObserver?.unobserve(badge);
    badge.remove();
    tracked.delete(el); // so the same input can be attached again if the page re-inserts it
  });
  // One shared observer per root: a change inside a shadow root is not reported to the page around it.
  for (let root = el.getRootNode(); root; root = root.host?.getRootNode()) {
    if (!observedRemovalRoots.has(root)) {
      observedRemovalRoots.add(root);
      sharedRemovalObserver.observe(root, { childList: true, subtree: true });
    }
  }

  badge.addEventListener('mousedown', (e) => e.preventDefault());
  badge.setAttribute('role', 'button');
  badge.setAttribute('tabindex', '0');
  badge.setAttribute('aria-label', 'OKey');
  badge.addEventListener('click', (e) => {
    e.stopPropagation();
    // Only a real click. The page can call badge.click() itself, and that must not fill or open anything.
    if (!e.isTrusted) return;
    if (!badgeClickAllowed(badge)) return;
    onBadgeClick(el, badge);
  });
  badge.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.isTrusted) return;
    e.preventDefault(); e.stopPropagation();
    if (!badgeClickAllowed(badge)) return;
    // Enter does what a single click does. Shift+Enter opens the search view.
    if (e.shiftKey) openPanel(el, badge); else badgeSingleClick(el, badge);
  });

  reposition();
  if (!hasFocus(el)) setHostStyle(badge, [['display', 'none']]);

  // Auto-fill dynamic multi-step fields if active session exists
  if (activeSessionCred && sessionWindowOpen(Date.now(), activeSessionTime) && isVisiblyFillable(el)) {
    if (isPasswordField(el) && !el.value && !isNewPasswordField(el) && guard.canFill(el)) {
      guard.markFilled(el);
      setValue(el, activeSessionCred.password);
      submitOnce(el);
    }
  }
}

function fillGenerated(passwordEl) {
  const pw = generatePassword({ length: 20 });
  setValue(passwordEl, pw);
  const scope = passwordEl.form || closestContainer(passwordEl, 4);
  const confirm = scope && confirmBoxFor(passwordEl, deepQueryAll(scope, 'input'), { password: isPasswordField, fillable: isVisiblyFillable });
  if (confirm) setValue(confirm, pw);
  toast('Strong password filled & copied');
  rememberGenerated(passwordEl, pw);
  navigator.clipboard?.writeText(pw).catch(() => {});
  // The worker clears it after the time the user chose (the page cannot, it may be closed by then).
  sendMsg({ type: MSG.COPY_TO_CLIPBOARD });
}

/**
 * A generated password is kept by the worker (never by the page) so a forgotten "Add login" does not lock
 * the user out of the new account. The login name is read again when the form is sent, because the user
 * often types it after generating.
 */
function rememberGenerated(passwordEl, pw) {
  const form = passwordEl.form;
  const send = () => {
    const boxes = deepQueryAll(form || document, 'input');
    sendMsg({ type: MSG.REMEMBER_GENERATED, password: pw, username: guessUsername(boxes) });
  };
  send();
  form?.addEventListener('submit', send, { once: true, capture: true });
  window.addEventListener('pagehide', send, { once: true });
}

/** Is a sign-in still going on? A page that is loading or shows a password box may be a refused login. */
let signInSince = Date.now();
const signingIn = () => document.readyState !== 'complete' || Date.now() - signInSince < 1500
  || allInputs().some((el) => isPasswordField(el) && el.getClientRects().length > 0);

let offerTimer = null;
/** Ask the worker for a login to save. It answers "wait" while the sign-in is not over, for 30 seconds at most. */
async function offerSave(tries = 40) {
  clearTimeout(offerTimer);
  if (!document.body) { document.addEventListener('DOMContentLoaded', () => offerSave(), { once: true }); return; }
  const res = await sendMsg({ type: MSG.GET_GENERATED_OFFER, signingIn: signingIn() });
  if (res?.offer) showSaveOffer(res.offer);
  else if (res?.wait && tries > 1) {
    clearTimeout(offerTimer); // a second call may have started its own while this one waited
    offerTimer = setTimeout(() => offerSave(tries - 1), 750);
  }
}

let offerBox = null;
/** Real clicks only. The saved user name is never shown, because the page can read this box. */
function showSaveOffer({ hostname: host, username, update, canStop }) {
  offerBox?.remove();
  const t = offerBox = document.createElement('div');
  t.className = 'okey-toast okey-toast-action';
  t.setAttribute('role', 'status');
  const label = document.createElement('span');
  const who = username ? `${username} on ${host}` : host;
  // Without a typed name OKey changes the only login it has for this site. The page must not learn whose it is.
  label.textContent = update ? (username ? `Update the saved password for ${who}?` : `Update the password of your only saved login for ${host}?`) : `Save this login for ${who}?`;
  const act = (text, handler) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.addEventListener('click', (e) => { if (e.isTrusted) handler(); }); // the page cannot click it for the user
    return b;
  };
  const save = act(update ? 'Update' : 'Save', async () => {
    t.remove();
    const r = await sendMsg({ type: MSG.SAVE_GENERATED });
    if (r?.success) toast(r.update ? `Updated the password for ${host}` : `Saved a login for ${host}`);
    else toast(r && !r.locked ? `Could not save: ${r.error}` : 'Could not save. Unlock OKey and try again.');
  });
  const dismiss = (never) => { t.remove(); sendMsg({ type: MSG.DISMISS_GENERATED, never }); };
  t.append(label, save, act('No thanks', () => dismiss(false)));
  if (canStop) {
    const never = act('Never', () => dismiss(true));
    never.setAttribute('aria-label', `Never offer to save a login for ${host}`);
    t.append(never);
  }
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 15000);
}

// Boxes of type "password" that hold something else: a card's security code, a short PIN, a one-time code.
const isLoginPassword = (el) => isPasswordField(el) && el.value && !(el.maxLength > 0 && el.maxLength < 6)
  && !/(^|\s)(cc-|one-time-code)/i.test(pageAutocomplete(el)) && isVisiblyFillable(el);

let lastTyped = '';
/** The user sends a form. If it holds a login, the worker decides whether it is one to save. */
async function noteTypedLogin(anchor) {
  const boxes = deepQueryAll(anchor.form || document, 'input');
  const secretBoxes = boxes.filter(isLoginPassword);
  const secrets = secretBoxes.map((el) => el.value);
  const username = guessUsername(boxes.filter((el) => el.getClientRects().length > 0)) || guessUsername(boxes);
  // Three boxes are old, new, new again. If the last two differ, the site will refuse the form.
  if (secrets.length > 2 && secrets.at(-1) !== secrets.at(-2)) return;
  const secret = secrets.at(-1) || '';
  if (!secret && !(username && looksLikeLoginBox(anchor))) return; // no login, and not the first step of one
  const seen = JSON.stringify([username, secret]);
  if (seen === lastTyped) return; // Enter, click and submit all report the same login
  lastTyped = seen;
  setTimeout(() => { lastTyped = ''; }, 1000); // do not keep the password here
  signInSince = Date.now();
  const res = await sendMsg({
    type: MSG.REMEMBER_TYPED, username, password: secret,
    // A sign-in page has one password box, and it is not for a new password.
    changing: secretBoxes.length > 1 || secretBoxes.some(isNewPasswordField),
  });
  if (res?.remembered) offerSave(); // sites that sign in without loading a new page
}

/** Enter in a login box, the login button, or a form that is sent. Many sites use no real form. */
function watchTypedLogins() {
  const loginBox = (scope) => {
    const boxes = deepQueryAll(scope, 'input').filter((el) => el.value && el.getClientRects().length > 0);
    return boxes.find(isPasswordField) || boxes.find(looksLikeLoginBox);
  };
  const note = (box) => { if (box) noteTypedLogin(box).catch(() => {}); };
  window.addEventListener('submit', (e) => {
    const form = /** @type {any} */ (e.composedPath()[0]);
    if (e.isTrusted && form?.tagName === 'FORM') note(loginBox(form));
  }, true);
  window.addEventListener('keydown', (e) => {
    const box = /** @type {any} */ (e.composedPath()[0]);
    if (e.isTrusted && e.key === 'Enter' && box?.tagName === 'INPUT' && (isPasswordField(box) || looksLikeLoginBox(box))) note(box);
  }, true);
  window.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    const button = e.composedPath().find((n) => /** @type {any} */ (n).matches?.('button, input[type="submit"], input[type="button"], input[type="image"], [role="button"]'));
    if (!button) return;
    const box = loginBox(document);
    // Only the button that signs in. An eye icon or a menu is pressed while the login is half typed.
    if (box && findSubmitButton(box, pageButtonApi()) === button) note(box);
  }, true);
}

/**
 * A pick in the panel counts only if the browser reported the panel visible for the last 300 ms. A page
 * can restyle the frame (opacity 0.02, stretched over a button) so the user clicks it without seeing it.
 * IntersectionObserver v2 measures visibility itself (opacity, occlusion, transforms), so styles cannot lie.
 */
function watchPanelVisibility(frame) {
  panelVisibleSince = null;
  panelVisibilityObserver?.disconnect();
  try {
    panelVisibilityObserver = new IntersectionObserver((entries) => {
      const e = entries[entries.length - 1];
      const seen = e.isVisible === true && e.intersectionRatio >= 0.5;
      if (seen && !panelVisibleSince) panelVisibleSince = Date.now();
      if (!seen) panelVisibleSince = null;
    }, { threshold: [0, 0.5, 1], trackVisibility: true, delay: 100 });
    panelVisibilityObserver.observe(frame);
  } catch { panelVisibleSince = null; } // no tracking: no pick is accepted (safe)
}

/**
 * The browser's own check (IntersectionObserver v2) for every badge, like the panel. It sees a box the
 * page draws over the badge, even a see-through one that lets the click pass to the badge. A badge
 * is reported about 100 ms after it appears, well before a person can reach it.
 */
const badgeSeen = new WeakMap();
let badgeObserver = null;
try {
  badgeObserver = new IntersectionObserver((entries) => {
    for (const e of entries) badgeSeen.set(e.target, e.isVisible === true && e.intersectionRatio > 0.9);
  }, { threshold: [0, 0.9, 1], trackVisibility: true, delay: 100 });
} catch { badgeObserver = null; } // no tracking: no badge click is accepted (safe)

function badgeClickAllowed(badge) {
  if (badgeSeen.get(badge) === true && badgeLooksIntact(badge, pageApi())) return true;
  toast('The OKey button was covered or changed by the page, so the click was ignored.');
  return false;
}

function panelClickAllowed() {
  if (visibleLongEnough(panelVisibleSince, Date.now())) return true;
  closePanel();
  toast('The OKey panel was hidden by the page, so nothing was filled.');
  return false;
}

// A single click waits a moment in case a second one follows. Two clicks open the search view, and
// a double click never fills or submits anything.
let badgeClickTimer = null;
function onBadgeClick(el, badge) {
  if (badgeClickTimer) {
    clearTimeout(badgeClickTimer);
    badgeClickTimer = null;
    openPanel(el, badge);
    return;
  }
  badgeClickTimer = setTimeout(() => { badgeClickTimer = null; badgeSingleClick(el, badge); }, 300);
}

/** One exact match: fill it (and submit, as the setting says). Otherwise show the search view. */
async function badgeSingleClick(el, badge) {
  if (!runtimeReady()) {
    toast('OKey was updated. Reload this page to use autofill.');
    return;
  }
  const res = await sendMsg({ type: MSG.GET_SITE_CREDENTIALS });
  if (res?.settings) {
    settings = { ...settings, ...res.settings };
  }
  const mine = (res?.matches || []).filter((m) => m.oneClick === true);
  const locked = !res || res.locked || res.insecure;
  if (badgeAction({ locked, exactCount: mine.length, double: false }) === 'fill') {
    fillAndRememberCredential(el, mine[0].id, false, true); // a click on the icon is a user click
  } else {
    openPanel(el, badge);
  }
}

const openPanel = latestOnly(async (isCurrent, anchorEl, badge) => {
  closePanel();
  if (!runtimeReady()) {
    toast('OKey was updated. Reload this page to use autofill.');
    return;
  }
  const res = await sendMsg({ type: MSG.GET_SITE_CREDENTIALS });
  // A second click on the badge while this one waited: the newer call builds the panel.
  if (!isCurrent()) return;

  if (res && res.settings) {
    settings = { ...settings, ...res.settings };
  }

  panelEl = document.createElement('div');
  panelEl.className = PANEL;

  // Bloom is light-only: match the popup instead of flipping dark on OS dark mode.
  panelEl.setAttribute('data-theme', 'light');

  if (res?.insecure) {
    panelEl.appendChild(header('OKey does not fill on pages that are not https'));
    positionAndShow(badge);
    return;
  }

  if (!res || res.locked) {
    // Master PIN entry happens in an extension-owned cross-origin iframe:
    // page scripts cannot read or overlay it. It shows its own "OKey is locked" heading.
    const container = document.createElement('div');
    container.className = 'okey-panel-lock-container';
    const frame = document.createElement('iframe');
    frame.className = 'okey-unlock-frame';
    frame.src = chrome.runtime.getURL('unlock/unlock.html');
    frame.setAttribute('title', 'OKey unlock');
    frame.style.cssText = 'width:100%;height:120px;border:0;background:transparent;display:block;';
    container.appendChild(frame);
    panelEl.appendChild(container);

    frame.addEventListener('load', () => {
      try { frame.contentWindow.focus(); } catch (e) {}
    });
    // With use_dynamic_url: true, frame.src uses a rotating GUID origin while the loaded
    // iframe posts from the real extension origin; allow only those two origins.
    const unlockOrigin = new URL(frame.src).origin;
    const realOrigin = 'chrome-extension://' + chrome.runtime.id;
    panelUnlockHandler = (ev) => {
      if (ev.source !== frame.contentWindow) return;
      if (ev.origin !== unlockOrigin && ev.origin !== realOrigin) return;
      if (ev.data?.type === 'okey-unlock-success') {
        closePanel();
        badgeSingleClick(anchorEl, badge); // the unlock came from this click: apply the same rule
      } else if (ev.data?.type === 'okey-unlock-close') {
        closePanel();
      }
    };
    window.addEventListener('message', panelUnlockHandler);
    positionAndShow(badge);
    return;
  }

  mountPickerFrame(anchorEl, badge);
});

/**
 * The picker and add form are an extension page in a cross-origin iframe.
 * The page cannot read what the user types, and every message is tied to this
 * frame by source, origin and a one-shot channel.
 */
function mountPickerFrame(anchorEl, badge) {
  panelBadge = badge;
  panelAnchor = anchorEl;
  panelChannel = createChannel();
  panelFrameOrigin = '';

  panelEl.classList.add('okey-panel-picker');
  const frame = document.createElement('iframe');
  panelFrame = frame;
  frame.className = 'okey-picker-frame';
  frame.setAttribute('title', 'OKey logins');
  frame.src = chrome.runtime.getURL('picker/picker.html') + '#' + panelChannel;
  // Tell the worker a panel is open on this tab. A picker frame the page builds itself is not registered.
  sendMsg({ type: MSG.PICKER_OPENED });
  frame.style.height = `${pickerHeight(380)}px`;
  frame.addEventListener('error', showPickerError);
  panelReadyTimer = setTimeout(showPickerError, 2000);

  panelMessageHandler = (ev) => {
    if (ev.source !== frame.contentWindow) return;
    if (!isPickerMessage(ev.data, panelChannel)) return;

    if (!panelFrameOrigin) {
      if (ev.data.type !== PICKER_MSG.READY || !isExtensionOrigin(ev.origin)) return;
      clearTimeout(panelReadyTimer);
      panelReadyTimer = null;
      panelFrameOrigin = ev.origin;
      sendPickerContext();
      return;
    }
    if (ev.origin !== panelFrameOrigin) return;

    switch (ev.data.type) {
      case PICKER_MSG.PICK:
        if (!panelClickAllowed()) return;
        if (!validEntryId(ev.data.id)) return;
        closePanel();
        fillAndRememberCredential(anchorEl, ev.data.id, ev.data.picked === true, true);
        break;
      case PICKER_MSG.ADDED:
        if (!panelClickAllowed()) return;
        if (!validEntryId(ev.data.id)) return;
        closePanel();
        fillAndRememberCredential(anchorEl, ev.data.id, true, true);
        break;
      case PICKER_MSG.GENERATE:
        if (!panelClickAllowed()) return;
        if (!isPasswordField(anchorEl)) return;
        closePanel();
        fillGenerated(anchorEl);
        break;
      case PICKER_MSG.CLOSE:
        closePanel();
        break;
      case PICKER_MSG.RESIZE:
        frame.style.height = `${pickerHeight(ev.data.height)}px`;
        positionPanel();
        break;
    }
  };
  window.addEventListener('message', panelMessageHandler);

  panelEl.appendChild(frame);
  positionAndShow(badge);
  watchPanelVisibility(frame);
}

function pickerHeight(height) {
  return Math.min(Math.max(180, Number(height) || 380), Math.max(180, window.innerHeight - 24));
}

function validEntryId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 200;
}

/** Iframe failed or went quiet: show an extension-owned message, never a page DOM fallback. */
function showPickerError() {
  clearTimeout(panelReadyTimer);
  panelReadyTimer = null;
  if (!panelEl) return;
  if (panelMessageHandler) {
    window.removeEventListener('message', panelMessageHandler);
    panelMessageHandler = null;
  }
  if (panelFrame) sendMsg({ type: MSG.PICKER_CLOSED });
  panelFrame = null;
  panelEl.replaceChildren(header('OKey could not open its secure panel. Reload the page and try again.'));
  positionPanel();
}

function sendPickerContext() {
  if (!panelFrame?.contentWindow || !panelFrameOrigin) return;
  const msg = frameMessage(PICKER_MSG.CONTEXT, panelChannel, {
    canGenerate: isPasswordField(panelAnchor),
    theme: panelEl?.getAttribute('data-theme') || 'light',
  });
  panelFrame.contentWindow.postMessage(msg, panelFrameOrigin);
}

function onDocClick(e) { if (panelEl && !panelEl.contains(e.target)) closePanel(); }
function onPanelKey(e) { if (e.key === 'Escape' && panelEl) { e.preventDefault(); closePanel(); } }

function closePanel() {
  panelVisibilityObserver?.disconnect();
  panelVisibilityObserver = null;
  panelVisibleSince = null;
  clearTimeout(panelReadyTimer);
  panelReadyTimer = null;
  if (panelMessageHandler) {
    window.removeEventListener('message', panelMessageHandler);
    panelMessageHandler = null;
  }
  if (panelUnlockHandler) {
    window.removeEventListener('message', panelUnlockHandler);
    panelUnlockHandler = null;
  }
  if (panelFrame) sendMsg({ type: MSG.PICKER_CLOSED });
  panelEl?.remove();
  panelEl = null;
  panelFrame = null;
  panelChannel = '';
  panelFrameOrigin = '';
  panelBadge = null;
  panelAnchor = null;
  document.removeEventListener('click', onDocClick);
  document.removeEventListener('keydown', onPanelKey);
}

/** Anchor the panel under the badge and keep it inside the window. */
function positionAndShow(badge) {
  if (!panelEl) return;
  panelBadge = badge;
  document.body.appendChild(panelEl);
  positionPanel();
  // Stays until closePanel. A one-time listener was used up by the first click
  // INSIDE the panel, after which a click outside no longer closed it.
  setTimeout(() => {
    if (panelEl) {
      document.addEventListener('click', onDocClick);
      document.addEventListener('keydown', onPanelKey);
    }
  }, 0);
}

function positionPanel() {
  if (!panelEl || !panelBadge) return;
  const r = panelBadge.getBoundingClientRect();
  const width = panelEl.offsetWidth || 300;
  const height = panelEl.offsetHeight || 0;
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const left = Math.min(Math.max(r.right - width, 8), Math.max(8, vw - width - 8));
  const top = Math.min(Math.max(r.bottom + 6, 8), Math.max(8, vh - height - 8));
  panelEl.style.left = `${Math.round(left)}px`;
  panelEl.style.top = `${Math.round(top)}px`;
}

function header(text) {
  const d = document.createElement('div');
  d.className = 'okey-panel-header';
  d.textContent = text;
  return d;
}
/**
 * The list the page gets has names only. The secret for ONE login is asked for
 * here, after a click. `picked` is true only for a login the user chose from the
 * "other logins" list, which the service worker otherwise refuses on this site.
 */
async function fetchSecret(id, picked) {
  const res = await sendMsg({ type: MSG.GET_CREDENTIAL_SECRET, id, picked });
  return res?.success ? res.cred : null;
}

async function fillAndRememberCredential(anchorEl, id, picked, userClicked = false) {
  const cred = await fetchSecret(id, picked);
  if (!cred) { toast('Could not fill. OKey may be locked.'); return; }
  guard.reset(); // the user picked a login: a new session
  activeSessionCred = cred;
  activeSessionPicked = picked === true;
  activeSessionUserClicked = userClicked === true;
  activeSessionTime = Date.now();
  sendMsg({ type: MSG.SET_ACTIVE_FILLING_SESSION, cred, picked: activeSessionPicked, userClicked: activeSessionUserClicked });
  const { user, password } = fillCredential(anchorEl, cred);
  startAutofillPolling();
  // Press Next or Sign in only when a box was really filled.
  if (!(user && cred.username) && !(password && cred.password)) return;
  // A visible password box is still empty. Outside this form: the polling fills it and presses Sign in.
  // Marked as a new password: OKey never fills it. Pressing now would send the form without a password.
  if (!password && passwordBoxWaiting()) return;
  // No password box on the page yet means this is the email-first step.
  submitOnce(anchorEl, password ? 'final' : 'username');
}

function passwordBoxWaiting() {
  return allInputs().some((e) => isPasswordField(e) && pollFillable(e) && !e.value);
}

/** Fill the username, password and code boxes that belong to the clicked box. */
function fillCredential(anchorEl, cred) {
  const scope = anchorEl.form || closestContainer(anchorEl, 4);
  const { user, password, totp } = findFillTargets(anchorEl, scope, {
    username: isUsernameField, password: isPasswordField, totp: isTotpField, fillable: isVisiblyFillable,
  });
  let any = false;
  if (user && cred.username) { guard.markFilled(user); setValue(user, cred.username); any = true; }
  if (password && cred.password && !isNewPasswordField(password)) { guard.markFilled(password); setValue(password, cred.password); any = true; }
  if (totp && cred.totpCode) { guard.markFilled(totp); setValue(totp, cred.totpCode); any = true; }
  else if (cred.totpCode) {
    const splitBoxes = findSplitOtpBoxes(scope ? deepQueryAll(scope, 'input') : [], isVisiblyFillable);
    if (fillSplitOtpBoxes(splitBoxes, cred.totpCode, setValue)) {
      splitBoxes.forEach((b) => guard.markFilled(b));
      any = true;
    }
  }
  toast(any ? 'Filled by OKey' : 'OKey found no box it could fill here');
  return { user, password: password && !isNewPasswordField(password) ? password : null, totp };
}

function setValue(el, value) {
  el.focus();
  try {
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    const protoSetter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
    const setter = nativeSetter || protoSetter;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
  } catch (e) {
    el.value = value;
  }
  
  // Dispatch InputEvent for SPA state bindings
  try {
    el.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: value, inputType: 'insertText' }));
  } catch (e) {
    // Fallback
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  
  // Simulated KeyboardEvents to trigger SPA state bindings
  const opts = { bubbles: true, cancelable: true };
  el.dispatchEvent(new KeyboardEvent('keydown', opts));
  el.dispatchEvent(new KeyboardEvent('keypress', opts));
  el.dispatchEvent(new KeyboardEvent('keyup', opts));
  
  el.blur();
}

function toast(text) {
  const t = document.createElement('div');
  t.className = 'okey-toast';
  t.textContent = text;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2200);
}

let autofillPollInterval = null;
let autofillPollStart = 0;

function startAutofillPolling() {
  if (autofillPollInterval) clearInterval(autofillPollInterval);
  autofillPollStart = activeSessionTime; // from the pick, not from this page load
  let ticks = 0;

  autofillPollInterval = setInterval(async () => {
    if (!activeSessionCred || !sessionWindowOpen(Date.now(), autofillPollStart)) {
      endFillSession();
      return;
    }
    // Every 5 seconds: has the vault locked, or the session been cleared? Then drop the plain password.
    if (++ticks % 10 === 0) {
      const res = await sendMsg({ type: MSG.GET_ACTIVE_FILLING_SESSION });
      if (res && res.success && !res.session) { endFillSession(); return; }
    }

    const inputs = allInputs();
    for (const el of inputs) {
      if (!activeSessionCred) return;
      if (isButtonLike(el)) continue;

      if (isPasswordField(el) && pollFillable(el) && !el.value && !isNewPasswordField(el) && guard.canFill(el)) {
        guard.markFilled(el);
        setValue(el, activeSessionCred.password);
        toast('Autofilled by OKey');
        submitOnce(el);
      }
      else if (isTotpField(el) && pollFillable(el) && !el.value && guard.canFill(el) && activeSessionCred.hasTotp) {
        guard.markFilled(el);
        // The code made at the pick may be 30 to 60 seconds old by now. Ask for a fresh one.
        const fresh = await fetchSecret(activeSessionCred.id, activeSessionPicked);
        if (fresh?.totpCode) {
          setValue(el, fresh.totpCode);
          toast('Autofilled by OKey');
          submitOnce(el, 'code'); // its own step: the password step already submitted
        }
        endFillSession();
        return;
      }
    }
    if (activeSessionCred?.hasTotp) {
      const splitBoxes = findSplitOtpBoxes(inputs, (el) => pollFillable(el) && guard.canFill(el));
      if (splitBoxes.length) {
        // One try per set of boxes. Four PIN boxes never take a six digit code, however often we ask.
        splitBoxes.forEach((b) => guard.markFilled(b));
        const fresh = await fetchSecret(activeSessionCred.id, activeSessionPicked);
        if (!fresh) {
          endFillSession();
          return;
        }
        if (fresh.totpCode && fillSplitOtpBoxes(splitBoxes, fresh.totpCode, setValue)) {
          toast('Autofilled by OKey');
          submitOnce(/** @type {HTMLInputElement} */ (splitBoxes[splitBoxes.length - 1]), 'code');
          endFillSession();
        }
      }
    }
  }, 500);
}

/** Stop polling and forget the plain login this page was holding. */
function endFillSession() {
  sendMsg({ type: MSG.CLEAR_ACTIVE_FILLING_SESSION });
  activeSessionCred = null;
  stopAutofillPolling();
}

function stopAutofillPolling() {
  if (autofillPollInterval) {
    clearInterval(autofillPollInterval);
    autofillPollInterval = null;
  }
}


/* A username field counts only when a password field lives in the same
 * form (or nearest sensible container). Prevents badge spam across pages. */
function hasPasswordSibling(el) {
  const scope = el.form || closestContainer(el, 4);
  return !!scope?.querySelector('input[type="password"]');
}
function closestContainer(el, levels) {
  let n = parentAcross(el);
  for (let i = 0; i < levels && n; i++) {
    if (n.querySelector?.('input[type="password"]')) return n;
    n = parentAcross(n);
  }
  return null;
}
const interactedForms = new WeakSet();
function markFormInteracted(el) {
  const f = el.form || closestContainer(el, 4) || document.body;
  interactedForms.add(f);
}
window.addEventListener('focusin', (e) => {
  // Outside a shadow root the event names the host, so take the real box from the path.
  const box = /** @type {any} */ (e.composedPath()[0]);
  if (box?.tagName !== 'INPUT') return;
  markFormInteracted(box);
  // Judge the box again now: a password box, a new name or a shadow root may have arrived after the scan.
  watchRoot(box.getRootNode());
  attach(box);
}, true);
function formInteracted(el) {
  return interactedForms.has(el.form || closestContainer(el, 4) || null);
}

/* polling fills must respect the same visibility bar */
function pollFillable(el) { return isVisiblyFillable(el) && !el.disabled && !el.readOnly; }

// ---- scan & observe ----
/** @param {any} root the document, a shadow root or a new element */
function scan(root = document) {
  if (root.tagName === 'INPUT') {
    attach(root);
  }
  root.querySelectorAll?.('input').forEach((el) => attach(el));
  openShadowRoots(root).forEach(watchRoot);
}
const watchedRoots = new WeakSet();
/** Scan a shadow root once, then follow its changes. */
function watchRoot(root) {
  if (root.nodeType !== 11 || watchedRoots.has(root)) return;
  watchedRoots.add(root);
  mo.observe(root, { childList: true, subtree: true });
  scan(root);
}
const mo = new MutationObserver((muts) => {
  for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) scan(n);
});

function bindContentActivityTracking() {
  let lastTouch = 0;
  const touch = (e) => {
    // A page script can fire these events itself, so only real ones count.
    if (!e.isTrusted) return;
    const now = Date.now();
    if (now - lastTouch < 10000) return; // throttle to once every 10 seconds
    lastTouch = now;
    sendMsg({ type: MSG.TOUCH_SESSION });
  };
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((name) => {
    window.addEventListener(name, touch, true);
  });
}

if (window.top === window) {
  offerSave();
  watchTypedLogins();
}
scan();
mo.observe(document.documentElement, { childList: true, subtree: true });
bindContentActivityTracking();

/**
 * Smart reposition: two independent triggers to correct badge positions on slow pages.
 *
 * Trigger 1 — 1000ms timer: fires an intermediate reposition if the page hasn't
 *   finished loading yet (covers inputs that were detected early but layout shifted).
 *
 * Trigger 2 — window `load`: ALWAYS repositions when the page fully loads,
 *   regardless of whether the 1000ms timer already fired. This is the critical
 *   case: input detected + timer fired at 1000ms, then page finishes at 1500ms —
 *   we must reposition again at 1500ms to correct any final layout shift.
 */
(function initSmartReposition() {
  // Already fully loaded — nothing to do
  if (document.readyState === 'complete') return;

  let pageLoaded = false;

  const doReposition = () => {
    // Two rAF frames so the browser has committed the layout paint before we read rect
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        repositionAll();
      });
    });
  };

  // Trigger 2: page fully loaded → ALWAYS reposition (even if timer already fired)
  window.addEventListener('load', () => {
    pageLoaded = true;
    doReposition();
  }, { once: true });

  // Trigger 1: 1000ms fallback → only run if page hasn't finished loading yet
  setTimeout(() => {
    if (!pageLoaded) {
      doReposition();
    }
  }, 1000);
})();

sendMsg({ type: MSG.GET_SETTINGS }).then((res) => {
  if (res?.success && res.settings) {
    settings = { ...settings, ...res.settings };
    if (settings.autoFillSingleMatch) {
      triggerSingleMatchAutofill();
    }
  }
});

sendMsg({ type: MSG.GET_ACTIVE_FILLING_SESSION }).then((res) => {
  if (res?.success && res.session) {
    activeSessionCred = res.session.cred;
    activeSessionPicked = res.session.picked === true;
    activeSessionUserClicked = res.session.userClicked === true;
    activeSessionTime = res.session.timestamp;
    guard.submitted = res.session.submitted === true; // do not submit again on a later page
    startAutofillPolling();
  }
});

if (runtimeReady()) {
  chrome.runtime.onMessage.addListener((m) => {
    if (m.type === MSG.UPDATE_SETTINGS && m.settings) {
      settings = { ...settings, ...m.settings };
    }
  });
}
