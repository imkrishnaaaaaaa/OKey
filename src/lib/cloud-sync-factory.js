/**
 * Builds the CloudSync for whoever is signed in. Shared by the app screens and
 * the extension's background worker, so both read the user, the token and the
 * per-account cursor the same way.
 *
 * @param {object} opts
 * @param {import('../core/adapters.js').StorageAdapter} opts.store
 * @param {string} opts.projectId Firebase project id
 * @param {() => Promise<{uid: string, getIdToken: () => Promise<string>}|null>} opts.getUser
 */
import { CloudStore, CloudError } from '../core/cloud.js';
import { CloudSync, rememberSyncKey } from '../core/cloud-sync.js';
import { STORAGE_KEYS } from '../core/constants.js';
import { generateUuid } from '../core/util.js';
import { isExtensionContext } from './google-auth.js';
import { isNativeApp } from '../core/native.js';

function detectPlatform() {
  const raw = globalThis.navigator?.userAgentData?.platform || globalThis.navigator?.platform || '';
  if (/mac/i.test(raw)) return 'macOS';
  if (/win/i.test(raw)) return 'Windows';
  if (/android/i.test(raw)) return 'Android';
  if (/iphone|ipad|ios/i.test(raw)) return 'iOS';
  if (/linux/i.test(raw)) return 'Linux';
  return 'Web';
}

export function createCloudSync({ store, projectId, getUser, emulatorHost = '' }) {
  const cloud = new CloudStore({
    projectId,
    emulatorHost,
    getToken: async () => {
      let user = null;
      try { user = await getUser(); } catch { return null; }
      if (!user) return null;
      try { return (await user.getIdToken()) || null; } catch {
        // The user is signed in. Only the refresh failed (offline, for example), so do not say "Not signed in".
        throw new CloudError('Could not refresh your sign-in. Check your connection.', 'NETWORK');
      }
    },
  });
  const getUid = async () => (await getUser())?.uid || null;
  // One cursor per account, so switching accounts never reuses another's.
  const cursorKey = async () => {
    const uid = await getUid();
    return uid ? `okey_sync_cursor_${uid}` : null;
  };
  const getDeviceInfo = async () => {
    let id = (await store.get(STORAGE_KEYS.DEVICE_ID))[STORAGE_KEYS.DEVICE_ID];
    if (!id) { id = generateUuid(); await store.set({ [STORAGE_KEYS.DEVICE_ID]: id }); }
    const platform = detectPlatform();
    const kind = isExtensionContext() ? 'Chrome Extension' : isNativeApp() ? 'Android App' : 'Web App';
    return { id: String(id), name: `${kind} (${platform})`, platform, lastSeenAt: new Date().toISOString() };
  };
  return new CloudSync({
    store,
    cloud,
    getUid,
    getDeviceInfo,
    getLastSyncAt: async () => {
      const k = await cursorKey();
      return k ? (await store.get(k))[k] || null : null;
    },
    setLastSyncAt: async (iso) => {
      const k = await cursorKey();
      if (k) { await rememberSyncKey(store, k); await store.set({ [k]: iso }); }
    },
  });
}
