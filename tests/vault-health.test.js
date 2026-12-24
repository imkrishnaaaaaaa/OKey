import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeVaultHealth } from '../src/core/vault-health.js';

const NOW = Date.parse('2026-12-21T00:00:00.000Z');
const daysAgo = (d) => new Date(NOW - d * 86400_000).toISOString();

test('empty vault scores 100 with zero issues', () => {
  const res = analyzeVaultHealth([], { now: NOW });
  assert.equal(res.score, 100);
  assert.equal(res.total, 0);
  assert.equal(res.issueCount, 0);
  assert.deepEqual(res.weak, []);
  assert.deepEqual(res.reused, []);
  assert.deepEqual(res.old, []);
  assert.deepEqual(res.missingTotp, []);
  assert.deepEqual(res.missingDomain, []);
});

test('flags weak, reused, old, missing 2FA, and missing domain entries accurately', () => {
  const strong = 'V!9kQ#2xLp@7mZ$4rT&8';
  const entries = [
    { id: '1', siteName: 'WeakSite', domain: 'weak.com', entryType: 'password', username: 'u', password: 'abc', totpSecret: '', updatedAt: daysAgo(10) },
    { id: '2', siteName: 'DupA', domain: 'a.com', entryType: 'password', username: 'u', password: strong, totpSecret: 'JBSWY3DPEHPK3PXP', updatedAt: daysAgo(200) },
    { id: '3', siteName: 'DupB', domain: '', entryType: 'password', username: 'u', password: strong, totpSecret: '', updatedAt: daysAgo(5) },
    { id: '4', siteName: 'CodeOnly', domain: 'auth.com', entryType: 'totp', username: '', password: '', totpSecret: 'JBSWY3DPEHPK3PXP', updatedAt: daysAgo(300) },
    { id: '5', siteName: 'Gone', domain: 'gone.com', entryType: 'password', password: '123', isDeleted: true, updatedAt: daysAgo(400) },
  ];

  const res = analyzeVaultHealth(entries, { now: NOW, maxAgeDays: 180 });
  assert.equal(res.total, 4, 'deleted entry is excluded');
  assert.deepEqual(res.weak.map((x) => x.id), ['1']);
  assert.equal(res.reused.length, 1);
  assert.deepEqual(res.reused[0].entries.map((x) => x.id).sort(), ['2', '3']);
  assert.deepEqual(res.old.map((x) => x.id), ['2'], 'totp-only entry is not flagged as old password');
  assert.deepEqual(res.missingTotp.map((x) => x.id).sort(), ['1', '3']);
  assert.deepEqual(res.missingDomain.map((x) => x.id), ['3']);
  assert.ok(res.score < 100 && res.score >= 0);
});

test('strong unique recent login with domain and 2FA scores 100', () => {
  const entries = [
    { id: '1', siteName: 'GitHub', domain: 'github.com', entryType: 'password', username: 'u', password: 'V!9kQ#2xLp@7mZ$4rT&8', totpSecret: 'JBSWY3DPEHPK3PXP', updatedAt: daysAgo(3) },
  ];
  const res = analyzeVaultHealth(entries, { now: NOW });
  assert.equal(res.score, 100);
  assert.equal(res.issueCount, 0);
});

// Many websites have no 2FA, and the code can be in another app, so OKey cannot call it a problem.
test('a login without 2FA is listed, but costs no points and is no issue', () => {
  const entries = ['V!9kQ#2xLp@7mZ$4rT&8', 'hV7#qkL2!pZ9wXe4'].map((password, i) => (
    { id: String(i), siteName: `Site ${i}`, domain: `site${i}.com`, entryType: 'password', username: 'u', password, totpSecret: '', updatedAt: daysAgo(3) }));
  const res = analyzeVaultHealth(entries, { now: NOW });
  assert.equal(res.score, 100);
  assert.equal(res.issueCount, 0);
  assert.equal(res.missingTotp.length, 2);
});
