/**
 * Platform-neutral session bridge. Extension registers chrome.storage.session
 * impl; PWA registers a sessionStorage impl. Core code only ever sees these.
 */
/** @type {{ cacheDek: (...a: any[]) => Promise<void>, getCachedDek: (...a: any[]) => Promise<any>, touchSession: (...a: any[]) => void, clearSession: (...a: any[]) => Promise<void> }} */
let impl = {
  cacheDek: async () => {},
  getCachedDek: async () => null,
  touchSession: () => {},
  clearSession: async () => {},
};
export function setSessionBridge(real) { impl = real; }
/** Never throws. The vault is open, and without this copy the user only types the PIN again after a reload. */
export const cacheDek = async (...a) => { try { await impl.cacheDek(...a); } catch { /* no quick reload this time */ } };
export const getCachedDek = (...a) => impl.getCachedDek(...a);
export const touchSession = (...a) => impl.touchSession(...a);
export const clearSession = (...a) => impl.clearSession(...a);
