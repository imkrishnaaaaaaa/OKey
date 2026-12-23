/**
 * OKey — Core: Vault
 *
 * The encrypted credential store. Holds decrypted entries in RAM only while
 * unlocked; everything at rest is AES-256-GCM ciphertext under a random DEK.
 *
 * KEY HIERARCHY
 *   masterKEK   = KDF(masterPassword, salt)           — derived, transient
 *   recoveryKEK = HKDF(recoveryMnemonicEntropy, salt) — derived, transient
 *   DEK         = random 256-bit key                  — wraps all entry payloads
 *   stored at rest: wrap(DEK, masterKEK), wrap(DEK, recoveryKEK)
 *
 *   Unlock      : derive masterKEK → unwrap DEK → decrypt entries
 *   Change pw   : derive new masterKEK (same salt) → re-wrap DEK (entries untouched)
 *   Recover     : derive recoveryKEK → unwrap DEK → then set a new master password
 *   Re-key      : new DEK → re-encrypt every entry → re-wrap under master+recovery
 *
 * AT-REST ENTRY RECORD (per entry — enables delta sync & 10k-entry scale):
 *   { id, domain, entryType, version, isDeleted, updatedAt, displayOrder, isPinned, payload }
 *   (id and domain are also sealed inside the payload, and the sealed copy wins)
 *   where `payload` is the GCM envelope of all remaining (sensitive) fields.
 *   Only `domain` is cleartext metadata (searchable, per product decision).
 */

import { APP, STORAGE_KEYS, ENTRY_TYPES, SECURITY, SYNC } from './constants.js';
import {
  generateDek, importAesKey, encryptJson, decryptJson, wrapKeyMaterial, unwrapKeyMaterial,
  generateSalt, secureWipe,
} from './crypto.js';
import { bytesToBase64, base64ToBytes } from './encoding.js';
import { deriveKek, getRecommendedKdfParams, cleanKdfParams } from './kdf.js';
import { generateRecoveryMnemonic, deriveRecoveryKek } from './recovery.js';
import { createEntry, validateEntry } from './schema.js';
import { generateUuid, nowIso, deepClone } from './util.js';
import { VaultLockedError, DecryptionError, ValidationError } from './errors.js';

/** Fields kept cleartext in the at-rest record (everything else is encrypted). */
const META_KEYS = ['id', 'domain', 'entryType', 'version', 'isDeleted', 'updatedAt', 'updatedBy', 'displayOrder', 'isPinned', 'folder'];

// One promise line per storage object. See Vault._persist.
const persistLines = new WeakMap();

export class Vault {
  /** @param {import('./adapters.js').StorageAdapter} storage */
  constructor(storage) {
    this.storage = storage;
    /** @type {Uint8Array|null} */ this._dek = null;
    /** @type {CryptoKey|null} */ this._dekKey = null;
    /** @type {import('./schema.js').VaultEntry[]} */ this._entries = [];
    /** id -> at-rest record we could not decrypt. Kept and written back so a save never erases them. */
    this._undecryptable = new Map();
    this._legacyIds = new Set(); // entries found without a sealed domain at unlock (see _resealLegacy)
    this._prunedIds = new Set(); // tombstones intentionally removed so disk merge does not resurrect them
    this._deviceIdCache = null;
    this._undecryptableNotice = 0;
    this._unlocked = false;
    /** @type {Uint8Array|null} */ this._salt = null;
    this._kdfParams = null;
    /** id -> { version, record } cache so unchanged entries aren't re-encrypted. */
    this._payloadCache = new Map();
  }

  // ---- State ----

  /** Remove the per-account sync cursor and ledger. After a wipe, an old cursor would skip cloud entries. */
  async forgetSyncState() {
    const list = (await this.storage.get(STORAGE_KEYS.SYNC_STATE_KEYS))[STORAGE_KEYS.SYNC_STATE_KEYS] || [];
    await this.storage.remove([...list, STORAGE_KEYS.SYNC_STATE_KEYS]);
  }

  isUnlocked() {
    return this._unlocked && this._dekKey !== null;
  }

  /** @returns {Promise<{ isSetup: boolean, formatVersion: number|null }>} */
  async getState() {
    const s = await this.storage.get([STORAGE_KEYS.SETUP_COMPLETE, STORAGE_KEYS.VAULT_METADATA]);
    return {
      isSetup: !!s[STORAGE_KEYS.SETUP_COMPLETE],
      formatVersion: s[STORAGE_KEYS.VAULT_METADATA]?.formatVersion ?? null,
    };
  }

  // ---- Setup / Unlock / Lock ----

  /**
   * First-time vault creation.
   * @param {string} masterPassword
   * @returns {Promise<{ recoveryMnemonic: string }>} the recovery key — show once.
   */
  async setup(masterPassword) {
    assertStrongPassword(masterPassword);
    await this.forgetSyncState(); // a new vault starts with no sync memory
    const salt = generateSalt();
    const kdfParams = await getRecommendedKdfParams();
    const dek = generateDek();

    const { kek: masterKek } = await deriveKek(masterPassword, salt, kdfParams);
    const recoveryMnemonic = generateRecoveryMnemonic();
    const recoveryKek = await deriveRecoveryKek(recoveryMnemonic, salt);

    const wrappedMaster = await wrapKeyMaterial(dek, masterKek);
    const wrappedRecovery = await wrapKeyMaterial(dek, recoveryKek);
    secureWipe(masterKek, recoveryKek);

    this._dek = dek;
    this._dekKey = await importAesKey(dek, false);
    this._entries = [];
    this._salt = salt;
    this._kdfParams = kdfParams;
    this._unlocked = true;
    this._payloadCache.clear();

    await this.storage.set({
      [STORAGE_KEYS.VAULT_SALT]: bytesToBase64(salt),
      [STORAGE_KEYS.KDF_PARAMS]: kdfParams,
      [STORAGE_KEYS.WRAPPED_BY_MASTER]: wrappedMaster,
      [STORAGE_KEYS.WRAPPED_BY_RECOVERY]: wrappedRecovery,
      [STORAGE_KEYS.VAULT_DATA]: [],
      [STORAGE_KEYS.VAULT_METADATA]: { formatVersion: APP.VAULT_FORMAT_VERSION, createdAt: nowIso() },
      [STORAGE_KEYS.SETUP_COMPLETE]: true,
    });

    return { recoveryMnemonic };
  }

  /**
   * New-device restore. Opens a cloud vault with the 24 recovery words, then
   * seals the same key under a new local PIN (same salt and KDF params, so the
   * recovery wrap stays valid). Nothing is written if the words or PIN are bad.
   * @param {string} mnemonic the 24 recovery words
   * @param {string} newPin PIN for this device only; the cloud never sees it
   * @param {{salt:string,kdfParams:Object,wrappedRecovery:string,recoveryVersion?:number,formatVersion?:number}} metadata cloud meta
   * @param {Array} entries at-rest records from the cloud
   */
  async restoreWithRecovery(mnemonic, newPin, metadata, entries) {
    if (!metadata?.salt || !metadata?.wrappedRecovery) {
      throw new ValidationError('The cloud vault has no recovery key');
    }
    assertStrongPassword(newPin);
    await this.forgetSyncState(); // this device starts this vault with no sync memory

    const salt = base64ToBytes(metadata.salt);
    const recoveryKek = await deriveRecoveryKek(mnemonic, salt);
    let dek;
    try {
      dek = await unwrapKeyMaterial(metadata.wrappedRecovery, recoveryKek);
    } catch {
      throw new DecryptionError('Recovery key did not match this vault');
    } finally {
      secureWipe(recoveryKek);
    }

    // Weak or odd values from the cloud are ignored: this device uses its own defaults.
    const { kek, kdfParams } = await deriveKek(newPin, salt, cleanKdfParams(metadata.kdfParams));
    const wrappedMaster = await wrapKeyMaterial(dek, kek);
    secureWipe(kek);

    this._dek = dek;
    this._dekKey = await importAesKey(dek, false);
    this._salt = salt;
    this._kdfParams = kdfParams;
    this._payloadCache.clear();
    this._entries = await this._decryptRecords(entries || []);
    this._unlocked = true;

    await this.storage.set({
      [STORAGE_KEYS.VAULT_SALT]: metadata.salt,
      [STORAGE_KEYS.KDF_PARAMS]: kdfParams,
      [STORAGE_KEYS.WRAPPED_BY_MASTER]: wrappedMaster,
      [STORAGE_KEYS.WRAPPED_BY_RECOVERY]: metadata.wrappedRecovery,
      [STORAGE_KEYS.RECOVERY_VERSION]: Number(metadata.recoveryVersion) || 1,
      [STORAGE_KEYS.VAULT_DATA]: entries || [],
      [STORAGE_KEYS.VAULT_METADATA]: { formatVersion: metadata.formatVersion || APP.VAULT_FORMAT_VERSION, createdAt: nowIso() },
      [STORAGE_KEYS.SETUP_COMPLETE]: true,
    });
  }

  /**
   * Unlock with the master password.
   * @param {string} masterPassword
   * @returns {Promise<void>}
   * @throws {DecryptionError} on wrong password
   */
  async unlock(masterPassword) {
    const c = await this._loadContainer();
    if (!c.salt || !c.wrappedMaster) throw new ValidationError('Vault is not initialized');

    // storage.get returns an object keyed by name, so read the number out of it.
    const failKey = STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS;
    const fails = Number((await this.storage.get(failKey))[failKey]) || 0;
    if (fails >= SECURITY.MAX_FAILED_UNLOCKS) {
      throw new Error(`Too many incorrect attempts. Vault has been reset for your security.`);
    }

    const { kek } = await deriveKek(masterPassword, c.salt, c.kdfParams);
    let dek;
    try {
      dek = await unwrapKeyMaterial(c.wrappedMaster, kek);
    } catch (e) {
      secureWipe(kek);
      const newFails = fails + 1;
      await this.storage.set({ [STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS]: newFails });
      
      if (newFails >= SECURITY.MAX_FAILED_UNLOCKS) {
        await this.forgetSyncState();
        await this.storage.remove([...Object.values(STORAGE_KEYS)]);
        throw new DecryptionError(`Too many incorrect attempts. Vault has been completely wiped for security.`);
      } else if (newFails >= SECURITY.WARN_FAILED_UNLOCKS) {
        throw new DecryptionError(`Incorrect master PIN. WARNING: ${SECURITY.MAX_FAILED_UNLOCKS - newFails} attempts remaining before vault is wiped!`);
      }
      throw new DecryptionError('Incorrect master PIN');
    }
    secureWipe(kek);
    
    if (fails > 0) {
      await this.storage.remove(STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS);
    }
    
    await this._activateWithDek(dek, c);
  }

  /**
   * Re-activate from a previously exported DEK (session re-unlock / biometric).
   * @param {Uint8Array} dekBytes
   */
  async unlockWithDek(dekBytes) {
    const c = await this._loadContainer();
    await this._activateWithDek(Uint8Array.from(dekBytes), c);
  }

  /** @private */
  async _activateWithDek(dek, container) {
    this._dekKey = await importAesKey(dek, false);
    this._dek = dek;
    this._salt = container.salt;
    this._kdfParams = container.kdfParams;
    this._payloadCache.clear();
    this._entries = await this._decryptRecords(container.records);
    this._unlocked = true;
    await this._resealLegacy();
  }

  /**
   * Entries saved by an older version keep their domain only in the clear, where a cloud writer
   * could change it. Seal them once, with a new version so the next sync uploads the sealed copy.
   * @private
   */
  async _deviceId() {
    if (this._deviceIdCache) return this._deviceIdCache;
    const saved = (await this.storage.get(STORAGE_KEYS.DEVICE_ID))[STORAGE_KEYS.DEVICE_ID];
    if (saved) { this._deviceIdCache = String(saved); return this._deviceIdCache; }
    const id = generateUuid();
    await this.storage.set({ [STORAGE_KEYS.DEVICE_ID]: id });
    this._deviceIdCache = id;
    return id;
  }

  async _resealLegacy() {
    const ids = this._legacyIds;
    this._legacyIds = new Set();
    if (!ids.size) return;
    const by = await this._deviceId();
    for (const e of this._entries) {
      if (!ids.has(e.id)) continue;
      e.version += 1;
      e.updatedAt = nowIso();
      e.updatedBy = by;
    }
    await this._persist();
  }

  /** Wipe all sensitive state from RAM. */
  lock() {
    secureWipe(this._dek);
    this._dek = null;
    this._dekKey = null;
    this._entries = [];
    this._undecryptable.clear();
    this._undecryptableNotice = 0;
    this._salt = null;
    this._kdfParams = null;
    this._payloadCache.clear();
    this._unlocked = false;
  }

  /**
   * Copy of the raw DEK bytes (for session caching / biometric enrollment).
   * Caller MUST wipe the copy when done.
   * @returns {Uint8Array}
   */
  exportDek() {
    this._assertUnlocked();
    return Uint8Array.from(this._dek);
  }

  // ---- Recovery & key management ----

  /**
   * Recover the DEK using the recovery mnemonic. Leaves the vault unlocked.
   * The caller should immediately prompt for a new master password.
   * @param {string} mnemonic
   */
  async recoverWithMnemonic(mnemonic) {
    const c = await this._loadContainer();
    if (!c.salt || !c.wrappedRecovery) throw new ValidationError('No recovery key is configured');
    const recoveryKek = await deriveRecoveryKek(mnemonic, c.salt);
    let dek;
    try {
      dek = await unwrapKeyMaterial(c.wrappedRecovery, recoveryKek);
    } catch {
      secureWipe(recoveryKek);
      throw new DecryptionError('Recovery key did not match this vault');
    }
    secureWipe(recoveryKek);
    // The 24 words prove ownership, so earlier wrong PINs no longer count.
    await this.storage.remove(STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS);
    await this._activateWithDek(dek, c);
  }

  /**
   * Set a new master password (vault must be unlocked). Re-wraps the DEK under
   * the new password, keeping the same salt and KDF params: the recovery wrap is
   * bound to the salt, so a new salt would break it. Entry ciphertext is untouched.
   * @param {string} newPassword
   */
  async changeMasterPassword(newPassword) {
    this._assertUnlocked();
    assertStrongPassword(newPassword);
    const salt = this._salt || generateSalt();
    const kdfParams = this._kdfParams || await getRecommendedKdfParams();
    const { kek } = await deriveKek(newPassword, salt, kdfParams);
    const wrappedMaster = await wrapKeyMaterial(this._dek, kek);
    secureWipe(kek);
    this._salt = salt;
    this._kdfParams = kdfParams;
    await this.storage.set({
      [STORAGE_KEYS.VAULT_SALT]: bytesToBase64(salt),
      [STORAGE_KEYS.KDF_PARAMS]: kdfParams,
      [STORAGE_KEYS.WRAPPED_BY_MASTER]: wrappedMaster,
    });
  }

  /**
   * Make a new recovery key WITHOUT activating it. Nothing is written until
   * `commit()` runs. Show the words, let the user prove they saved them, and only
   * then commit: the moment it is committed the old words stop working, and a
   * user who closed the window in between must still have a working key.
   * @returns {Promise<{ recoveryMnemonic: string, commit: () => Promise<void> }>}
   */
  async prepareRecoveryKey() {
    this._assertUnlocked();
    const recoveryMnemonic = generateRecoveryMnemonic();
    const recoveryKek = await deriveRecoveryKek(recoveryMnemonic, this._salt);
    const wrappedRecovery = await wrapKeyMaterial(this._dek, recoveryKek);
    secureWipe(recoveryKek);
    const commit = async () => {
      const { [STORAGE_KEYS.RECOVERY_VERSION]: v } = await this.storage.get(STORAGE_KEYS.RECOVERY_VERSION);
      await this.storage.set({
        [STORAGE_KEYS.WRAPPED_BY_RECOVERY]: wrappedRecovery,
        [STORAGE_KEYS.RECOVERY_VERSION]: (Number(v) || 1) + 1,
      });
    };
    return { recoveryMnemonic, commit };
  }

  /**
   * Regenerate the recovery key and activate it at once (vault must be unlocked).
   * Prefer prepareRecoveryKey() when a person has to save the words first.
   * @returns {Promise<{ recoveryMnemonic: string }>}
   */
  async regenerateRecovery() {
    const { recoveryMnemonic, commit } = await this.prepareRecoveryKey();
    await commit();
    return { recoveryMnemonic };
  }

  /** Do these 24 words open this vault's recovery wrap? Reads only, never throws on bad words. */
  async verifyRecoveryWords(mnemonic) {
    const c = await this._loadContainer();
    if (!c.salt || !c.wrappedRecovery) return false;
    try {
      const kek = await deriveRecoveryKek(mnemonic, c.salt);
      try {
        secureWipe(await unwrapKeyMaterial(c.wrappedRecovery, kek));
        return true;
      } finally {
        secureWipe(kek);
      }
    } catch {
      return false;
    }
  }

  /**
   * Prepare full re-key without mutating stored keys until `commit()` runs.
   * Requires the current master password. Call `discard()` if cancelled.
   * @param {string} masterPassword
   * @returns {Promise<{ recoveryMnemonic: string, commit: () => Promise<void>, discard: () => void }>}
   */
  async prepareRekey(masterPassword) {
    this._assertUnlocked();
    if (this._undecryptable.size > 0) {
      throw new ValidationError(`Cannot rekey while ${this._undecryptable.size} unreadable item(s) exist, because they cannot be re-encrypted.`);
    }
    // Verify password before preparing new key material.
    const c = await this._loadContainer();
    const { kek: verifyKek } = await deriveKek(masterPassword, c.salt, c.kdfParams);
    try {
      const probe = await unwrapKeyMaterial(c.wrappedMaster, verifyKek);
      secureWipe(probe);
    } catch {
      secureWipe(verifyKek);
      throw new DecryptionError('Incorrect master password');
    }
    secureWipe(verifyKek);

    const newDek = generateDek();
    const salt = generateSalt();
    const kdfParams = await getRecommendedKdfParams();
    const { kek: masterKek } = await deriveKek(masterPassword, salt, kdfParams);
    const recoveryMnemonic = generateRecoveryMnemonic();
    const recoveryKek = await deriveRecoveryKek(recoveryMnemonic, salt);
    const wrappedMaster = await wrapKeyMaterial(newDek, masterKek);
    const wrappedRecovery = await wrapKeyMaterial(newDek, recoveryKek);
    secureWipe(masterKek, recoveryKek);

    let committed = false;
    const commit = async () => {
      if (committed) return;
      this._assertUnlocked();
      committed = true;
      secureWipe(this._dek);
      this._dek = newDek;
      this._dekKey = await importAesKey(newDek, false);
      this._salt = salt;
      this._kdfParams = kdfParams;
      this._payloadCache.clear(); // force re-encryption of every entry
      const by = await this._deviceId();
      const ts = nowIso();
      for (const e of this._entries) {
        e.version += 1;
        e.updatedAt = ts;
        e.updatedBy = by;
      }
      const nextRecoveryVersion = (Number((await this.storage.get(STORAGE_KEYS.RECOVERY_VERSION))[STORAGE_KEYS.RECOVERY_VERSION]) || 1) + 1;
      await this.storage.remove([STORAGE_KEYS.BIOMETRIC_CRED_ID, STORAGE_KEYS.BIOMETRIC_WRAPPED]);
      await this.storage.set({
        [STORAGE_KEYS.VAULT_SALT]: bytesToBase64(salt),
        [STORAGE_KEYS.KDF_PARAMS]: kdfParams,
        [STORAGE_KEYS.WRAPPED_BY_MASTER]: wrappedMaster,
        [STORAGE_KEYS.WRAPPED_BY_RECOVERY]: wrappedRecovery,
        [STORAGE_KEYS.RECOVERY_VERSION]: nextRecoveryVersion,
      });
      await this._persist();
    };
    const discard = () => { if (!committed) { committed = true; secureWipe(newDek); } };
    return { recoveryMnemonic, commit, discard };
  }

  /**
   * Full re-key: new DEK, re-encrypt every entry, re-wrap under master+recovery.
   * @param {string} masterPassword
   * @returns {Promise<{ recoveryMnemonic: string }>}
   */
  async rekey(masterPassword) {
    const { recoveryMnemonic, commit } = await this.prepareRekey(masterPassword);
    await commit();
    return { recoveryMnemonic };
  }

  // ---- CRUD ----

  /**
   * @param {Object} [filters]
   * @param {string} [filters.type]
   * @param {boolean} [filters.favoritesOnly]
   * @param {boolean} [filters.includeDeleted]
   * @returns {import('./schema.js').VaultEntry[]}
   */
  getEntries(filters = {}) {
    if (!this._unlocked) return [];
    let list = this._entries.filter((e) => filters.includeDeleted || !e.isDeleted);
    if (filters.type) list = list.filter((e) => e.entryType === filters.type);
    if (filters.favoritesOnly) list = list.filter((e) => e.isFavorite);
    list = list.slice().sort(entrySort);
    return list.map(deepClone);
  }

  getEntry(id) {
    if (!this._unlocked) return null;
    const e = this._entries.find((x) => x.id === id && !x.isDeleted);
    return e ? deepClone(e) : null;
  }

  _checkDuplicateName(siteName, excludeId = null) {
    const trimmed = (siteName || '').trim().toLowerCase();
    if (!trimmed) return;
    const exists = this._entries.some(
      (e) => !e.isDeleted && e.id !== excludeId && (e.siteName || '').trim().toLowerCase() === trimmed
    );
    if (exists) {
      throw new ValidationError('Name already exists');
    }
  }

  _checkDuplicateCredential(domain, username, excludeId = null) {
    const normDomain = (domain || '').trim().toLowerCase();
    const normUser = (username || '').trim().toLowerCase();
    if (!normDomain || !normUser) return;
    const exists = this._entries.some(
      (e) => !e.isDeleted && e.id !== excludeId && 
             (e.domain || '').trim().toLowerCase() === normDomain && 
             (e.username || '').trim().toLowerCase() === normUser
    );
    if (exists) {
      throw new ValidationError('A credential with this domain and username already exists');
    }
  }

  /** @param {Partial<import('./schema.js').VaultEntry>} data */
  async addEntry(data) {
    this._assertUnlocked();
    if (this._entries.filter((e) => !e.isDeleted).length >= APP.MAX_ENTRIES) {
      throw new ValidationError(`Maximum of ${APP.MAX_ENTRIES} entries reached`);
    }
    const entry = createEntry(
      { ...data, displayOrder: data.displayOrder ?? this._entries.length, updatedBy: await this._deviceId() },
      generateUuid,
      nowIso,
    );
    validateEntry(entry);
    assertFitsInCloud(entry);
    this._checkDuplicateName(entry.siteName);
    this._checkDuplicateCredential(entry.domain, entry.username);
    this._entries.push(entry);
    await this._persist();
    return deepClone(entry);
  }

  /**
   * Add many entries and save once (an import of 4,000 rows took 9 s one by one).
   * A row that is refused is reported and the rest still go in.
   * @returns {Promise<{added: number, failed: {index: number, message: string}[]}>}
   */
  async addEntries(list) {
    this._assertUnlocked();
    const failed = [];
    const by = await this._deviceId();
    let added = 0;
    for (let index = 0; index < list.length; index++) {
      try {
        if (this._entries.filter((e) => !e.isDeleted).length >= APP.MAX_ENTRIES) throw new ValidationError(`Maximum of ${APP.MAX_ENTRIES} entries reached`);
        const entry = createEntry({ ...list[index], displayOrder: list[index].displayOrder ?? this._entries.length, updatedBy: by }, generateUuid, nowIso);
        validateEntry(entry);
        assertFitsInCloud(entry);
        this._checkDuplicateName(entry.siteName);
        this._checkDuplicateCredential(entry.domain, entry.username);
        this._entries.push(entry);
        added++;
      } catch (e) {
        failed.push({ index, message: e?.message || 'unknown error' });
      }
    }
    if (added) await this._persist();
    return { added, failed };
  }

  async updateEntry(id, updates) {
    this._assertUnlocked();
    const e = this._entries.find((x) => x.id === id && !x.isDeleted);
    if (!e) throw new ValidationError('Entry not found');
    const merged = createEntry({ ...e, ...updates, id: e.id, createdAt: e.createdAt, passwordHistory: updates.passwordHistory ?? e.passwordHistory }, generateUuid, nowIso);
    if (e.password && merged.entryType === ENTRY_TYPES.PASSWORD && e.entryType === ENTRY_TYPES.PASSWORD && updates.password !== undefined && updates.password !== e.password) {
      merged.passwordHistory = [{ password: e.password, changedAt: nowIso() }, ...(e.passwordHistory || [])].slice(0, APP.MAX_PASSWORD_HISTORY);
    }
    merged.updatedAt = nowIso();
    merged.updatedBy = await this._deviceId();
    merged.version = e.version + 1;
    validateEntry(merged);
    assertFitsInCloud(merged);
    this._checkDuplicateName(merged.siteName, id);
    this._checkDuplicateCredential(merged.domain, merged.username, id);
    Object.assign(e, merged);
    await this._persist();
    return deepClone(e);
  }

  /** Soft-delete (tombstone retained for sync). */
  async deleteEntry(id) {
    this._assertUnlocked();
    const e = this._entries.find((x) => x.id === id);
    if (!e) throw new ValidationError('Entry not found');
    tombstone(e, await this._deviceId());
    await this._persist();
  }

  async deleteEntries(ids) {
    this._assertUnlocked();
    const set = new Set(ids);
    const by = await this._deviceId();
    let changed = false;
    for (const e of this._entries) {
      if (set.has(e.id) && !e.isDeleted) {
        tombstone(e, by);
        changed = true;
      }
    }
    if (changed) await this._persist();
  }

  /** Mark an entry used (updates lastUsedAt without bumping sync version). */
  async touchEntry(id) {
    if (!this._unlocked) return;
    const e = this._entries.find((x) => x.id === id);
    if (e) {
      e.lastUsedAt = nowIso();
      // lastUsedAt lives in the encrypted payload but doesn't bump version,
      // so invalidate the cache to force this entry's payload to re-encrypt.
      this._payloadCache.delete(id);
      await this._persist();
    }
  }

  async reorderEntries(orderUpdates) {
    this._assertUnlocked();
    const by = await this._deviceId();
    for (const { id, displayOrder } of orderUpdates) {
      const e = this._entries.find((x) => x.id === id);
      if (e) {
        e.displayOrder = displayOrder;
        e.updatedAt = nowIso();
        e.updatedBy = by;
        e.version += 1;
      }
    }
    await this._persist();
  }

  /**
   * Search across cleartext + decrypted metadata fields.
   * @param {string} query
   */
  search(query) {
    if (!this._unlocked) return [];
    const q = String(query || '').trim().toLowerCase();
    if (!q) return this.getEntries();
    return this._entries
      .filter((e) => !e.isDeleted)
      .filter((e) =>
        [e.domain, e.siteName, e.nickname, e.username, ...(e.tags || [])]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(q),
      )
      .slice()
      .sort(entrySort)
      .map(deepClone);
  }

  /** All non-deleted passwords (for reuse detection in the generator). */
  allPasswords() {
    if (!this._unlocked) return [];
    return this._entries.filter((e) => !e.isDeleted && e.password).map((e) => e.password);
  }

  // ---- Sync surface ----

  /**
   * At-rest records (cleartext metadata + encrypted payload) for pushing to a
   * remote. Safe to transmit: payloads are ciphertext.
   * @returns {Promise<Array>}
   */
  async exportRecords() {
    this._assertUnlocked();
    await this._persist(); // ensure cache is current
    const { [STORAGE_KEYS.VAULT_DATA]: records = [] } = await this.storage.get(STORAGE_KEYS.VAULT_DATA);
    return records;
  }

  /**
   * Drop tombstones older than retentionDays so deleted entries do not pile up forever.
   * Returns the removed ids so sync can hard-delete them from the cloud too.
   */
  async pruneTombstones({ retentionDays = SYNC.TOMBSTONE_RETENTION_DAYS, now = Date.now() } = {}) {
    this._assertUnlocked();
    const cutoff = now - retentionDays * 86400_000;
    const removed = [];
    const kept = [];
    for (const e of this._entries) {
      const ts = Date.parse(e.updatedAt || '');
      if (e.isDeleted && Number.isFinite(ts) && ts < cutoff) {
        removed.push(e.id);
        this._prunedIds.add(e.id);
        this._payloadCache.delete(e.id);
      } else {
        kept.push(e);
      }
    }
    if (!removed.length) return [];
    this._entries = kept;
    await this._persist();
    return removed;
  }

  /**
   * Merge remote records into the local vault (last-writer-wins by version,
   * updatedAt, then updatedBy device id). Remote payloads are decrypted with the shared DEK.
   * @param {Array} remoteRecords
   * @returns {Promise<{ applied: number }>}
   */
  async mergeRemoteRecords(remoteRecords) {
    this._assertUnlocked();
    const byId = new Map(this._entries.map((e) => [e.id, e]));
    let applied = 0;
    for (const rec of remoteRecords || []) {
      if (!rec || !rec.id) continue;
      const local = byId.get(rec.id);
      if (!isRemoteNewer(rec, local)) continue;
      const before = local ? { v: local.version, at: local.updatedAt, by: local.updatedBy } : null;
      const info = {};
      const decoded = await this._recordToEntry(rec, info);
      if (!decoded) continue;
      // The user may have saved while we were decrypting. Keep their fresh edit on a same-version tie.
      const now = byId.get(rec.id);
      if (now && before && (now.version !== before.v || now.updatedAt !== before.at || now.updatedBy !== before.by) && rec.version <= now.version) continue;
      if (!isRemoteNewer(rec, now)) continue;
      this._undecryptable.delete(rec.id);
      // Keep the remote ciphertext, or _persist would write our old payload under the new version.
      if (info.legacy) this._payloadCache.delete(rec.id); else this._payloadCache.set(rec.id, { version: rec.version, record: rec });
      if (local) Object.assign(local, decoded);
      else {
        this._entries.push(decoded);
        byId.set(decoded.id, decoded);
      }
      applied++;
    }
    if (applied) await this._persist();
    return { applied };
  }

  // ---- Persistence (private) ----

  /** @private */
  async _loadContainer() {
    const s = await this.storage.get([
      STORAGE_KEYS.VAULT_SALT, STORAGE_KEYS.KDF_PARAMS, STORAGE_KEYS.WRAPPED_BY_MASTER,
      STORAGE_KEYS.WRAPPED_BY_RECOVERY, STORAGE_KEYS.VAULT_DATA,
    ]);
    return {
      salt: s[STORAGE_KEYS.VAULT_SALT] ? base64ToBytes(s[STORAGE_KEYS.VAULT_SALT]) : null,
      kdfParams: s[STORAGE_KEYS.KDF_PARAMS] || null,
      wrappedMaster: s[STORAGE_KEYS.WRAPPED_BY_MASTER] || null,
      wrappedRecovery: s[STORAGE_KEYS.WRAPPED_BY_RECOVERY] || null,
      records: s[STORAGE_KEYS.VAULT_DATA] || [],
    };
  }

  /** @private Decrypt an array of at-rest records into full entries. */
  async _decryptRecords(records) {
    const out = [];
    this._undecryptable.clear();
    for (const rec of records) {
      const info = {};
      const entry = await this._recordToEntry(rec, info);
      if (entry) {
        out.push(entry);
        if (info.legacy) this._legacyIds.add(entry.id);
        // An older record has no sealed domain. Leave it out of the cache so the next save seals it.
        if (!info.legacy) this._payloadCache.set(entry.id, { version: entry.version, record: rec });
      } else if (rec?.id) {
        this._undecryptable.set(rec.id, rec);
      }
    }
    this._undecryptableNotice = this._undecryptable.size;
    if (this._undecryptable.size) console.warn(`[okey] ${this._undecryptable.size} record(s) could not be decrypted and were kept as they are`);
    return out;
  }

  /** How many unreadable records were found at unlock. Returns the count once, then 0. */
  takeUndecryptableNotice() {
    const n = this._undecryptableNotice;
    this._undecryptableNotice = 0;
    return n;
  }

  /** @private */
  async _recordToEntry(rec, info = {}) {
    try {
      const payload = rec.payload ? await decryptJson(rec.payload, this._dekKey) : {};
      // id and domain are sealed inside the payload. A cloud writer can change the clear
      // copies, so the sealed ones win. A swapped payload carries another id and is refused.
      if (payload.id !== undefined && payload.id !== rec.id) return null;
      if (payload.domain === undefined) info.legacy = true; // saved by an older version
      return createEntry(
        {
          ...payload,
          id: rec.id,
          domain: payload.domain ?? rec.domain,
          entryType: rec.entryType,
          version: rec.version,
          isDeleted: rec.isDeleted,
          updatedAt: rec.updatedAt,
          updatedBy: rec.updatedBy,
          displayOrder: rec.displayOrder,
          isPinned: rec.isPinned,
          folder: rec.folder,
        },
        generateUuid,
        nowIso,
      );
    } catch {
      // Skipped here so one bad record cannot block unlock. _decryptRecords keeps it.
      return null;
    }
  }

  /**
   * @private Encrypt changed entries and persist the records array.
   * The service worker opens a new Vault object for every job, all on one storage.
   * Saves go through one line per storage, and each save keeps records that another
   * Vault object wrote after this one loaded, so a sync cannot erase a fresh login.
   */
  _persist() {
    const prev = persistLines.get(this.storage) || Promise.resolve();
    const run = prev.then(() => this._persistNow());
    persistLines.set(this.storage, run.catch(() => {}));
    return run;
  }

  /** @private */
  async _persistNow() {
    if (!this._dekKey) throw new VaultLockedError('Cannot persist a locked vault');
    const records = [];
    const liveIds = new Set();
    for (const e of this._entries) {
      liveIds.add(e.id);
      const cached = this._payloadCache.get(e.id);
      if (cached && cached.version === e.version) {
        // Metadata may still have changed (lastUsedAt doesn't bump version, but
        // it lives in the payload) → refresh only when version unchanged AND
        // the cached record's meta matches.
        const rec = withMeta(e, cached.record.payload);
        records.push(rec);
        continue;
      }
      const payload = await encryptJson(payloadFields(e), this._dekKey);
      const rec = withMeta(e, payload);
      records.push(rec);
      this._payloadCache.set(e.id, { version: e.version, record: rec });
    }
    for (const id of this._payloadCache.keys()) if (!liveIds.has(id)) this._payloadCache.delete(id);
    for (const [id, rec] of this._undecryptable) if (!liveIds.has(id)) records.push(rec);
    // Entries are never removed from the list (a delete leaves a tombstone), so a record on disk that
    // this object does not know was added by another Vault object. Keep it. If the disk copy is newer
    // than ours, keep that one.
    const { [STORAGE_KEYS.VAULT_DATA]: onDisk = [] } = await this.storage.get(STORAGE_KEYS.VAULT_DATA);
    const at = new Map(records.map((r, i) => [r.id, i]));
    for (const d of onDisk) {
      if (!d?.id || this._prunedIds.has(d.id)) continue;
      if (!at.has(d.id)) { records.push(d); continue; }
      const ours = records[at.get(d.id)];
      if ((d.version || 0) > (ours.version || 0)) records[at.get(d.id)] = d;
    }
    await this.storage.set({ [STORAGE_KEYS.VAULT_DATA]: records });
    this._prunedIds.clear();
  }

  _assertUnlocked() {
    if (!this.isUnlocked()) throw new VaultLockedError();
  }
}

// ---- helpers ----

function entrySort(a, b) {
  if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
  if (a.displayOrder !== b.displayOrder) return a.displayOrder - b.displayOrder;
  return (a.nickname || a.siteName || a.domain || '').localeCompare(b.nickname || b.siteName || b.domain || '');
}

/** Build an at-rest record's cleartext metadata + payload. */
function withMeta(entry, payload) {
  const rec = { payload };
  for (const k of META_KEYS) rec[k] = entry[k];
  return rec;
}

/** Fields that go into the encrypted payload (everything not cleartext metadata). */
function payloadFields(entry) {
  const { id, domain, siteName, nickname, tags, matchPatterns, isFavorite, createdAt, lastUsedAt,
    username, password, passwordHistory, totpSecret, totpDigits, totpPeriod, totpAlgorithm, notes, card, identity, attachments, customFields, schemaVersion } = entry;
  return { id, domain, siteName, nickname, tags, matchPatterns, isFavorite, createdAt, lastUsedAt,
    username, password, passwordHistory, totpSecret, totpDigits, totpPeriod, totpAlgorithm, notes, card, identity, attachments, customFields, schemaVersion };
}

// The cloud rules refuse a sealed payload over 102,400 characters. Base64 makes the
// payload about 4/3 of the JSON size plus a small header, so stay under with room.
const MAX_JSON_BYTES = 74_000;

/** Say which field is too long, now, instead of letting every later sync fail. */
function assertFitsInCloud(entry) {
  const size = (v) => new TextEncoder().encode(JSON.stringify(v ?? '')).length;
  const total = size(payloadFields(entry));
  if (total <= MAX_JSON_BYTES) return;
  const parts = { notes: entry.notes, password: entry.password, 'password history': entry.passwordHistory, attachments: entry.attachments, 'custom fields': entry.customFields, 'the authenticator secret': entry.totpSecret, username: entry.username };
  const [biggest] = Object.entries(parts).sort((a, b) => size(b[1]) - size(a[1]))[0];
  throw new ValidationError(`This login is too big to sync (${Math.round(total / 1000)} KB, the limit is about 74 KB). The biggest part is ${biggest}. Shorten it and save again.`);
}

/** True when a remote record beats the local one (version, updatedAt, then device id tie-break). */
function isRemoteNewer(rec, local) {
  if (!local) return true;
  if (rec.version !== local.version) return rec.version > local.version;
  const rAt = rec.updatedAt || '';
  const lAt = local.updatedAt || '';
  if (rAt !== lAt) return rAt > lAt;
  return String(rec.updatedBy || '') > String(local.updatedBy || '');
}

/** A deleted entry stays only so other devices learn about the delete. It keeps no secret. */
function tombstone(e, updatedBy = '') {
  e.isDeleted = true;
  e.username = ''; e.password = ''; e.passwordHistory = []; e.notes = ''; e.card = null; e.identity = null; e.attachments = []; e.totpSecret = ''; e.customFields = []; e.tags = [];
  e.updatedAt = nowIso();
  e.updatedBy = updatedBy;
  e.version += 1;
}

function assertStrongPassword(pw) {
  if (typeof pw !== 'string' || pw.length < SECURITY.MIN_MASTER_PASSWORD_LENGTH) {
    throw new ValidationError(`Master PIN must be at least ${SECURITY.MIN_MASTER_PASSWORD_LENGTH} digits`);
  }
  if (!/^\d+$/.test(pw)) {
    throw new ValidationError('Master PIN must contain only digits');
  }
}

export { ENTRY_TYPES };
