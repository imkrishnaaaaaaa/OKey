import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sha1Hex, parseRangeResponse, checkPasswordsForBreaches } from '../src/core/breach-check.js';
import { MemoryStorage } from './helpers.js';

test('sha1Hex matches known SHA-1 hash for "password"', async () => {
  // Known HIBP example: SHA-1("password") = 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
  assert.equal(await sha1Hex('password'), '5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8');
});

test('parseRangeResponse reads suffix counts and ignores padded zero rows', () => {
  const body = '00000000000000000000000000000000000:0\r\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:3861493\r\n';
  assert.equal(parseRangeResponse(body, '1E4C9B93F3F0682250B6CF8331B7EE68FD8'), 3861493);
  assert.equal(parseRangeResponse(body, 'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF'), 0);
});

test('checkPasswordsForBreaches sends only a 5-char prefix and caches results locally', async () => {
  const requested = [];
  const fetchFn = async (url, init) => {
    requested.push({ url, headers: init?.headers || {} });
    return {
      ok: true,
      text: async () => '1E4C9B93F3F0682250B6CF8331B7EE68FD8:42\r\n',
    };
  };
  const store = new MemoryStorage();
  const entries = [
    { id: '1', siteName: 'Site A', domain: 'a.com', username: 'u', password: 'password' },
    { id: '2', siteName: 'Site B', domain: 'b.com', username: 'u', password: 'password' },
    { id: '3', siteName: 'Deleted', domain: 'd.com', username: 'u', password: 'password', isDeleted: true },
  ];

  const now = Date.parse('2026-12-21T00:00:00.000Z');
  const first = await checkPasswordsForBreaches(entries, { store, fetchFn, now });
  assert.equal(requested.length, 1, 'duplicate passwords share one prefix lookup');
  assert.equal(requested[0].url, 'https://api.pwnedpasswords.com/range/5BAA6');
  assert.equal(requested[0].headers['Add-Padding'], 'true');
  assert.deepEqual(first.breached.map((b) => [b.id, b.count]), [['1', 42], ['2', 42]]);

  // Second run within 7 days uses cache and makes zero network calls.
  const second = await checkPasswordsForBreaches(entries, { store, fetchFn, now: now + 3600_000 });
  assert.equal(requested.length, 1);
  assert.equal(second.breached.length, 2);
});

test('checkPasswordsForBreaches aborts cleanly on timeout', async () => {
  const fetchFn = (_url, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason));
  });
  await assert.rejects(
    checkPasswordsForBreaches(
      [{ id: '1', siteName: 'Site A', domain: 'a.com', password: 'password' }],
      { fetchFn, timeoutMs: 20 },
    ),
    (e) => e?.name === 'TimeoutError',
  );
});
