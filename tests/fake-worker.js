/** Runs the real service worker (src/extension/background/service-worker.js) in Node with a fake `chrome`. */
export const OKEY_ID = 'okey-id';

export async function startWorker() {
  const area = (data = new Map()) => ({
    data,
    async get(keys) {
      const out = {};
      for (const k of keys == null ? [...data.keys()] : [].concat(keys)) if (data.has(k)) out[k] = structuredClone(data.get(k));
      return out;
    },
    async set(items) {
      const changes = {};
      for (const [k, v] of Object.entries(items)) { changes[k] = { oldValue: data.get(k), newValue: v }; data.set(k, structuredClone(v)); }
      for (const f of on.storage) f(changes, this === chrome.storage.local ? 'local' : 'session');
    },
    async remove(keys) { for (const k of [].concat(keys)) data.delete(k); },
    async setAccessLevel() {},
  });
  const on = { message: [], alarm: [], storage: [] };
  const event = (list) => ({ addListener: (f) => list.push(f) });
  const alarms = new Map();
  const sentToTabs = [];
  const log = { clipboardCleared: 0 };
  const chrome = {
    runtime: {
      id: OKEY_ID, onInstalled: event([]), onStartup: event([]), onMessage: event(on.message), getURL: (p) => `chrome-extension://${OKEY_ID}/${p}`,
      sendMessage: async (m) => { if (m.type === 'CLEAR_CLIPBOARD') log.clipboardCleared++; },
    },
    alarms: { onAlarm: event(on.alarm), create: async (name, o) => { alarms.set(name, o); }, clear: async (name) => alarms.delete(name) },
    idle: { setDetectionInterval() {}, onStateChanged: event([]) },
    storage: { onChanged: event(on.storage) },
    tabs: { onRemoved: event([]), query: async () => [{ id: 1 }, { id: 2 }], sendMessage: async (id, m) => { sentToTabs.push([id, m]); } },
    offscreen: { createDocument: async () => {}, closeDocument: async () => {} },
  };
  chrome.storage.local = area();
  chrome.storage.session = area();
  globalThis.chrome = /** @type {any} */ (chrome);
  await import(`../src/extension/background/service-worker.js?run=${Math.random()}`);
  const send = (message, sender) => new Promise((resolve) => { for (const f of on.message) f(message, sender, resolve); });
  return {
    chrome, alarms, sentToTabs, log,
    fromPopup: (m) => send(m, { id: OKEY_ID, url: `chrome-extension://${OKEY_ID}/popup/popup.html`, origin: `chrome-extension://${OKEY_ID}` }),
    fromPage: (m) => send(m, { id: OKEY_ID, url: 'https://site.test/', origin: 'https://site.test', tab: { id: 1, url: 'https://site.test/' } }),
    fire: async (name) => { alarms.delete(name); for (const f of on.alarm) await f({ name }); },
  };
}
