/**
 * OKey — Core: Cloud store (Firestore over REST)
 *
 * Platform-agnostic transport: plain fetch + an injected bearer-token provider,
 * so it runs identically in the extension, the PWA, and Node tests. The server
 * sees ciphertext payloads + non-sensitive metadata only (docs/architecture.md).
 *
 * Realtime note: v2.0 uses delta pulls (updatedAt > lastSyncAt) on unlock,
 * focus, and a short interval while unlocked. Snapshot listeners are a later
 * enhancement — semantics here don't change when they land.
 */

const FS_BASE = 'https://firestore.googleapis.com/v1/projects';
const DB_ID = '(default)';
// Firestore caps a commit at 500 writes and 10 MiB. Entry payloads can reach
// 100 KB each, so 50 per commit keeps the worst case near 5 MiB.
const COMMIT_BATCH = 50;
// Entries written by one commit share a syncedAt, so a pull page must be bigger
// than one commit or those entries could straddle two pages. Keep this above COMMIT_BATCH.
const PULL_PAGE = 500;
// Without a limit, one call that never answers would block every later sync.
const TIMEOUT_MS = 30_000;

export class CloudError extends Error {
  constructor(message, code = 'CLOUD_ERROR') {
    super(message);
    this.code = code;
  }
}

// ---------- Firestore JSON value codecs ----------

export function toFsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (Number.isInteger(v)) return { integerValue: String(v) };
  if (typeof v === 'number') return { doubleValue: v };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  return { stringValue: String(v) };
}

export function fromFsValue(fv) {
  if (!fv || typeof fv !== 'object') return null;
  if ('stringValue' in fv) return fv.stringValue;
  if ('integerValue' in fv) return Number(fv.integerValue);
  if ('doubleValue' in fv) return Number(fv.doubleValue);
  if ('booleanValue' in fv) return fv.booleanValue;
  if ('timestampValue' in fv) return fv.timestampValue;
  if ('nullValue' in fv) return null;
  return null;
}

export function toFsFields(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) out[k] = toFsValue(v);
  return out;
}

export function fromFsFields(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields || {})) out[k] = fromFsValue(v);
  return out;
}

// ---------- Store ----------

/**
 * @param {object} opts
 * @param {string} opts.projectId   Firebase project id
 * @param {() => Promise<string|null>} opts.getToken  bearer ID token provider
 * @param {number} [opts.timeoutMs]  how long one call may take
 * @param {string} [opts.emulatorHost]  tests only: the local Firestore emulator instead of Google
 */
export class CloudStore {
  constructor({ projectId, getToken, emulatorHost = '', timeoutMs = TIMEOUT_MS }) {
    this.docsRoot = `projects/${projectId}/databases/${DB_ID}/documents`;
    this.base = `${emulatorHost ? `http://${emulatorHost}:8080/v1/projects` : FS_BASE}/${projectId}/databases/${DB_ID}/documents`;
    this.pageSize = PULL_PAGE;
    this.listPageSize = 300;
    this.getToken = getToken;
    this.timeoutMs = timeoutMs;
  }

  async _request(path, init = {}) {
    const token = await this.getToken();
    if (!token) throw new CloudError('Not signed in', 'NOT_SIGNED_IN');
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(new DOMException('Request timed out', 'TimeoutError')), this.timeoutMs);
    let res;
    let text = '';
    try {
      res = await fetch(`${this.base}${path}`, {
        ...init,
        signal: ac.signal,
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
      });
      if (typeof res.text === 'function') text = await res.text();
      else if (!res.ok && typeof res.json === 'function') text = JSON.stringify(await res.json());
    } catch (e) {
      throw new CloudError(`Network error: ${e.message}`, 'NETWORK');
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 404 && init.allowMissing) return null;
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      let status = '';
      try { ({ message: msg = msg, status = '' } = (text ? JSON.parse(text) : null)?.error || {}); } catch {}
      // A "must not exist" write that found the doc. The caller reads it again.
      const conflict = res.status === 409 || status === 'FAILED_PRECONDITION' || status === 'ALREADY_EXISTS';
      throw new CloudError(msg, conflict ? 'CONFLICT' : res.status === 403 ? 'FORBIDDEN' : res.status === 400 ? 'REFUSED' : 'REMOTE');
    }
    if (!text) return null;
    try { return JSON.parse(text); } catch { throw new CloudError('Invalid response from server', 'REMOTE'); }
  }

  _userPath(uid) { return `/users/${uid}`; }

  // ---- meta ----

  async pullMeta(uid) {
    const doc = await this._request(`${this._userPath(uid)}/vault/meta`, { allowMissing: true });
    if (!doc?.fields) return null;
    const m = fromFsFields(doc.fields);
    try {
      m.kdfParams = typeof m.kdfParamsRaw === 'string' ? JSON.parse(m.kdfParamsRaw) : (m.kdfParams ?? null);
    } catch {
      throw new CloudError('The cloud copy of this vault has damaged settings. Restore from a backup file instead.', 'REMOTE');
    }
    delete m.kdfParamsRaw;
    if (doc.updateTime) m.updateTime = doc.updateTime;
    return m;
  }

  /**
   * Replaces the whole meta doc (PATCH without a field mask). There is no
   * wrappedMaster here on purpose: the PIN has 10,000 options, so a copy of its
   * wrap in the cloud could be brute-forced offline. Only the 24-word recovery
   * wrap leaves the device.
   * @param {{salt,kdfParams,wrappedRecovery,recoveryVersion,formatVersion}} meta
   * @param {{mustNotExist?:boolean, updateTime?:string|null}} [opts]
   */
  async pushMeta(uid, meta, opts = {}) {
    const { mustNotExist = false, updateTime = null } = opts;
    const fields = toFsFields({
      salt: meta.salt,
      kdfParamsRaw: JSON.stringify(meta.kdfParams || {}),
      wrappedRecovery: meta.wrappedRecovery || '',
      recoveryVersion: meta.recoveryVersion || 1,
      formatVersion: meta.formatVersion || 2,
      updatedAt: new Date().toISOString(),
    });
    // mustNotExist: the first device on an account creates the meta. Two new devices at once
    // must not both win, or the second one's salt would replace the first one's.
    // updateTime: compare-and-set so two devices making a new recovery key do not overwrite each other.
    const guard = mustNotExist
      ? '?currentDocument.exists=false'
      : updateTime
        ? `?currentDocument.updateTime=${encodeURIComponent(updateTime)}`
        : '';
    await this._request(
      `${this._userPath(uid)}/vault/meta${guard}`,
      { method: 'PATCH', body: JSON.stringify({ fields }) },
    );
  }

  // ---- settings ----

  async pullSettings(uid) {
    const doc = await this._request(`${this._userPath(uid)}/vault/settings`, { allowMissing: true });
    if (!doc?.fields) return null;
    const out = {};
    for (const [k, v] of Object.entries(fromFsFields(doc.fields))) {
      if (!k.endsWith('Raw')) { out[k] = v; continue; }
      // Object settings travel as JSON text. Bad JSON is dropped, and
      // sanitizeSettings still checks whatever parses.
      try { out[k.slice(0, -3)] = JSON.parse(v); } catch { /* ignore */ }
    }
    return out;
  }

  async pushSettings(uid, settings) {
    const flat = {};
    for (const [k, v] of Object.entries(settings)) {
      if (v && typeof v === 'object') flat[`${k}Raw`] = JSON.stringify(v);
      else flat[k] = v;
    }
    const fields = toFsFields({ ...flat, updatedAt: new Date().toISOString() });
    await this._request(
      `${this._userPath(uid)}/vault/settings`,
      { method: 'PATCH', body: JSON.stringify({ fields }) },
    );
  }

  // ---- entries ----

  /**
   * Pull every entry whose server time (syncedAt) is at or after `cursor`, in
   * pages. Returns the records plus the next cursor: the last syncedAt seen, or
   * the same cursor when nothing is new. The query uses >= so entries that share
   * the cursor's exact time are never skipped. Each entry is returned once.
   * @param {string} cursor a syncedAt timestamp (SYNC_EPOCH for a full pull)
   * @returns {Promise<{records: Array, cursor: string}>}
   */
  async pullEntriesDelta(uid, cursor) {
    const byId = new Map(); // pages overlap on the cursor's own time, so keep one copy per entry
    let from = cursor;
    for (;;) {
      const body = {
        structuredQuery: {
          from: [{ collectionId: 'entries' }],
          where: {
            fieldFilter: { field: { fieldPath: 'syncedAt' }, op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: from } },
          },
          orderBy: [{ field: { fieldPath: 'syncedAt' } }],
          limit: this.pageSize, // a plain number: the API refuses { value: n }
        },
      };
      const res = await this._request(`${this._userPath(uid)}:runQuery`, { method: 'POST', body: JSON.stringify(body) });
      const page = (Array.isArray(res) ? res : []).filter((r) => r.document).map((r) => this._docToRecord(r.document));
      for (const r of page) byId.set(r.id, r);
      const last = page.at(-1)?.syncedAt;
      if (!last || page.length < this.pageSize) return { records: [...byId.values()], cursor: last || from };
      if (last === from) throw new CloudError('Cloud pull stalled on one timestamp', 'REMOTE');
      from = last;
    }
  }

  /**
   * Push at-rest records (shape from Vault.exportRecords()) with batched
   * commits. Each write replaces its whole doc, same as PATCH without a mask.
   * Earlier commits stay when a later one fails, and re-sending is safe because
   * every write is a full replace of the same doc.
   * @param {string} uid
   * @param {Array} records
   * @param {{skipped?: string[]}} [out] ids the server refused are added here, so one bad record
   *   does not stop every later one. If all of them are refused, this throws.
   * @returns {Promise<number>} how many records were sent
   */
  async pushEntries(uid, records, out = {}) {
    const skipped = out.skipped || [];
    let lastErr = null;
    const commit = async (batch) => {
      const writes = batch.map((rec) => ({
        update: {
          name: `${this.docsRoot}${this._userPath(uid)}/entries/${encodeURIComponent(rec.id)}`,
          fields: toFsFields({
            id: rec.id,
            domain: rec.domain || '',
            folder: rec.folder || '',
            entryType: rec.entryType || 'password',
            version: rec.version || 1,
            isDeleted: !!rec.isDeleted,
            updatedAt: rec.updatedAt || new Date().toISOString(),
            updatedBy: rec.updatedBy || '',
            displayOrder: rec.displayOrder || 0,
            isPinned: !!rec.isPinned,
            payload: rec.payload || '',
          }),
        },
        // Server clock, so pulls never depend on any device's clock.
        updateTransforms: [{ fieldPath: 'syncedAt', setToServerValue: 'REQUEST_TIME' }],
      }));
      await this._request(':commit', { method: 'POST', body: JSON.stringify({ writes }) });
    };
    for (let i = 0; i < records.length; i += COMMIT_BATCH) {
      const batch = records.slice(i, i + COMMIT_BATCH);
      try {
        await commit(batch);
      } catch (e) {
        // Only a refusal of the data itself can be narrowed down. Asking a busy or broken server 50 more
        // times makes it worse, so everything else stops the sync.
        if (!['FORBIDDEN', 'REFUSED'].includes(e?.code)) throw e;
        lastErr = e;
        for (const rec of batch) {
          try { await commit([rec]); } catch (e2) {
            if (!['FORBIDDEN', 'REFUSED'].includes(e2?.code)) throw e2;
            skipped.push(rec.id);
          }
        }
      }
    }
    if (records.length && skipped.length === records.length) throw lastErr;
    return records.length - skipped.length;
  }

  /**
   * Delete this account's whole vault: every entry, then the settings, then the meta last.
   * The meta is what makes the account a vault ("Welcome back"), so if anything fails on the way
   * the account still has one and the user can try again. Used only when the 24 words are lost.
   */
  async deleteVault(uid) {
    const names = [];
    let token = '';
    do {
      const q = `pageSize=${this.listPageSize}&mask.fieldPaths=id${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`;
      const res = await this._request(`${this._userPath(uid)}/entries?${q}`);
      for (const d of res?.documents || []) names.push(d.name);
      token = res?.nextPageToken || '';
    } while (token);
    for (let i = 0; i < names.length; i += COMMIT_BATCH) {
      const writes = names.slice(i, i + COMMIT_BATCH).map((name) => ({ delete: name }));
      await this._request(':commit', { method: 'POST', body: JSON.stringify({ writes }) });
    }
    await this._request(`${this._userPath(uid)}/vault/settings`, { method: 'DELETE' });
    await this._request(`${this._userPath(uid)}/vault/meta`, { method: 'DELETE' });
  }

  /** Delete only the vault meta doc (used before writing a new salt during rekey). */
  async deleteMeta(uid) {
    await this._request(`${this._userPath(uid)}/vault/meta`, { method: 'DELETE' });
  }

  /** Delete the user profile document during in-app account deletion. */
  async deleteUserDoc(uid) {
    await this._request(this._userPath(uid), { method: 'DELETE' });
  }

  /** Save one device's name, platform, and last-seen time (read-only list). */
  async pushDevice(uid, device) {
    const id = String(device.id || '').slice(0, 100);
    if (!id) return;
    const fields = toFsFields({
      id,
      name: String(device.name || 'OKey device').slice(0, 120),
      platform: String(device.platform || 'Unknown').slice(0, 40),
      lastSeenAt: device.lastSeenAt || new Date().toISOString(),
    });
    await this._request(`${this._userPath(uid)}/devices/${encodeURIComponent(id)}`, {
      method: 'PATCH', body: JSON.stringify({ fields }),
    });
  }

  async _listAllDeviceDocs(uid) {
    const docs = [];
    let pageToken = '';
    do {
      const q = `pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
      const res = await this._request(`${this._userPath(uid)}/devices?${q}`);
      docs.push(...(res?.documents || []));
      pageToken = res?.nextPageToken || '';
    } while (pageToken);
    return docs;
  }

  /** List devices that have synced with this account, newest first. */
  async listDevices(uid) {
    const docs = await this._listAllDeviceDocs(uid);
    const list = docs.map((d) => fromFsFields(d.fields));
    return list.sort((a, b) => String(b.lastSeenAt || '').localeCompare(String(a.lastSeenAt || '')));
  }

  /** Remove all device records during account deletion. */
  async deleteDevices(uid) {
    const names = (await this._listAllDeviceDocs(uid)).map((d) => d.name).filter(Boolean);
    for (let i = 0; i < names.length; i += COMMIT_BATCH) {
      const writes = names.slice(i, i + COMMIT_BATCH).map((name) => ({ delete: name }));
      await this._request(':commit', { method: 'POST', body: JSON.stringify({ writes }) });
    }
  }

  /** Hard-remove a tombstoned entry from the cloud (optional GC step). */
  async deleteEntry(uid, id) {
    await this._request(`${this._userPath(uid)}/entries/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  _docToRecord(doc) {
    const f = fromFsFields(doc.fields);
    return {
      id: f.id ?? doc.name.split('/').pop(),
      domain: f.domain || '',
      folder: f.folder || '',
      entryType: f.entryType || 'password',
      version: f.version || 1,
      isDeleted: !!f.isDeleted,
      updatedAt: f.updatedAt || '',
      updatedBy: f.updatedBy || '',
      displayOrder: f.displayOrder || 0,
      isPinned: !!f.isPinned,
      payload: f.payload || '',
      syncedAt: f.syncedAt || '',
    };
  }
}

/** EPOCH used for first pulls. */
export const SYNC_EPOCH = '1970-01-01T00:00:00.000Z';
