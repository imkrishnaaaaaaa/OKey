/**
 * OKey 2.0 — unlocked screens: vault list, detail, add/edit, generator, settings.
 */

import { Vault } from '../../core/vault.js';
import { APP, STORAGE_KEYS, ENTRY_TYPES, DEFAULT_SETTINGS } from '../../core/constants.js';
import { matchDomain, normalizeDomain, getDisplayDomain, loginUrl, suggestSiteName } from '../../core/domain-matcher.js';
import { generatePassword, generatePassphrase, passphraseEntropyBits, strengthFromEntropy } from '../../core/password-generator.js';
import { latestOnly } from '../../ui/latest.js';
import { recoveryReveal } from '../../ui/recovery-ui.js';
import { recoveryCheckDue } from '../../core/recovery-check.js';
import { generateTOTP, isValidTotpSecret, totpOptions, pickTotpParams, parseTotpInput, DEFAULT_TOTP_PARAMS } from '../../core/totp.js';
import { formatTimeAgo } from '../../core/util.js';
import { faviconKey, isSafeFaviconDataUrl, readFaviconCache, clearFaviconCache } from '../../core/favicons.js';
import { analyzeVaultHealth } from '../../core/vault-health.js';
import { isBiometricSupported, hasBiometricUnlock, enableBiometricUnlock, disableBiometricUnlock } from '../../core/biometric.js';
import { isQrScanSupported, otpFromQrText, readOtpQr, scanOtpQr } from '../../core/qr-scan.js';
import { t } from '../../core/i18n.js';
import * as IE from '../../core/import-export.js';
import { saveFile } from '../../ui/save-file.js';
import { nativePlugin } from '../../core/native.js';
import { firebaseReady, googleSignInReady, signInGoogle, signInEmail, signUpEmail, signOutUser } from '../../lib/firebase.js';
import { isExtensionContext } from '../../lib/google-auth.js';
import { h, clear, toast, buzz, openModal, confirmModal, copyValue, pinInput,
         dropdown, switchRow, segmented, strengthMeter, avatarImage, timeAgo } from '../../ui/kit.js';
import { I } from '../../ui/icons.js';
import { setView, guardLeaving, saveSettings, saveLocalSettings, trySync, scheduleSync,
         syncLabel, eraseLocalVault, rerender, ctx, shell, isWebApp, lockOtherWindows } from '../../ui/app-core.js';
import { cacheDek } from '../../ui/session-neutral.js';
import { checkPin, showPinError } from '../../ui/pin-gate.js';

const local = () => ctx.store;
let totpTimer = null;
let recoveryReminderDismissed = false; // "Not now" lasts until the next lock
let currentTab = 'all';
let selected = new Set();
let selectMode = false;
let faviconCache = {};

/** Called when the vault locks: forget the list screen's selection and stop the code ticker. */
export function resetVaultViewState() {
  recoveryReminderDismissed = false;
  clearInterval(totpTimer);
  totpTimer = null;
  selected = new Set();
  selectMode = false;
  faviconCache = {};
  repaintList = null; // its closures hold the decrypted logins
}

function settings() { return ctx.settings; }
function entries() { return ctx.vault.getEntries(); }
function getEntry(id) { return ctx.vault.getEntry(id); }

/* ---------- shared atoms ---------- */
function avatar(entry, hue) {
  const letter = initialLetter(entry);
  const key = settings().faviconsEnabled && entry.domain ? faviconKey(entry.domain) : '';
  const src = key && isSafeFaviconDataUrl(faviconCache[key]) ? faviconCache[key] : '';
  const box = h('div', { class: 'nb-avatar', style: { '--av-hue': String(hue) } }, h('span', { text: letter }));
  if (!src) return box;
  const img = h('img', { src, alt: '', referrerpolicy: 'no-referrer' });
  img.addEventListener('error', () => box.replaceChildren(h('span', { text: letter })));
  box.replaceChildren(img);
  return box;
}
function initialLetter(e) {
  const s2 = e.nickname || e.siteName || (e.domain || '').replace(/^www\./, '') || '?';
  return s2[0].toUpperCase();
}
function hueFor(str) {
  let acc = 0;
  for (const ch of String(str || '?')) acc = (acc * 31 + ch.charCodeAt(0)) % 360;
  return acc;
}
function subText(e) {
  const title = e.nickname || e.siteName || '';
  if (e.domain) {
    const d = getDisplayDomain(e.domain);
    if (!title || title.toLowerCase() !== d.toLowerCase()) return d;
  }
  if (e.entryType === ENTRY_TYPES.TOTP && !e.domain) return 'Authenticator';
  if (e.entryType === ENTRY_TYPES.NOTE) return t('type.note');
  if (e.entryType === ENTRY_TYPES.CARD) return e.card?.number ? `Card ending ${e.card.number.replace(/\D/g, '').slice(-4)}` : t('type.card');
  if (e.entryType === ENTRY_TYPES.IDENTITY) return e.identity?.email || e.identity?.fullName || t('type.identity');
  return e.username || ''; // the title is the address already
}

/* ---------- TOTP ticker ---------- */
/** 6 digits show as "123 456", 8 as "1234 5678". */
function spaceCode(code) {
  const half = Math.ceil(code.length / 2);
  return `${code.slice(0, half)} ${code.slice(half)}`;
}

function startTicker() {
  clearInterval(totpTimer);
  async function tick() {
    const nodes = /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-totp-id]'));
    if (!nodes.length) { clearInterval(totpTimer); totpTimer = null; return; }
    for (const node of nodes) {
      // Look the entry up each tick instead of keeping a copy of its secret here.
      // Once the vault locks there is nothing left to find.
      const e = getEntry(node.dataset.totpId);
      const codeEl = /** @type {HTMLElement|null} */ (node.querySelector('.nb-totp-code-live'));
      const prog = /** @type {SVGElement|null} */ (node.querySelector('.prog'));
      if (!e?.totpSecret || !codeEl) continue;
      try {
        const { code, remaining, period } = await generateTOTP(e.totpSecret, totpOptions(e));
        if (codeEl.textContent !== spaceCode(code)) {
          codeEl.classList.remove('nb-roll'); void codeEl.offsetWidth;
          codeEl.textContent = spaceCode(code);
          codeEl.classList.add('nb-roll');
        }
        if (prog) {
          prog.style.strokeDashoffset = String(2 * Math.PI * 9 * (1 - remaining / period));
          const urgent = remaining < 6;
          prog.setAttribute('stroke', urgent ? 'var(--nb-danger)' : 'var(--nb-cyan)');
          codeEl.style.color = urgent ? 'var(--nb-danger)' : 'var(--nb-cyan)';
        }
      } catch { codeEl.textContent = 'ERR'; }
    }
  }
  tick();
  totpTimer = setInterval(tick, 1000);
}

/* ============================ VAULT LIST ============================ */
// Set by the list screen. A background sync calls it to refresh the cards without
// rebuilding the screen, so the search box and the open tab keep what the user did.
let repaintList = null;
export function refreshVaultList() { repaintList?.(); }

/** The calm right pane of the two-pane layout when nothing is open. */
export function renderEmptyPane(c, root) {
  root.append(h('div', { class: 'ok-empty-pane' },
    h('div', { class: 'ok-empty-art', html: I.shield }),
    h('h3', { text: 'Select a login' }),
    h('p', { text: 'Choose one on the left to see it here, or add a new one with the + button.' })));
}

export function renderVaultList(c, root) {
  const unreadable = ctx.vault.takeUndecryptableNotice();
  if (unreadable) toast(`${unreadable} saved item${unreadable > 1 ? 's' : ''} could not be opened. Nothing was deleted.`, 'error');
  const { header, footer } = shell({
    actions: [
      h('button', { class: 'nb-icon-btn ok-add-btn', 'aria-label': 'Add login', html: I.plus,
        onclick: () => setView('edit') }),
      h('button', { class: 'nb-icon-btn', 'aria-label': 'Password generator', html: I.sparkle,
        onclick: () => setView('generator') }),
      h('button', { class: 'nb-icon-btn', 'aria-label': 'Settings', html: I.gear,
        onclick: () => setView('settings') }),
    ],
  });
  const search = h('input', {
    class: 'nb-input', type: 'search',
    placeholder: 'Search vault…', 'aria-label': 'Search vault',
  });
  const searchWrap = h('div', { class: 'ok-search' },
    h('span', { html: I.search }), search);
  const reminderSlot = h('div', {});
  const chipsRow = h('div', { class: 'ok-chips', role: 'tablist' });
  const listEl = h('div', { class: 'nb-stagger' });

  function paintChips() {
    const all = entries();
    const folders = [...new Set(all.map((e) => e.folder).filter(Boolean))].sort();
    const hasType = (type) => all.some((e) => e.entryType === type);
    const defs = [
      { v: 'all', l: 'All' }, { v: 'password', l: 'Logins' },
      { v: 'totp', l: 'Auth' }, { v: 'favorites', l: '★ Favorites' },
      ...(hasType(ENTRY_TYPES.NOTE) ? [{ v: ENTRY_TYPES.NOTE, l: 'Notes' }] : []),
      ...(hasType(ENTRY_TYPES.CARD) ? [{ v: ENTRY_TYPES.CARD, l: 'Cards' }] : []),
      ...(hasType(ENTRY_TYPES.IDENTITY) ? [{ v: ENTRY_TYPES.IDENTITY, l: 'Identities' }] : []),
      ...folders.map((f) => ({ v: `folder:${f}`, l: f })), // a folder may be called "all" or "card"
    ];
    if (!defs.some((d) => d.v === currentTab)) currentTab = 'all'; // its folder or last item is gone
    clear(chipsRow);
    for (const d of defs) {
      chipsRow.append(h('button', {
        class: 'nb-chip', role: 'tab', text: d.l,
        'aria-selected': String(currentTab === d.v),
        onclick: () => { currentTab = d.v; paintChips(); paintList(search.value); },
      }));
    }
  }

  const paintList = latestOnly(async (isCurrent, q) => {
    let items = entries();
    if (currentTab === 'favorites') items = items.filter((e) => e.isFavorite);
    else if (currentTab === 'totp') items = items.filter((e) => e.entryType === 'totp' || (e.totpSecret || '').trim());
    else if (currentTab === 'password') items = items.filter((e) => e.entryType === ENTRY_TYPES.PASSWORD);
    else if (currentTab === ENTRY_TYPES.NOTE || currentTab === ENTRY_TYPES.CARD || currentTab === ENTRY_TYPES.IDENTITY) {
      items = items.filter((e) => e.entryType === currentTab);
    }
    else if (currentTab !== 'all') items = items.filter((e) => `folder:${e.folder}` === currentTab);

    if (q) {
      const qs = q.trim().toLowerCase();
      items = items.filter((e) =>
        [e.domain, e.siteName, e.nickname, e.username, ...(e.tags || [])].filter(Boolean).join(' ').toLowerCase().includes(qs));
    }

    /* current-site matches pinned on top */
    const [siteMatches, nextIcons] = await Promise.all([
      chromeQueryMatches(items),
      settings().faviconsEnabled ? readFaviconCache(local()).catch(() => ({})) : Promise.resolve({}),
    ]);
    if (!isCurrent()) return; // a newer search is already painting
    faviconCache = nextIcons;
    clear(listEl);
    if (siteMatches.list.length) {
      listEl.append(h('div', { class: 'ok-group-title', text: 'For ' + siteMatches.siteLabel }));
      for (const e of siteMatches.list) listEl.append(entryCard(e, listEl, q));
      listEl.append(h('div', { class: 'ok-group-title', text: 'All items' }));
    }

    if (!items.length) {
      listEl.append(emptyState(q));
      return;
    }
    if (selectMode) listEl.append(selectBar());
    for (const e of items) listEl.append(entryCard(e, listEl, q));
    startTicker();
  });

  search.addEventListener('input', () => paintList(search.value));
  // Arrow keys move through the list. Enter opens the focused row (rows are buttons).
  const rows = () => [...listEl.querySelectorAll('.ok-entry-open')];
  search.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown') { ev.preventDefault(); rows()[0]?.focus(); }
  });
  listEl.addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
    const all = rows();
    const at = all.indexOf(document.activeElement?.closest('.ok-entry')?.querySelector('.ok-entry-open')); // also from a copy button in the row
    if (at === 0 && ev.key === 'ArrowUp') { ev.preventDefault(); search.focus(); return; }
    const next = all[ev.key === 'ArrowDown' ? Math.min(at + 1, all.length - 1) : Math.max(at - 1, 0)];
    if (next) { ev.preventDefault(); next.focus(); }
  });
  root.append(header, h('main', { class: 'ok-body' }, reminderSlot, searchWrap, chipsRow, listEl), footer);
  paintChips();
  paintList('');
  // The rows arrive once. Without this, every search letter and every sync would play it again.
  setTimeout(() => listEl.classList.remove('nb-stagger'), 600);
  showRecoveryReminder(reminderSlot).catch(() => {});
  repaintList = () => { paintChips(); paintList(search.value); };
}

async function chromeQueryMatches(allItems) {
  const none = { siteLabel: '', list: [] };
  try {
    const site = await chrome.runtime.sendMessage({ type: 'GET_CURRENT_SITE' });
    if (!site?.url || currentTab !== 'all' || !allItems.length) return none;
    const ranked = matchDomain(site.url, allItems).slice(0, 3);
    return { siteLabel: getDisplayDomain(site.url), list: ranked.map((m) => getEntry(m.id)).filter(Boolean) };
  } catch { return none; }
}

function rowCopy(icon, title, value, said) {
  const btn = iconBtn(icon, title, async (ev) => { ev.stopPropagation(); if (await copyValue(value, said)) showDone(btn, icon); });
  return btn;
}

function entryCard(e, listEl, q, confidence) {
  const actions = h('div', { class: 'ok-entry-actions' });
  if (e.username) actions.append(rowCopy(I.user, 'Copy username', e.username, 'Username copied'));
  if (e.password) actions.append(rowCopy(I.key, 'Copy password', e.password, 'Password copied'));

  let totpMini = null;
  if (e.totpSecret && isValidTotpSecret(e.totpSecret)) {
    totpMini = h('button', {
      type: 'button', class: 'ok-totp-mini nb-btn-ghost',
      style: { border: 'none', background: 'none', padding: '0', cursor: 'pointer', borderRadius: '8px' },
      title: 'Click to copy code',
      onclick: async (ev) => {
        ev.stopPropagation();
        const { code } = await generateTOTP(e.totpSecret, totpOptions(e));
        copyValue(code, 'Code copied');
      },
    },
      ringSvg(),
      h('span', { class: 'ok-totp-code-sm nb-totp-code-live', text: '••••••' }),
    );
    totpMini.setAttribute('data-totp-id', e.id);
  }

  // The row is a plain div. The title and domain are one real button that opens the login, and the
  // copy buttons, the code and the checkbox are siblings next to it (a button cannot hold buttons).
  const openRow = () => {
    if (selectMode) { toggleSelect(e.id); refreshVaultList(); }
    else setView('detail', e.id);
  };
  // The icon opens the site and copies the password. Anything else on the row opens the login.
  // A login with no usable website keeps a plain icon, so a click there opens the login too.
  const launchUrl = selectMode || e.entryType === ENTRY_TYPES.TOTP ? null : loginUrl(e.domain);
  const art = selectMode ? null : avatar(e, hueFor(e.siteName || e.domain));
  const launchLabel = launchUrl ? `Open ${new URL(launchUrl).hostname} and copy password` : '';
  const icon = launchUrl
    ? h('button', { type: 'button', class: 'ok-entry-launch', 'aria-label': launchLabel, title: launchLabel,
        onclick: (ev) => { ev.stopPropagation(); launchSite(e, launchUrl); } }, art)
    : art;
  const title = e.nickname || e.siteName || getDisplayDomain(e.domain) || 'Untitled';
  const openBtn = h('button', { type: 'button', class: 'ok-entry-open', 'aria-label': `${title}, ${subText(e)}` },
    h('div', { class: 'ok-entry-main' },
      h('div', { class: 'ok-entry-title', text: title }),
      h('div', { class: 'nb-row', style: { gap: '8px' } },
        h('span', { class: 'ok-entry-sub', text: subText(e) }))));
  const card = h('div', {
    class: 'ok-entry glass hoverable card' + (e.id === ctx.selectedId ? ' selected' : ''),
    onclick: openRow,
  },
    selectMode
      ? h('input', { type: 'checkbox', class: 'nb-checkbox', 'aria-label': `Select ${title}`, checked: selected.has(e.id),
          onclick: (ev) => { ev.stopPropagation(); toggleSelect(e.id); refreshVaultList(); } })
      : null,
    icon,
    openBtn,
    totpMini,
    confidence ? h('span', { class: 'ok-confidence', text: confidence >= 95 ? 'EXACT' : 'MATCH' }) : null,
    actions,
  );

  // Long press (touch) or right click starts selecting. A right click fires contextmenu, which
  // already selects the row, so it must also cancel the press timer or the timer would toggle it off.
  let pressTimer = null;
  card.addEventListener('contextmenu', (ev) => { ev.preventDefault(); clearTimeout(pressTimer); pressTimer = null; enterSelect(e); });
  card.addEventListener('pointerdown', () => { clearTimeout(pressTimer); pressTimer = setTimeout(() => { pressTimer = null; enterSelect(e); }, 550); }, { passive: true });
  for (const evName of ['pointerup', 'pointercancel', 'pointerleave'])
    card.addEventListener(evName, () => { clearTimeout(pressTimer); pressTimer = null; }, { passive: true });

  return card;
}

/**
 * Copy the password first and wait for it, then open the site. Opening first would move focus to the
 * new tab, and a page without focus cannot write to the clipboard. The popup opens a real tab (the
 * worker keeps the clipboard clear timer after the popup closes). The PWA opens one with no link back.
 */
async function launchSite(e, url) {
  if (e.password) await copyValue(e.password, `Password copied. Username: ${e.username || '(none)'}`);
  if (globalThis.chrome?.tabs?.create) chrome.tabs.create({ url, active: true });
  else window.open(url, '_blank', 'noopener,noreferrer');
}

function enterSelect(e) {
  if (!selectMode) {
    selectMode = true; selected.clear(); selected.add(e.id);
    buzz(20);
  } else {
    toggleSelect(e.id);
  }
  refreshVaultList();
}
function toggleSelect(id) {
  selected.has(id) ? selected.delete(id) : selected.add(id);
}

/** For buttons that save: when the save fails, say so. Without this the user believes it worked. */
const orSayWhy = (work) => async () => { try { await work(); } catch (e) { toast(e?.message || 'Could not save. Try again.', 'error'); } };

/** "Deleted", with a button that takes it back for 8 seconds. Locking OKey ends that. */
function deletedToast(old) {
  toast(old.length > 1 ? `${old.length} items deleted` : 'Deleted', 'success', 8000, { text: 'Undo', run: orSayWhy(async () => {
    await ctx.vault.undoDelete(old);
    toast(old.length > 1 ? `${old.length} items are back` : 'It is back', 'success');
    scheduleSync(); refreshVaultList();
  }) });
}

function selectBar() {
  const del = h('button', { class: 'nb-btn nb-btn-danger nb-btn-sm', text: 'Delete (' + selected.size + ')', disabled: !selected.size,
    onclick: orSayWhy(async () => {
      const okD = await confirmModal('Delete ' + selected.size + ' item' + (selected.size === 1 ? '' : 's') + '? You can undo it for 8 seconds.', { danger: true, confirmLabel: 'Delete' });
      if (!okD) return;
      buzz(30);
      const old = [...selected].map((id2) => getEntry(id2)).filter(Boolean);
      await ctx.vault.deleteEntries([...selected]);
      selectMode = false; selected.clear();
      scheduleSync(); refreshVaultList(); deletedToast(old);
    }) });
  const exp = h('button', { class: 'nb-btn nb-btn-glass nb-btn-sm', text: 'Export (' + selected.size + ')', disabled: !selected.size,
    onclick: async () => {
      const sel = [...selected].map((id2) => getEntry(id2)).filter(Boolean);
      if (!await confirmModal('This CSV file is not encrypted. Anyone who opens it can read these passwords. Delete it as soon as you are done.', { confirmLabel: 'Export' })) return;
      downloadFile('okey-selected-export.csv', IE.exportCsv(sel), () => {
        selectMode = false; selected.clear(); exportToast('Exported CSV', sel, 'csv'); refreshVaultList();
      });
    } });
  const doneB = h('button', { class: 'nb-btn nb-btn-ghost nb-btn-sm', text: 'Done', onclick: () => { selectMode = false; selected.clear(); refreshVaultList(); } });
  return h('div', { class: 'nb-row', style: { margin: '2px 0 12px', gap: '8px' } }, del, exp, h('div', { class: 'nb-spacer' }), doneB);
}

function emptyState(q) {
  if (q) return okEmpty(I.search, 'No matches', 'Nothing in your vault matches “' + q + '”.', null);
  if (currentTab === 'favorites') return okEmpty(I.star, 'No favorites yet', 'Star an item and it will wait here.', null);
  if (entries().length) return okEmpty(I.search, 'Nothing in this tab', 'Your other items are under All.', null);
  return okEmpty(I.plus, 'Your vault is empty', ctx.user ? 'Add your first login. It is encrypted here and synced to your account.' : 'Add your first login. It stays encrypted on this device until you connect an account.', { label: 'Add your first item', go: () => setView('edit', null) });
}
function okEmpty(artIcon, title, sub, cta) {
  return h('div', { class: 'ok-empty' },
    h('div', { class: 'ok-empty-art', html: artIcon }),
    h('h3', { text: title }),
    h('p', { text: sub }),
    cta ? h('button', { class: 'nb-btn nb-btn-primary', text: cta.label, onclick: cta.go }) : null);
}

function iconBtn(svg, title, onclick) {
  return h('button', { type: 'button', class: 'nb-icon-btn', title, 'aria-label': title, html: svg, onclick });
}
function ringSvg(size = 22) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', size === 22 ? 'ok-ring-sm' : 'ok-ring');
  svg.innerHTML = '<circle cx="12" cy="12" r="9" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="2.6"/>' +
    '<circle class="prog" cx="12" cy="12" r="9" fill="none" stroke="var(--nb-cyan)" stroke-width="2.6" stroke-linecap="round" transform="rotate(-90 12 12)" stroke-dasharray="' + (2 * Math.PI * 9) + '" stroke-dashoffset="0"/>';
  return svg;
}
/** Save a file, and run `done` only when it was really saved. Closing the phone's "Save as" screen is no error. */
async function downloadFile(name, content, done = () => {}, mime = undefined) {
  try {
    if (await saveFile(name, content, mime)) done();
  } catch { toast('Could not save the file', 'error'); }
}

/* ============================ DETAIL ============================ */
/**
 * A card with a hidden value, an eye button and a copy button. Nothing when there is no value.
 * `label` says what it is, also to screen readers. `title` is shown above the value instead of the label.
 */
function secretField(label, value, { masked = '••••••••••', title = label } = {}) {
  if (!value) return [];
  let shown = false;
  const val = h('span', { class: 'val nb-mono', text: masked });
  const name = () => `${shown ? 'Hide' : 'Reveal'} ${label.toLowerCase()}`;
  const eye = iconBtn(I.eye, name(), () => {
    shown = !shown;
    val.textContent = shown ? value : masked;
    eye.innerHTML = shown ? I.eyeOff : I.eye;
    eye.title = name();
    eye.setAttribute('aria-label', name());
  });
  return [h('div', { class: 'ok-field-card glass' },
    h('div', { class: 'ok-field-label', text: title }),
    h('div', { class: 'ok-field-value' }, val, eye, copyBtn(value, label)))];
}

export function renderDetail(c, root, id) {
  const e = getEntry(id);
  if (!e) { setView('list'); return; }
  ctx.vault.touchEntry(id).catch(() => {}); // only the "used" date is lost

  const fields = h('div', {});
  const addField = (label, value, copyable) => {
    if (!value) return;
    fields.append(h('div', { class: 'ok-field-card glass' },
      h('div', { class: 'ok-field-label', text: label }),
      h('div', { class: 'ok-field-value' },
        h('span', { class: 'val', text: value }),
        copyable ? copyBtn(value, label) : null)));
  };

  addField('Username', e.username, true);
  fields.append(...secretField('Password', e.password));
  if (e.totpSecret && isValidTotpSecret(e.totpSecret)) {
    const code = h('span', { class: 'ok-totp-code-lg nb-mono nb-totp-code-live', text: '••••••' });
    const ring = ringSvg(34);
    const wrap = h('div', { class: 'ok-field-card glass', attrs: { 'data-totp-id': id } },
      h('div', { class: 'ok-field-label', text: 'One-time code' }),
      h('div', { class: 'ok-totp-big' }, ring, code,
        h('div', { class: 'nb-spacer' }),
        iconBtn(I.copy, 'Copy code', async () => {
          const { code: c2 } = await generateTOTP(e.totpSecret, totpOptions(e));
          copyValue(c2, 'Code copied');
        })));
    fields.append(wrap);
  }
  addField('Website', e.domain, true);
  if (e.card) {
    addField('Cardholder', e.card.holder, true);
    if (e.card.number) {
      const digits = e.card.number.replace(/\D/g, '');
      const masked = digits.length >= 4 ? `•••• •••• •••• ${digits.slice(-4)}` : '••••';
      fields.append(...secretField('Card number', e.card.number, { masked }));
    }
    if (e.card.expMonth || e.card.expYear) addField('Expiry', `${e.card.expMonth || '--'}/${e.card.expYear || '--'}`, true);
    fields.append(...secretField('CVV', e.card.cvv, { masked: '•••' }));
    fields.append(...secretField('Card PIN', e.card.pin, { masked: '••••' }));
  }
  if (e.identity) {
    addField('Full name', e.identity.fullName, true);
    addField('Email', e.identity.email, true);
    addField('Phone', e.identity.phone, true);
    addField('Address', e.identity.address, true);
    addField('City', e.identity.city, true);
    addField('Postal code', e.identity.postalCode, true);
    addField('Country', e.identity.country, true);
  }
  addField('Notes', e.notes, true);
  if (e.attachments?.length) {
    for (const att of e.attachments) {
      fields.append(h('div', { class: 'ok-field-card glass' },
        h('div', { class: 'ok-field-label', text: `Attachment (${Math.max(1, Math.round((att.size || 0) / 1024))} KB)` }),
        h('div', { class: 'ok-field-value' },
          h('span', { class: 'val', text: att.name }),
          h('button', {
            type: 'button',
            class: 'nb-btn nb-btn-ghost nb-btn-sm',
            text: 'Download',
            onclick: () => {
              try {
                const bin = atob(att.dataBase64 || '');
                const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
                downloadFile(att.name, bytes, undefined, att.mime || 'application/octet-stream');
              } catch {
                toast('Could not download attachment', 'error');
              }
            },
          }))));
    }
  }
  addField('Folder', e.folder, false);
  for (const f of e.customFields || []) {
    if (f.hidden) fields.append(...secretField(f.label, f.value));
    else if (f.label) addField(f.label, f.value, true);
  }
  if (e.tags?.length) addField('Tags', e.tags.join(', '), false);
  if (e.passwordHistory?.length) {
    const rows = e.passwordHistory.flatMap((item) => secretField('Old password', item.password, { title: `Changed ${formatTimeAgo(item.changedAt)}` }));
    fields.append(h('details', { style: { marginTop: '8px' } },
      h('summary', { class: 'nb-btn nb-btn-glass nb-btn-block ok-disclosure', text: `Password history (${e.passwordHistory.length})` }),
      ...rows));
  }
  fields.append(h('p', { class: 'nb-dim', style: { fontSize: 'var(--nb-fs-xs)', margin: '10px 4px' },
    text: 'Updated ' + formatTimeAgo(e.updatedAt) + ' · used ' + formatTimeAgo(e.lastUsedAt) }));

  const star = iconBtn(e.isFavorite ? I.starOn : I.star, e.isFavorite ? 'Unfavorite' : 'Favorite', orSayWhy(async () => {
    await ctx.vault.updateEntry(id, { isFavorite: !e.isFavorite });
    buzz(8); toast(e.isFavorite ? 'Unfavorited' : 'Favorited', 'success');
    scheduleSync(); setView('detail', id);
  }));
  if (e.isFavorite) star.style.color = 'var(--nb-warning)';
  const pinB = iconBtn(I.pinIcon, e.isPinned ? 'Unpin' : 'Pin to top', orSayWhy(async () => {
    await ctx.vault.updateEntry(id, { isPinned: !e.isPinned });
    buzz(8); scheduleSync(); setView('detail', id);
  }));
  if (e.isPinned) pinB.style.color = 'var(--nb-cyan)';
  const del = iconBtn(I.trash, 'Delete', orSayWhy(async () => {
    const name = e.nickname || e.siteName || getDisplayDomain(e.domain) || 'this item';
    const okD = await confirmModal('Delete “' + name + '”? You can undo it for 8 seconds.', { danger: true, confirmLabel: 'Delete' });
    if (!okD) return;
    buzz(30);
    const old = ctx.vault.getEntry(id);
    await ctx.vault.deleteEntry(id);
    scheduleSync(); setView('list'); deletedToast([old]);
  }));

  const { header, footer } = shell({
    back: () => setView('list'),
    title: e.nickname || e.siteName || getDisplayDomain(e.domain) || 'Item',
    actions: [star, pinB, del],
  });

  // The main action sits above the footer, and the footer is always last.
  root.append(header,
    h('main', { class: 'ok-body' }, fields),
    h('div', { class: 'ok-detail-cta', style: { position: 'relative', zIndex: 5, padding: '4px 16px 10px' } },
      h('button', { class: 'nb-btn nb-btn-glass nb-btn-block', text: 'Edit item',
        onclick: () => setView('edit', id) })),
    footer);
  startTicker();
}

function copyBtn(value, label) {
  const btn = iconBtn(I.copy, 'Copy ' + label.toLowerCase(), async () => { if (await copyValue(value, label + ' copied')) showDone(btn, I.copy); });
  return btn;
}
/** The button turns into a check mark for a moment, right where the finger is. */
function showDone(btn, icon) {
  clearTimeout(btn._done);
  btn.innerHTML = I.check;
  btn.classList.remove('nb-swap');
  btn.classList.add('nb-done');
  btn._done = setTimeout(() => { btn.innerHTML = icon; btn.classList.remove('nb-done'); btn.classList.add('nb-swap'); }, 1400);
}

/* ============================ ADD / EDIT ============================ */
export function renderEdit(c, root, id) {
  clearInterval(totpTimer);
  const editing = !!id;
  const base = editing ? getEntry(id) : {
    siteName: '', domain: '', folder: '', username: '', password: '', totpSecret: '',
    notes: '', tags: [], matchPatterns: [], customFields: [], displayOrder: 0,
    entryType: ENTRY_TYPES.PASSWORD,
  };
  if (editing && !base) {
    // Deleted on another device while this screen was open.
    toast('That login no longer exists.', 'error');
    setView('list');
    return;
  }
  const e = base;
  let itemType = [ENTRY_TYPES.NOTE, ENTRY_TYPES.CARD, ENTRY_TYPES.IDENTITY].includes(e.entryType)
    ? e.entryType
    : ENTRY_TYPES.PASSWORD;

  /* core fields */
  const siteName = floatInput('Site name *', e.siteName, 'e.g. GitHub', { maxlength: String(APP.MAX_SITE_NAME_LENGTH) });
  const domain = floatInput('Domain', e.domain, 'github.com');
  const username = floatInput('Username / email', e.username, 'you@example.com');
  let siteNameTouched = false;
  let domainTouched = false;
  siteName.input.addEventListener('input', () => { siteNameTouched = true; });
  domain.input.addEventListener('input', () => { domainTouched = true; });

  const cardHolder = floatInput('Cardholder name', e.card?.holder || '', 'Full name');
  const cardNumber = floatInput('Card number', e.card?.number || '', '1234 5678 9012 3456');
  const cardExpMonth = floatInput('Expiry month (MM)', e.card?.expMonth || '', '08');
  const cardExpYear = floatInput('Expiry year (YYYY)', e.card?.expYear || '', '2029');
  const cardCvv = secretInput('CVV', e.card?.cvv || '');
  const cardPin = secretInput('Card PIN (optional)', e.card?.pin || '');

  const idFullName = floatInput('Full name', e.identity?.fullName || '', 'Full name');
  const idEmail = floatInput('Email', e.identity?.email || '', 'you@example.com');
  const idPhone = floatInput('Phone', e.identity?.phone || '', '+1...');
  const idAddress = floatInput('Address', e.identity?.address || '', 'Street address');
  const idCity = floatInput('City', e.identity?.city || '', 'City');
  const idPostal = floatInput('Postal code', e.identity?.postalCode || '', '12345');
  const idCountry = floatInput('Country', e.identity?.country || '', 'Country');

  const loginSection = h('div', {});
  const cardSection = h('div', {}, cardHolder.el, cardNumber.el, cardExpMonth.el, cardExpYear.el, cardCvv.el, cardPin.el);
  const identitySection = h('div', {}, idFullName.el, idEmail.el, idPhone.el, idAddress.el, idCity.el, idPostal.el, idCountry.el);

  const syncTypeSections = () => {
    loginSection.hidden = itemType !== ENTRY_TYPES.PASSWORD;
    cardSection.hidden = itemType !== ENTRY_TYPES.CARD;
    identitySection.hidden = itemType !== ENTRY_TYPES.IDENTITY;
  };
  const typeSeg = segmented([
    { value: ENTRY_TYPES.PASSWORD, label: t('type.password') },
    { value: ENTRY_TYPES.NOTE, label: t('type.note') },
    { value: ENTRY_TYPES.CARD, label: t('type.card') },
    { value: ENTRY_TYPES.IDENTITY, label: t('type.identity') },
  ], itemType, (v) => { itemType = v; syncTypeSections(); });
  syncTypeSections();

  const pw = h('input', { class: 'nb-input', type: 'password', value: e.password || '', placeholder: ' ', autocomplete: 'new-password', style: { paddingRight: '88px' } });
  let pwShown = false;
  const eye = iconBtn(I.eye, 'Show', () => {
    pwShown = !pwShown; pw.type = pwShown ? 'text' : 'password';
    eye.innerHTML = pwShown ? I.eyeOff : I.eye; eye.title = pwShown ? 'Hide' : 'Show';
  });
  const gen = iconBtn(I.wand, 'Generate strong password', () => {
    pw.value = generatePassword(settings().passwordGeneratorDefaults);
    pw.type = 'text'; pwShown = true;
    eye.innerHTML = I.eyeOff; eye.title = 'Hide';
    meter.update(pw.value); buzz(8);
    gen.style.display = 'none';
    toast('Generated — copy it before saving elsewhere', 'success');
  });
  gen.style.display = pw.value ? 'none' : '';
  const meter = strengthMeter();
  meter.update(pw.value);
  pw.addEventListener('input', () => { meter.update(pw.value); gen.style.display = pw.value ? 'none' : ''; });

  const totp = floatInput('TOTP secret or otpauth:// link (optional)', e.totpSecret, 'Base32 or otpauth://…');
  const qrInput = h('input', { type: 'file', accept: 'image/*', hidden: true });
  qrInput.addEventListener('change', async () => {
    const file = qrInput.files?.[0];
    qrInput.value = '';
    if (!file) return;
    try {
      useOtp(await scanOtpQr(file));
    } catch (errQr) {
      toast(errQr?.message || t('qr.noCode'), 'error');
    }
  });
  function useOtp(parsed) {
    totp.input.value = parsed.rawUri;
    if (!siteName.value.trim() && parsed.issuer) {
      siteName.input.value = suggestSiteName(parsed.issuer, '', APP.MAX_SITE_NAME_LENGTH);
    }
    if (!username.value.trim() && parsed.account) username.input.value = parsed.account;
    toast('QR code read', 'success');
  }
  const cameraBtn = cameraButton((text) => {
    try { useOtp(otpFromQrText(text)); } catch (e) { toast(e.message, 'error'); }
  });
  const qrBtn = isQrScanSupported()
    ? h('button', { type: 'button', class: 'nb-btn nb-btn-glass nb-btn-sm', text: t('qr.scanImage'), onclick: () => qrInput.click() })
    : null;
  loginSection.append(domain.el, username.el, fieldWrap('Password', pw, [eye, gen]), meter.el, h('div', { style: { height: '14px' } }), totp.el, ...(cameraBtn ? [cameraBtn] : []), ...(qrBtn ? [qrInput, qrBtn] : []));

  /* advanced drawer */
  const folders = [...new Set(entries().map((x) => x.folder).filter(Boolean))].sort();
  const folderDd = dropdown({
    options: [{ value: '', label: '(None)' }, ...folders.map((f) => ({ value: f, label: f })), { value: '__new__', label: '+ New folder…' }],
    value: e.folder || '',
    onchange: () => {},
  });
  const newFolder = h('input', { class: 'nb-input', placeholder: 'New folder name', style: { marginTop: '8px', minHeight: '42px' }, hidden: true });
  folderDd.el.addEventListener('click', () => setTimeout(() => { newFolder.hidden = folderDd.value !== '__new__'; if (!newFolder.hidden) newFolder.focus(); }, 0));
  const notes = h('textarea', { class: 'nb-textarea', rows: 3, placeholder: 'Private notes…' });
  notes.value = e.notes || '';
  const tagsIn = h('input', { class: 'nb-input', value: (e.tags || []).join(', '), placeholder: 'work, finance…' });
  const patternsIn = h('input', { class: 'nb-input', value: (e.matchPatterns || []).join(', '), placeholder: 'site.com/login/*' });
  const customWrap = h('div', {});
  (e.customFields || []).forEach((cf) => customWrap.append(customRow(cf)));
  const currentAttachments = [...(e.attachments || [])];
  const attWrap = h('div', {});
  const paintAttachments = () => {
    clear(attWrap);
    currentAttachments.forEach((att, idx) => {
      attWrap.append(h('div', { class: 'nb-row', style: { gap: '6px', marginBottom: '6px', alignItems: 'center' } },
        h('span', { class: 'nb-spacer', style: { fontSize: 'var(--nb-fs-xs)', overflow: 'hidden', textOverflow: 'ellipsis' }, text: `${att.name} (${Math.max(1, Math.round((att.size || 0) / 1024))} KB)` }),
        iconBtn(I.trash, 'Remove attachment', () => { currentAttachments.splice(idx, 1); paintAttachments(); })));
    });
  };
  paintAttachments();
  const attInput = h('input', { type: 'file', hidden: true });
  attInput.addEventListener('change', async () => {
    const file = attInput.files?.[0];
    attInput.value = '';
    if (!file) return;
    if (currentAttachments.length >= APP.MAX_ATTACHMENTS) return toast(`Max ${APP.MAX_ATTACHMENTS} attachments per item`, 'error');
    const used = currentAttachments.reduce((n, a) => n + (a.size || 0), 0);
    if (used + file.size > APP.MAX_ATTACHMENT_BYTES) {
      return toast(`Total attachments must stay under ${Math.round(APP.MAX_ATTACHMENT_BYTES / 1000)} KB`, 'error');
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    currentAttachments.push({ name: file.name, mime: file.type || 'application/octet-stream', dataBase64: btoa(bin), size: file.size });
    paintAttachments();
  });

  const moreOpen = !!(e.notes || (e.tags || []).length || (e.matchPatterns || []).length || (e.customFields || []).length || currentAttachments.length);
  const details = h('details', { open: moreOpen },
    h('summary', { class: 'nb-btn nb-btn-glass nb-btn-block ok-disclosure', style: { marginBottom: '12px' }, text: 'More options' }),
    labeledField('Notes', notes),
    labeledField('Tags', tagsIn),
    labeledField('Folder', folderDd.el, newFolder),
    labeledField('Match URLs', patternsIn),
    labeledField('Attachments (32 KB max)', attWrap, attInput,
      h('button', { type: 'button', class: 'nb-btn nb-btn-ghost nb-btn-sm', text: '+ Add file', onclick: () => attInput.click() })),
    labeledField('Custom fields', customWrap,
      h('button', { type: 'button', class: 'nb-btn nb-btn-ghost nb-btn-sm', text: '+ Add field', onclick: () => customWrap.append(customRow()) })),
  );

  const save = h('button', { type: 'submit', class: 'nb-btn nb-btn-primary nb-btn-block',
    text: editing ? 'Save changes' : 'Add to vault' });
  let saved = false;
  const customRows = () => [...customWrap.children].filter((r) => r.children[0].value.trim() || r.children[1].value);
  /** What the form holds now, as the fields of an entry. Throws when the 2FA box holds a broken link. */
  function collect() {
    const isLogin = itemType === ENTRY_TYPES.PASSWORD;
    // A 2FA key that is saved but not usable must not stop the user from changing something else.
    const typedTotp = !isLogin ? { secret: '', params: null } : totp.value === e.totpSecret ? { secret: e.totpSecret, params: null } : parseTotpInput(totp.value);
    const cardData = itemType === ENTRY_TYPES.CARD ? {
      holder: cardHolder.value.trim(),
      number: cardNumber.value.trim(),
      expMonth: cardExpMonth.value.trim(),
      expYear: cardExpYear.value.trim(),
      cvv: cardCvv.value.trim(),
      pin: cardPin.value.trim(),
    } : null;
    const identityData = itemType === ENTRY_TYPES.IDENTITY ? {
      fullName: idFullName.value.trim(),
      email: idEmail.value.trim(),
      phone: idPhone.value.trim(),
      address: idAddress.value.trim(),
      city: idCity.value.trim(),
      postalCode: idPostal.value.trim(),
      country: idCountry.value.trim(),
    } : null;
    return {
      siteName: siteName.value.trim(),
      domain: isLogin ? normalizeDomain(domain.value.trim()) : '',
      username: isLogin ? username.value.trim() : '',
      password: isLogin ? pw.value : '',
      totpSecret: isLogin ? typedTotp.secret : '',
      // A link brings its own settings. An unchanged secret keeps the entry's. A new bare secret gets the defaults.
      ...(isLogin ? (typedTotp.params || (typedTotp.secret === e.totpSecret ? pickTotpParams(e) : DEFAULT_TOTP_PARAMS)) : DEFAULT_TOTP_PARAMS),
      notes: notes.value,
      card: cardData,
      identity: identityData,
      attachments: [...currentAttachments],
      tags: splitList(tagsIn.value),
      matchPatterns: isLogin ? splitList(patternsIn.value) : [],
      folder: folderDd.value === '__new__' ? newFolder.value.trim() : folderDd.value,
      displayOrder: e.displayOrder || 0,
      customFields: customRows().map((r) => ({ label: r.children[0].value.trim(), value: r.children[1].value, hidden: r.getAttribute('data-hidden') === '1' })),
      entryType: isLogin ? (typedTotp.secret && !pw.value ? ENTRY_TYPES.TOTP : ENTRY_TYPES.PASSWORD) : itemType,
    };
  }
  const opened = editing ? collect() : null;

  async function submit() {
    if (folderDd.value === '__new__' && !newFolder.value.trim()) return toast('Name your new folder first', 'error');
    const noLabel = customRows().find((r) => !r.children[0].value.trim());
    if (noLabel) return markInvalid({ el: noLabel, input: noLabel.children[0] }, 'Give this field a name');
    const isLogin = itemType === ENTRY_TYPES.PASSWORD;
    let data;
    try { data = collect(); }
    catch (err) { return toast(err.message, 'error'); }
    // Mark the first box that is wrong, and put the cursor in it.
    if (isLogin && !data.siteName && !data.domain) return markInvalid(siteName, 'Add a site name or a domain');
    if (itemType === ENTRY_TYPES.NOTE && !data.siteName && !data.notes.trim()) {
      return markInvalid(siteName, 'Add a title or note text');
    }
    if (itemType === ENTRY_TYPES.CARD && !data.siteName && !data.card?.number) {
      return markInvalid(siteName, 'Add a title or card number');
    }
    if (itemType === ENTRY_TYPES.CARD) {
      const month = data.card.expMonth && Number(data.card.expMonth);
      if (data.card.expMonth && !(Number.isInteger(month) && month >= 1 && month <= 12)) return markInvalid(cardExpMonth, 'The month is a number from 1 to 12');
      if (data.card.expYear && !/^(\d{2}|\d{4})$/.test(data.card.expYear)) return markInvalid(cardExpYear, 'The year has 2 or 4 digits');
      if (data.card.cvv && !/^\d{3,4}$/.test(data.card.cvv)) return markInvalid(cardCvv, 'A CVV has 3 or 4 digits');
      if (data.card.pin && !/^\d{3,12}$/.test(data.card.pin)) return markInvalid(cardPin, 'A card PIN has 3 to 12 digits');
      if (data.card.number.length > 32) return markInvalid(cardNumber, 'That card number is too long');
    }
    if (itemType === ENTRY_TYPES.IDENTITY && !data.siteName && !data.identity?.fullName && !data.identity?.email) {
      return markInvalid(siteName, 'Add a title, name, or email');
    }
    if (data.siteName.length > APP.MAX_SITE_NAME_LENGTH && (!editing || data.siteName !== e.siteName)) {
      return markInvalid(siteName, `Site name can be at most ${APP.MAX_SITE_NAME_LENGTH} characters`);
    }
    if (isLogin && data.totpSecret && data.totpSecret !== e.totpSecret && !isValidTotpSecret(data.totpSecret)) return markInvalid(totp, 'That secret is not valid Base32');
    // Another type has no place for these, so they would be erased, and not even kept in the history.
    const otherType = editing && itemType !== (e.entryType === ENTRY_TYPES.TOTP ? ENTRY_TYPES.PASSWORD : e.entryType);
    save.disabled = true;
    try {
      if (editing) {
        await ctx.vault.refreshFromDisk();
        const now = getEntry(id);
        if (!now) throw new Error('That login no longer exists.');
        const erased = otherType ? filledParts(now) : [];
        if (erased.length && !await confirmModal(`Saving as another type will erase the ${joinWords(erased)} of this item. This cannot be undone.`, { danger: true, confirmLabel: 'Erase and save' })) { save.disabled = false; return; }
        const changes = otherType ? data : await changesFor(e, opened, data, now);
        if (!changes) { save.disabled = false; return; }
        if (Object.keys(changes).length) await ctx.vault.updateEntry(id, changes);
      } else await ctx.vault.addEntry(data);
      if (isLogin && data.domain && settings().faviconsEnabled && typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        Promise.resolve(chrome.runtime.sendMessage({ type: 'GET_CURRENT_SITE', captureFor: data.domain })).catch(() => {});
      }
      saved = true;
      buzz([10, 20, 10]);
      toast(editing ? 'Saved' : 'Added to vault', 'success');
      scheduleSync();
      editing ? setView('detail', id) : setView('list');
    } catch (err2) { save.disabled = false; toast(err2.message, 'error'); }
  }

  const { header, footer } = shell({
    back: editing ? () => setView('detail', id) : () => setView('list'),
    title: editing ? 'Edit item' : 'New item',
  });

  // A real form: Enter in a box saves, once.
  const form = h('form', {
    novalidate: true,
    onsubmit: (ev) => {
      ev.preventDefault();
      if (ev.submitter && ev.submitter !== save) return; // another button in the form is not "save"
      if (!save.disabled) submit();
    },
  },
    typeSeg.el,
    h('div', { style: { height: '10px' } }),
    siteName.el,
    loginSection,
    cardSection,
    identitySection,
    h('div', { style: { height: '10px' } }),
    details,
    h('div', { style: { height: '8px' } }),
    save);
  root.append(header, h('main', { class: 'ok-body' }, form), footer);
  // Everything the user can change here, as one text. Compared with how the form started.
  const written = () => JSON.stringify([itemType, folderDd.value, currentAttachments.map((a) => a.name),
    [...form.querySelectorAll('input, textarea')].filter((el) => el.type !== 'file').map((el) => (el.type === 'checkbox' ? el.checked : el.value))]);
  let start = written();
  guardLeaving(() => !saved && written() !== start);

  // Auto-detect current active tab when adding a new item in the extension popup.
  if (!editing && typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
    Promise.resolve(chrome.runtime.sendMessage({ type: 'GET_CURRENT_SITE' })).then((site) => {
      if (form.isConnected === false || itemType !== ENTRY_TYPES.PASSWORD || !site?.url) return;
      if (!/^https?:\/\//i.test(site.url)) return;
      const detectedDomain = normalizeDomain(site.url);
      if (!detectedDomain) return;
      const untouched = written() === start;
      if (!domainTouched && !domain.input.value) domain.input.value = detectedDomain;
      if (!siteNameTouched && !siteName.input.value) {
        siteName.input.value = suggestSiteName(site.title, detectedDomain, APP.MAX_SITE_NAME_LENGTH);
      }
      if (untouched) start = written(); // OKey filled these in, not the user
    }).catch(() => {});
  }
}

const TOTP_KEYS = ['totpSecret', 'totpDigits', 'totpPeriod', 'totpAlgorithm'];
const FIELD_NAMES = { siteName: 'site name', domain: 'domain', username: 'username', password: 'password', totpSecret: '2FA key', notes: 'notes',
  card: 'card details', identity: 'identity details', attachments: 'attachments', tags: 'tags', matchPatterns: 'match URLs', folder: 'folder', customFields: 'custom fields' };

/**
 * Only the fields the user changed in the form, so a change that a sync or another window brought in meanwhile
 * stays. When both changed the same field, the user picks.
 * @param {object} before the login when the form was opened
 * @param {object} opened what the form held then
 * @param {object} data the form now
 * @param {object} now the login as it is saved now
 * @returns {Promise<object|null>} null: the user went back to the form
 */
async function changesFor(before, opened, data, now) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const { entryType, ...fields } = data;
  // The code settings belong to the 2FA key, so they travel together.
  const withKey = (keys) => (keys.some((k) => TOTP_KEYS.includes(k)) ? [...new Set([...keys, ...TOTP_KEYS])] : keys);
  let mine = withKey(Object.keys(fields).filter((k) => !same(fields[k], opened[k])));
  const both = withKey(mine.filter((k) => !same(now[k], before[k]) && !same(now[k], fields[k])));
  if (both.length) {
    const pick = await pickVersion(joinWords([...new Set(both.map((k) => FIELD_NAMES[k] || FIELD_NAMES.totpSecret))]));
    if (!pick) return null;
    if (pick === 'other') mine = mine.filter((k) => !both.includes(k));
  }
  const changes = Object.fromEntries(mine.map((k) => [k, fields[k]]));
  if (!mine.length || (entryType !== ENTRY_TYPES.PASSWORD && entryType !== ENTRY_TYPES.TOTP)) return changes;
  const after = { ...now, ...changes };
  return { ...changes, entryType: after.totpSecret && !after.password ? ENTRY_TYPES.TOTP : ENTRY_TYPES.PASSWORD };
}

/** @returns {Promise<'mine'|'other'|null>} */
function pickVersion(what) {
  return new Promise((resolve) => {
    const text = `The ${what} of this item changed somewhere else while you were editing. Which version do you want to keep?`;
    const choose = (v) => () => { resolve(v); m.close(); };
    const m = openModal([
      h('div', { style: { lineHeight: '1.55', marginBottom: '16px' }, text }),
      h('button', { type: 'button', class: 'nb-btn nb-btn-primary nb-btn-block', text: 'Keep what I typed', onclick: choose('mine') }),
      h('button', { type: 'button', class: 'nb-btn nb-btn-glass nb-btn-block', style: { marginTop: '8px' }, text: 'Keep the other version', onclick: choose('other') }),
      h('button', { type: 'button', class: 'nb-btn nb-btn-ghost nb-btn-block', style: { marginTop: '8px' }, text: 'Back to the form', 'data-autofocus': true, onclick: () => m.close() }),
    ], { onClose: () => resolve(null), label: text });
  });
}

/** What an item holds that only its own type can show. */
function filledParts(e) {
  return [e.domain && 'website', e.username && 'username', e.password && 'password', e.totpSecret && '2FA secret',
    e.card && 'card details', e.identity && 'identity details'].filter(Boolean);
}
const joinWords = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);

function customRow(cf = { label: '', value: '', hidden: false }) {
  const valInput = h('input', { class: 'nb-input', type: cf.hidden ? 'password' : 'text', placeholder: 'Value', 'aria-label': cf.label ? `Value of ${cf.label}` : 'Field value', autocomplete: 'off', value: cf.value || '', style: { minHeight: '40px', flex: '1' } });
  const eyeBtn = cf.hidden ? iconBtn(I.eye, 'Show value', (ev) => {
    const showing = valInput.type === 'text';
    valInput.type = showing ? 'password' : 'text';
    const nextLabel = showing ? 'Show value' : 'Hide value';
    ev.currentTarget.setAttribute('aria-label', nextLabel);
    ev.currentTarget.setAttribute('title', nextLabel);
    ev.currentTarget.innerHTML = showing ? I.eye : I.eyeOff;
  }) : null;
  return h('div', { class: 'ok-cf-row nb-row', style: { gap: '6px', marginBottom: '6px', flexWrap: 'wrap' }, 'data-hidden': cf.hidden ? '1' : null },
    h('input', { class: 'nb-input', placeholder: 'Label', 'aria-label': 'Field label', value: cf.label || '', style: { minHeight: '40px', flex: '1' } }),
    valInput,
    eyeBtn,
    iconBtn(I.trash, 'Remove', (ev) => ev.currentTarget.parentElement.remove()));
}
function floatInput(label, value, ph, extra = {}) {
  const input = h('input', { class: 'nb-input', type: 'text', value: value || '',
    placeholder: ' ', title: ph || '', 'aria-label': label.replace(' *', ''), autocomplete: 'off', ...extra });
  return {
    el: h('div', { class: 'nb-field nb-float' }, input, h('label', { text: label })),
    input,
    get value() { return input.value; },
  };
}
/** Like floatInput, but masked, with an eye button. */
function secretInput(label, value) {
  const input = h('input', { class: 'nb-input', type: 'password', value, placeholder: ' ', autocomplete: 'off', inputmode: 'numeric' });
  const eye = iconBtn(I.eye, `Show ${label}`, () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    eye.innerHTML = show ? I.eyeOff : I.eye;
    eye.title = `${show ? 'Hide' : 'Show'} ${label}`;
    eye.setAttribute('aria-label', eye.title);
  });
  return { el: fieldWrap(label, input, [eye]), input, get value() { return input.value; } };
}
/** A password-style box with a floating label like the other boxes, and buttons at its right end. */
function fieldWrap(labelText, input, affix) {
  input.setAttribute('aria-label', labelText);
  return h('div', { class: 'nb-field nb-float' },
    input,
    h('label', { text: labelText }),
    h('div', { style: { position: 'absolute', right: '5px', top: '50%', transform: 'translateY(-50%)', display: 'flex', gap: '2px' } }, ...affix));
}

/** Mark a box as wrong: red state, one short line under it, focus in it. It clears when the user types. */
function markInvalid(field, message) {
  const box = field.input;
  box.setAttribute('aria-invalid', 'true');
  const note = (field.note ||= h('div', { class: 'nb-field-error', role: 'alert' }));
  note.textContent = message;
  note.remove();
  field.el.append(note);
  box.addEventListener('input', () => { box.removeAttribute('aria-invalid'); note.remove(); }, { once: true });
  box.focus();
}
function labeledField(labelText, ...kids) {
  // The text above a box is not tied to it, so the box says its own name.
  const box = kids.find((k) => /^(input|textarea)$/i.test(k?.tagName || k?.tag || ''));
  if (box && !box.getAttribute('aria-label')) box.setAttribute('aria-label', labelText);
  return h('div', { class: 'nb-field' }, h('span', { class: 'nb-label', text: labelText }), ...kids);
}
function splitList(s2) { return (s2 || '').split(',').map((x) => x.trim()).filter(Boolean); }

/* ============================ GENERATOR ============================ */
export function renderGenerator(c, root) {
  clearInterval(totpTimer);
  let mode = 'password';
  const out = h('div', { class: 'ok-gen-output glass nb-mono' });
  const meter = strengthMeter();
  const startingLength = Math.min(64, Math.max(8, Number(settings().passwordGeneratorDefaults.length) || 20));
  const len = h('input', { type: 'range', class: 'nb-range', min: '8', max: '64', 'aria-label': 'Password length slider', value: String(startingLength) });
  const lenNum = h('input', { type: 'number', class: 'nb-input ok-len-num', min: '8', max: '64', step: '1', inputmode: 'numeric', 'aria-label': 'Password length', value: String(startingLength) });
  const opts = { ...{ uppercase: true, lowercase: true, numbers: true, symbols: true }, ...(settings().passwordGeneratorDefaults || {}) };

  const lenLabel = h('span', { class: 'nb-label', style: { margin: '0' }, text: 'Length' });
  function paintFill() {
    const pct = ((len.value - len.min) / (len.max - len.min)) * 100;
    len.style.setProperty('--fill', pct + '%');
  }
  function words() { return Math.max(3, Math.round(+len.value / 4)); }
  function regen() {
    paintFill();
    lenLabel.textContent = mode === 'password' ? 'Length' : `Length (${words()} words)`;
    len.setAttribute('aria-label', mode === 'password' ? 'Password length slider' : 'Word count slider');
    if (mode === 'password') {
      out.textContent = generatePassword({ ...opts, length: +len.value });
      meter.update(out.textContent);
    } else {
      out.textContent = generatePassphrase({ words: words(), capitalize: true });
      meter.el.setAttribute('data-level',
        strengthFromEntropy(passphraseEntropyBits(words())).level);
    }
  }
  len.addEventListener('input', () => { lenNum.value = len.value; regen(); });
  lenNum.addEventListener('input', () => {
    const n = Number(lenNum.value);
    if (!Number.isInteger(n) || n < 8 || n > 64) return;
    len.value = String(n);
    regen();
  });
  lenNum.addEventListener('change', () => {
    const n = Math.min(64, Math.max(8, Math.round(Number(lenNum.value) || Number(len.value))));
    lenNum.value = String(n);
    len.value = String(n);
    regen();
  });

  const checks = ['uppercase', 'lowercase', 'numbers', 'symbols'].map((k) => {
    const row = switchRow(k[0].toUpperCase() + k.slice(1), opts[k], (v) => {
      opts[k] = v;
      // With every type off the generator would still use letters and digits. Keep one on.
      if (!['uppercase', 'lowercase', 'numbers', 'symbols'].some((x) => opts[x])) {
        opts[k] = true; row.input.checked = true;
        toast('Keep at least one type on', 'info');
      }
      regen();
    });
    return row;
  });
  const checksWrap = h('div', {});
  const repaintChecks = () => {
    clear(checksWrap);
    mode === 'password' ? checksWrap.append(...checks) : null;
  };

  const seg = segmented(
    [{ value: 'password', label: 'Password' }, { value: 'passphrase', label: 'Passphrase' }],
    mode,
    (v) => { mode = v; repaintChecks(); regen(); });

  const copyBtn2 = h('button', { class: 'nb-btn nb-btn-primary nb-spacer',
    onclick: () => copyValue(out.textContent, 'Copied to clipboard') },
    h('span', { html: I.copy }), 'Copy');
  const regenBtn = iconBtn(I.refresh, 'Regenerate', () => { buzz(8); regen(); });

  const { header, footer } = shell({ title: 'Generator', back: () => setView('list') });
  root.append(header,
    h('main', { class: 'ok-body' },
      h('div', { style: { margin: '8px 0 14px' } }, seg.el),
      out,
      h('div', { class: 'nb-row', style: { gap: '10px', marginBottom: '6px' } }, regenBtn, copyBtn2),
      meter.el,
      h('div', { class: 'nb-row', style: { marginTop: '10px', marginBottom: '2px' } },
        lenLabel,
        h('div', { class: 'nb-spacer' }), lenNum),
      len,
      checksWrap),
    footer);
  repaintChecks();
  regen();
}

/* ============================ SETTINGS ============================ */
export function renderSettings(c, root) {
  const body = h('div', { class: 'nb-col', style: { gap: '2px' } });

  /* account card */
  const accountCard = buildAccountCard();
  body.append(accountCard);

  /* security */
  let lockValue = String(settings().autoLockTimeout);
  const lockSeg = segmented(
    [30, 60, 300, 900].map((s2) => ({ value: String(s2), label: s2 < 60 ? s2 + 's' : (s2 / 60) + 'm' })),
    lockValue,
    (v) => {
      if (v === lockValue) return;
      const prev = lockValue;
      lockValue = v;
      saveSettings({ autoLockTimeout: Number(v) })
        .then(() => toast('Auto-lock updated', 'success'))
        .catch((err) => {
          lockValue = prev;
          lockSeg.set(prev, { silent: true });
          toast(err?.message || 'Could not save the setting', 'error');
        });
    });
  let clipValue = String(settings().clipboardClearTimeout);
  const clipDd = dropdown({
    options: [10, 20, 30, 60, 120].map((s2) => ({ value: String(s2), label: s2 + ' seconds' })),
    value: clipValue,
    onchange: (v) => {
      const prev = clipValue;
      clipValue = v;
      saveSettings({ clipboardClearTimeout: Number(v) }).catch((err) => {
        clipValue = prev;
        clipDd.set(prev, { silent: true });
        toast(err?.message || 'Could not save the setting', 'error');
      });
    },
  });
  const autoFillToggle = switchRow('Fill single match', settings().autoFillSingleMatch, (v) => {
    saveSettings({ autoFillSingleMatch: v }).catch((err) => {
      autoFillToggle.input.checked = !v;
      toast(err?.message || 'Could not save the setting', 'error');
    });
  }, '', I.form);
  const autoSubmitToggle = switchRow('Auto-submit after fill', settings().autoSubmitEnabled, (v) => {
    saveSettings({ autoSubmitEnabled: v }).catch((err) => {
      autoSubmitToggle.input.checked = !v;
      toast(err?.message || 'Could not save the setting', 'error');
    });
  }, 'Press Next or Sign in after OKey fills. Works on two-step logins.', I.send);
  const offerToggle = switchRow('Offer to save logins', settings().offerToSave, (v) => {
    if (v) local().remove(STORAGE_KEYS.NEVER_SAVE).catch(() => {}); // the way back from "Never" on a site
    saveSettings({ offerToSave: v }).catch((err) => {
      offerToggle.input.checked = !v;
      toast(err?.message || 'Could not save the setting', 'error');
    });
  }, 'After you sign in on a site, ask to save a new login or a changed password. Turn it off and on to ask again where you chose Never.', I.plus);
  const faviconsToggle = switchRow('Site icons (from visited tabs)', !!settings().faviconsEnabled, async (v) => {
    try {
      await saveSettings({ faviconsEnabled: v });
      if (!v) {
        await clearFaviconCache(local());
        faviconCache = {};
        toast('Site icons turned off and cache cleared', 'info');
      }
    } catch (err) {
      faviconsToggle.input.checked = !v;
      toast(err?.message || 'Could not save the setting', 'error');
    }
  }, 'Off by default. Saves icons on this device only when you visit or save a site. Falls back to letters.', I.globe);

  const health = analyzeVaultHealth(entries());
  const healthLabel = health.issueCount === 0 ? 'All clear' : `${health.issueCount} issue${health.issueCount === 1 ? '' : 's'}`;
  // WebAuthn rpId in chrome-extension:// popups is not a registrable domain; keep it PWA-only until verified.
  const bioToggle = isWebApp() && isBiometricSupported()
    ? switchRow(t('settings.biometric'), false, async (enabled) => {
      try {
        if (enabled) {
          const dek = ctx.vault.exportDek();
          try { await enableBiometricUnlock({ store: local(), dekBytes: dek }); } finally { dek.fill(0); }
          await saveSettings({ biometricEnabled: true });
          toast('Biometric unlock enabled', 'success');
        } else {
          await disableBiometricUnlock(local());
          await saveSettings({ biometricEnabled: false });
          toast('Biometric unlock disabled', 'info');
        }
      } catch (errBio) {
        toast(errBio?.message || 'Could not update biometric unlock', 'error');
        rerender();
      }
    }, t('settings.biometric.hint'), I.finger)
    : null;
  if (bioToggle) {
    hasBiometricUnlock(local())
      .then((ok) => { if (bioToggle.isConnected !== false) bioToggle.input.checked = ok; })
      .catch(() => {});
  }

  /* Android: fill in other apps */
  let fillToggle = null;
  if (nativePlugin()) {
    const show = ({ supported, enabled }) => { fillToggle.style.display = supported ? '' : 'none'; fillToggle.input.checked = enabled; };
    const refresh = () => nativePlugin().autofillStatus().then(show).catch(() => {});
    fillToggle = switchRow(t('settings.autofill'), false, async (on) => {
      try {
        if (on) show(await nativePlugin().autofillEnable()); // the user can still say no on Android's screen
        else await nativePlugin().autofillDisable();
      } catch { toast('Open Android Settings and search for "autofill service"', 'info', 5000); }
      refresh();
    }, t('settings.autofill.hint'), I.form);
    refresh();
  }

  body.append(h('div', { class: 'ok-group-title', text: 'Security' }),
    h('div', { class: 'ok-group glass' },
      settingRow('Vault health', actionBtn(healthLabel, () => setView('health')), I.shield),
      settingRow('Diagnostics', actionBtn('Open', () => setView('diagnostics')), I.pulse),
      ...(bioToggle ? [bioToggle] : []),
      ...(fillToggle ? [fillToggle] : []),
      settingRow('Auto-lock after', lockSeg.el, I.clock),
      settingRow('Clipboard clears in', clipDd.el, I.clipboard),
      settingRow('Master PIN', actionBtn('Change PIN', renderChangePin), I.pinpad),
      settingRow('24 recovery words', actionBtn('Check', () => openRecoveryCheck()), I.words),
      settingRow('Recovery key', actionBtn('Make new', openNewRecoveryKey), I.key),
      settingRow('Encryption key', actionBtn('Rekey vault', openRekeyModal), I.lock),
      // Filling, submitting, and open-tab icon capture exist only in the extension.
      ...(isWebApp() ? [] : [autoFillToggle, autoSubmitToggle, offerToggle, faviconsToggle])),
  );

  /* sync */
  if (ctx.user && ctx.cloudSync) {
    body.append(h('div', { class: 'ok-group-title', text: 'Sync' }),
      h('div', { class: 'ok-group glass' },
        settingRow('Cloud sync', statusPill(), I.cloud),
        settingRow('Last synced', h('span', { class: 'nb-muted', style: { fontSize: 'var(--nb-fs-sm)' }, text: timeAgo(ctx.lastSyncAt) }), I.clock),
        settingRow('Devices', actionBtn('View', openDevicesModal), I.device),
        settingRow('Sync now', actionBtn('Run sync', async () => { await trySync('manual'); rerender(); }), I.refresh)),
    );
  } else if (firebaseReady()) {
    body.append(h('div', { class: 'ok-group-title', text: 'Sync' }),
      h('div', { class: 'ok-group glass' },
        h('div', { style: { padding: '13px 14px', fontSize: 'var(--nb-fs-sm)', lineHeight: '1.6', color: 'var(--nb-text-mut)' } },
          'Sign in to mirror your encrypted vault across devices. The cloud only ever sees ciphertext.'),
        h('div', { style: { padding: '0 14px 14px' } },
          ...(googleSignInReady() ? [h('button', { class: 'nb-btn nb-btn-primary nb-btn-block', style: { marginBottom: '8px' },
            onclick: async (ev) => {
              const btn = ev.currentTarget;
              if (btn.disabled) return;
              btn.disabled = true;
              try {
                await signInGoogle();
                await connectCloud();
              } catch (e2) { toast(e2.message, 'error'); }
              finally { btn.disabled = false; }
            } },
            h('span', { html: I.cloud }), 'Continue with Google')] : []),
          h('button', { class: 'nb-btn nb-btn-block ' + (googleSignInReady() ? 'nb-btn-glass' : 'nb-btn-primary'), text: 'Continue with email', onclick: () => openEmailConnect() }))));
  }

  /* data */
  body.append(h('div', { class: 'ok-group-title', text: 'Your data' }),
    h('div', { class: 'ok-group glass' },
      settingRow('Backup', actionBtn('Encrypted .json', exportEncrypted), I.archive),
      settingRow('Export', actionBtn('Bitwarden / CSV', openExport), I.exportIcon),
      settingRow('Import', actionBtn('From file…', openImport), I.importIcon),
      settingRow('Import 2FA codes', actionBtn('From authenticator…', openOtpImport), I.clock),
      // A backup restore replaces this vault's key, so it is only offered while there is nothing in it.
      ...(entries().length === 0 ? [settingRow('Restore', actionBtn('From backup file…', () => setView('restore', { mode: 'backup', back: 'settings' })), I.refresh)] : []),
    ),
    h('div', { class: 'ok-group-title', text: 'Danger zone' }),
    h('div', { class: 'ok-group glass' },
      settingRow('This device', actionBtn('Reset vault…', resetVault, true), I.trash),
      ...(ctx.user && firebaseReady() ? [settingRow('Cloud account', actionBtn('Delete account…', openDeleteAccountModal, true), I.warn)] : [])));

  const { header, footer } = shell({ title: 'Settings', back: () => setView('list') });
  root.append(header, h('main', { class: 'ok-body' }, body), footer);
}

/** After a sign-in from Settings: upload this vault to the account. */
async function connectCloud() {
  if (!ctx.vault.isUnlocked()) return;
  await ctx.cloudSync.moveToCloud(ctx.vault);
  toast('Vault is now syncing', 'success');
  trySync().catch(() => {});
  rerender();
}

/** Connect a vault that was made offline to an email account. Tests pass a fake `auth`. */
export function openEmailConnect(auth = { signIn: signInEmail, signUp: signUpEmail }) {
  let creating = false;
  let busy = false;
  const email = h('input', { class: 'nb-input', type: 'email', placeholder: 'you@example.com', 'aria-label': 'Email', autocomplete: 'email', 'data-autofocus': true });
  const pass = h('input', { class: 'nb-input', type: 'password', placeholder: 'Account password', 'aria-label': 'Account password', autocomplete: 'current-password', style: { marginTop: '10px' } });
  const err = h('div', { role: 'alert', style: { color: 'var(--nb-danger)', minHeight: '18px', fontSize: 'var(--nb-fs-xs)', margin: '8px 0' } });
  const go = h('button', { class: 'nb-btn nb-btn-primary nb-btn-block', text: 'Sign in', onclick: async () => {
    if (busy) return;
    if (!email.value.trim() || !pass.value) { err.textContent = 'Enter your email and password'; return; }
    busy = true; go.disabled = true; err.textContent = '';
    try {
      await (creating ? auth.signUp : auth.signIn)(email.value.trim(), pass.value);
      await connectCloud();
      m.close();
    } catch (e) {
      err.textContent = e.message || 'Sign-in failed. Try again.';
    } finally { busy = false; go.disabled = false; }
  } });
  const swap = h('button', { class: 'nb-btn nb-btn-ghost nb-btn-block', style: { marginTop: '8px' }, text: 'New here? Create account', onclick: () => {
    creating = !creating;
    go.textContent = creating ? 'Create account' : 'Sign in';
    swap.textContent = creating ? 'Have an account? Sign in' : 'New here? Create account';
    pass.setAttribute('autocomplete', creating ? 'new-password' : 'current-password');
  } });
  for (const box of [email, pass]) box.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } });
  const m = openModal([
    h('h3', { style: { fontFamily: 'var(--nb-font-display)', margin: '0 0 8px', textAlign: 'center' }, text: 'Connect cloud sync' }),
    h('p', { class: 'nb-muted', style: { fontSize: 'var(--nb-fs-sm)', lineHeight: '1.6', margin: '0 0 12px' },
      text: 'This is the password of your sync account, not your PIN. It cannot open your vault.' }),
    email, pass, err, go, swap,
  ]);
}

/* ---------- settings helpers ---------- */
function settingRow(label, control, icon = null) {
  return h('div', { class: 'ok-setting-row' },
    icon ? h('span', { class: 'ok-row-icon', html: icon }) : null,
    h('span', { style: { flex: '1', fontSize: 'var(--nb-fs-sm)' }, text: label }),
    control);
}
export function actionBtn(label, onclick, danger = false) {
  return h('button', { class: 'nb-btn nb-btn-sm ' + (danger ? 'nb-btn-danger' : 'nb-btn-glass'), text: label,
    onclick: () => onclick() }); // without the click event: some of these functions take an optional argument
}
function statusPill() {
  const color = { ok: 'var(--nb-success)', syncing: 'var(--nb-warning)', err: 'var(--nb-danger)' }[ctx.syncStatus] || 'var(--nb-cyan)';
  return h('span', { class: 'ok-confidence', style: { color }, text: syncLabel() });
}

function buildAccountCard() {
  if (!ctx.user || !firebaseReady()) {
    return h('div', { class: 'glass card', style: { padding: '16px', borderRadius: 'var(--nb-r-lg)', display: 'flex', alignItems: 'center', gap: '12px' } },
      h('div', { class: 'ok-acct-img', style: { width: '38px', height: '38px' }, html: I.cloud.replace('<svg ', '<svg width="18" height="18" ') }),
      h('div', { class: 'nb-col', style: { gap: '2px' } },
        h('b', { style: { fontSize: 'var(--nb-fs-sm)' }, text: 'Local vault' }),
        h('span', { class: 'nb-dim', style: { fontSize: 'var(--nb-fs-xs)' }, text: 'This vault lives on this device only.' })),
    );
  }
  return h('div', { class: 'glass card hoverable', style: { padding: '16px', borderRadius: 'var(--nb-r-lg)', display: 'flex', alignItems: 'center', gap: '13px' } },
    avatarImage(ctx.user.photoURL, (ctx.user.email || '?')[0].toUpperCase(), { class: 'ok-acct-img', style: { width: '44px', height: '44px', fontSize: '18px', borderRadius: '14px' } }),
    h('div', { class: 'nb-col nb-spacer', style: { gap: '2px', minWidth: 0 } },
      h('b', { style: { fontSize: 'var(--nb-fs-md)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        text: ctx.user.displayName || ctx.user.email }),
      ...(ctx.user.displayName ? [h('span', { class: 'nb-dim', style: { fontSize: 'var(--nb-fs-xs)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        text: ctx.user.email })] : [])),
    iconBtn(I.logout, 'Sign out', async () => {
      const okD = await confirmModal('Sign out? Your vault stays on this device; syncing pauses until you sign back in.', { confirmLabel: 'Sign out' });
      if (!okD) return;
      await signOutNow();
      rerender();
    }));
}
async function signOutNow() {
  const { signOutUser } = await import('../../lib/firebase.js');
  await signOutUser();
  toast('Signed out', 'info');
}

/* ---------- recovery key: make new words, check the old ones, remind ---------- */
const markRecoveryChecked = () => local().set({ [STORAGE_KEYS.LAST_RECOVERY_CHECK_AT]: new Date().toISOString() });

/**
 * Make a new 24-word key. The PIN is asked first. The new words are made but NOT
 * saved: the old words keep working until the user types three of the new ones
 * back and presses the button. Closing the window in between changes nothing.
 */
export function openNewRecoveryKey() {
  const pin = pinInput({ autoFocus: true, autoSubmit: false, onSubmit: () => goBtn.click() });
  const content = h('div', {},
    h('p', { class: 'nb-muted', style: { fontSize: 'var(--nb-fs-sm)', lineHeight: '1.6', margin: '4px 0 16px' },
      text: 'This makes 24 new words. Once you confirm them, your old words stop working. Your passwords stay as they are. Enter your PIN to continue.' }),
    pin.el);
  const goBtn = h('button', { class: 'nb-btn nb-btn-primary nb-btn-block', style: { marginTop: '16px' }, text: 'Continue',
      onclick: async (ev) => {
        const btn = ev.currentTarget;
        if (btn.disabled) return;
        btn.disabled = true;
        try {
          await checkPin(pin.value);
          const { recoveryMnemonic, commit } = await ctx.vault.prepareRecoveryKey();
          const { el } = recoveryReveal(recoveryMnemonic, {
            confirmLabel: 'I saved it. Activate the new key',
            onConfirmed: async () => {
              await commit();
              await markRecoveryChecked();
              m.close();
              toast('New recovery key is active. The old words no longer work.', 'success');
              scheduleSync(0);
            },
          });
          btn.remove();
          clear(content);
          content.append(
            h('p', { class: 'nb-muted', style: { fontSize: 'var(--nb-fs-sm)', lineHeight: '1.6', margin: '0 0 12px' },
              text: 'Write these down, offline. Until you press the button below, your old words still work. Keep this window open while you save them.' }),
            el);
        } catch (e) {
          btn.disabled = false;
          pin.reset();
          await showPinError(e);
        }
      } });
  const m = openModal([
    h('h3', { style: { fontFamily: 'var(--nb-font-display)', margin: '0 0 10px', textAlign: 'center' }, text: 'New recovery key' }),
    content,
    goBtn,
  ]);
}

/** Type the 24 words to find out whether they still open this vault. */
function openRecoveryCheck({ onChecked = null } = {}) {
  const box = h('textarea', { class: 'nb-textarea', rows: 4, spellcheck: 'false', autocomplete: 'off', placeholder: 'Type or paste your 24 words' });
  const msg = h('div', { style: { minHeight: '20px', fontSize: 'var(--nb-fs-sm)', margin: '8px 0', color: 'var(--nb-danger)' } });
  const checkBtn = h('button', { class: 'nb-btn nb-btn-primary nb-btn-block', text: 'Check',
      onclick: async () => {
        if (await ctx.vault.verifyRecoveryWords(box.value)) {
          await markRecoveryChecked();
          m.close();
          toast('Your words work.', 'success');
          onChecked?.();
        } else {
          msg.textContent = "Those words don't open this vault. Check the order and spelling, or make new words.";
        }
      } });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); checkBtn.click(); }
  });
  const m = openModal([
    h('h3', { style: { fontFamily: 'var(--nb-font-display)', margin: '0 0 10px', textAlign: 'center' }, text: 'Check my 24 words' }),
    h('p', { class: 'nb-muted', style: { fontSize: 'var(--nb-fs-sm)', lineHeight: '1.6', margin: '4px 0 12px' },
      text: 'OKey never keeps your words. Type them to see that you still have the right ones.' }),
    box, msg,
    checkBtn,
    h('button', { class: 'nb-btn nb-btn-ghost nb-btn-block', style: { marginTop: '8px' }, text: 'I lost them. Make new words.',
      onclick: () => { m.close(); openNewRecoveryKey(); } }),
  ]);
}

/** A small card on the vault list when it is time to check the words again (every 90 days). */
async function showRecoveryReminder(slot) {
  if (recoveryReminderDismissed) return;
  const last = (await local().get(STORAGE_KEYS.LAST_RECOVERY_CHECK_AT))[STORAGE_KEYS.LAST_RECOVERY_CHECK_AT];
  if (!recoveryCheckDue(last) || recoveryReminderDismissed) return;
  const card = h('div', { class: 'ok-group glass', style: { padding: '12px 14px', marginBottom: '10px' } },
    h('div', { style: { fontWeight: '700', fontSize: 'var(--nb-fs-sm)', marginBottom: '4px' }, text: 'Do you still have your 24 words?' }),
    h('div', { class: 'nb-muted', style: { fontSize: 'var(--nb-fs-xs)', lineHeight: '1.5', marginBottom: '10px' },
      text: 'They are the only way to open your vault on a new device.' }),
    h('div', { class: 'nb-row', style: { gap: '8px' } },
      h('button', { class: 'nb-btn nb-btn-primary nb-btn-sm', text: 'Check now', onclick: () => openRecoveryCheck({ onChecked: () => card.remove() }) }),
      h('button', { class: 'nb-btn nb-btn-ghost nb-btn-sm', text: 'Not now', onclick: () => { recoveryReminderDismissed = true; card.remove(); } })));
  slot.append(card);
}

function renderChangePin() {
  const first = { v: '' };
  const submitPin = () => goBtn.click();
  const pin1 = pinInput({ autoFocus: false, autoSubmit: false, onSubmit: submitPin });
  const pin2 = pinInput({ autoFocus: false, autoSubmit: false, onSubmit: submitPin });
  const cur = pinInput({ autoFocus: false, autoSubmit: false, onSubmit: submitPin });
  let stage = 'current';
  let busy = false; // a double click must not count one wrong PIN twice
  function bodyFor() {
    if (stage === 'current') return [h('p', { class: 'nb-muted', style: { textAlign: 'center', margin: '4px 0 16px', fontSize: 'var(--nb-fs-sm)' }, text: 'Confirm your current PIN first' }), cur.el];
    if (stage === 'new') return [h('p', { class: 'nb-muted', style: { textAlign: 'center', margin: '4px 0 16px', fontSize: 'var(--nb-fs-sm)' }, text: 'Choose your new PIN' }), pin1.el];
    return [h('p', { class: 'nb-muted', style: { textAlign: 'center', margin: '4px 0 16px', fontSize: 'var(--nb-fs-sm)' }, text: 'Once more to confirm' }), pin2.el];
  }
  const content = h('div', {}, ...bodyFor());
  const goBtn = h('button', { class: 'nb-btn nb-btn-primary nb-btn-block', style: { marginTop: '16px' }, text: 'Continue',
      onclick: async () => {
        if (busy) return;
        busy = true;
        try {
          if (stage === 'current') {
            await checkPin(cur.value);
            stage = 'new';
            clear(content); content.append(...bodyFor()); pin1.focusSoon();
          } else if (stage === 'new') {
            if (pin1.value.length < 4) return toast('4 digits needed', 'error');
            first.v = pin1.value;
            stage = 'confirm';
            backBtn.hidden = false;
            clear(content); content.append(...bodyFor()); pin2.focusSoon();
          } else {
            if (pin2.value !== first.v) { pin2.shake(); pin2.reset(); return toast('PINs do not match', 'error'); }
            await ctx.vault.changeMasterPassword(pin2.value);
            await cacheDek(ctx.vault.exportDek(), ctx.settings.autoLockTimeout);
            buzz([10, 30, 10]);
            m.close();
            toast('Master PIN changed', 'success');
            scheduleSync();
          }
        } catch (e2) { if (stage === 'current') cur.reset(); await showPinError(e2); }
        finally { busy = false; }
      } });
  // The typo can be in the first one, which nobody can see any more.
  const backBtn = h('button', { type: 'button', class: 'nb-btn nb-btn-ghost nb-btn-block', style: { marginTop: '8px' }, text: 'Choose another PIN', hidden: true, onclick: () => {
    if (busy) return;
    stage = 'new'; first.v = '';
    pin1.reset(); pin2.reset();
    backBtn.hidden = true;
    clear(content); content.append(...bodyFor()); pin1.focusSoon();
  } });
  const m = openModal([
    h('h3', { style: { fontFamily: 'var(--nb-font-display)', margin: '0 0 10px', textAlign: 'center' }, text: 'Change master PIN' }),
    content,
    goBtn,
    backBtn,
  ]);
  cur.focusSoon();
}

function exportEncrypted() {
  ctx.vault.exportRecords().then(async (recs) => {
    const c = await local().get([STORAGE_KEYS.VAULT_SALT, STORAGE_KEYS.KDF_PARAMS, STORAGE_KEYS.WRAPPED_BY_RECOVERY, STORAGE_KEYS.RECOVERY_VERSION]);
    downloadFile('okey-backup.json', IE.exportOkeyBackup({
      salt: c[STORAGE_KEYS.VAULT_SALT], kdfParams: c[STORAGE_KEYS.KDF_PARAMS],
      wrappedRecovery: c[STORAGE_KEYS.WRAPPED_BY_RECOVERY],
      recoveryVersion: Number(c[STORAGE_KEYS.RECOVERY_VERSION]) || 1,
      records: recs,
    }), () => toast('Encrypted backup saved', 'success'));
  }).catch((e) => toast(e.message || 'Backup failed', 'error'));
}

/** Say when a plaintext export leaves something out, so nobody deletes the original too early. */
function exportToast(done, list, kind) {
  const { items, what } = IE.notExported(list, kind);
  if (!items) return toast(done, 'success');
  return toast(`${done}. Not in it: ${joinWords(what)} (${items} item${items === 1 ? '' : 's'}). Use the encrypted backup to keep everything.`, 'info', 8000);
}

function openExport() {
  openModal([
    h('h3', { style: { fontFamily: 'var(--nb-font-display)', margin: '0 0 8px' }, text: 'Export vault' }),
    h('div', { class: 'ok-warn-box', style: { fontWeight: '600' }, text: 'These files contain UNENCRYPTED passwords. Store them safely and delete right after importing elsewhere.' }),
    h('button', { class: 'nb-btn nb-btn-glass nb-btn-block', style: { marginBottom: '8px' },
      onclick: () => { const list = entries(); downloadFile('okey-export.json', IE.exportBitwardenJson(list), () => exportToast('Bitwarden JSON saved', list, 'bitwarden')); } },
      h('span', { html: I.exportIcon }), 'Bitwarden JSON'),
    h('button', { class: 'nb-btn nb-btn-ghost nb-btn-block',
      onclick: () => { const list = entries(); downloadFile('okey-export.csv', IE.exportCsv(list), () => exportToast('CSV saved', list, 'csv')); } },
      h('span', { html: I.exportIcon }), 'CSV'),
  ]);
}

function openImport() {
  const file = h('input', { type: 'file', accept: '.csv,.json,.txt' });
  const fmt = dropdown({
    options: [
      { value: 'auto', label: 'Auto-detect' }, { value: 'okey', label: 'OKey CSV' }, { value: 'chrome', label: 'Chrome CSV' },
      { value: 'bitwarden', label: 'Bitwarden JSON' }, { value: 'lastpass', label: 'LastPass CSV' },
      { value: 'zoho', label: 'Zoho Vault CSV' }, { value: '1password', label: '1Password CSV' },
      { value: 'keepass', label: 'KeePass CSV' }, { value: 'otp', label: 'Authenticator (otpauth)' },
    ], value: 'auto', onchange: () => {},
  });
  const m = openModal([
    h('h3', { style: { fontFamily: 'var(--nb-font-display)', margin: '0 0 12px' }, text: 'Import logins' }),
    labeledField('Format', fmt.el),
    labeledField('File', file),
    h('button', { class: 'nb-btn nb-btn-primary nb-btn-block', style: { marginTop: '6px' },
      onclick: async (ev) => {
        const btn = ev.currentTarget;
        if (btn.disabled) return;
        const f = file.files?.[0];
        if (!f) return toast('Pick a file first', 'error');
        btn.disabled = true; // a second click would import everything twice
        try {
          const text = await f.text();
          const kind = fmt.value === 'auto' ? IE.sniffFormat(text) : fmt.value;
          const parserMap = {
            okey: IE.importOkeyCsv, chrome: IE.importChrome, bitwarden: IE.importBitwarden,
            lastpass: IE.importLastPass, zoho: IE.importZohoVault,
            '1password': IE.importOnePasswordCsv, keepass: IE.importKeePassCsv,
          };
          if (kind === 'otp') {
            const found = IE.readOtpLinks(text);
            const done = await saveOtpPlan(IE.planOtpImport(found.items, entries()), leftOut(found));
            if (done) { m.close(); scheduleSync(); setView('list'); } else btn.disabled = false;
            return;
          }
          const items = (parserMap[kind] || IE.importChrome)(text);
          // Rows the file parser dropped (no name and no site) count as skipped too.
          const isCsv = ['okey', 'chrome', 'lastpass', 'zoho', '1password', 'keepass'].includes(kind);
          const dropped = isCsv ? Math.max(0, IE.countCsvRows(text) - items.length) : 0;
          if (!items.length) {
            // Nothing to import is not a success. Keep the dialog so the user can pick another file or format.
            btn.disabled = false;
            return toast('No logins found. Check the file format.', 'error');
          }
          const { added: n, failed } = await ctx.vault.addEntries(items); // one save for the whole file
          const skipped = dropped + failed.length;
          const total = items.length + dropped;
          const refused = new Set(failed.map((f) => f.index));
          const lost = items.filter((it, i) => it.lostTotp && (!n || !refused.has(i))).length;
          const noCode = lost ? `. The 2FA key of ${lost} could not be used, so keep it in the old app` : '';
          const time = lost ? 8000 : undefined;
          if (!n) { btn.disabled = false; return toast(`No logins imported. ${String(failed[0]?.message || 'Check the file').replace(/\.$/, '')}${noCode}`, 'error', time); }
          m.close();
          if (skipped) toast(`Imported ${n} of ${total}. ${skipped} skipped: ${failed[0]?.message || 'no name or site'}${noCode}`, 'error', time);
          else toast('Imported ' + n + ' item' + (n === 1 ? '' : 's') + noCode, lost ? 'info' : 'success', time);
          scheduleSync(); setView('list');
        } catch (e2) { btn.disabled = false; toast('Import failed: ' + e2.message, 'error'); }
      } },
      h('span', { html: I.importIcon }), 'Import'),
  ]);
}

/** What an import of 2FA codes had to leave out, as sentences. */
function leftOut({ skipped, broken }) {
  return [
    skipped && `${skipped} account${skipped === 1 ? '' : 's'} left out: OKey only has codes that change with the clock.`,
    broken && `${broken === 1 ? 'One code is' : `${broken} codes are`} not complete. Copy or scan ${broken === 1 ? 'it' : 'them'} again.`,
  ].filter(Boolean);
}

/**
 * Save an import of 2FA codes and say what happened.
 * @param {ReturnType<typeof IE.planOtpImport>} plan
 * @param {string[]} [notes] what was left out before the plan was made
 * @returns {Promise<boolean>} was anything saved?
 */
async function saveOtpPlan(plan, notes = []) {
  const joins = plan.filter((p) => p.state === 'join');
  const fresh = plan.filter((p) => p.state === 'new').map((p) => p.item);
  const say = (text, type) => toast([text, ...notes].join(' '), type, notes.length ? 8000 : undefined);
  if (!joins.length && !fresh.length) {
    say(plan.length ? 'These 2FA codes are in OKey already.' : 'No 2FA codes were imported.', plan.length ? 'info' : 'error');
    return false;
  }
  const { added, changed = 0, failed } = await ctx.vault.addEntries(fresh, joins);
  const n = added + changed;
  if (!n) throw new Error(failed[0]?.message || 'Nothing was added');
  const joined = changed ? `, ${changed} joined a saved login` : '';
  const dot = notes.length ? '.' : '';
  if (failed.length) say(`Imported ${n} of ${n + failed.length}. ${failed.length} skipped: ${failed[0].message}${dot}`, 'error');
  else say(`Imported ${n} account${n === 1 ? '' : 's'}${joined}${dot}`, notes.length ? 'info' : 'success');
  return true;
}

/** "Scan with camera", or null outside the app. The phone's own scanner needs no camera permission and leaves no photo of the secret behind. */
function cameraButton(onText) {
  if (!nativePlugin()) return null;
  return h('button', { type: 'button', class: 'nb-btn nb-btn-ghost nb-btn-sm', text: t('qr.camera'), onclick: async () => {
    let text;
    try { ({ text } = await nativePlugin().scanQr()); } catch (e) {
      if (e?.code !== 'CANCELLED') toast(t('qr.cameraFailed'), 'error');
      return;
    }
    onText(text);
  } });
}

/** Many 2FA accounts at once: the QR codes of Google Authenticator by camera, as pictures, or as text. */
function openOtpImport() {
  const scanned = new Set();
  const box = h('textarea', { class: 'nb-textarea', rows: 3, spellcheck: 'false', autocomplete: 'off', 'aria-label': '2FA links',
    placeholder: 'otpauth-migration://… or otpauth://…' });
  const status = h('div', { role: 'status', style: { fontSize: 'var(--nb-fs-sm)', lineHeight: '1.5', margin: '10px 0' } });
  const go = h('button', { type: 'button', class: 'nb-btn nb-btn-primary nb-btn-block' });
  const read = () => {
    const found = IE.readOtpLinks([...scanned, box.value].join('\n'));
    return { ...found, plan: IE.planOtpImport(found.items, entries()) };
  };
  let busy = false;

  function paint() {
    const { items, plan, skipped, broken, parts, missing } = read();
    const n = plan.filter((p) => p.state !== 'have').length; // what the button does
    const what = { join: (p) => `joins your login ${p.into}`, have: () => 'already in OKey', new: () => 'new' };
    clear(status);
    if (items.length) status.append(
      h('strong', { text: `${items.length} account${items.length === 1 ? '' : 's'} found` }),
      h('div', { class: 'nb-muted', style: { maxHeight: '96px', overflowY: 'auto', margin: '2px 0 8px' } },
        ...plan.map((p) => h('div', { text: `${[p.item.siteName, p.item.username !== p.item.siteName && p.item.username].filter(Boolean).join(' · ')} (${what[p.state](p)})` }))));
    if (missing.length) status.append(h('div', { text: `Google split your accounts into ${parts} QR codes. Still missing: number ${missing.join(', ')}.` }));
    for (const text of leftOut({ skipped, broken })) status.append(h('div', { text }));
    go.textContent = n ? `Import ${n} account${n === 1 ? '' : 's'}` : 'Import';
    go.disabled = busy || !n;
  }
  /** @returns {boolean} was there a 2FA code in it? */
  function add(text) {
    const one = IE.readOtpLinks(text);
    if (!one.items.length && !one.skipped) return false;
    scanned.add(text);
    paint();
    return true;
  }

  const camera = cameraButton((text) => { if (!add(text)) toast('That is not a 2FA code', 'error'); });
  const pictures = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  pictures.addEventListener('change', async () => {
    const files = [...(pictures.files || [])];
    pictures.value = '';
    let none = 0;
    for (const file of files) if (!add(await readOtpQr(file).catch(() => ''))) none++;
    if (none) toast(files.length === 1 ? 'No 2FA code found in that picture' : `No 2FA code found in ${none} of ${files.length} pictures`, 'error');
  });
  const pick = isQrScanSupported()
    ? h('button', { type: 'button', class: 'nb-btn nb-btn-glass nb-btn-sm', text: 'Choose pictures', onclick: () => pictures.click() })
    : null;
  box.addEventListener('input', paint);
  go.addEventListener('click', async () => {
    const { plan } = read();
    if (busy || !plan.some((p) => p.state !== 'have')) return;
    busy = true; go.disabled = true; // a second click would import everything twice
    try {
      await saveOtpPlan(plan);
      m.close();
      scheduleSync(); setView('list');
    } catch (e) {
      busy = false; paint();
      toast('Import failed: ' + e.message, 'error');
    }
  });
  const m = openModal([
    h('h3', { style: { fontFamily: 'var(--nb-font-display)', margin: '0 0 8px' }, text: 'Import 2FA codes' }),
    h('p', { class: 'nb-muted', style: { fontSize: 'var(--nb-fs-sm)', lineHeight: '1.5', margin: '0 0 12px' },
      text: 'In Google Authenticator open the menu, then Transfer accounts, Export accounts. Add every QR code it shows. They are read on this device only.' }),
    h('div', { class: 'nb-row', style: { gap: '8px', marginBottom: '10px' } }, ...[camera, pick, pictures].filter(Boolean)),
    labeledField('Or paste the text of the QR code', box),
    status,
    go,
  ]);
  paint();
}

async function resetVault() {
  const okD = await confirmModal(
    'Reset the vault on THIS DEVICE only? All local secrets are erased. Cloud copies and backups are untouched.',
    { danger: true, confirmLabel: 'Erase local vault' });
  if (!okD) return;
  buzz(40);
  await saveLocalSettings({ biometricEnabled: false }).catch(() => {});
  await eraseLocalVault();
  if (ctx.user) await signOutUser().catch(() => {});
  toast('Device vault reset', 'success');
  setView('welcome');
}

/**
 * Full re-key: prepare new DEK, re-encrypt entries and replace cloud meta only
 * AFTER the user confirms they saved the 24 new recovery words. Old words and
 * keys remain active if the dialog is closed early.
 */
export function openRekeyModal() {
  const pin = pinInput({ autoFocus: true, autoSubmit: false, onSubmit: () => btn.click() });
  const content = h('div', {},
    h('p', { class: 'nb-muted', style: { fontSize: 'var(--nb-fs-sm)', lineHeight: '1.6', margin: '4px 0 16px' },
      text: 'This creates a new encryption key, re-encrypts every login, and gives you 24 new recovery words. Once you confirm them, your old words and biometric unlock stop working. Enter your current PIN to continue.' }),
    pin.el);
  const btn = h('button', { type: 'button', class: 'nb-btn nb-btn-primary nb-btn-block', style: { marginTop: '16px' }, text: 'Rekey vault' });
  let busy = false;
  let pendingRekey = null;
  const m = openModal([
    h('h3', { style: { fontFamily: 'var(--nb-font-display)', margin: '0 0 10px', textAlign: 'center' }, text: 'Rekey vault' }),
    content,
    btn,
  ], { onClose: () => { pendingRekey?.discard(); pendingRekey = null; } });
  btn.addEventListener('click', async () => {
    if (busy) return;
    busy = true; btn.disabled = true; btn.textContent = 'Preparing…';
    try {
      await checkPin(pin.value);
      pendingRekey = await ctx.vault.prepareRekey(pin.value);
      const { recoveryMnemonic, commit } = pendingRekey;
      const { el } = recoveryReveal(recoveryMnemonic, {
        confirmLabel: 'I saved the new words',
        onConfirmed: async () => {
          await commit();
          pendingRekey = null;
          lockOtherWindows(); // they hold the old key
          await cacheDek(ctx.vault.exportDek(), ctx.settings.autoLockTimeout);
          const hadBio = !!ctx.settings.biometricEnabled;
          if (hadBio) await saveSettings({ biometricEnabled: false }).catch(() => {});
          await markRecoveryChecked();
          let cloudWarning = '';
          if (ctx.user && ctx.cloudSync) {
            try {
              await ctx.cloudSync.rekeyCloud(ctx.vault);
            } catch (e) {
              cloudWarning = ` Cloud replace failed (${e?.message || 'offline'}). Run Sync once online to finish.`;
            }
          }
          const bioNote = hadBio ? ' Turn biometric unlock back on in Settings if needed.' : '';
          m.close();
          toast(cloudWarning ? `Vault rekeyed.${cloudWarning}${bioNote}` : `Vault rekeyed and updated.${bioNote}`, cloudWarning ? 'error' : 'success', cloudWarning ? 6000 : 2400);
        },
      });
      btn.remove();
      clear(content);
      content.append(
        h('p', { class: 'nb-muted', style: { fontSize: 'var(--nb-fs-sm)', lineHeight: '1.6', margin: '0 0 12px' },
          text: 'Save these 24 new words offline before confirming. Until you confirm, your old words and key stay active.' }),
        el);
    } catch (e) {
      busy = false; btn.disabled = false; btn.textContent = 'Rekey vault';
      pin.reset();
      await showPinError(e);
    }
  });
}

/**
 * In-app account deletion. Re-authenticates FIRST so nothing is deleted if auth fails,
 * then deletes cloud entries, settings, meta, user doc, Auth account, and local vault.
 */
export async function openDeleteAccountModal(authOverride = null) {
  const { getAuthProviders, reauthenticateUser, deleteAuthUser } = authOverride || await import('../../lib/firebase.js');
  const inExt = authOverride?.isExtension ?? isExtensionContext();
  const usesPassword = getAuthProviders().includes('password');
  if (!usesPassword && inExt) {
    const m = openModal([
      h('h3', { style: { fontFamily: 'var(--nb-font-display)', margin: '0 0 10px', textAlign: 'center' }, text: 'Delete account' }),
      h('p', { class: 'nb-muted', style: { fontSize: 'var(--nb-fs-sm)', lineHeight: '1.6', margin: '0 0 16px' },
        text: 'Google re-login for account deletion is not available in the extension popup. Open the OKey web app to delete your account.' }),
      h('button', { type: 'button', class: 'nb-btn nb-btn-primary nb-btn-block', text: 'Close', onclick: () => m.close() }),
    ]);
    return;
  }
  const pw = usesPassword ? h('input', {
    class: 'nb-input', type: 'password', autocomplete: 'current-password',
    placeholder: 'Account password', 'aria-label': 'Account password',
  }) : null;
  const confirmBox = h('input', {
    class: 'nb-input', type: 'text', autocomplete: 'off', spellcheck: 'false',
    placeholder: 'DELETE', 'aria-label': 'Type DELETE to confirm',
  });
  const del = h('button', { type: 'button', class: 'nb-btn nb-btn-danger nb-btn-block', text: 'Delete account forever' });
  del.disabled = true;
  let busy = false;
  const syncBtn = () => {
    const typed = confirmBox.value.trim() === 'DELETE';
    const hasPw = !usesPassword || !!pw.value;
    del.disabled = busy || !typed || !hasPw;
  };
  confirmBox.addEventListener('input', syncBtn);
  pw?.addEventListener('input', syncBtn);

  const m = openModal([
    h('h3', { style: { fontFamily: 'var(--nb-font-display)', margin: '0 0 10px', textAlign: 'center' }, text: 'Delete account?' }),
    h('div', { class: 'ok-warn-box', text: 'This cannot be undone. It permanently deletes your cloud logins, your account, and your vault on this device.' }),
    ...(usesPassword ? [labeledField('Confirm account password', pw)] : [
      h('p', { class: 'nb-muted', style: { fontSize: 'var(--nb-fs-sm)', lineHeight: '1.5', margin: '0 0 12px' },
        text: 'You will be asked to confirm with Google before anything is deleted.' }),
    ]),
    labeledField('Type DELETE to confirm', confirmBox),
    del,
    h('button', { type: 'button', class: 'nb-btn nb-btn-ghost nb-btn-block', style: { marginTop: '8px' }, text: 'Cancel', onclick: () => m.close() }),
  ], { canClose: () => !busy });

  let cloudDeleted = false;
  del.addEventListener('click', async () => {
    if (busy || del.disabled) return;
    busy = true; del.disabled = true; del.textContent = 'Deleting…';
    ctx.deletingAccount = true;
    try {
      await reauthenticateUser({ password: pw?.value || '' });
      await trySync(); // starts nothing now, only waits for a sync that is already running
      if (ctx.cloudSync) {
        // Also on a retry: a sync since the first try may have uploaded the vault again.
        await ctx.cloudSync.deleteAccount();
        cloudDeleted = true;
      }
      await deleteAuthUser();
      await saveLocalSettings({ biometricEnabled: false }).catch(() => {});
      busy = false;
      m.close();
      await eraseLocalVault();
      toast('Account and vault deleted', 'success');
      setView('welcome');
    } catch (e) {
      busy = false;
      del.textContent = cloudDeleted ? 'Retry account deletion' : 'Delete account forever';
      syncBtn();
      toast(cloudDeleted
        ? `Cloud data deleted, but finishing login removal failed (${e?.message || 'network'}). Click Retry account deletion.`
        : (e?.message || 'Could not delete account'), 'error');
    } finally {
      ctx.deletingAccount = false;
    }
  });
}

/** Read-only list of devices that synced with this account. */
export async function openDevicesModal() {
  const listEl = h('div', { class: 'ok-group' },
    h('div', { class: 'ok-setting-row' }, h('span', { class: 'nb-muted', style: { fontSize: 'var(--nb-fs-sm)' }, text: 'Loading devices…' })));
  const m = openModal([
    h('h3', { style: { fontFamily: 'var(--nb-font-display)', margin: '0 0 8px', textAlign: 'center' }, text: 'Synced devices' }),
    h('p', { class: 'nb-muted', style: { fontSize: 'var(--nb-fs-xs)', lineHeight: '1.5', margin: '0 0 12px', textAlign: 'center' },
      text: 'Read-only list of devices that synced with this account.' }),
    listEl,
    h('button', { type: 'button', class: 'nb-btn nb-btn-ghost nb-btn-block', style: { marginTop: '12px' }, text: 'Close', onclick: () => m.close() }),
  ]);
  if (!ctx.cloudSync) {
    clear(listEl);
    listEl.append(h('div', { class: 'ok-setting-row' },
      h('span', { class: 'nb-muted', style: { fontSize: 'var(--nb-fs-sm)' }, text: 'Sign in to cloud sync to view synced devices.' })));
    return;
  }
  try {
    const thisId = (await local().get(STORAGE_KEYS.DEVICE_ID))[STORAGE_KEYS.DEVICE_ID] || '';
    const devices = await ctx.cloudSync.listDevices();
    clear(listEl);
    if (!devices.length) {
      listEl.append(h('div', { class: 'ok-setting-row' },
        h('span', { class: 'nb-muted', style: { fontSize: 'var(--nb-fs-sm)' }, text: 'No devices recorded yet. Run a sync first.' })));
      return;
    }
    for (const d of devices) {
      const seen = Date.parse(d.lastSeenAt || '');
      const label = Number.isFinite(seen) ? timeAgo(seen) : 'unknown';
      listEl.append(h('div', { class: 'ok-setting-row' },
        h('div', { class: 'nb-col nb-spacer', style: { gap: '2px', minWidth: '0' } },
          h('span', { style: { fontSize: 'var(--nb-fs-sm)', fontWeight: '700' }, text: d.name || 'OKey device' }),
          h('span', { class: 'nb-dim', style: { fontSize: 'var(--nb-fs-xs)' }, text: `${d.platform || 'Unknown'} · Last seen ${label}` })),
        d.id === thisId ? h('span', { class: 'ok-health-badge ok-health-ok', text: 'This device' }) : null));
    }
  } catch (e) {
    clear(listEl);
    listEl.append(h('div', { class: 'ok-setting-row' },
      h('span', { style: { fontSize: 'var(--nb-fs-sm)', color: 'var(--nb-danger)' }, text: e?.message || 'Could not load devices.' })));
  }
}
