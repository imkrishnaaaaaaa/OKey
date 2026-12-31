/**
 * OKey UI — component kit (shared by popup & PWA).
 * Thin DOM helpers over the Nebula CSS system. No framework.
 */

import { I } from './icons.js';

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = String(v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') {
      // Custom properties (--x) only work through setProperty.
      for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; }
    }
    else if (k === 'attrs' && v && typeof v === 'object') for (const [a2, av] of Object.entries(v)) el.setAttribute(a2, String(av));
    else el.setAttribute(k, String(v));
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export const clear = (node) => node.replaceChildren();

/**
 * A round profile picture with a letter fallback. Google refuses its photos when the page
 * sends its own address as the referrer, so none is sent (this also keeps the app address
 * from going to Google). If the photo still fails, the first letter shows instead.
 */
export function avatarImage(url, letter, props = {}) {
  const box = h('span', props, letter);
  if (!url) return box;
  const img = h('img', {
    src: url, alt: '', referrerpolicy: 'no-referrer',
    style: { width: '100%', height: '100%', borderRadius: 'inherit', objectFit: 'cover' },
  });
  img.addEventListener('error', () => box.replaceChildren(letter));
  box.replaceChildren(img);
  return box;
}

/** "just now", "5 min ago", "3 hours ago", "3 days ago". */
export function timeAgo(then, now = Date.now()) {
  if (!then) return 'never';
  const s = Math.max(0, Math.round((now - then) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const hr = Math.round(m / 60);
  if (hr < 24) return `${hr} ${hr === 1 ? 'hour' : 'hours'} ago`;
  const d = Math.round(hr / 24);
  return `${d} ${d === 1 ? 'day' : 'days'} ago`;
}

/** @param {number|number[]} [pattern] milliseconds, or on/off steps */
export function buzz(pattern = 10) {
  try { navigator.vibrate?.(pattern); } catch { /* noop */ }
}

/* ---------- toast ---------- */
let toastBox = null;
let currentToast = null; // { el, timer }: only one toast is on screen
let actionToast = null; // the one with a button (Undo). Other messages show below it, so the button stays for its full time.

const TOAST_ICONS = { success: I.check, error: I.warn, info: I.sparkle };

export function clearToast() {
  for (const cur of [currentToast, actionToast]) {
    if (!cur) continue;
    clearTimeout(cur.timer);
    cur.el.remove();
  }
  currentToast = actionToast = null;
}

/** @param {{ text: string, run: () => any }} [action] a button in the message. It works once. */
export function toast(msg, type = 'info', ms = 2400, action) {
  if (!toastBox) {
    toastBox = h('div', { class: 'nb-toast-container', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastBox);
  } else if (!toastBox.isConnected) document.body.append(toastBox);
  // A new message replaces the old one. The same message again only restarts its time.
  if (action) clearToast();
  if (currentToast) {
    clearTimeout(currentToast.timer);
    if (currentToast.msg === msg && currentToast.type === type) {
      currentToast.timer = setTimeout(() => dismiss(currentToast), ms);
      return;
    }
  }
  // Only the old plain message goes. Moving the one with the button would drop the keyboard focus on it.
  for (const el of [...toastBox.children]) if (el !== actionToast?.el) el.remove();
  const t = h('div', { class: 'nb-toast nb-toast-' + type }, h('span', { class: 'nb-toast-icon', html: TOAST_ICONS[type] || TOAST_ICONS.info }), msg);
  const cur = { el: t, msg, type, timer: null };
  if (action) t.append(h('button', { type: 'button', class: 'nb-toast-action', text: action.text, onclick: () => {
    if (actionToast !== cur) return;
    clearToast();
    action.run();
  } }));
  toastBox.append(t);
  if (action) actionToast = cur; else currentToast = cur;
  cur.timer = setTimeout(() => dismiss(cur), ms);
}

function dismiss(cur) {
  cur.el.classList.add('nb-toast-exit');
  cur.el.addEventListener('animationend', () => cur.el.remove());
  // No animation (reduced motion, tests): remove after the exit time anyway.
  setTimeout(() => cur.el.remove(), 400);
  if (currentToast === cur) currentToast = null;
  if (actionToast === cur) actionToast = null;
}

/* ---------- clipboard ---------- */
// How long a copied value stays on the clipboard, and who else clears it.
// `seconds` reads the user's setting live. The extension adds `remote`, because
// its popup closes when the user switches to the site to paste, taking this timer with it.
// `native` (the Android app) copies and clears by itself, so the page does neither.
let clipboardPolicy = { seconds: () => 30, remote: null, cancel: null, native: null };
let clipboardTimer = null;
let clearOnReturn = null; // a clear that waits until the user is back on this page

export function setClipboardPolicy(policy) {
  clipboardPolicy = { ...clipboardPolicy, ...policy };
}

function stopPageClear() {
  clearTimeout(clipboardTimer);
  clipboardTimer = null;
  if (clearOnReturn) window.removeEventListener('focus', clearOnReturn);
  clearOnReturn = null;
}

// A copy that must stay replaces the older one, so the older clear must not wipe it.
function cancelClipboardClear() {
  stopPageClear();
  try { clipboardPolicy.cancel?.(); } catch { /* nothing to cancel */ }
}

function scheduleClipboardClear(text) {
  stopPageClear();
  const secs = clipboardPolicy.seconds();
  try { clipboardPolicy.remote?.(text, secs); } catch { /* the page timer below still runs */ }
  const wipe = async () => {
    stopPageClear();
    try {
      // Leave it alone if the user copied something else since.
      if ((await navigator.clipboard.readText()) !== text) return;
    } catch { /* reading may be refused. Clear anyway. */ }
    try { await navigator.clipboard.writeText(''); } catch { /* nothing more to do */ }
  };
  clipboardTimer = setTimeout(() => {
    // Browsers refuse the clipboard to a page without focus, and the user is often in another tab, pasting.
    if (typeof window === 'undefined' || document.hasFocus?.() !== false) return wipe();
    clearOnReturn = wipe;
    window.addEventListener('focus', wipe);
  }, secs * 1000);
}

/**
 * Copy text, then clear it after the set time.
 * `clearAfter: false` is for the recovery words: they are a backup, and a
 * timed clear can wipe the only copy before the user pastes it.
 * @returns {Promise<boolean>} was it copied?
 */
export async function copyValue(text, label = 'Copied', { clearAfter = true } = {}) {
  try {
    if (clipboardPolicy.native) await clipboardPolicy.native(text, clearAfter ? clipboardPolicy.seconds() : 0);
    else await navigator.clipboard.writeText(text);
    buzz(12);
    toast(label, 'success');
    if (clipboardPolicy.native) return true;
    if (clearAfter) scheduleClipboardClear(text);
    else cancelClipboardClear();
    return true;
  } catch {
    toast('Copy failed', 'error');
    return false;
  }
}

/* ---------- modal / confirm ---------- */
let activeClose = null; // closes the dialog that is open right now, if any

/** Close the open dialog. Does nothing when none is open. */
export function closeModal() { activeClose?.(); }

/** Is a dialog open right now? */
export const isModalOpen = () => activeClose !== null;

/**
 * Show one dialog. Opening a new one closes the old one first.
 * @param {Array} children
 * @param {{ onClose?: () => void, label?: string, canClose?: () => boolean }} [opts] onClose runs once however it closes:
 *   close(), Escape, a click outside, or another dialog taking its place.
 */
export function openModal(children, { onClose, label, canClose } = {}) {
  closeModal();
  clearToast();
  const opener = document.activeElement; // gets focus back when the dialog closes
  const ov = h('div', { class: 'nb-overlay' });
  const box = h('div', { class: 'nb-modal', role: 'dialog', 'aria-modal': 'true' },
    ...children);
  // Name the dialog: by its heading, or by the label the caller gave (a confirm has no heading).
  const heading = children.flat(Infinity).find((c) => /^h[1-3]$/.test(String(c?.tagName || c?.tag || '').toLowerCase()));
  if (heading) { heading.id ||= 'nb-dlg-' + Math.random().toString(36).slice(2, 8); box.setAttribute('aria-labelledby', heading.id); }
  else if (label) box.setAttribute('aria-label', label);
  const controls = () => [...box.querySelectorAll('button, input, textarea, select, a[href]')].filter((c) => !c.disabled);
  const onKey = (e) => {
    if (e.defaultPrevented) return;
    if (e.key === 'Escape') return done();
    if (e.key !== 'Tab') return;
    // Keep Tab inside the dialog.
    const list = controls();
    if (!list.length) return e.preventDefault();
    const at = list.indexOf(document.activeElement);
    const wrapTo = e.shiftKey ? (at <= 0 ? list[list.length - 1] : null) : (at === list.length - 1 ? list[0] : null);
    if (wrapTo || at === -1) { e.preventDefault(); (wrapTo || list[0]).focus(); }
  };
  let closed = false;
  function done() {
    if (closed || (canClose && !canClose())) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    ov.remove();
    if (activeClose === done) activeClose = null;
    if (opener?.isConnected) /** @type {HTMLElement} */ (opener).focus?.();
    onClose?.();
  }
  activeClose = done;
  document.addEventListener('keydown', onKey);
  ov.addEventListener('click', (e) => { if (e.target === ov) done(); });
  ov.append(box);
  document.body.append(ov);
  const list = controls();
  (list.find((c) => c.hasAttribute?.('data-autofocus')) || list[0])?.focus();
  return { close: done, el: box };
}

/** Resolves true on Confirm. Any other way of closing it resolves false. */
export function confirmModal(message, { danger = false, confirmLabel = 'Confirm' } = {}) {
  return new Promise((resolve) => {
    const m = openModal([
      h('div', { style: { lineHeight: '1.55', marginBottom: '16px' }, text: message }),
      h('div', { class: 'nb-row', style: { gap: '10px' } },
        h('button', { class: 'nb-btn nb-btn-ghost nb-spacer', text: 'Cancel', ...(danger ? { 'data-autofocus': true } : {}), onclick: () => m.close() }),
        h('button', { class: 'nb-btn ' + (danger ? 'nb-btn-danger' : 'nb-btn-primary') + ' nb-spacer', text: confirmLabel,
          onclick: () => { resolve(true); m.close(); } })),
    ], { onClose: () => resolve(false), label: message });
  });
}

/* ---------- segmented PIN ---------- */
/** @param {{ autoFocus?: boolean, onSubmit?: () => void, onChange?: (n: number) => void, autoSubmit?: boolean }} [opts] */
export function pinInput({ autoFocus = true, onSubmit, onChange, autoSubmit = true } = {}) {
  const opts = { onSubmit };
  const cells = [0, 1, 2, 3].map((i) =>
    h('input', {
      class: 'nb-pin-cell', type: 'password', inputmode: 'numeric',
      pattern: '[0-9]*', maxlength: 1,
      autocomplete: i === 0 ? 'one-time-code' : 'off',
      'aria-label': 'PIN digit ' + (i + 1),
    }));
  const wrap = h('div', { class: 'nb-pin-group', role: 'group', 'aria-label': 'Master PIN' }, ...cells);
  const focusAt = (i) => { const c = cells[Math.max(0, Math.min(3, i))]; c?.focus?.(); c?.select?.(); };
  const complete = () => { if (cells.every((c) => c.value)) opts.onSubmit?.(); };
  const report = () => onChange?.(cells.filter((c) => c.value).length);

  // Clicking in the gap between boxes focuses the first empty box (or the last one if full).
  wrap.addEventListener('click', (e) => {
    if (e.target !== wrap) return;
    const empty = cells.findIndex((c) => !c.value);
    focusAt(empty === -1 ? 3 : empty);
  });

  cells.forEach((cell, i) => {
    cell.addEventListener('click', () => cell.select?.());
    cell.addEventListener('focus', () => cell.select?.());
    cell.addEventListener('input', () => {
      cell.value = cell.value.replace(/[^0-9]/g, '').slice(-1);
      cell.classList.toggle('filled', !!cell.value);
      report();
      if (cell.value && i < 3) return focusAt(i + 1);
      if (autoSubmit) complete();
    });
    cell.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !cell.value && i > 0) { e.preventDefault(); focusAt(i - 1); }
      if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); focusAt(i - 1); }
      if (e.key === 'ArrowRight' && i < 3) { e.preventDefault(); focusAt(i + 1); }
      if (e.key === 'Enter') { e.preventDefault(); complete(); }
    });
    cell.addEventListener('paste', (e) => {
      const text = (e.clipboardData?.getData('text') || '').replace(/[^0-9]/g, '').slice(0, 4);
      if (!text) return;
      e.preventDefault();
      text.split('').forEach((ch, j) => {
        if (cells[j]) { cells[j].value = ch; cells[j].classList.add('filled'); }
      });
      focusAt(text.length);
      report();
      if (autoSubmit) complete();
    });
  });

  // The boxes are not on the page yet. On a slow phone the user may type before the next frame: leave the cursor then.
  const focusSoon = () => requestAnimationFrame(() => { if (!cells.some((c) => c === document.activeElement)) cells[0].focus(); });
  if (autoFocus) focusSoon();
  return {
    el: wrap, cells, focusSoon,
    get value() { return cells.map((c) => c.value).join(''); },
    setOnSubmit(fn) { opts.onSubmit = fn; },
    reset() { cells.forEach((c) => { c.value = ''; c.classList.remove('filled'); }); focusAt(0); report(); },
    shake() { wrap.classList.remove('nb-shake'); void wrap.offsetWidth; wrap.classList.add('nb-shake'); setTimeout(() => wrap.classList.remove('nb-shake'), 450); },
    pulseSuccess() { cells.forEach((c, i) => setTimeout(() => { c.classList.add('pulse'); setTimeout(() => c.classList.remove('pulse'), 340); }, i * 70)); },
  };
}

/* ---------- Keyhole orb — the app's living identity ---------- */
let orbSeq = 0;
export function keyholeOrb({ size = 96 } = {}) {
  const id = 'orbg' + (++orbSeq);
  const R = 44;
  const CIRC = 2 * Math.PI * R;
  const el = h('div', { class: 'orb', 'data-state': 'idle', style: { width: size + 'px', height: size + 'px' } });
  // SVG must come from markup: createElement lands in the HTML namespace and never renders.
  el.innerHTML = '<svg viewBox="0 0 100 100" aria-hidden="true">'
    + '<defs>'
    + `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">`
    + '<stop offset="0%" stop-color="#9a8af7"/><stop offset="55%" stop-color="#7b68ee"/><stop offset="100%" stop-color="#5a48c8"/>'
    + '</linearGradient>'
    + `<radialGradient id="${id}c" cx="0.42" cy="0.28" r="0.85">`
    + '<stop offset="0%" stop-color="#ffffff"/><stop offset="45%" stop-color="#ece8ff"/><stop offset="100%" stop-color="#c9c0fb"/>'
    + '</radialGradient></defs>'
    + '<circle class="orb-dial" cx="50" cy="50" r="47.7" pathLength="300"/>'
    + `<circle class="orb-track" cx="50" cy="50" r="${R}"/>`
    + `<circle class="orb-ring" cx="50" cy="50" r="${R}" stroke="url(#${id})"`
    + ` style="stroke-dasharray:${CIRC}px;stroke-dashoffset:${CIRC}px"/>`
    + `<circle class="orb-core" cx="50" cy="50" r="33.5" fill="url(#${id}c)"/>`
    + '<ellipse class="orb-shine" cx="42" cy="28.5" rx="14" ry="5.5" transform="rotate(-24 42 28.5)"/>'
    + '<path class="orb-key" d="M50 34a8.6 8.6 0 0 1 3.3 16.5L56.6 66H43.4l3.3-15.5A8.6 8.6 0 0 1 50 34z"/>'
    + '</svg>';
  const ring = el.querySelector('.orb-ring');

  const turn = (steps) => el.style.setProperty('--turn', `${steps * 30}deg`); // the dial moves one notch per digit
  return {
    el,
    state(name) { el.dataset.state = name; if (name === 'idle' || name === 'open') ring.style.strokeDashoffset = name === 'open' ? '0px' : CIRC + 'px'; },
    fill(filled, total = 4) {
      el.dataset.state = 'fill';
      turn(filled);
      ring.style.strokeDashoffset = (CIRC * (1 - Math.min(1, filled / total))) + 'px';
    },
    success() { el.dataset.state = 'unlocking'; setTimeout(() => { el.dataset.state = 'open'; }, 620); },
    fail() {
      el.classList.remove('orb-fail'); void el.offsetWidth;
      el.classList.add('orb-fail');
      setTimeout(() => el.classList.remove('orb-fail'), 480);
    },
    breathe() { el.dataset.state = 'idle'; ring.style.strokeDashoffset = CIRC + 'px'; },
  };
}

/* ---------- custom dropdown ---------- */
export function dropdown({ options, value, onchange, placeholder = 'Select…' }) {
  let open = false;
  const displayLabel = h('span', { style: { flex: '1' }, text: label() });
  const chevron = h('span', { html: '<svg viewBox="0 0 24 24" fill="none"><path d="m6 9 6 6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' });
  const display = h('button', {
    type: 'button', class: 'nb-select-display', 'aria-haspopup': 'listbox', 'aria-expanded': 'false',
  }, displayLabel, chevron);
  const menu = h('div', { class: 'nb-menu', role: 'listbox', hidden: true });

  function label() {
    const hit = options.find((o) => o.value === value);
    return hit ? hit.label : placeholder;
  }
  function renderMenu() {
    menu.replaceChildren(...options.map((o) =>
      h('button', {
        type: 'button', class: 'nb-option', role: 'option',
        'aria-selected': String(o.value === value),
        onclick: () => { set(o.value); toggle(false); display.focus?.(); },
      },
        h('span', { class: 'nb-option-check', html: '<svg viewBox="0 0 24 24" fill="none"><path d="m5 13 4 4L19 7" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>' }),
        o.label)
      ));
  }
  function set(v, { silent = false } = {}) { value = v; displayLabel.textContent = label(); renderMenu(); if (!silent) onchange?.(v); }
  function moveFocus(step) {
    const items = [...menu.querySelectorAll('[role="option"]')];
    if (!items.length) return;
    const active = document.activeElement;
    const idx = items.indexOf(active);
    const next = idx < 0 ? (step > 0 ? 0 : items.length - 1) : (idx + step + items.length) % items.length;
    items[next].focus?.();
  }
  // Listen on the document only while the menu is open. A listener that is added
  // once and never removed keeps this whole screen (and any password field on it) alive.
  function onDocClick(e) {
    if (!wrap.isConnected || !wrap.contains(e.target)) toggle(false);
  }
  function onDocKey(e) {
    if (!wrap.isConnected) { toggle(false); return; }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      toggle(false);
      display.focus?.();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      moveFocus(e.key === 'ArrowDown' ? 1 : -1);
    }
  }
  function toggle(force) {
    open = force ?? !open;
    display.setAttribute('aria-expanded', String(open));
    if (open) {
      renderMenu(); menu.hidden = false; wrap.classList.add('open');
      document.addEventListener('click', onDocClick);
      document.addEventListener('keydown', onDocKey, true);
    } else {
      menu.hidden = true; wrap.classList.remove('open');
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onDocKey, true);
    }
  }
  display.addEventListener('click', () => toggle());
  display.addEventListener('keydown', (e) => {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !open) {
      e.preventDefault();
      toggle(true);
      moveFocus(e.key === 'ArrowDown' ? 1 : -1);
    }
  });
  const wrap = h('div', { class: 'nb-select' }, display, menu);
  renderMenu();
  return { el: wrap, get value() { return value; }, set };
}

/* ---------- switch row ---------- */
export function switchRow(labelText, checked, onchange, hint = '', icon = null) {
  const input = h('input', { type: 'checkbox', 'aria-label': labelText });
  input.checked = !!checked;
  input.addEventListener('change', () => { buzz(8); onchange(input.checked); });
  const row = h('div', { class: 'nb-row ok-switch-row', style: { padding: '13px 0', borderBottom: '1px solid var(--hairline)' } },
    icon ? h('span', { class: 'ok-row-icon', html: icon }) : null,
    h('div', { class: 'nb-spacer nb-col', style: { gap: '2px' } }, h('span', { text: labelText }),
      hint ? h('span', { class: 'nb-muted', style: { fontSize: 'var(--nb-fs-xs, 12px)' }, text: hint }) : null),
    h('label', { class: 'nb-switch' }, input, h('span', { class: 'nb-switch-track' })));
  row.input = input; // lets a caller turn the switch back on
  return row;
}

/* ---------- segmented control ---------- */
export function segmented(options, value, onchange) {
  const buttons = options.map((o) =>
    h('button', {
      type: 'button', class: 'nb-seg-btn', text: o.label,
      'aria-selected': String(o.value === value),
      onclick: () => { buzz(6); set(o.value); },
    }));
  const slideTo = (v) => wrap.style.setProperty('--i', String(Math.max(0, options.findIndex((o) => o.value === v))));
  const wrap = h('div', { class: 'nb-seg', role: 'tablist', style: { '--n': String(options.length) } }, ...buttons);
  slideTo(value);
  function set(v, { silent = false } = {}) {
    value = v;
    slideTo(v);
    buttons.forEach((b, i) => b.setAttribute('aria-selected', String(options[i].value === v)));
    if (!silent) onchange?.(v);
  }
  return { el: wrap, get value() { return value; }, set };
}

/* ---------- strength meter ---------- */
export function strengthMeter() {
  const el = h('div', { class: 'nb-strength', 'data-level': '0' },
    h('span'), h('span'), h('span'), h('span'));
  return { el, update: (pw) => el.setAttribute('data-level', pw ? String(analyzeLevel(pw)) : '0') };
}
import { analyzePassword } from '../core/password-generator.js';
function analyzeLevel(pw) {
  try { return analyzePassword(pw).level; } catch { return 0; }
}
