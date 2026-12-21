import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sniffFormat,
  importOnePasswordCsv,
  importKeePassCsv,
  findDuplicateEntries,
  mergeDuplicateEntries,
} from '../src/core/import-export.js';

test('sniffFormat and importers support 1Password and KeePass CSV', () => {
  const oneP = 'Title,Url,Username,Password,OTPAuth,Notes\nGitHub,https://github.com/login,me@x.com,pw1,JBSWY3DPEHPK3PXP,work';
  assert.equal(sniffFormat(oneP), '1password');
  const items1 = importOnePasswordCsv(oneP);
  assert.equal(items1.length, 1);
  assert.equal(items1[0].domain, 'github.com');
  assert.equal(items1[0].totpSecret, 'JBSWY3DPEHPK3PXP');

  const kp = 'Group,Title,Username,Password,URL,Notes,TOTP\nFinance,Bank,alice,pw2,https://bank.example.com,note,';
  assert.equal(sniffFormat(kp), 'keepass');
  const items2 = importKeePassCsv(kp);
  assert.equal(items2.length, 1);
  assert.equal(items2[0].domain, 'bank.example.com');
  assert.ok(items2[0].tags.includes('Finance'));
});

test('findDuplicateEntries groups same domain+username and merge keeps unique data', () => {
  const entries = [
    { id: '1', entryType: 'password', domain: 'github.com', username: 'Alice@Example.com', password: 'new', totpSecret: '', tags: ['work'], notes: 'New note', customFields: [], passwordHistory: [], updatedAt: '2026-12-21T02:00:00Z' },
    { id: '2', entryType: 'password', domain: 'https://github.com', username: 'alice@example.com', password: 'old', totpSecret: 'SECRET', tags: ['oldtag'], notes: 'Old note', customFields: [{ label: 'PIN', value: '99', hidden: true }], passwordHistory: [], updatedAt: '2026-12-20T02:00:00Z' },
    { id: '3', entryType: 'password', domain: 'other.com', username: 'alice@example.com', password: 'p', tags: [], notes: '', updatedAt: '2026-12-20T02:00:00Z' },
  ];
  const groups = findDuplicateEntries(entries);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].primary.id, '1');
  assert.equal(groups[0].duplicates[0].id, '2');

  const merged = mergeDuplicateEntries(groups[0].primary, groups[0].duplicates[0]);
  assert.equal(merged.password, 'new');
  assert.equal(merged.totpSecret, 'SECRET');
  assert.deepEqual(merged.tags.sort(), ['oldtag', 'work']);
  assert.equal(merged.customFields.length, 1);
  assert.equal(merged.passwordHistory[0].password, 'old');
});
