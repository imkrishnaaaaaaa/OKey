const KEY_PREFIX = 'okey_open_picker_';

/**
 * Which tabs have an OKey panel open right now?
 *
 * A web page can build its own copy of the picker frame (the address is in the page's DOM). The
 * worker therefore answers a picker frame only while the content script of that tab has said a
 * panel is open. The content script says so after a real click, and the entry runs out by itself.
 * Pass `storage` (chrome.storage.session) so open panels survive a service-worker restart.
 */
export function createPickerRegistry({ ttlMs = 120_000, now = Date.now, storage = null } = {}) {
  if (storage) {
    const key = (tabId) => `${KEY_PREFIX}${tabId}`;
    return {
      async open(tabId) { await storage.set({ [key(tabId)]: now() + ttlMs }); },
      async close(tabId) { await storage.remove(key(tabId)); },
      async isOpen(tabId) {
        const k = key(tabId);
        const t = (await storage.get(k))[k];
        if (typeof t !== 'number') return false;
        if (now() >= t) { await storage.remove(k); return false; }
        return true;
      },
    };
  }
  const until = new Map();
  return {
    open(tabId) { until.set(tabId, now() + ttlMs); },
    close(tabId) { until.delete(tabId); },
    isOpen(tabId) {
      const t = until.get(tabId);
      if (t === undefined) return false;
      if (now() >= t) { until.delete(tabId); return false; }
      return true;
    },
  };
}
