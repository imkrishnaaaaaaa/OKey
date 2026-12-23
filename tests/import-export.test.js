import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportOkeyBackup, importOkeyBackup, importLastPass, importChrome } from '../src/core/import-export.js';

test('backup file never carries the PIN wrap', () => {
  const text = exportOkeyBackup({
    salt: 'U0FMVA==', kdfParams: { type: 'argon2id' }, wrappedMaster: 'PIN-WRAP', wrappedRecovery: 'V1JBUA==', records: [],
  });
  assert.equal('wrappedMaster' in JSON.parse(text), false);
  const back = importOkeyBackup(text);
  assert.equal(back.wrappedRecovery, 'V1JBUA==');
  assert.equal(back.salt, 'U0FMVA==');
});

// ---- CSV parsing (F11) ----

const LASTPASS_HEADER = 'url,username,password,totp,extra,name,grouping,fav';

test('a quoted note with line breaks stays one entry', () => {
  const csv = [
    LASTPASS_HEADER,
    'https://a.com,alice,pw1,,"line1',
    'line2, with comma",A site,Work,0',
    'https://b.com,bob,pw2,,,B site,,1',
  ].join('\n');
  const items = importLastPass(csv);
  assert.equal(items.length, 2);
  assert.equal(items[0].domain, 'a.com');
  assert.equal(items[0].password, 'pw1');
  assert.equal(items[0].notes, 'line1\nline2, with comma');
  assert.equal(items[0].siteName, 'A site');
  assert.ok(items[0].tags.includes('Work'));
  assert.equal(items[1].domain, 'b.com');
  assert.equal(items[1].isFavorite, true);
});

test('CRLF files, a leading BOM, blank lines and a missing final newline all parse', () => {
  const csv = '\uFEFFname,url,username,password\r\nOne,https://one.com,u1,p1\r\n\r\nTwo,https://two.com,u2,p2';
  const items = importChrome(csv);
  assert.deepEqual(items.map((i) => [i.siteName, i.domain, i.username, i.password]), [
    ['One', 'one.com', 'u1', 'p1'],
    ['Two', 'two.com', 'u2', 'p2'],
  ]);
});

test('escaped quotes and commas inside quotes are kept', () => {
  const csv = 'name,url,username,password\n"Say ""hi"", ok",https://x.com,u,"p,w"\n';
  const [item] = importChrome(csv);
  assert.equal(item.siteName, 'Say "hi", ok');
  assert.equal(item.password, 'p,w');
});

test('CSV export keeps passwords that start with a formula character', async () => {
  const { exportCsv, parseCsv } = await import('../src/core/import-export.js');
  const passwords = ['-abc+def', '@secret=1', '=1+1', '+5', 'a,"b"\nc'];
  const entries = passwords.map((p, i) => ({ siteName: `s${i}`, domain: 'x.com', username: 'u', password: p, totpSecret: p === '+5' ? '-JBSWY3DP' : '', entryType: 'password' }));
  const back = parseCsv(exportCsv(entries));
  assert.deepEqual(back.map((r) => r.password), passwords);
  assert.equal(back[3]['totp secret'], '-JBSWY3DP');
});

test('CSV export still defuses formulas in site, username and notes', async () => {
  const { exportCsv, parseCsv } = await import('../src/core/import-export.js');
  const [row] = parseCsv(exportCsv([{ siteName: '=cmd()', domain: 'x.com', username: '@bob', password: 'p', notes: '+1', entryType: 'password' }]));
  assert.equal(row['site name'], "'=cmd()");
  assert.equal(row.username, "'@bob");
  assert.equal(row.notes, "'+1");
});

test('a backup carries recoveryVersion and reads it back (missing means 1)', async () => {
  const { exportOkeyBackup, importOkeyBackup } = await import('../src/core/import-export.js');
  const file = exportOkeyBackup({ salt: 'U0FMVA==', kdfParams: null, wrappedRecovery: 'V1JBUA==', recoveryVersion: 3, records: [] });
  assert.equal(importOkeyBackup(file).recoveryVersion, 3);
  const old = JSON.parse(file); delete old.recoveryVersion;
  assert.equal(importOkeyBackup(JSON.stringify(old)).recoveryVersion, 1);
});

test('CSV import keeps spaces in a password and does not trim it', async () => {
  const { importChrome } = await import('../src/core/import-export.js');
  const [row] = importChrome('name,url,username,password\nSite,https://a.com,u," pass word "\n');
  assert.equal(row.password, ' pass word ');
});

test('a Bitwarden login with a broken otpauth link imports without the code, not with the link as the secret', async () => {
  const { importBitwarden } = await import('../src/core/import-export.js');
  const json = JSON.stringify({ items: [{ type: 1, name: 'S', login: { username: 'u', password: 'p', totp: 'otpauth://totp/a%ZZ?secret=ABC', uris: [{ uri: 'https://s.com' }] } }] });
  const [e] = importBitwarden(json);
  assert.equal(e.totpSecret, '');
});

// ---- OKey's own CSV, format detection, row counts (F110) ----

test('OKey can import its own CSV export, and the round trip keeps every field (including a password starting with -)', async () => {
  const { exportCsv, importOkeyCsv } = await import('../src/core/import-export.js');
  const entries = [
    { siteName: 'GitHub', domain: 'github.com', username: 'alice', password: '-abc+def', totpSecret: 'JBSWY3DPEHPK3PXP', notes: 'line1\nline2', tags: ['work', 'dev'], entryType: 'password' },
    { siteName: 'Bank', domain: 'bank.com', username: 'bob', password: 'a,"b"', totpSecret: '', notes: '', tags: [], entryType: 'password' },
  ];
  const back = importOkeyCsv(exportCsv(entries));
  assert.equal(back.length, 2);
  assert.equal(back[0].siteName, 'GitHub'); assert.equal(back[0].domain, 'github.com');
  assert.equal(back[0].password, '-abc+def'); assert.equal(back[0].totpSecret, 'JBSWY3DPEHPK3PXP');
  assert.equal(back[0].notes, 'line1\nline2'); assert.deepEqual(back[0].tags, ['work', 'dev']);
  assert.equal(back[1].password, 'a,"b"');
});

test('sniffFormat picks the importer from the file itself', async () => {
  const { sniffFormat } = await import('../src/core/import-export.js');
  assert.equal(sniffFormat('{"items":[]}'), 'bitwarden');
  assert.equal(sniffFormat('otpauth://totp/a?secret=ABC'), 'otp');
  assert.equal(sniffFormat('Site Name,Domain,Username,Password,TOTP Secret,Notes,Tags,Type\nx,x.com,u,p,,,,password'), 'okey');
  assert.equal(sniffFormat('url,username,password,totp,extra,name,grouping,fav\n'), 'lastpass');
  assert.equal(sniffFormat('SecretName,SecretURL,UserName,Password,Notes,Tags\n'), 'zoho');
  assert.equal(sniffFormat('name,url,username,password\n'), 'chrome');
});

test('rows the importer drops are counted', async () => {
  const { importChrome, countCsvRows } = await import('../src/core/import-export.js');
  const csv = 'name,url,username,password\nA,https://a.com,u,p\n,,u,p\nC,https://c.com,u,p\n';
  assert.equal(countCsvRows(csv), 3);
  assert.equal(importChrome(csv).length, 2);
});
