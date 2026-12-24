/**
 * OKey — Core: cloud sync controller
 *
 * Orchestrates Vault ⇄ CloudStore for a signed-in user:
 *   • delta sync (push local changes, pull remote changes)
 *   • first-run restore from an existing cloud vault
 *   • one-time "Move to cloud" migration of a local-only vault
 *
 * The UI owns scheduling (unlock/focus/interval) and error display; this
 * module owns semantics.
 */

import { STORAGE_KEYS } from './constants.js';
import { SYNC_EPOCH, CloudError } from './cloud.js';
import { mergeRemoteSettings, stripDeviceOnly } from './settings.js';

/** What a record looks like in the cloud: enough to tell if it changed. */
const stamp = (r) => `${r.version}:${r.updatedAt}`;

// A new recovery key is made by hand, so the version never jumps by much between two syncs.
const MAX_RECOVERY_JUMP = 10;

const OTHER_VAULT = 'This account already holds a different vault. Reset this device and restore it with your 24 recovery words, or sign in with another account.';

/** Is this the shape of a recovery wrap like ours: base64 text of the same length? */
function looksLikeWrap(wrap, ours) {
  return typeof wrap === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(wrap) && (!ours || wrap.length === ours.length);
}

/** Remember the name of a per-account sync key (cursor, ledger) so a wipe or a new vault can remove it. */
export async function rememberSyncKey(store, key) {
  const list = (await store.get(STORAGE_KEYS.SYNC_STATE_KEYS))[STORAGE_KEYS.SYNC_STATE_KEYS] || [];
  if (!list.includes(key)) await store.set({ [STORAGE_KEYS.SYNC_STATE_KEYS]: [...list, key] });
}

export class CloudSync {
  /**
   * @param {object} opts
   * @param {import('./adapters.js').StorageAdapter} opts.store
   * @param {import('./cloud.js').CloudStore} opts.cloud
   * @param {() => Promise<string|null>} opts.getUid
   * @param {() => Promise<string|null>} opts.getLastSyncAt  per-user cursor getter/setter are
   *        provided by the caller so multiple accounts never share cursors.
   * @param {(iso:string) => Promise<void>} opts.setLastSyncAt
   * @param {(() => Promise<{id:string,name:string,platform:string}>)|null} [opts.getDeviceInfo]
   */
  constructor({ store, cloud, getUid, getLastSyncAt, setLastSyncAt, getDeviceInfo = null }) {
    this.store = store;
    this.cloud = cloud;
    this.getUid = getUid;
    this.getLastSyncAt = getLastSyncAt;
    this.setLastSyncAt = setLastSyncAt;
    this.getDeviceInfo = getDeviceInfo;
  }

  /**
   * Delta sync for an unlocked vault: pull, merge, then push what changed here.
   *  - Pull first, so a lower local version never overwrites a higher cloud one.
   *  - The cursor is a server time (syncedAt), so no device clock matters.
   *  - A ledger of "what the cloud holds" per entry decides what to push. It is
   *    filled from pulls and pushes, so remote changes are never sent back.
   * A failed pull or push throws before the cursor moves, so the next sync
   * redoes the same work.
   * @returns {Promise<{pushed:number,pulled:number,skipped:Array<object>}>}
   */
  async sync(vault) {
    const uid = await this.getUid();
    if (!uid) throw new Error('Not signed in');
    const marks = await this.store.get([STORAGE_KEYS.REKEY_CLOUD_PENDING, STORAGE_KEYS.REKEY_PREVIOUS_KEYS]);
    if (marks[STORAGE_KEYS.REKEY_CLOUD_PENDING] || marks[STORAGE_KEYS.REKEY_PREVIOUS_KEYS]) {
      const rekeyed = await this.rekeyCloud(vault);
      if (this.getDeviceInfo && typeof this.cloud.pushDevice === 'function') {
        try { await this.cloud.pushDevice(uid, await this.getDeviceInfo()); } catch { /* non-critical */ }
      }
      return { pushed: rekeyed.pushed, pulled: 0, skipped: rekeyed.skipped };
    }
    await this._syncMeta(uid);

    const { records: remote, cursor } = await this.cloud.pullEntriesDelta(uid, (await this.getLastSyncAt()) || SYNC_EPOCH);
    let pulled = 0;
    if (remote.length) ({ applied: pulled } = await vault.mergeRemoteRecords(remote));

    const ledger = await this._loadLedger(uid);
    for (const r of remote) ledger[r.id] = stamp(r);
    const modified = (await vault.exportRecords()).filter((r) => ledger[r.id] !== stamp(r));
    const skipped = [];
    const pushed = await this.cloud.pushEntries(uid, modified, { skipped });
    // A refused record is not in the cloud, so it stays out of the ledger and is tried again next time.
    for (const r of modified) if (!skipped.includes(r.id)) ledger[r.id] = stamp(r);

    await this._saveLedger(uid, ledger);
    await this.setLastSyncAt(cursor);
    // Older versions kept an offline queue here. Its copies are stale, so drop them.
    await this.store.remove(STORAGE_KEYS.LEGACY_OFFLINE_QUEUE);

    // Prune expired tombstones locally and best-effort hard-delete them from the cloud.
    // Keep an entry in the ledger if its cloud delete fails so the ledger matches Firestore.
    const pruned = typeof vault.pruneTombstones === 'function' ? await vault.pruneTombstones() : [];
    if (pruned.length) {
      let changed = false;
      for (const id of pruned) {
        let deleted = true;
        if (typeof this.cloud.deleteEntry === 'function') {
          try { await this.cloud.deleteEntry(uid, id); } catch { deleted = false; }
        }
        if (deleted && id in ledger) { delete ledger[id]; changed = true; }
      }
      if (changed) await this._saveLedger(uid, ledger);
    }
    if (this.getDeviceInfo && typeof this.cloud.pushDevice === 'function') {
      try { await this.cloud.pushDevice(uid, await this.getDeviceInfo()); } catch { /* non-critical */ }
    }
    return { pushed, pulled, skipped };
  }

  _ledgerKey(uid) { return `okey_pushed_${uid}`; }

  async _loadLedger(uid) {
    const k = this._ledgerKey(uid);
    return (await this.store.get(k))[k] || {};
  }

  async _saveLedger(uid, ledger) {
    await rememberSyncKey(this.store, this._ledgerKey(uid));
    await this.store.set({ [this._ledgerKey(uid)]: ledger });
  }

  /**
   * The user lost the 24 words: delete this account's cloud vault so a new one can be made.
   * Nothing can bring the old logins back after this.
   */
  async startFresh() {
    const uid = await this.getUid();
    if (!uid) throw new Error('Not signed in');
    await this.cloud.deleteVault(uid);
    if (typeof this.cloud.deleteDevices === 'function') await this.cloud.deleteDevices(uid);
  }

  /**
   * Replace the cloud vault meta and all entry ciphertexts after a local rekey.
   * Firestore rules refuse changing salt in place, so the old meta is deleted first.
   * Before that, logins that other devices saved under the old key are taken in, because
   * nothing can open them once the old key is gone. Safe to run again after a failure.
   */
  async rekeyCloud(vault) {
    const uid = await this.getUid();
    if (!uid) throw new Error('Not signed in');
    const local = await this._localMeta();
    const remote = await this.cloud.pullMeta(uid);
    const oldSalts = await vault.previousSalts();
    if (remote?.salt && remote.salt !== local.salt && oldSalts.length && !oldSalts.includes(remote.salt)) {
      throw new CloudError(OTHER_VAULT, 'VAULT_EXISTS');
    }
    const { records: remoteRecords } = await this.cloud.pullEntriesDelta(uid, (await this.getLastSyncAt()) || SYNC_EPOCH);
    await vault.mergeRemoteRecords(remoteRecords);
    await vault.mergePreviousKeyRecords(remoteRecords);
    const records = await vault.exportRecords();
    if (remote?.salt !== local.salt) {
      if (remote) await this.cloud.deleteMeta(uid);
      await this.cloud.pushMeta(uid, local, { mustNotExist: true });
    }
    // Clear sync state before uploading entries so a partial upload retries cleanly next sync.
    await this._saveLedger(uid, {});
    await this.setLastSyncAt(SYNC_EPOCH);
    const skipped = [];
    await this.cloud.pushEntries(uid, records, { skipped });
    const ledger = {};
    for (const r of records) if (!skipped.includes(r.id)) ledger[r.id] = stamp(r);
    await this._saveLedger(uid, ledger);
    await this.store.remove([STORAGE_KEYS.REKEY_CLOUD_PENDING, STORAGE_KEYS.REKEY_PREVIOUS_KEYS]);
    return { pushed: records.length - skipped.length, skipped };
  }

  /** List devices that have synced with this account, newest first. */
  async listDevices() {
    const uid = await this.getUid();
    if (!uid) throw new Error('Not signed in');
    return this.cloud.listDevices(uid);
  }

  /** Delete this account's cloud vault (entries, settings, meta), devices, and then its user document. */
  async deleteAccount() {
    const uid = await this.getUid();
    if (!uid) throw new Error('Not signed in');
    await this.cloud.deleteVault(uid);
    if (typeof this.cloud.deleteDevices === 'function') await this.cloud.deleteDevices(uid);
    await this.cloud.deleteUserDoc(uid);
  }

  /** True when the signed-in account already has a vault in the cloud. */
  async hasCloudVault() {
    const uid = await this.getUid();
    if (!uid) throw new Error('Not signed in');
    return !!(await this.cloud.pullMeta(uid))?.salt;
  }

  /**
   * New-device restore: open the cloud vault with the 24 recovery words and
   * seal it under a new local PIN. Writes nothing when the words are wrong.
   */
  async restoreFromCloud(vault, mnemonic, newPin) {
    const uid = await this.getUid();
    if (!uid) throw new Error('Not signed in');
    const meta = await this.cloud.pullMeta(uid);
    if (!meta?.salt) throw new Error('No cloud vault found for this account');
    const { records, cursor } = await this.cloud.pullEntriesDelta(uid, SYNC_EPOCH);
    await vault.restoreWithRecovery(mnemonic, newPin, meta, records);
    await this._saveLedger(uid, Object.fromEntries(records.map((r) => [r.id, stamp(r)])));
    await this.setLastSyncAt(cursor);
  }

  /**
   * One-time migration: push the local vault's key material + every record to
   * the signed-in account. Idempotent by entry id/version.
   */
  async moveToCloud(vault) {
    return (await this.sync(vault)).pushed;
  }

  /** Merge remote settings over local ones through the allowlist gate. */
  async pullSettings(settings, { apply }) {
    const uid = await this.getUid();
    if (!uid) return settings;
    const remote = await this.cloud.pullSettings(uid);
    if (!remote) return settings;
    const merged = mergeRemoteSettings(settings, remote);
    apply(merged);
    return merged;
  }

  async pushSettings(settings) {
    const uid = await this.getUid();
    if (!uid) return;
    await this.cloud.pushSettings(uid, stripDeviceOnly(settings));
  }

  /**
   * Keeps the cloud meta in step with this device. It reads the meta on every sync, because
   * another device can rekey while this app stays open, and uploads under the old key would
   * be unreadable for everyone.
   *  - Another salt means another vault (another DEK): throw VAULT_EXISTS.
   *    Writing there would make the cloud vault unreadable.
   *  - A newer recovery key in the cloud (higher recoveryVersion) wins: copy it
   *    here and never push over it. Otherwise a device that missed the change
   *    would bring back the old words.
   *  - No meta, a legacy wrappedMaster, or a newer recovery key here: upload ours.
   * Old meta with no recoveryVersion counts as 1.
   */
  async _syncMeta(uid, retried = false) {
    let local = await this._localMeta();
    const remote = await this.cloud.pullMeta(uid);
    if (remote?.salt && remote.salt !== local.salt) {
      throw new CloudError(OTHER_VAULT, 'VAULT_EXISTS');
    }
    const remoteVersion = Number(remote?.recoveryVersion ?? 1);
    if (remote?.wrappedRecovery && (!Number.isSafeInteger(remoteVersion) || remoteVersion < 1 || remoteVersion >= Number.MAX_SAFE_INTEGER)) {
      throw new CloudError('Cloud recovery key version is invalid.', 'REMOTE');
    }
    const validShape = looksLikeWrap(remote?.wrappedRecovery, local.wrappedRecovery);
    if (remote?.wrappedRecovery && remoteVersion > local.recoveryVersion && !validShape) {
      // A wrap that is the wrong shape would replace the one that opens this vault.
      // Keep ours and put it back in the cloud above that version using compare-and-set.
      await this.store.set({ [STORAGE_KEYS.RECOVERY_VERSION]: remoteVersion + 1 });
      local = await this._localMeta();
      try {
        await this.cloud.pushMeta(uid, local, remote.updateTime ? { updateTime: remote.updateTime } : undefined);
      } catch (e) {
        if (e?.code !== 'CONFLICT' || retried) throw e;
        return this._syncMeta(uid, true);
      }
    } else if (remote?.wrappedRecovery && remoteVersion > local.recoveryVersion + MAX_RECOVERY_JUMP) {
      throw new CloudError('Cloud recovery key changed more than 10 times since this device last synced. Restore from your newest 24 words.', 'CONFLICT');
    } else if (remote?.wrappedRecovery && remoteVersion > local.recoveryVersion) {
      await this.store.set({
        [STORAGE_KEYS.WRAPPED_BY_RECOVERY]: remote.wrappedRecovery,
        [STORAGE_KEYS.RECOVERY_VERSION]: remoteVersion,
      });
      local = await this._localMeta();
    } else if (!remote) {
      try {
        await this.cloud.pushMeta(uid, local, { mustNotExist: true });
      } catch (e) {
        // Another device created the meta after we looked. Read theirs and decide again.
        if (e?.code !== 'CONFLICT' || retried) throw e;
        return this._syncMeta(uid, true);
      }
    } else if (!remote.salt || remote.wrappedMaster || local.recoveryVersion > remoteVersion) {
      try {
        await this.cloud.pushMeta(uid, local, remote.updateTime ? { updateTime: remote.updateTime } : undefined);
      } catch (e) {
        if (e?.code !== 'CONFLICT' || retried) throw e;
        return this._syncMeta(uid, true);
      }
    }
  }

  /** The key material that may leave this device. Never the PIN wrap. */
  async _localMeta() {
    const c = await this.store.get([
      STORAGE_KEYS.VAULT_SALT, STORAGE_KEYS.KDF_PARAMS, STORAGE_KEYS.WRAPPED_BY_RECOVERY, STORAGE_KEYS.RECOVERY_VERSION,
    ]);
    return {
      salt: c[STORAGE_KEYS.VAULT_SALT],
      kdfParams: c[STORAGE_KEYS.KDF_PARAMS],
      wrappedRecovery: c[STORAGE_KEYS.WRAPPED_BY_RECOVERY] || '',
      recoveryVersion: Number(c[STORAGE_KEYS.RECOVERY_VERSION]) || 1,
      formatVersion: 2,
    };
  }
}
