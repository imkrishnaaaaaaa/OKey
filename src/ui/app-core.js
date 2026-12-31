/**
 * OKey 2.0 — popup application shell.
 * Owns global state, view routing, auth/sync wiring.
 * Screens live in ./views-auth.js and ./views-vault.js.
 */

import { createCloudSync } from '../lib/cloud-sync-factory.js';
import { DEFAULT_SETTINGS, STORAGE_KEYS } from '../core/constants.js';
import { sanitizeSettings } from '../core/settings.js';
import { getCachedDek, touchSession, clearSession } from './session-neutral.js';
export { touchSession, clearSession };
export { setSessionBridge } from './session-neutral.js';
import { firebaseReady, onAuthChanged, signOutUser, getCurrentUser } from '../lib/firebase.js';
import { FIREBASE_CONFIG } from '../lib/firebase-config.js';
import { h, clear, toast, clearToast, buzz, closeModal, confirmModal, setClipboardPolicy, isModalOpen, avatarImage } from './kit.js';
import { hashFor, viewFromHash } from './route.js';
import { createIdleTimer } from './idle.js';
import { I } from './icons.js';
import { renderWelcome, renderOnboarding, renderLock, renderRestore } from '../extension/ui/views-auth.js';
import { renderVaultList, renderDetail, renderEdit, renderGenerator, renderSettings, renderEmptyPane, resetVaultViewState, refreshVaultList }
  from '../extension/ui/views-vault.js';
import { renderHealth } from '../extension/ui/views-health.js';
import { renderDiagnostics } from '../extension/ui/views-diagnostics.js';
import { recordSyncError } from '../core/diagnostics.js';
import { disableBiometricUnlock } from '../core/biometric.js';

let local = null; // set by attachCore()

export const ctx = {
  store: null,
  vault: null,
  settings: { ...DEFAULT_SETTINGS },
  user: null,
  cloudSync: null,
  syncStatus: 'idle', // idle | syncing | ok | err | off
  syncError: null, // { code, message } of the last failed sync
  lastSyncAt: 0, // when the last sync worked, for "Last synced 2 min ago" in Settings
  syncNote: '', // a short warning after a sync that worked, for example logins the cloud refused
};

/**
 * Platform shells MUST call this before mountCore().
 * @param {{ storage: import('../core/adapters.js').StorageAdapter,
 *           vault: import('../core/vault.js').Vault }} p
 */
export function attachCore({ storage, vault }) {
  if (!storage || !vault) throw new Error('attachCore requires storage and vault');
  ctx.store = storage;
  local = storage;
  ctx.vault = vault;
  unsaved = null;
}

/* ---------- cloud wiring ---------- */
function buildCloud() {
  if (!firebaseReady()) return null;
  ctx.cloudSync = createCloudSync({ store: local, projectId: FIREBASE_CONFIG.projectId, emulatorHost: FIREBASE_CONFIG.emulatorHost, getUser: getCurrentUser });
  return ctx.cloudSync;
}

/* ---------- theme (Bloom is the one and only) ---------- */
export function applyTheme() {
  document.documentElement.setAttribute('data-theme', 'light');
}

let settingsEdits = 0; // counts changes, so a pull that is already running can see it is out of date

export async function saveLocalSettings(patch) {
  await storeSettings(patch);
}

/** Save the settings with `patch`, and take it back when that fails. Otherwise a switch shows something that is not saved. */
async function storeSettings(patch, extra = {}) {
  settingsEdits++;
  const before = ctx.settings;
  const next = ctx.settings = sanitizeSettings(patch, before);
  try {
    await local.set({ [STORAGE_KEYS.SETTINGS]: next, ...extra });
  } catch (err) {
    if (ctx.settings === next) ctx.settings = before;
    throw err;
  }
}

export async function saveSettings(patch) {
  const uid = ctx.user?.uid;
  // The mark stays until the cloud has the change. Tie it to the uid so another account never pushes it.
  await storeSettings(patch, uid ? { [STORAGE_KEYS.SETTINGS_PENDING]: { uid, mark: `${Date.now()}-${settingsEdits + 1}` } } : {});
  if (uid) layout.onChange?.();
  pushPendingSettings().catch(() => {}); // the next sync tries again
}

async function pushPendingSettings(uid = ctx.user?.uid) {
  if (!uid || !ctx.cloudSync || ctx.user?.uid !== uid) return;
  const read = async () => (await local.get(STORAGE_KEYS.SETTINGS_PENDING))[STORAGE_KEYS.SETTINGS_PENDING];
  const pending = await read();
  if (!pending || typeof pending !== 'object' || pending.uid !== uid || !pending.mark) return;
  await ctx.cloudSync.pushSettings(ctx.settings);
  const latest = await read();
  if (latest && latest.uid === pending.uid && latest.mark === pending.mark) {
    await local.remove(STORAGE_KEYS.SETTINGS_PENDING);
  }
}

/* ---------- view router ---------- */
let currentView = null;
let currentArgs = [];

// Switched on by the PWA entry only. The extension never calls configureShell, so
// its popup keeps one screen at a time and does not touch the address bar.
const layout = { routing: false, twoPane: () => false, webApp: false, onFirstOpen: null, picker: null, onChange: null };
let routingBound = false;
const VIEWS = {
  welcome: renderWelcome, onboarding: renderOnboarding, restore: renderRestore, lock: renderLock,
  list: renderVaultList, detail: renderDetail, edit: renderEdit,
  generator: renderGenerator, settings: renderSettings, health: renderHealth, diagnostics: renderDiagnostics,
};
const RIGHT_PANE_VIEWS = new Set(['detail', 'edit', 'generator', 'settings', 'health', 'diagnostics']);
// How deep a screen lies. Going deeper comes in from the right, going back from the left.
const DEPTH = { list: 1, detail: 2, generator: 2, settings: 2, edit: 3, health: 3, diagnostics: 3 };
const APP_VIEWS = new Set(['list', ...RIGHT_PANE_VIEWS]);
let split = null; // { el, left, right } while two panes are on screen

/**
 * @param {{ routing?: boolean, twoPane?: () => boolean, webApp?: boolean, onFirstOpen?: () => void, picker?: ((c: object, root: HTMLElement) => void) | null, onChange?: (() => void) | null }} opts
 *   webApp: the PWA. A web page cannot fill other sites, so page-filling settings are hidden.
 *   routing: unlocked screens get addresses (#/item/<id>) so reload and Back work.
 *   twoPane: true when the window is wide enough for a list and a detail side by side.
 *   onFirstOpen: runs once, when the first unlocked screen shows. From then on there is a vault to protect.
 *   onChange: runs at every change that has to be synced. The popup tells its worker, which outlives it.
 *   picker: Android autofill. This one screen replaces every screen except the lock screen.
 */
export function configureShell({ routing = false, twoPane = () => false, webApp = false, onFirstOpen = null, picker = null, onChange = null } = {}) {
  layout.routing = routing;
  layout.webApp = webApp;
  layout.twoPane = twoPane;
  layout.onFirstOpen = onFirstOpen;
  layout.picker = picker;
  layout.onChange = onChange;
  if (routing && !routingBound) {
    routingBound = true;
    addEventListener('popstate', () => {
      if (!ctx.vault?.isUnlocked()) return; // the lock screen has no address
      const { view, args } = viewFromHash(location.hash);
      if (!unsaved?.()) return render(view, args);
      // The address has already changed. Put the one of the form back, and ask.
      const target = location.hash;
      history.pushState(null, '', hashFor(currentView, currentArgs));
      leaveForm(() => { history.replaceState(null, '', target); render(view, args); });
    });
  }
}

// Set by a form while it is on screen: has the user changed something that is not saved?
let unsaved = null;
/** @param {() => boolean} changed asked before another screen takes the place of this one */
export function guardLeaving(changed) { unsaved = changed; }

/** Ask before a changed form is thrown away. Runs `leave` only when the user presses Discard. */
async function leaveForm(leave) {
  const form = unsaved;
  if (!await confirmModal('Discard your changes? What you typed is not saved.', { danger: true, confirmLabel: 'Discard' })) return;
  if (unsaved === form) unsaved = null;
  leave();
}

/** Show a screen, and give it an address when routing is on. */
export function setView(name, ...args) {
  if (APP_VIEWS.has(name) && !ctx.vault?.isUnlocked()) return render('lock', []);
  // Locking never waits for an answer.
  if (unsaved?.() && APP_VIEWS.has(name)) { leaveForm(() => setView(name, ...args)); return; }
  if (layout.routing) {
    const hash = hashFor(name, args);
    if (hash && hash !== location.hash) history.pushState(null, '', hash);
  }
  render(name, args);
}

/** After unlocking: go to the screen in the address (a reload keeps the open item), else the list. */
export function goHome() {
  const { view, args } = layout.routing ? viewFromHash(location.hash) : { view: 'list', args: [] };
  render(view, args);
}

/** The window crossed the two-pane breakpoint: draw the current screen again in the right layout. */
export function relayout() {
  if (!APP_VIEWS.has(currentView)) return;
  if (unsaved?.()) moveForm();
  else render(currentView, currentArgs);
}

/** Drawing a changed form again would empty it, so the same elements go to their new place. */
function moveForm() {
  const app = document.getElementById('app');
  const form = [...(split ? split.right : app).children];
  const header = form.find((n) => n.classList?.contains('ok-header')) || form[0];
  const footer = form.find((n) => n.classList?.contains('ok-footer'));
  const body = form.filter((n) => n !== footer);
  if (layout.twoPane()) {
    buildSplit(app);
    clear(split.right);
    split.right.append(...body);
    return;
  }
  const winFooter = [...app.children].find((n) => n.classList?.contains('ok-footer')) || footer;
  split = null;
  document.body?.classList?.toggle('ok-has-split', false);
  clear(app);
  app.append(...body);
  if (winFooter) { app.append(winFooter); adoptFooter(winFooter); }
  // It was made for a wide window, where the list beside it needs no Back arrow.
  if (header && ![...header.children].some((n) => n.getAttribute?.('aria-label') === 'Back')) {
    const goBack = header._back || (() => setView('list'));
    header.replaceChildren(h('button', { class: 'nb-icon-btn', 'aria-label': 'Back', html: I.back, onclick: goBack }), ...header.children);
  }
}

function render(name, args) {
  const fn = layout.picker && name !== 'lock' ? layout.picker : VIEWS[name];
  if (!fn) return;
  unsaved = null;
  const way = name === currentView ? '' : (DEPTH[name] ?? 0) >= (DEPTH[currentView] ?? 0) ? 'nb-deeper' : 'nb-back';
  currentView = name;
  currentArgs = args;
  ctx.selectedId = (name === 'detail' || name === 'edit') ? args[0] ?? null : null;
  if (APP_VIEWS.has(name) && layout.onFirstOpen) {
    const run = layout.onFirstOpen;
    layout.onFirstOpen = null;
    run();
  }
  const app = document.getElementById('app');
  if (APP_VIEWS.has(name) && layout.twoPane()) return renderSplit(app, name, args, fn);
  split = null;
  document.body?.classList?.toggle('ok-has-split', false);
  clear(app);
  fn(ctx, app, ...args);
  if (!way) return;
  // The page moves in the direction the user went. The bottom bar is the same on every screen, so it stays.
  for (const child of app.children) {
    if (child.classList?.contains('ok-footer')) continue;
    if (child.classList?.contains('ok-header')) { child.classList.add('nb-appear'); continue; }
    child.classList?.add('nb-view');
    if (APP_VIEWS.has(name)) child.classList?.add(way);
  }
}

/** List on the left (kept, so its search text stays), the chosen screen on the right. */
function renderSplit(app, name, args, fn) {
  if (!split || !app.contains(split.el)) buildSplit(app);
  else refreshVaultList(); // marks the selected row and picks up edits
  clear(split.right);
  if (name === 'list') renderEmptyPane(ctx, split.right);
  else fn(ctx, split.right, ...args);
}

function buildSplit(app) {
  clear(app);
  const left = h('section', { class: 'ok-pane ok-pane-list' });
  const right = h('section', { class: 'ok-pane ok-pane-main' });
  const el = h('div', { class: 'ok-split' }, left, right);
  app.append(el);
  split = { el, left, right };
  document.body?.classList?.toggle('ok-has-split', true);
  renderVaultList(ctx, left);
  // The footer belongs to the window, not the list column.
  const footer = left.find
    ? left.find((n) => n.classList?.contains('ok-footer'))
    : left.querySelector('.ok-footer');
  if (footer) { app.append(footer); adoptFooter(footer); }
}

// Escape closes the open item/sub-view unless a dialog or the account menu wants the key.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !isModalOpen() && !acctOpen && RIGHT_PANE_VIEWS.has(currentView)) setView('list');
});

/** Is this the PWA (no page filling), not the extension? */
export const isWebApp = () => layout.webApp;

export function rerender() { if (currentView && !unsaved?.()) render(currentView, currentArgs); }

/* ---------- sync ---------- */
let syncTimer = null;
const SYNC_AFTER_AWAY_MS = 5 * 60_000;
function setSyncStatus(s) {
  ctx.syncStatus = s;
  document.dispatchEvent(new CustomEvent('okey-sync-status'));
}

// One sync at a time. A call made while one runs does not start a second at once, but it is
// remembered: when the running one ends, one more runs, so a change made meanwhile is not left behind.
let syncRun = null;
let syncAgain = false;
export function trySync(reason = '') {
  // While the account is being deleted a new sync would upload the vault again. A running one is still returned.
  if (ctx.deletingAccount) return syncRun || Promise.resolve();
  if (layout.picker) return Promise.resolve(); // it lives for a few seconds. The app itself syncs.
  if (!ctx.cloudSync || !ctx.user || !ctx.vault.isUnlocked()) return Promise.resolve();
  // Only a call that says something changed asks for another run. A double click on "Sync now" does not.
  if (syncRun) { if (reason === 'change') syncAgain = true; return syncRun; }
  syncRun = (async () => {
    try {
      do { syncAgain = false; await runSync(reason); } while (syncAgain);
    } finally { syncRun = null; }
  })();
  return syncRun;
}

/** Our own unsent change goes first, then the cloud's copy comes in. */
async function syncSettings(uid) {
  await pushPendingSettings(uid);
  if (ctx.user?.uid !== uid) return;
  const edits = settingsEdits;
  await ctx.cloudSync.pullSettings(ctx.settings, {
    apply: (merged) => {
      if (edits !== settingsEdits || ctx.user?.uid !== uid) return; // changed while the pull was running
      ctx.settings = merged;
      local.set({ [STORAGE_KEYS.SETTINGS]: merged });
      applyTheme();
    },
  });
}

async function runSync(reason) {
  clearTimeout(syncTimer);
  const uid = ctx.user?.uid;
  setSyncStatus('syncing');
  try {
    const result = await ctx.cloudSync.sync(ctx.vault);
    if (ctx.user?.uid !== uid) return;
    const note = [];
    const n = result?.skipped?.length || 0;
    if (n) note.push(`${n} login${n === 1 ? '' : 's'} could not be synced`);
    // Settings are not worth failing the whole sync for, but say so.
    await syncSettings(uid).catch(() => note.push('settings could not be updated'));
    if (ctx.user?.uid !== uid) return;
    ctx.syncError = null;
    ctx.lastSyncAt = Date.now();
    local.set({ [STORAGE_KEYS.LAST_SYNC_AT]: { uid, at: ctx.lastSyncAt } }).catch(() => {});
    ctx.syncNote = note.join(', ');
    setSyncStatus('ok');
    if (reason === 'manual') toast('Synced', 'success');
    if (currentView === 'list') refreshVaultList();
  } catch (e) {
    if (ctx.user?.uid !== uid) return;
    ctx.syncError = { code: e.code || '', message: e.message || '' };
    ctx.syncNote = '';
    recordSyncError(local, !!ctx.settings.diagnosticsEnabled, e.code || 'SYNC_ERROR').catch(() => {});
    setSyncStatus(e.code === 'NOT_SIGNED_IN' ? 'off' : 'err');
  }
}

/** Something was changed. Sync after a pause, so that a few changes go out together. */
export function scheduleSync(delay = 6000) {
  layout.onChange?.(); // this window can close before the pause is over
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => trySync('change'), delay);
}

/* ---------- shared chrome for unlocked screens ---------- */
// One listener for the whole app, repainting whichever header is on screen now.
// A listener per header would pile up and keep every old screen alive.
let syncTarget = null; // { dot, label } of the footer that is on screen
document.addEventListener('okey-sync-status', () => { if (syncTarget) paintSync(syncTarget); });

/** Say which footer is shown. In two panes the newest one built is a hidden one. */
export function adoptFooter(footer) {
  if (!footer?._sync) return;
  syncTarget = footer._sync;
  paintSync(syncTarget);
}

export function shell({ active = '', title = null, back = null, actions = [] } = {}) {
  const acctChip = buildAcctChip();
  const header = h('header', { class: 'ok-header' },
    back && !layout.twoPane()
      ? h('button', { class: 'nb-icon-btn', 'aria-label': 'Back', html: I.back, onclick: back })
      : (back ? null : h('div', { class: 'ok-logo' }, h('span', { html: I.logo }), 'OKey')),
    title ? h('div', { class: 'nb-spacer nb-col', style: { alignItems: 'flex-start', minWidth: '0' } },
      h('span', { class: 'ok-header-title', style: { fontFamily: 'var(--nb-font-display)', fontWeight: '700', fontSize: 'var(--nb-fs-lg)' }, text: title })) : h('div', { class: 'nb-spacer' }),
    ...actions,
  );
  // The account chip lives on the vault home only — sub-screens are tight.
  header._back = back;
  if (!title) header.append(acctChip);

  const dot = h('span', { class: 'ok-dot' });
  const label = h('span', { class: 'sync-label', text: syncLabel() });
  const footer = h('footer', { class: 'ok-footer' },
    dot,
    h('button', {
      class: 'nb-btn-ghost nb-icon-btn', style: { width: '44px', height: '44px' },
      'aria-label': 'Sync now', html: I.refresh,
      onclick: (ev) => {
        const btn = ev.currentTarget; // the event forgets it once the click is over
        btn.classList.add('nb-spin');
        trySync('manual').finally(() => btn.classList.remove('nb-spin'));
      },
    }),
    label,
    h('div', { class: 'nb-spacer' }),
    h('button', { class: 'nb-icon-btn', style: { width: '44px', height: '44px' }, 'aria-label': 'Lock vault', html: I.lock,
      onclick: () => lockNow() }),
  );
  footer._sync = { dot, label };
  adoptFooter(footer);
  return { header, footer };
}

function paintSync({ dot, label }) {
  dot.className = 'ok-dot' + ({ ok: ' ok', syncing: ' syncing', err: ' err' }[ctx.syncStatus] || '');
  label.textContent = syncLabel();
}
export function syncLabel() {
  if (ctx.syncStatus === 'err') {
    const { code, message } = ctx.syncError || {};
    if (code === 'VAULT_EXISTS') return 'This account has a different vault';
    if (!code || code === 'NETWORK') return 'Offline — will retry';
    return `Sync problem: ${String(message).slice(0, 60)}`;
  }
  if (ctx.syncStatus === 'ok' && ctx.syncNote) return `Synced. ${ctx.syncNote}`;
  return { ok: 'Synced', syncing: 'Syncing…', off: 'Local only' }[ctx.syncStatus]
    || (ctx.user ? 'Signed in' : 'Local only');
}

let acctOpen = false;
let closeAcctMenu = null;
function buildAcctChip() {
  if (!ctx.user) {
    return h('button', {
      class: 'ok-acct', title: 'Sign in to sync',
      onclick: () => setView('settings'),
    },
      h('span', { class: 'ok-acct-img', html: I.cloud.replace('<svg ', '<svg width="13" height="13" ') }),
      h('span', { class: 'ok-acct-mail', text: 'Sign in' }));
  }
  const initial = (ctx.user.displayName || ctx.user.email || '?')[0].toUpperCase();
  return h('button', {
    class: 'ok-acct', title: ctx.user.email,
    onclick: async (e) => {
      if (acctOpen) return;
      acctOpen = true;
      const menu = h('div', { class: 'nb-menu', style: { position: 'fixed', top: '52px', right: '14px', left: 'auto', maxWidth: '220px' } },
        h('div', { style: { padding: '8px 12px', fontSize: 'var(--nb-fs-xs)', color: 'var(--nb-text-dim)', overflow: 'hidden', textOverflow: 'ellipsis' }, text: ctx.user.email }),
        h('button', { class: 'nb-option', text: 'Settings', onclick: () => { acctOpen = false; m.close(); setView('settings'); } }),
        h('button', { class: 'nb-option', text: 'Sign out', onclick: async () => {
          acctOpen = false; m.close();
          await signOutUser(); toast('Signed out', 'info');
        } }),
      );
      const m = openMenuShell(menu);
      e.stopPropagation();
    },
  },
    avatarImage(ctx.user.photoURL, initial, { class: 'ok-acct-img' }),
    h('span', { class: 'ok-acct-mail', text: ctx.user.email }));
}

function openMenuShell(menu) {
  closeAcctMenu?.();
  const close = () => {
    acctOpen = false;
    if (closeAcctMenu === close) closeAcctMenu = null;
    document.removeEventListener('keydown', onKey, true);
    ov.remove();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  };
  const ov = h('div', {
    style: { position: 'fixed', inset: '0', zIndex: 900 },
    onclick: close,
  }, menu);
  closeAcctMenu = close;
  document.addEventListener('keydown', onKey, true);
  document.body.append(ov);
  return { close };
}

// Every web app tab has its own open vault. Locking one of them locks all.
const lockChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('okey-lock') : null;
/** @type {any} */ (lockChannel)?.unref?.(); // Node only: do not keep a test running
if (lockChannel) lockChannel.onmessage = () => { if (ctx.vault?.isUnlocked()) lockNow({ tell: false }); };

/** After a rekey: every other open window still holds the old key, so it has to ask for the PIN again. */
export const lockOtherWindows = () => lockChannel?.postMessage('lock');

export async function lockNow({ tell = true } = {}) {
  if (tell) lockOtherWindows();
  buzz([10, 30, 10]);
  resetIdle.cancel();
  await clearSession();
  ctx.vault.lock();
  closeAcctMenu?.();
  clearToast();
  closeModal(); // a dialog opened while unlocked (export, import) must not outlive the lock
  resetVaultViewState();
  setView('lock');
}

/** Erase the local vault, session key and sync memory on this device (keeps Settings). */
export async function eraseLocalVault({ tell = true } = {}) {
  if (tell) lockOtherWindows();
  resetIdle.cancel();
  await clearSession();
  ctx.vault.lock();
  closeAcctMenu?.();
  clearToast();
  closeModal();
  resetVaultViewState();
  await disableBiometricUnlock(ctx.store).catch(() => {});
  await ctx.vault.forgetSyncState();
  const keys = [...Object.values(STORAGE_KEYS)];
  await ctx.store.remove(keys.filter((k) => k !== STORAGE_KEYS.SETTINGS));
}

/* ---------- idle auto-lock ---------- */
export const resetIdle = createIdleTimer({
  isUnlocked: () => ctx.vault.isUnlocked(),
  timeoutMs: () => ctx.settings.autoLockTimeout * 1000,
  onTouch: () => touchSession(ctx.settings.autoLockTimeout),
  onLock: () => lockNow(),
});
['pointerdown', 'keydown'].forEach((ev) =>
  document.addEventListener(ev, () => { resetIdle(); }, { passive: true }));

/** Another window, or "Save to OKey?" on Android, may have saved something while this one was in the background. */
async function showNewest() {
  if (!ctx.vault?.isUnlocked() || !await ctx.vault.refreshFromDisk()) return;
  refreshVaultList();
  if (currentView === 'detail' && !isModalOpen()) rerender();
}

// Shown again after a sleep or from the background: lock before the user can read anything.
for (const ev of ['visibilitychange', 'resume']) document.addEventListener(ev, () => {
  if (resetIdle.check() || document.visibilityState === 'hidden') return;
  showNewest().catch(() => {});
  if (ctx.user && Date.now() - ctx.lastSyncAt > SYNC_AFTER_AWAY_MS) trySync().catch(() => {});
});
// The footer promises a retry when the network is back.
globalThis.addEventListener?.('online', () => { trySync('change').catch(() => {}); });

/** When this account last synced on this device, or 0. */
export async function readLastSync(uid) {
  const saved = (await local.get(STORAGE_KEYS.LAST_SYNC_AT))[STORAGE_KEYS.LAST_SYNC_AT];
  return saved?.uid === uid && Number(saved.at) || 0;
}

/** Signed in, signed out, or another account. */
export async function onUserChanged(user) {
  const was = ctx.user;
  ctx.user = user;
  if (was?.uid !== user?.uid) {
    // What the footer says belongs to the account before.
    ctx.syncStatus = 'idle'; ctx.syncError = null; ctx.syncNote = ''; ctx.lastSyncAt = 0;
    if (user) {
      const at = await readLastSync(user.uid).catch(() => 0);
      if (ctx.user?.uid === user.uid) ctx.lastSyncAt ||= at;
    }
  }
  if (was && !user && !ctx.deletingAccount) {
    toast('Signed out — vault stays local', 'info');
    rerender();
  }
  document.dispatchEvent(new CustomEvent('okey-sync-status'));
}

/* ---------- boot (platform shells call mountCore) ---------- */
export async function mountCore() {
  local = ctx.store;
  const s = await local.get(STORAGE_KEYS.SETTINGS);
  ctx.settings = sanitizeSettings(s[STORAGE_KEYS.SETTINGS], { ...DEFAULT_SETTINGS });
  applyTheme();
  setClipboardPolicy({ seconds: () => ctx.settings.clipboardClearTimeout });

  onAuthChanged((user) => { onUserChanged(user); });

  buildCloud();

  const state = await ctx.vault.getState();
  if (!state.isSetup) return setView('welcome');

  const dek = await getCachedDek(ctx.settings.autoLockTimeout);
  if (dek) {
    try {
      await ctx.vault.unlockWithDek(dek);
      dek.fill(0);
      resetIdle();
      goHome();
      trySync().catch(() => {});
      return;
    } catch { /* fall through */ }
  }
  setView('lock');
}
