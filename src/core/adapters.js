/**
 * OKey — Core: Platform adapter contracts (documentation + helpers)
 *
 * The core is platform-agnostic. Each platform supplies adapters that satisfy
 * these contracts. This file only documents the interfaces (types, no code).
 */

/**
 * @typedef {Object} StorageAdapter
 * Durable key/value store (extension: chrome.storage.local; PWA: IndexedDB).
 * @property {(keys: string|string[]) => Promise<Record<string, any>>} get
 * @property {(items: Record<string, any>) => Promise<void>} set
 * @property {(keys: string|string[]) => Promise<void>} remove
 */

/**
 * @typedef {Object} SessionAdapter
 * Ephemeral, memory-backed store cleared when the browser/app closes
 * (extension: chrome.storage.session; PWA: in-memory + sessionStorage marker).
 * Same shape as StorageAdapter.
 */

export {};
