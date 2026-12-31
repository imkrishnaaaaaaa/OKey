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
 *   { id, entryType, version, isDeleted, updatedAt, updatedBy, displayOrder, isPinned, payload }
 *   (id is also sealed inside the payload, and a payload with another id is refused)
 *   where `payload` is the GCM envelope of all remaining fields. The website and the folder are
 *   in there too, so nobody with the cloud copy or a backup can see which sites someone uses.
 */

import { APP, STORAGE_KEYS, ENTRY_TYPES, SECURITY, SYNC } from './constants.js';
import {
  generateDek, importAesKey, encryptJson, decryptJson, wrapKeyMaterial, unwrapKeyMaterial,
  generateSalt, secureWipe,
} from './crypto.js';
import { bytesToBase64, base64ToBytes } from './encoding.js';
import { deriveKek, getRecommendedKdfParams, cleanKdfParams } from './kdf.js';
import { generateRecoveryMnemonic, deriveRecoveryKek } from './recovery.js';
import { createEntry, tooLong, validateEntry } from './schema.js';
import { generateUuid, nowIso, deepClone } from './util.js';
import { VaultLockedError, DecryptionError, ValidationError } from './errors.js';

/** Fields kept cleartext in the at-rest record (everything else is encrypted). */
const META_KEYS = ['id', 'entryType', 'version', 'isDeleted', 'updatedAt', 'updatedBy', 'displayOrder', 'isPinned'];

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
    this._legacyIds = new Set(); // entries of an older version with an open website or folder (see _resealLegacy)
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
    await this.storage.remove([...list, STORAGE_KEYS.SYNC_STATE_KEYS, STORAGE_KEYS.REKEY_CLOUD_PENDING, STORAGE_KEYS.REKEY_PREVIOUS_KEYS]);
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

    try {
      await this.storage.set({
        [STORAGE_KEYS.VAULT_SALT]: bytesToBase64(salt),
        [STORAGE_KEYS.KDF_PARAMS]: kdfParams,
        [STORAGE_KEYS.WRAPPED_BY_MASTER]: wrappedMaster,
        [STORAGE_KEYS.WRAPPED_BY_RECOVERY]: wrappedRecovery,
        [STORAGE_KEYS.VAULT_DATA]: [],
        [STORAGE_KEYS.VAULT_METADATA]: { formatVersion: APP.VAULT_FORMAT_VERSION, createdAt: nowIso() },
        [STORAGE_KEYS.SETUP_COMPLETE]: true,
        ...await this._sealedCheck(),
      });
    } catch (err) {
      this.lock();
      throw err;
    }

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

    await this.forgetSyncState(); // this device starts this vault with no sync memory
    this._dek = dek;
    this._dekKey = await importAesKey(dek, false);
    this._salt = salt;
    this._kdfParams = kdfParams;
    this._payloadCache.clear();
    this._entries = await this._decryptRecords(entries || []);
    this._unlocked = true;

    try {
      await this.storage.set({
        [STORAGE_KEYS.VAULT_SALT]: metadata.salt,
        [STORAGE_KEYS.KDF_PARAMS]: kdfParams,
        [STORAGE_KEYS.WRAPPED_BY_MASTER]: wrappedMaster,
        [STORAGE_KEYS.WRAPPED_BY_RECOVERY]: metadata.wrappedRecovery,
        [STORAGE_KEYS.RECOVERY_VERSION]: Number(metadata.recoveryVersion) || 1,
        [STORAGE_KEYS.VAULT_DATA]: entries || [],
        [STORAGE_KEYS.VAULT_METADATA]: { formatVersion: metadata.formatVersion || APP.VAULT_FORMAT_VERSION, createdAt: nowIso() },
        [STORAGE_KEYS.SETUP_COMPLETE]: true,
        ...await this._sealedCheck(),
      });
    } catch (err) {
      this.lock();
      throw err;
    }
    await this._resealLegacy().catch(() => {}); // the vault is restored. The next unlock tries this again.
  }

  /**
   * Unlock with the master password.
   * @param {string} masterPassword
   * @returns {Promise<void>}
   * @throws {DecryptionError} on wrong password
   */
  async unlock(masterPassword) {
    assertStrongPassword(masterPassword);
    const run = async () => {
      const c = await this._loadContainer();
      if (!c.salt || !c.wrappedMaster) throw new ValidationError('Vault is not initialized');

      // storage.get returns an object keyed by name, so read the number out of it.
      const failKey = STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS;
      const fails = Number((await this.storage.get(failKey))[failKey]) || 0;
      if (fails >= SECURITY.MAX_FAILED_UNLOCKS) {
        throw new DecryptionError(`Too many incorrect attempts. Vault has been reset for your security.`);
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
          this._deviceIdCache = null;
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
      await this._addKeyCheck();
    };
    const locks = globalThis.navigator?.locks;
    return locks?.request ? locks.request('okey-unlock-attempts', run) : run();
  }

  /**
   * Re-activate from a previously exported DEK (session re-unlock / biometric).
   * @param {Uint8Array} dekBytes
   * @throws {DecryptionError} when this key opens none of the logins, as a key from before a rekey does
   */
  async unlockWithDek(dekBytes) {
    const c = await this._loadContainer();
    await this._activateWithDek(Uint8Array.from(dekBytes), c);
    if (!await this._keyFits() || (this._undecryptable.size && !this._entries.length)) {
      this.lock();
      throw new DecryptionError('This saved key no longer opens the vault. Use your PIN.');
    }
  }

  /**
   * @private A small text sealed with the vault's key. A key from before a rekey cannot open it, which
   * also works in a vault with no logins. It names its salt, so an old one is never compared with a new vault.
   */
  async _sealedCheck() {
    const salt = bytesToBase64(this._salt);
    return { [STORAGE_KEYS.KEY_CHECK]: { salt, sealed: await encryptJson({ salt }, this._dekKey) } };
  }

  /** @private A vault from an older version has no check yet. The PIN or the 24 words proved this key. */
  async _addKeyCheck() {
    const check = (await this.storage.get(STORAGE_KEYS.KEY_CHECK))[STORAGE_KEYS.KEY_CHECK];
    if (check?.salt !== bytesToBase64(this._salt)) await this.storage.set(await this._sealedCheck()).catch(() => {});
  }

  /** @private False only when the check is there and this key does not open it. */
  async _keyFits() {
    const check = (await this.storage.get(STORAGE_KEYS.KEY_CHECK))[STORAGE_KEYS.KEY_CHECK];
    if (check?.salt !== bytesToBase64(this._salt)) return true;
    return decryptJson(check.sealed, this._dekKey).then(() => true, () => false);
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
    // The logins are open. A full disk must not keep the user out, and the next unlock tries this again.
    await this._resealLegacy().catch(() => {});
  }

  /** @private The id this device writes on its changes. Made once. */
  async _deviceId() {
    if (this._deviceIdCache) return this._deviceIdCache;
    const saved = (await this.storage.get(STORAGE_KEYS.DEVICE_ID))[STORAGE_KEYS.DEVICE_ID];
    if (saved) { this._deviceIdCache = String(saved); return this._deviceIdCache; }
    const id = generateUuid();
    await this.storage.set({ [STORAGE_KEYS.DEVICE_ID]: id });
    this._deviceIdCache = id;
    return id;
  }

  /**
   * Entries saved by an older version have their website and folder in the clear. Seal them once,
   * with a new version so the next sync uploads the sealed copy. The date stays, because the user
   * changed nothing: on a tie the later date wins, so a real edit on another device is not lost.
   * @private
   */
  async _resealLegacy() {
    const ids = this._legacyIds;
    this._legacyIds = new Set();
    if (!ids.size) return;
    for (const e of this._entries) if (ids.has(e.id)) e.version += 1;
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
    await this._addKeyCheck();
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
    await this._assertSameKey();
    const salt = this._salt || generateSalt();
    const kdfParams = this._kdfParams || await getRecommendedKdfParams();
    const { kek } = await deriveKek(newPassword, salt, kdfParams);
    const wrappedMaster = await wrapKeyMaterial(this._dek, kek);
    secureWipe(kek);
    await inSaveLock(async () => {
      await this._assertSameKey();
      await this.storage.set({
        [STORAGE_KEYS.VAULT_SALT]: bytesToBase64(salt),
        [STORAGE_KEYS.KDF_PARAMS]: kdfParams,
        [STORAGE_KEYS.WRAPPED_BY_MASTER]: wrappedMaster,
      });
    });
    this._salt = salt;
    this._kdfParams = kdfParams;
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
    await this._assertSameKey();
    const salt = this._salt;
    const recoveryMnemonic = generateRecoveryMnemonic();
    const recoveryKek = await deriveRecoveryKek(recoveryMnemonic, salt);
    const wrappedRecovery = await wrapKeyMaterial(this._dek, recoveryKek);
    secureWipe(recoveryKek);
    const commit = () => inSaveLock(async () => {
      await this._assertSameKey(salt);
      const { [STORAGE_KEYS.RECOVERY_VERSION]: v } = await this.storage.get(STORAGE_KEYS.RECOVERY_VERSION);
      await this.storage.set({
        [STORAGE_KEYS.WRAPPED_BY_RECOVERY]: wrappedRecovery,
        [STORAGE_KEYS.RECOVERY_VERSION]: (Number(v) || 1) + 1,
      });
    });
    return { recoveryMnemonic, commit };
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
    await this._assertSameKey();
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

    let cancelled = false;
    const drop = () => { cancelled = true; secureWipe(newDek); };
    const run = async () => {
      if (cancelled) throw new ValidationError('This rekey was cancelled. Start it again.');
      this._assertUnlocked();
      await this._assertSameKey();
      // The service worker saves through its own Vault object. Take in its logins while this key still opens them.
      await this.refreshFromDisk();
      const old = { dek: this._dek, dekKey: this._dekKey, salt: this._salt, kdfParams: this._kdfParams };
      const oldEntries = this._entries.map((e) => ({ ...e }));
      // The cloud may still hold logins under the old key, so keep that key, sealed under
      // the new one, until CloudSync.rekeyCloud has replaced the cloud copy.
      const previous = [...await this._previousKeys(), { salt: bytesToBase64(old.salt), dek: bytesToBase64(old.dek) }];
      const newDekKey = await importAesKey(newDek, false);
      const sealedPrevious = await encryptJson(previous, newDekKey);
      const nextRecoveryVersion = (Number((await this.storage.get(STORAGE_KEYS.RECOVERY_VERSION))[STORAGE_KEYS.RECOVERY_VERSION]) || 1) + 1;
      if (!this._unlocked) { // auto-lock came while we waited. Nothing is changed yet.
        drop();
        throw new VaultLockedError();
      }
      this._dek = newDek;
      this._dekKey = newDekKey;
      this._salt = salt;
      this._kdfParams = kdfParams;
      this._payloadCache.clear(); // force re-encryption of every entry
      // Only the version goes up. The date stays, because the user changed nothing: mergePreviousKeyRecords
      // needs it to see which copy is newer.
      for (const e of this._entries) e.version += 1;
      try {
        // Keys and logins go in one write. With two, closing the app in between would leave
        // logins that the stored key cannot open.
        await this._persist({
          [STORAGE_KEYS.VAULT_SALT]: bytesToBase64(salt),
          [STORAGE_KEYS.KDF_PARAMS]: kdfParams,
          [STORAGE_KEYS.WRAPPED_BY_MASTER]: wrappedMaster,
          [STORAGE_KEYS.WRAPPED_BY_RECOVERY]: wrappedRecovery,
          [STORAGE_KEYS.RECOVERY_VERSION]: nextRecoveryVersion,
          [STORAGE_KEYS.REKEY_PREVIOUS_KEYS]: sealedPrevious,
          ...await this._sealedCheck(),
        }, old.salt);
      } catch (err) {
        // Nothing was written, so the stored vault still uses the old key.
        if (!this._unlocked) { // locked meanwhile: leave no key behind
          drop();
          secureWipe(old.dek);
          throw err;
        }
        // Go back to the old key.
        this._dek = old.dek;
        this._dekKey = old.dekKey;
        this._salt = old.salt;
        this._kdfParams = old.kdfParams;
        this._entries = oldEntries;
        this._payloadCache.clear();
        throw err;
      }
      secureWipe(old.dek);
      await this.storage.remove([STORAGE_KEYS.BIOMETRIC_CRED_ID, STORAGE_KEYS.BIOMETRIC_WRAPPED]);
    };
    // One run at a time, and never a second one after it worked. After a failure it can be tried again.
    /** @type {Promise<void>|null} */
    let running = null;
    const commit = () => (running ||= run().catch((err) => { running = null; throw err; }));
    const discard = () => { if (!running) drop(); };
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

  /**
   * Keys from rekeys the cloud has not caught up with yet, oldest first.
   * @returns {Promise<Array<{ salt: string, dek: string }>>}
   */
  async _previousKeys() {
    const sealed = (await this.storage.get(STORAGE_KEYS.REKEY_PREVIOUS_KEYS))[STORAGE_KEYS.REKEY_PREVIOUS_KEYS];
    return sealed ? decryptJson(sealed, this._dekKey) : [];
  }

  /** Salts this vault had before a rekey. A cloud vault with one of these is this vault, not another one. */
  async previousSalts() {
    this._assertUnlocked();
    return (await this._previousKeys()).map((k) => k.salt);
  }

  /**
   * Take in cloud records that are still sealed under a key from before a rekey.
   * Each rekey raised every local version by one. Without those raises, the normal rule says which
   * copy is newer: the version, and on a tie the date.
   * @param {Array} records
   */
  async mergePreviousKeyRecords(records) {
    this._assertUnlocked();
    const previous = await this._previousKeys();
    if (!previous.length) return;
    const keys = await Promise.all(previous.map((k) => importAesKey(base64ToBytes(k.dek), false)));
    const by = await this._deviceId();
    let changed = false;
    for (const rec of records || []) {
      if (!rec?.id || !rec.payload) continue;
      const local = this._entries.find((e) => e.id === rec.id);
      if (local ? !isRemoteNewer(rec, { ...local, version: local.version - previous.length }) : rec.isDeleted) continue;
      let entry = null;
      for (const key of keys) entry ||= await this._recordToEntry(rec, {}, key);
      if (!entry) continue;
      Object.assign(entry, { version: Math.max(rec.version, local?.version || 0) + 1, updatedAt: nowIso(), updatedBy: by });
      if (local) Object.assign(local, entry);
      else this._entries.push(entry);
      this._undecryptable.delete(rec.id);
      this._payloadCache.delete(rec.id);
      changed = true;
    }
    if (changed) await this._persist();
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

  /** @param {string} siteName @param {Array<string|null>} [exclude] entry ids that may have this name */
  _checkDuplicateName(siteName, exclude = []) {
    const trimmed = (siteName || '').trim().toLowerCase();
    if (!trimmed) return;
    const exists = this._entries.some(
      (e) => !e.isDeleted && !exclude.includes(e.id) && (e.siteName || '').trim().toLowerCase() === trimmed
    );
    if (exists) {
      throw new ValidationError('Name already exists');
    }
  }

  /** @param {string} domain @param {string} username @param {Array<string|null>} [exclude] */
  _checkDuplicateCredential(domain, username, exclude = []) {
    const normDomain = (domain || '').trim().toLowerCase();
    const normUser = (username || '').trim().toLowerCase();
    if (!normDomain || !normUser) return;
    const exists = this._entries.some(
      (e) => !e.isDeleted && !exclude.includes(e.id) && 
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
    assertNothingCut(data);
    const entry = createEntry(
      { ...data, displayOrder: data.displayOrder ?? this._entries.length, updatedBy: await this._deviceId() },
      generateUuid,
      nowIso,
    );
    validateEntry(entry);
    assertFitsInCloud(entry);
    await this.refreshFromDisk();
    this._checkDuplicateName(entry.siteName);
    this._checkDuplicateCredential(entry.domain, entry.username);
    this._entries.push(entry);
    await this._persistOrUndo(new Map([[entry.id, null]]));
    return deepClone(entry);
  }

  /**
   * Add many entries and save once (an import of 4,000 rows took 9 s one by one).
   * A row that is refused is reported and the rest still go in.
   * @param {object[]} list
   * @param {{ id: string, updates: object, replaces?: string[] }[]} [changes] changes to saved logins that belong to
   *   the same save. They run first, because a login that is replaced gives its name free.
   * @returns {Promise<{added: number, changed?: number, failed: {index: number, message: string}[]}>} index is -1 for a change
   */
  async addEntries(list, changes = []) {
    this._assertUnlocked();
    const failed = [];
    const by = await this._deviceId();
    await this.refreshFromDisk();
    const before = new Map();
    let added = 0;
    let changed = 0;
    for (const c of changes) {
      try {
        this._applyUpdate(c.id, c.updates, c.replaces || [], by, before);
        changed++;
      } catch (e) {
        failed.push({ index: -1, message: e?.message || 'unknown error' });
      }
    }
    for (let index = 0; index < list.length; index++) {
      try {
        if (this._entries.filter((e) => !e.isDeleted).length >= APP.MAX_ENTRIES) throw new ValidationError(`Maximum of ${APP.MAX_ENTRIES} entries reached`);
        assertNothingCut(list[index]);
        const entry = createEntry({ ...list[index], displayOrder: list[index].displayOrder ?? this._entries.length, updatedBy: by }, generateUuid, nowIso);
        validateEntry(entry);
        assertFitsInCloud(entry);
        this._checkDuplicateCredential(entry.domain, entry.username);
        // Browsers name every login after its site, so a second account there has the same name.
        const nameTaken = this._entries.some((e) => !e.isDeleted && e.siteName.trim().toLowerCase() === entry.siteName.trim().toLowerCase());
        if (nameTaken && entry.siteName && entry.username) entry.siteName = `${entry.siteName} (${entry.username})`.slice(0, 200);
        this._checkDuplicateName(entry.siteName);
        this._entries.push(entry);
        before.set(entry.id, null);
        added++;
      } catch (e) {
        failed.push({ index, message: e?.message || 'unknown error' });
      }
    }
    if (added || changed) await this._persistOrUndo(before);
    return changes.length ? { added, changed, failed } : { added, failed };
  }

  /**
   * @param {string} id
   * @param {object} updates
   * @param {{ replaces?: string[] }} [opts] replaces: logins merged into this one. They are deleted in the same save.
   */
  async updateEntry(id, updates, { replaces = [] } = {}) {
    this._assertUnlocked();
    const by = await this._deviceId();
    await this.refreshFromDisk();
    const before = new Map();
    const e = this._applyUpdate(id, updates, replaces, by, before);
    await this._persistOrUndo(before);
    return deepClone(e);
  }

  /**
   * @private Change one login in memory. Nothing changes when it throws. `before` gets what a failed save must restore.
   */
  _applyUpdate(id, updates, replaces, by, before) {
    const e = this._entries.find((x) => x.id === id && !x.isDeleted);
    if (!e) throw new ValidationError('Entry not found');
    assertNothingCut(updates);
    const merged = createEntry({ ...e, ...updates, id: e.id, createdAt: e.createdAt, passwordHistory: updates.passwordHistory ?? e.passwordHistory }, generateUuid, nowIso);
    if (e.password && merged.entryType === ENTRY_TYPES.PASSWORD && e.entryType === ENTRY_TYPES.PASSWORD && updates.password !== undefined && updates.password !== e.password) {
      merged.passwordHistory = [{ password: e.password, changedAt: nowIso() }, ...(e.passwordHistory || [])].slice(0, APP.MAX_PASSWORD_HISTORY);
    }
    merged.updatedAt = nowIso();
    merged.updatedBy = by;
    merged.version = e.version + 1;
    validateEntry(merged);
    assertFitsInCloud(merged);
    this._checkDuplicateName(merged.siteName, [id, ...replaces]);
    this._checkDuplicateCredential(merged.domain, merged.username, [id, ...replaces]);
    before.set(id, { ...e });
    Object.assign(e, merged);
    for (const other of this._entries) {
      if (!replaces.includes(other.id) || other.isDeleted) continue;
      before.set(other.id, { ...other });
      tombstone(other, by);
    }
    return e;
  }

  /** Soft-delete (tombstone retained for sync). */
  async deleteEntry(id) {
    this._assertUnlocked();
    const by = await this._deviceId();
    await this.refreshFromDisk();
    const e = this._entries.find((x) => x.id === id);
    if (!e) throw new ValidationError('Entry not found');
    const before = new Map([[id, { ...e }]]);
    tombstone(e, by);
    await this._persistOrUndo(before);
  }

  async deleteEntries(ids) {
    this._assertUnlocked();
    const set = new Set(ids);
    const by = await this._deviceId();
    await this.refreshFromDisk();
    const before = new Map();
    for (const e of this._entries) {
      if (set.has(e.id) && !e.isDeleted) {
        before.set(e.id, { ...e });
        tombstone(e, by);
      }
    }
    if (before.size) await this._persistOrUndo(before);
  }

  /**
   * Take back a delete. The logins get a newer version than the delete, which may be in the cloud already.
   * @param {object[]} entries what getEntry gave before the delete
   */
  async undoDelete(entries) {
    this._assertUnlocked();
    const by = await this._deviceId();
    await this.refreshFromDisk();
    const before = new Map();
    const back = entries.map((old) => ({ old, e: this._entries.find((x) => x.id === old.id && x.isDeleted) })).filter((x) => x.e);
    for (const { old } of back) {
      this._checkDuplicateName(old.siteName);
      this._checkDuplicateCredential(old.domain, old.username);
    }
    for (const { old, e } of back) {
      before.set(e.id, { ...e });
      Object.assign(e, deepClone(old), { isDeleted: false, version: e.version + 1, updatedAt: nowIso(), updatedBy: by });
    }
    if (before.size) await this._persistOrUndo(before);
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
    const prevEntries = this._entries;
    const prevCache = new Map();
    const removed = [];
    const kept = [];
    for (const e of this._entries) {
      const ts = Date.parse(e.updatedAt || '');
      if (e.isDeleted && Number.isFinite(ts) && ts < cutoff) {
        removed.push(e.id);
        prevCache.set(e.id, this._payloadCache.get(e.id));
        this._prunedIds.add(e.id);
        this._payloadCache.delete(e.id);
      } else {
        kept.push(e);
      }
    }
    if (!removed.length) return [];
    this._entries = kept;
    try {
      await this._persist();
    } catch (err) {
      this._entries = prevEntries;
      for (const id of removed) {
        this._prunedIds.delete(id);
        const old = prevCache.get(id);
        if (old !== undefined) this._payloadCache.set(id, old);
      }
      throw err;
    }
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
    await this.refreshFromDisk();
    return this._merge(remoteRecords, () => this._persist());
  }

  /**
   * Take in what another window or the service worker saved. Each of them has its own copy of the vault,
   * and a change made on an old copy would replace the newer login. Every change calls this first.
   * @returns {Promise<boolean>} was there anything new?
   */
  async refreshFromDisk() {
    this._assertUnlocked();
    const { applied } = await this._merge((await this._loadContainer()).records, async () => {});
    this._assertUnlocked(); // auto-lock may have come while we read
    return applied > 0;
  }

  /** @private */
  async _merge(remoteRecords, save) {
    const byId = new Map(this._entries.map((e) => [e.id, e]));
    const prevLocals = new Map();
    const prevCache = new Map();
    const prevUndecryptable = new Map();
    const addedIds = new Set();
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
      if (!prevCache.has(rec.id)) prevCache.set(rec.id, this._payloadCache.get(rec.id));
      if (this._undecryptable.has(rec.id)) prevUndecryptable.set(rec.id, this._undecryptable.get(rec.id));
      this._undecryptable.delete(rec.id);
      // Keep the remote ciphertext, or _persist would write our old payload under the new version.
      if (info.legacy) {
        // Sent by a device with an older version. One version higher, so this sync replaces the open copy.
        this._payloadCache.delete(rec.id);
        decoded.version += 1;
      } else this._payloadCache.set(rec.id, { version: rec.version, record: rec });
      if (local) {
        if (!prevLocals.has(rec.id) && !addedIds.has(rec.id)) prevLocals.set(rec.id, { ...local });
        Object.assign(local, decoded);
      } else {
        addedIds.add(rec.id);
        this._entries.push(decoded);
        byId.set(decoded.id, decoded);
      }
      applied++;
    }
    if (applied) {
      try {
        await save();
      } catch (err) {
        this._entries = this._entries.filter((e) => !addedIds.has(e.id));
        for (const e of this._entries) {
          if (prevLocals.has(e.id)) Object.assign(e, prevLocals.get(e.id));
        }
        for (const [id, old] of prevCache) {
          if (old === undefined) this._payloadCache.delete(id);
          else this._payloadCache.set(id, old);
        }
        for (const [id, oldRec] of prevUndecryptable) this._undecryptable.set(id, oldRec);
        throw err;
      }
    }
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
        // An older record is not fully sealed. Leave it out of the cache so the next save seals it.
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
  async _recordToEntry(rec, info = {}, key = this._dekKey) {
    try {
      const payload = rec.payload ? await decryptJson(rec.payload, key) : {};
      // id, website and folder are sealed inside the payload. A cloud writer can add clear
      // copies, so the sealed ones win. A swapped payload carries another id and is refused.
      if (payload.id !== undefined && payload.id !== rec.id) return null;
      // Saved by an older version: not sealed inside, or still open outside.
      if (payload.domain === undefined || payload.folder === undefined || rec.domain || rec.folder) info.legacy = true;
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
          folder: payload.folder ?? rec.folder,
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
   * @param {Record<string, any>} [extra] other keys to store in the same write
   * @param {Uint8Array|null} [oldSalt] a rekey gives the salt that must still be on the disk
   */
  _persist(extra = {}, oldSalt = null) {
    const prev = persistLines.get(this.storage) || Promise.resolve();
    // The line holds back saves of this window only. The lock holds back the other windows too.
    const run = prev.then(() => inSaveLock(() => this._writeRecords(extra, oldSalt || this._salt)));
    persistLines.set(this.storage, run.catch(() => {}));
    return run;
  }

  /**
   * @private Save, and take the change back when the write fails (disk full, for example). Otherwise
   * the list shows something that is not saved. Only the changed logins go back: another save may
   * have worked meanwhile.
   * @param {Map<string, object|null>} before each changed login as it was, null for a new one
   */
  async _persistOrUndo(before) {
    const written = new Map();
    for (const e of this._entries) if (before.has(e.id)) written.set(e.id, e.version);
    try {
      await this._persist();
    } catch (err) {
      this._entries = this._entries.filter((e) => !(before.get(e.id) === null && e.version === written.get(e.id)));
      for (const e of this._entries) {
        if (before.has(e.id) && e.version === written.get(e.id)) Object.assign(e, before.get(e.id));
      }
      for (const [id, ver] of written) {
        const cur = this._entries.find((e) => e.id === id);
        if (!cur || cur.version === ver) this._payloadCache.delete(id);
      }
      throw err;
    }
  }

  /** @private */
  async _writeRecords(extra, salt) {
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
    await this._assertSameKey(salt);
    const { [STORAGE_KEYS.VAULT_DATA]: onDisk = [] } = await this.storage.get(STORAGE_KEYS.VAULT_DATA);
    const at = new Map(records.map((r, i) => [r.id, i]));
    for (const d of onDisk) {
      if (!d?.id || this._prunedIds.has(d.id)) continue;
      if (!at.has(d.id)) { records.push(d); continue; }
      const ours = records[at.get(d.id)];
      if ((d.version || 0) > (ours.version || 0)) records[at.get(d.id)] = d;
    }
    await this.storage.set({ ...extra, [STORAGE_KEYS.VAULT_DATA]: records });
    this._prunedIds.clear();
  }

  /**
   * @private The salt changes only when the vault gets another key or is erased. Saving logins or keys
   * made with our key would then leave a vault that nothing can open.
   */
  async _assertSameKey(salt = this._salt) {
    if (!salt) return;
    const { [STORAGE_KEYS.VAULT_SALT]: stored } = await this.storage.get(STORAGE_KEYS.VAULT_SALT);
    if (stored !== bytesToBase64(salt)) throw new ValidationError('This vault was changed in another window. Lock OKey, unlock it and try again.');
  }

  _assertUnlocked() {
    if (!this.isUnlocked()) throw new VaultLockedError();
  }
}

// ---- helpers ----

/** A web lock holds back every window and the service worker, so none can write between our reading and our writing. */
function inSaveLock(work) {
  const locks = globalThis.navigator?.locks;
  return locks?.request ? locks.request('okey-vault-save', work) : work();
}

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
  const { id, domain, folder, siteName, nickname, tags, matchPatterns, isFavorite, createdAt, lastUsedAt,
    username, password, passwordHistory, totpSecret, totpDigits, totpPeriod, totpAlgorithm, notes, card, identity, attachments, customFields, schemaVersion } = entry;
  return { id, domain, folder, siteName, nickname, tags, matchPatterns, isFavorite, createdAt, lastUsedAt,
    username, password, passwordHistory, totpSecret, totpDigits, totpPeriod, totpAlgorithm, notes, card, identity, attachments, customFields, schemaVersion };
}

// The cloud rules refuse a sealed payload over 102,400 characters. Base64 makes the
// payload about 4/3 of the JSON size plus a small header, so stay under with room.
const MAX_JSON_BYTES = 74_000;

/** createEntry cuts long text without a word, so refuse it first. */
function assertNothingCut(data) {
  const problem = tooLong(data);
  if (problem) throw new ValidationError(problem);
}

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
  e.siteName = ''; e.nickname = ''; e.domain = ''; e.folder = ''; e.matchPatterns = [];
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
