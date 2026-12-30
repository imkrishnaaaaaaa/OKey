/**
 * OKey Extension — MV3 Service Worker
 *
 * Stateless and event-driven (the SW may terminate at any time). It owns:
 *   - install/update
 *   - auto-lock, clipboard-clear, and 24h background-sync alarms
 *   - idle / OS-lock → purge the session DEK
 *   - content-script queries (current site, matched credentials)
 *   - background sync (only when no popup is open and the DEK is cached)
 *
 * Crypto keys live only in RAM of whichever context unlocked the vault. The SW
 * reconstructs a transient Vault from the session-cached DEK when needed.
 */

import { MSG } from '../lib/messages.js';
import { SYNC, SECURITY, STORAGE_KEYS, DEFAULT_SETTINGS } from '../../core/constants.js';
import { Vault } from '../../core/vault.js';
import { bytesToBase64 } from '../../core/encoding.js';
import { extractDomain } from '../../core/domain-matcher.js';
import { captureTabFavicon } from '../../core/favicons.js';
import { listSiteCredentials, getCredentialSecret, isSecurePage, savedLoginFor } from './credentials.js';
import { createFillSessions } from '../lib/fill-session.js';
import { createGeneratedDrafts } from '../lib/generated-draft.js';
import { createUnlockGate } from './unlock-gate.js';
import { runBackgroundSync } from './background-sync.js';
import { createClipboardCleaner } from './clipboard-clear.js';
import { shouldLockOnIdleState } from '../lib/idle-policy.js';
import { createPickerRegistry } from '../lib/picker-registry.js';
import { isExtensionPageSender, isPickerFrameSender, senderPageUrl, senderSite } from '../lib/sender.js';
import { createCloudSync } from '../../lib/cloud-sync-factory.js';
import { ChromeStorageAdapter } from '../lib/platform.js';
import { getCachedDek, clearSession, isPopupOpen, hardenSession, touchPageSession, checkAndClearSessionIfExpired, cacheDek } from '../lib/session.js';

const local = new ChromeStorageAdapter('local');
const pickers = createPickerRegistry({ storage: chrome.storage.session }); // tabs whose content script has a panel open (see picker-registry.js)

// ---- Event registration (synchronous, top-level) ----
chrome.runtime.onInstalled.addListener(onInstalled);
chrome.runtime.onStartup.addListener(onStartup);
chrome.runtime.onMessage.addListener(onMessage);
chrome.alarms.onAlarm.addListener(onAlarm);
chrome.idle.setDetectionInterval(SECURITY.IDLE_DETECTION_INTERVAL);
chrome.idle.onStateChanged.addListener(onIdle);
chrome.storage.onChanged.addListener(onStorageChanged);

// A browser restart drops alarms in some cases, so make sure the sync alarm exists.
async function onStartup() {
  await hardenSession();
  await scheduleSyncAlarm();
}

// ---- Install / update ----
async function onInstalled(details) {
  await hardenSession();
  if (details.reason === 'install') {
    const cur = await local.get(STORAGE_KEYS.SETTINGS);
    if (!cur[STORAGE_KEYS.SETTINGS]) await local.set({ [STORAGE_KEYS.SETTINGS]: DEFAULT_SETTINGS });
  }
  await scheduleSyncAlarm();
}

async function scheduleSyncAlarm() {
  const settings = await getSettings();
  await chrome.alarms.create(SYNC.ALARM_NAME, {
    periodInMinutes: clampInterval(settings.syncIntervalMinutes),
  });
}

// ---- Message router ----
function onMessage(message, sender, sendResponse) {
  (async () => {
    try {
      sendResponse(await route(message, sender));
    } catch (err) {
      sendResponse({ success: false, error: err.message, code: err.code });
    }
  })();
  return true; // async
}

async function route(message, sender) {
  // Unlocking, changing settings and reading the active tab are for OKey's own pages only.
  if (EXTENSION_PAGE_ONLY_TYPES.has(message.type) && !isExtensionPageSender(sender, chrome.runtime.id)) {
    return { success: false, error: 'Rejected sender' };
  }
  // Content scripts are untrusted callers: verify the sender is OUR extension
  // and comes from a real tab before serving secrets or accepting writes.
  if (CONTENT_ONLY_TYPES.has(message.type) && !(await isTrustedContentSender(sender))) {
    return { success: false, error: 'Rejected sender' };
  }

  switch (message.type) {
    case MSG.GET_SETTINGS:
      return { success: true, settings: await getSettings() };
    case MSG.COPY_TO_CLIPBOARD:
      return scheduleClipboardClear();
    case MSG.PICKER_OPENED:
      // Only the content script may register a panel. An extension page in the tab (a picker frame the
      // page built) must not register itself.
      if (isExtensionPageSender(sender, chrome.runtime.id)) return { success: false, error: 'Rejected sender' };
      if (typeof sender?.tab?.id === 'number') await pickers.open(sender.tab.id);
      return { success: true };
    case MSG.PICKER_CLOSED:
      if (isExtensionPageSender(sender, chrome.runtime.id)) return { success: false, error: 'Rejected sender' };
      if (typeof sender?.tab?.id === 'number') await pickers.close(sender.tab.id);
      return { success: true };
    case MSG.REMEMBER_TYPED:
    case MSG.REMEMBER_GENERATED:
    case MSG.GET_GENERATED_OFFER:
    case MSG.SAVE_GENERATED:
    case MSG.DISMISS_GENERATED:
      // Content script only. A picker frame (an extension page) must not read or save a draft.
      if (isExtensionPageSender(sender, chrome.runtime.id)) return { success: false, error: 'Rejected sender' };
      return handleGenerated(message, sender);
    case MSG.CANCEL_CLIPBOARD_CLEAR:
      clipboardSeq++;
      clearTimeout(clipboardTimer);
      await chrome.alarms.clear(SYNC.CLIPBOARD_ALARM);
      return { success: true };
    case MSG.GET_CURRENT_SITE:
      return getCurrentSite(message.captureFor);
    case MSG.GET_SITE_CREDENTIALS:
      // Trust only the tab the request actually came from — never a
      // client-supplied URL.
      return { ...(await getSiteCredentials(senderUrl(sender), isExtensionPageSender(sender, chrome.runtime.id), sender?.tab)), site: senderSite(sender, chrome.runtime.id) };
    case MSG.GET_CREDENTIAL_SECRET:
      return getSecret(message, sender);
    case MSG.TRIGGER_SYNC:
      await syncSoon();
      return { success: true };
    case MSG.TOUCH_SESSION:
      await touchPageSession();
      return { success: true };
    case MSG.ADD_CREDENTIAL:
      if (!isPickerFrameSender(sender, chrome.runtime.id) || !(await pickers.isOpen(sender.tab.id))) {
        return { success: false, error: 'Rejected sender' };
      }
      return addCredential(message.data, sender?.tab);
    case MSG.GOOGLE_SIGN_IN:
      return googleSignIn();
    case MSG.UNLOCK_VAULT:
      return unlockVault(message.pin);
    case MSG.SET_ACTIVE_FILLING_SESSION:
      return setActiveFillingSession(message.cred, sender, message.submitted === true, message.picked === true, message.userClicked === true);
    case MSG.GET_ACTIVE_FILLING_SESSION:
      return getActiveFillingSession(sender);
    case MSG.CLEAR_ACTIVE_FILLING_SESSION:
      return clearActiveFillingSession(sender);
    default:
      return { success: false, error: `Unknown message: ${message.type}` };
  }
}

/** Message types that may only come from OKey's own pages (popup, unlock frame), never a content script. */
const EXTENSION_PAGE_ONLY_TYPES = new Set([
  MSG.TRIGGER_SYNC,
  MSG.CANCEL_CLIPBOARD_CLEAR,
  MSG.UNLOCK_VAULT,
  MSG.GOOGLE_SIGN_IN,
  MSG.GET_CURRENT_SITE,
]);

/** Message types that may only come from content scripts in a tab. */
const CONTENT_ONLY_TYPES = new Set([
  MSG.GET_SITE_CREDENTIALS,
  MSG.GET_CREDENTIAL_SECRET,
  MSG.ADD_CREDENTIAL,
  MSG.REMEMBER_TYPED,
  MSG.REMEMBER_GENERATED,
  MSG.GET_GENERATED_OFFER,
  MSG.SAVE_GENERATED,
  MSG.DISMISS_GENERATED,
  MSG.SET_ACTIVE_FILLING_SESSION,
  MSG.GET_ACTIVE_FILLING_SESSION,
  MSG.CLEAR_ACTIVE_FILLING_SESSION,
]);

async function isTrustedContentSender(sender) {
  if (sender?.id !== chrome.runtime.id || typeof sender?.tab?.id !== 'number') return false;
  // A web page cannot send from our extension origin. Inside a tab the only
  // extension page allowed to ask for site data is the picker frame.
  if (isExtensionPageSender(sender, chrome.runtime.id)) {
    return isPickerFrameSender(sender, chrome.runtime.id) && await pickers.isOpen(sender.tab.id);
  }
  return true;
}

// ---- Settings ----
async function getSettings() {
  const s = await local.get(STORAGE_KEYS.SETTINGS);
  return { ...DEFAULT_SETTINGS, ...(s[STORAGE_KEYS.SETTINGS] || {}) };
}

/** Open pages keep their own copy of the two switches that fill and submit. Tell them when one changes. */
async function onStorageChanged(changes, area) {
  const now = area === 'local' && changes[STORAGE_KEYS.SETTINGS]?.newValue;
  if (!now) return;
  const merged = { ...DEFAULT_SETTINGS, ...now };
  const settings = { autoFillSingleMatch: !!merged.autoFillSingleMatch, autoSubmitEnabled: !!merged.autoSubmitEnabled };
  if (changes[STORAGE_KEYS.SETTINGS]?.oldValue?.syncIntervalMinutes !== merged.syncIntervalMinutes) {
    await scheduleSyncAlarm();
  }
  for (const tab of await chrome.tabs.query({}).catch(() => [])) {
    if (tab.id) chrome.tabs.sendMessage(tab.id, { type: MSG.UPDATE_SETTINGS, settings }).catch(() => {}); // a tab without our script
  }
}

// ---- Clipboard auto-clear ----
let clipboardTimer;
let clipboardSeq = 0;
async function scheduleClipboardClear() {
  const seq = ++clipboardSeq;
  const settings = await getSettings();
  if (seq !== clipboardSeq) return { success: true, cancelled: true };
  const secs = clampClip(settings.clipboardClearTimeout);
  await chrome.alarms.create(SYNC.CLIPBOARD_ALARM, { delayInMinutes: secs / 60 });
  if (seq !== clipboardSeq) {
    await chrome.alarms.clear(SYNC.CLIPBOARD_ALARM);
    return { success: true, cancelled: true };
  }
  // Chrome rounds an alarm up to 30 seconds or more. A plain timer is exact, but it is gone when Chrome
  // stops this worker, so the alarm stays as the backup.
  clearTimeout(clipboardTimer);
  clipboardTimer = setTimeout(async () => {
    await chrome.alarms.clear(SYNC.CLIPBOARD_ALARM); // or it would wipe something copied later
    await clearClipboard();
  }, secs * 1000);
  return { success: true, clearInSeconds: secs };
}

// ---- Current site / autofill credentials ----
async function getCurrentSite(captureFor = '') {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (captureFor && tab?.favIconUrl) {
      const settings = await getSettings();
      if (settings.faviconsEnabled) {
        captureTabFavicon({ store: local, enabled: true, tab, expectedDomain: captureFor }).catch(() => {});
      }
    }
    return { success: true, url: tab?.url || '', title: tab?.title || '', domain: extractDomain(tab?.url || '') };
  } catch {
    return { success: false, error: 'No active tab' };
  }
}

/**
 * The page that sent the message. A content script's own URL is the page and is
 * fresher than tab.url during navigation. The picker is an extension page, so
 * its site has to come from the tab.
 */
const senderUrl = (sender) => senderPageUrl(sender, chrome.runtime.id);

/**
 * Names only (no passwords, no codes) for the requesting page. The secret of one
 * login is fetched by getSecret after the user clicks it (credentials.js).
 */
async function getSiteCredentials(url, forPicker, tab = null) {
  const settings = await getSettings();
  // Say so before asking for a PIN: nothing will be filled on this page anyway.
  if (!isSecurePage(url)) return { success: true, locked: false, matches: [], others: [], insecure: true, settings };
  const vault = await openTransientVault({ touch: false });
  if (!vault) return { success: true, locked: true, matches: [], others: [], settings };
  try {
    const list = listSiteCredentials(vault, url, { others: forPicker });
    if (settings.faviconsEnabled && list.matches?.length > 0 && tab?.favIconUrl) {
      captureTabFavicon({ store: local, enabled: true, tab }).catch(() => {});
    }
    return { success: true, locked: false, ...list, settings };
  } finally {
    vault.lock();
  }
}

/** The fill data for one login the user clicked. TOTP codes are made here, never the raw secret. */
async function getSecret(message, sender) {
  const vault = await openTransientVault();
  if (!vault) return { success: false, locked: true, error: 'OKey is locked' };
  try {
    const cred = await getCredentialSecret(vault, senderUrl(sender), message.id, { picked: message.picked === true });
    return { success: true, cred };
  } catch (err) {
    return { success: false, error: err.message, code: err.code };
  } finally {
    vault.lock();
  }
}

async function addCredential(data, tab = null) {
  const vault = await openTransientVault();
  if (!vault) {
    throw new Error('OKey vault is locked');
  }
  try {
    const entry = await vault.addEntry(data);
    vault.lock();
    await keepSiteIcon(tab, entry.domain);
    // No secrets go back to the page. To fill it, the content script asks for
    // the secret of this one id (GET_CREDENTIAL_SECRET).
    const safeEntry = {
      id: entry.id,
      siteName: entry.siteName || entry.domain,
      domain: entry.domain,
      username: entry.username,
    };
    backgroundSync().catch(console.error);
    return { success: true, entry: safeEntry };
  } catch (err) {
    vault.lock();
    return { success: false, error: err.message };
  }
}

async function keepSiteIcon(tab, domain) {
  if (tab?.favIconUrl && (await getSettings()).faviconsEnabled) {
    captureTabFavicon({ store: local, enabled: true, tab, expectedDomain: domain }).catch(() => {});
  }
}

// ---- Background sync ----
// Runs only while the vault session is alive, the popup is closed and the user
// is signed in. Fails closed otherwise (see background-sync.js).
async function backgroundSync() {
  const result = await runBackgroundSync({
    isPopupOpen,
    openVault: () => openTransientVault({ touch: false }),
    getCloudSync,
  });
  return result;
}

/** An alarm, not a timer: it survives when Chrome stops this worker. 30 seconds is the shortest one. */
const syncSoon = () => chrome.alarms.create(SYNC.SOON_ALARM, { delayInMinutes: 0.5 });

/** Loaded on demand: a Firebase problem must disable sync, not stop the worker from starting. */
async function getCloudSync() {
  const { firebaseReady, getCurrentUser } = await import('../../lib/firebase.js');
  if (!firebaseReady()) return null;
  const { FIREBASE_CONFIG } = await import('../../lib/firebase-config.js');
  return createCloudSync({ store: local, projectId: FIREBASE_CONFIG.projectId, emulatorHost: FIREBASE_CONFIG.emulatorHost, getUser: getCurrentUser });
}

/** Build a transient Vault from the session DEK, or null if locked. */
async function openTransientVault({ touch = true } = {}) {
  const dek = await getCachedDek({ touch });
  if (!dek) return null;
  const vault = new Vault(local);
  try {
    await vault.unlockWithDek(dek);
    return vault;
  } catch (err) {
    if (err?.code === 'DECRYPTION_FAILED') await clearSession();
    return null;
  } finally {
    dek.fill(0);
  }
}

/**
 * Google sign-in runs HERE, not in the popup: the popup closes the moment Google's
 * window takes focus, which would end the sign-in half way. The popup finds the
 * signed-in user when it opens again (Firebase keeps it in IndexedDB).
 */
async function googleSignIn() {
  try {
    const { signInGoogleViaBrowserWindow } = await import('../../lib/firebase.js');
    return { success: true, user: await signInGoogleViaBrowserWindow() };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

// ---- Unlock rate limiting ----
// Tries run one at a time with a growing wait (see unlock-gate.js).
async function unlockOnce(pin) {
  if (typeof pin !== 'string' || pin.length < SECURITY.MIN_MASTER_PASSWORD_LENGTH || !/^\d+$/.test(pin)) {
    return { success: false, error: `Master PIN must be at least ${SECURITY.MIN_MASTER_PASSWORD_LENGTH} digits` };
  }
  const settings = await getSettings();
  const vault = new Vault(local);
  try {
    await vault.unlock(pin);
    const dek = vault.exportDek();
    await cacheDek(dek, settings.autoLockTimeout);
    dek.fill(0);
    vault.lock();
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

const unlockVault = createUnlockGate({ storage: chrome.storage.session, tryUnlock: unlockOnce });

// ---- Alarms ----
async function onAlarm(alarm) {
  switch (alarm.name) {
    case SYNC.AUTO_LOCK_ALARM:
      await checkAndClearSessionIfExpired();
      break;
    case SYNC.CLIPBOARD_ALARM:
      await clearClipboard();
      break;
    case SYNC.ALARM_NAME:
      await backgroundSync();
      break;
    case SYNC.DRAFT_ALARM:
      if (!(await generatedDrafts.sweep())) await chrome.alarms.clear(SYNC.DRAFT_ALARM);
      break;
    case SYNC.SOON_ALARM:
      if ((await backgroundSync()).skipped === 'popup-open') await syncSoon();
      break;
  }
}

/**
 * Clears the clipboard when the alarm fires. It does not read it first, so it cannot tell
 * whether something else was copied. A copy made inside OKey that must stay (the recovery
 * words) cancels the alarm (CANCEL_CLIPBOARD_CLEAR). A copy made in another app can still be wiped.
 */
const clearClipboard = createClipboardCleaner({ offscreen: chrome.offscreen, runtime: chrome.runtime });

// ---- Idle / OS lock ----
async function onIdle(state) {
  // Only the OS screen lock purges the session here (see idle-policy.js). Plain
  // inactivity is handled by the auto-lock timers.
  if (shouldLockOnIdleState(state)) {
    await clearSession();
  }
}

// ---- Helpers ----
function clampInterval(m) {
  return Math.min(Math.max(Number(m) || SYNC.DEFAULT_INTERVAL_MINUTES, SYNC.MIN_INTERVAL_MINUTES), SYNC.MAX_INTERVAL_MINUTES);
}
function clampClip(s) {
  return Math.min(Math.max(Number(s) || SECURITY.DEFAULT_CLIPBOARD_CLEAR_SECONDS, SECURITY.MIN_CLIPBOARD_CLEAR_SECONDS), SECURITY.MAX_CLIPBOARD_CLEAR_SECONDS);
}

// ---- Active Filling Session Storage ----
// chrome.storage.session is memory-only and hidden from content scripts —
// plaintext credentials never touch disk. A session is bound to its
// tab AND the page's origin (see lib/fill-session.js).
const fillSessions = createFillSessions(chrome.storage.session);
const senderOrigin = (sender) => sender.origin || (sender.url ? new URL(sender.url).origin : '');

async function setActiveFillingSession(cred, sender, submitted = false, picked = false, userClicked = false) {
  const tabId = sender?.tab?.id;
  if (!tabId) return { success: false, error: 'No tab ID found' };
  await fillSessions.set(tabId, senderOrigin(sender), cred, { submitted, picked, userClicked });
  return { success: true };
}

async function getActiveFillingSession(sender) {
  const tabId = sender?.tab?.id;
  if (!tabId) return { success: false, error: 'No tab ID found' };
  return { success: true, session: await fillSessions.get(tabId, senderOrigin(sender)) };
}

async function clearActiveFillingSession(sender) {
  const tabId = sender?.tab?.id;
  if (!tabId) return { success: false, error: 'No tab ID found' };
  await fillSessions.clear(tabId);
  return { success: true };
}

// ---- Generated passwords and typed logins the user may still save ----
const generatedDrafts = createGeneratedDrafts(chrome.storage.session);
const storing = new Map(); // tab -> a login that is being stored. A fast next page asks before that ends.
const sweepDrafts = () => chrome.alarms.create(SYNC.DRAFT_ALARM, { periodInMinutes: 1 });

/** How "Never" remembers a site: a hash with this vault's salt, so the list on disk names no site. */
async function siteMark(hostname) {
  const { [STORAGE_KEYS.VAULT_SALT]: salt = '' } = await local.get(STORAGE_KEYS.VAULT_SALT);
  const text = new TextEncoder().encode(`${salt}|${extractDomain(hostname) || hostname}`);
  return bytesToBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', text)));
}
const neverList = async () => (await local.get(STORAGE_KEYS.NEVER_SAVE))[STORAGE_KEYS.NEVER_SAVE] || [];

/**
 * The user signed in with a login they typed. Keep it only when OKey is open and the vault does not have it.
 * A message without a password is the first step of a two-step login.
 */
async function rememberTyped(tabId, sender, { username, password }) {
  const { hostname, title } = senderSite(sender, chrome.runtime.id);
  if (!hostname || !isSecurePage(senderUrl(sender)) || !(await getSettings()).offerToSave) return { success: true };
  if ((await neverList()).includes(await siteMark(hostname))) return { success: true };
  const vault = await openTransientVault({ touch: false });
  if (!vault) return { success: true };
  try {
    if (!password) {
      if (username) await generatedDrafts.setName(tabId, { hostname, username });
      await sweepDrafts();
      return { success: true };
    }
    const step = username ? null : await generatedDrafts.getName(tabId);
    const name = username || (step && extractDomain(step.hostname) === extractDomain(hostname) ? step.username : '');
    const draft = { hostname, title, username: name, password, typed: true };
    if (savedLoginFor(vault, draft)?.password === password) {
      await generatedDrafts.clear(tabId);
      return { success: true };
    }
    // A password OKey made itself is offered on any next page, also on a login page. Keep it that way.
    const waiting = await generatedDrafts.get(tabId);
    const generated = waiting && !waiting.typed && waiting.password === password;
    await generatedDrafts.set(tabId, generated ? { ...waiting, username: waiting.username || name } : draft);
    await sweepDrafts();
    return { success: true, remembered: true };
  } finally {
    vault.lock();
  }
}

/** What the page may show: the site, the name the user typed there, and whether a saved login changes. */
async function offerDraft(tabId, signingIn) {
  await storing.get(tabId);
  const draft = await generatedDrafts.get(tabId);
  if (!draft) return { success: true, offer: null };
  if (draft.typed) {
    if (!(await getSettings()).offerToSave) {
      await generatedDrafts.clear(tabId);
      return { success: true, offer: null };
    }
    // The password box is still there: the site may have refused the password.
    if (signingIn) return { success: true, offer: null, wait: true };
  }
  const offer = await generatedDrafts.offer(tabId);
  if (!offer) return { success: true, offer: null };
  const vault = await openTransientVault({ touch: false });
  const update = !!vault && !!savedLoginFor(vault, draft);
  vault?.lock();
  return { success: true, offer: { ...offer, username: draft.username, update, canStop: !!draft.typed && !update } };
}

/** Save the draft: a new login, or the new password of a saved one. The old password stays in its history. */
async function saveDraft(draft, tab) {
  const vault = await openTransientVault();
  if (!vault) return { success: false, locked: true, error: 'OKey is locked' }; // the draft stays, so the user can retry
  let update = false;
  try {
    const saved = savedLoginFor(vault, draft);
    if (saved) {
      update = true;
      if (saved.password !== draft.password) await vault.updateEntry(saved.id, { password: draft.password });
    } else {
      // addEntries, because it finds a free name when another account of this site is saved.
      const { failed } = await vault.addEntries([{
        siteName: draft.hostname, domain: draft.hostname, username: draft.username, password: draft.password, entryType: 'password',
      }]);
      if (failed.length) return { success: false, error: failed[0].message };
    }
  } catch (err) {
    return { success: false, error: err.message };
  } finally {
    vault.lock();
  }
  await keepSiteIcon(tab, draft.hostname);
  backgroundSync().catch(console.error);
  return { success: true, update, hostname: draft.hostname };
}

async function handleGenerated(message, sender) {
  const tabId = sender?.tab?.id;
  if (typeof tabId !== 'number') return { success: false, error: 'No tab ID found' };
  // A longer password is refused, because a cut one would be saved wrong.
  const password = typeof message.password === 'string' && message.password.length <= 256 ? message.password : '';
  const username = typeof message.username === 'string' ? message.username.slice(0, 200) : '';
  switch (message.type) {
    case MSG.REMEMBER_TYPED: {
      if (message.password && !password) return { success: false, error: 'Nothing to remember' };
      const work = rememberTyped(tabId, sender, { username, password });
      storing.set(tabId, work.catch(() => {}));
      return work;
    }
    case MSG.REMEMBER_GENERATED: {
      const { hostname, title } = senderSite(sender, chrome.runtime.id);
      if (!hostname || !password) return { success: false, error: 'Nothing to remember' };
      await generatedDrafts.set(tabId, { hostname, title, username, password });
      await sweepDrafts();
      return { success: true };
    }
    case MSG.GET_GENERATED_OFFER:
      return offerDraft(tabId, message.signingIn === true);
    case MSG.SAVE_GENERATED: {
      const draft = await generatedDrafts.get(tabId);
      if (!draft) return { success: false, error: 'Nothing to save' };
      const res = await saveDraft(draft, sender?.tab);
      if (res.success) await generatedDrafts.clear(tabId);
      return res;
    }
    default: // DISMISS_GENERATED
      if (message.never === true) {
        const draft = await generatedDrafts.get(tabId);
        const mark = draft?.typed && await siteMark(draft.hostname);
        const list = await neverList();
        if (mark && !list.includes(mark)) await local.set({ [STORAGE_KEYS.NEVER_SAVE]: [...list, mark].slice(-500) });
      }
      await generatedDrafts.clear(tabId);
      return { success: true };
  }
}

// Cleanup active filling sessions when tabs are closed
chrome.tabs.onRemoved.addListener((tabId) => {
  fillSessions.clear(tabId).catch(() => {});
  storing.delete(tabId);
  generatedDrafts.clear(tabId).catch(() => {});
  Promise.resolve(pickers.close(tabId)).catch(() => {});
});
