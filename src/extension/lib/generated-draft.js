/**
 * A password OKey generated on a sign-up form, kept so the user can still save it.
 *
 * The page never sees it again: only the worker holds it, in session storage (memory, gone when the
 * browser closes or the vault locks). It is bound to the tab and lasts 10 minutes. The offer to save is
 * shown at most twice, so a forgotten draft does not nag on every page.
 */

const PREFIX = 'okey_generated_draft_';
const TTL_MS = 10 * 60_000;
const MAX_OFFERS = 2;

/** @param {{get:Function,set:Function,remove:Function}} storage chrome.storage.session or a stand-in */
export function createGeneratedDrafts(storage, { ttlMs = TTL_MS, now = Date.now } = {}) {
  const key = (tabId) => `${PREFIX}${tabId}`;

  return {
    async set(tabId, { hostname, title = '', username = '', password }) {
      if (!hostname || !password) throw new Error('A draft needs a site and a password');
      await storage.set({ [key(tabId)]: { hostname, title, username, password, offers: 0, timestamp: now() } });
    },

    /** The whole draft, password included. Only the worker uses this, to save it. */
    async get(tabId) {
      const k = key(tabId);
      const data = (await storage.get(k))[k];
      if (!data) return null;
      if (now() - data.timestamp >= ttlMs) {
        await storage.remove(k);
        return null;
      }
      return data;
    },

    /** What the page may be told: which site, never the password. Counts the offer. */
    async offer(tabId) {
      const data = await this.get(tabId);
      if (!data || data.offers >= MAX_OFFERS) return null;
      await storage.set({ [key(tabId)]: { ...data, offers: data.offers + 1 } });
      return { hostname: data.hostname };
    },

    clear(tabId) { return storage.remove(key(tabId)); },

    async clearAll() {
      const keys = Object.keys(await storage.get(null)).filter((k) => k.startsWith(PREFIX));
      if (keys.length) await storage.remove(keys);
    },
  };
}
