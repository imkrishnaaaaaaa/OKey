/**
 * OKey Extension — Platform adapters
 *
 * Binds the platform-agnostic core to Chrome MV3 APIs:
 *   - ChromeStorageAdapter  → chrome.storage.local (durable)
 *   - ChromeSessionAdapter  → chrome.storage.session (RAM-only, TRUSTED_CONTEXTS)
 */

/** @typedef {import('../../core/adapters.js').StorageAdapter} StorageAdapter */
/** @implements {StorageAdapter} */
export class ChromeStorageAdapter {
  constructor(area = 'local') {
    this.area = chrome.storage[area];
  }

  get(keys) {
    return this.area.get(keys);
  }

  set(items) {
    return this.area.set(items);
  }

  remove(keys) {
    return this.area.remove(keys);
  }
}
