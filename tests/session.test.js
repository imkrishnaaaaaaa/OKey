import { test } from 'node:test';
import assert from 'node:assert/strict';

// A fake chrome.storage and chrome.alarms, just enough for lib/session.js.
const session = {};
const local = { okey_settings: { autoLockTimeout: 300 } };
globalThis.chrome = {
  storage: {
    session: {
      async get(keys) {
        if (keys === null) return { ...session };
        const list = [].concat(keys);
        return Object.fromEntries(list.filter((k) => k in session).map((k) => [k, session[k]]));
      },
      async set(items) { Object.assign(session, items); },
      async remove(keys) { for (const k of [].concat(keys)) delete session[k]; },
    },
    local: { async get(k) { return { [k]: local[k] }; } },
  },
  alarms: { async create() {}, async clear() {} },
};
const { touchSession, touchPageSession, cacheDek, getCachedDek, checkAndClearSessionIfExpired } = await import('../src/extension/lib/session.js');

const MIN = 60_000;
function reset(ext) {
  for (const k of Object.keys(session)) delete session[k];
  Object.assign(session, { okey_session_dek: 'dek', okey_session_expiry: ext });
}

test('touching the session extends the single timer', async () => {
  const now = Date.now();
  reset(now + 1 * MIN);
  assert.equal(await touchSession(), true);
  assert.ok(session.okey_session_expiry > now + 4 * MIN, 'timer extended');
});

test('page activity extends the same timer', async () => {
  const now = Date.now();
  reset(now + 1 * MIN);
  assert.equal(await touchPageSession(), true);
  assert.ok(session.okey_session_expiry > now + 4 * MIN, 'timer extended by page activity');
});

test('an expired timer is never extended', async () => {
  const now = Date.now();
  reset(now - 5_000);
  assert.equal(await touchSession(), false, 'expired timer: no extension');
  // Session is cleared when timer expires
  assert.equal(session.okey_session_dek, undefined);
});

test('with timer out, the session is cleared', async () => {
  const now = Date.now();
  reset(now - 1000);
  assert.equal(await touchSession(), false);
  assert.equal(session.okey_session_dek, undefined);
});

test('cacheDek uses autoLockTimeout and caps at max', async () => {
  const LIMIT_MS = 1800 * 1000;
  local.okey_settings = { autoLockTimeout: 3600 }; // 1 hour, over max

  const before = Date.now();
  await cacheDek(new Uint8Array(4), 300);
  assert.ok(session.okey_session_expiry - before <= LIMIT_MS + 1000, 'cacheDek capped at max');
  local.okey_settings = { autoLockTimeout: 300 };
});

test('getCachedDek returns null and clears when expired', async () => {
  const now = Date.now();
  reset(now - 1000);
  const dek = await getCachedDek();
  assert.equal(dek, null);
});

test('getCachedDek extends timer when valid', async () => {
  const now = Date.now();
  reset(now + 1 * MIN);
  const before = session.okey_session_expiry;
  await new Promise(r => setTimeout(r, 10));
  const dek = await getCachedDek();
  assert.ok(dek);
  assert.ok(session.okey_session_expiry > before);
});

test('checkAndClearSessionIfExpired clears when expired', async () => {
  const { checkAndClearSessionIfExpired } = await import('../src/extension/lib/session.js');
  const now = Date.now();
  reset(now - 1000);
  const cleared = await checkAndClearSessionIfExpired();
  assert.equal(cleared, true);
  assert.equal(session.okey_session_dek, undefined);
});

test('checkAndClearSessionIfExpired re-arms alarm when valid', async () => {
  const { checkAndClearSessionIfExpired } = await import('../src/extension/lib/session.js');
  const now = Date.now();
  reset(now + 5 * MIN);
  const cleared = await checkAndClearSessionIfExpired();
  assert.equal(cleared, false);
});
test('getCachedDek with touch:false never extends the timer (background sync must not keep the vault open)', async () => {
  const now = Date.now();
  reset(now + 1 * MIN);
  const before = session.okey_session_expiry;
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(await getCachedDek({ touch: false }));
  assert.equal(session.okey_session_expiry, before);
});
