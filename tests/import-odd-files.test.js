/** Import, export and backup restore with odd, broken and half-valid files. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as IE from '../src/core/import-export.js';
import { Vault } from '../src/core/vault.js';
import { restoreFromBackup } from '../src/core/backup-restore.js';
import { MemoryStorage, newRecoveryWords } from './helpers.js';

const newVault = async () => { const v = new Vault(new MemoryStorage()); await v.setup('1234'); return v; };
const LINK = 'otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP&digits=8&period=60&issuer=GitHub';

// ---- the file type is judged by its header ----

test('a CSV with 2FA links inside is still read as that CSV, so its passwords are not lost', () => {
  const onePassword = `Title,Url,Username,Password,OTPAuth,Notes\nGitHub,https://github.com,me,pw1,${LINK},`;
  const keepass = `"Group","Title","Username","Password","URL","Notes","TOTP"\n"Root","GitHub","me","pw1","https://github.com","","${LINK}"`;
  for (const [text, kind, read] of [[onePassword, '1password', IE.importOnePasswordCsv], [keepass, 'keepass', IE.importKeePassCsv]]) {
    assert.equal(IE.sniffFormat(text), kind);
    const [e] = read(text);
    assert.deepEqual([e.password, e.totpSecret, e.totpDigits], ['pw1', 'JBSWY3DPEHPK3PXP', 8]);
  }
  assert.equal(IE.sniffFormat(`${LINK}\n${LINK}`), 'otp');
});

// ---- no file may crash an importer ----

test('junk files give an empty list or a plain message, never a crash', async () => {
  const junk = ['', ' ', '\n\n', 'hello', 'a,b,c\n1', '"unclosed\nx,y', '\u0000\u0001\u0002', 'null', '[]', '5', '"x"', '{', '{}', '{"items":null}', '{"items":{}}', '{"items":"x"}',
    '{"items":[null,1,"x",{}]}', '{"items":[{"type":1}]}', '{"items":[{"type":1,"name":7,"login":{"uris":"x","username":{},"password":[],"totp":5},"fields":{"a":1}}]}',
    '{"items":[{"type":1,"name":"a","login":{"uris":[null,{}]},"fields":[null,{"name":1}]}]}', '__proto__,constructor\n1,2', 'name,url,username,password\n,,,', `url,username,password\n${'x'.repeat(5000)},u,p`,
    'otpauth://totp/', 'otpauth://totp/%E0%A4%A?secret=A', 'otpauth://hotp/x?secret=ABC', 'name,url,username,password\nx,ht!tp://%%%,u,p'];
  const readers = [IE.importOkeyCsv, IE.importChrome, IE.importBitwarden, IE.importLastPass, IE.importZohoVault, IE.importOnePasswordCsv, IE.importKeePassCsv, IE.importOtpAuthUris];
  const v = await newVault();
  for (const read of readers) {
    for (const text of junk) {
      let items = [];
      try { items = read(text); } catch (e) {
        assert.ok(!(e instanceof TypeError) && !(e instanceof RangeError), `${read.name} crashed on ${JSON.stringify(text.slice(0, 60))}: ${e.message}`);
        assert.ok(!/unexpected|undefined|not a function|position \d/i.test(e.message), `${read.name}: "${e.message}" means nothing to a user`);
      }
      assert.ok(Array.isArray(items));
      const { added, failed } = await v.addEntries(items);
      assert.equal(added + failed.length, items.length);
    }
  }
});

test('one broken item in a Bitwarden file does not stop the good ones', () => {
  const items = IE.importBitwarden(JSON.stringify({ items: [null, { type: 1, name: 'Good', login: { username: 'u', password: 'p', uris: [{ uri: 'https://good.com' }] } }, 7] }));
  assert.deepEqual(items.map((i) => i.siteName), ['Good']);
});

// ---- nothing is dropped in silence ----

test('Bitwarden notes, cards and identities come in as OKey items of that type', async () => {
  const file = { items: [
    { type: 2, name: 'Wifi', notes: 'pass is 123' },
    { type: 3, name: 'Visa', card: { cardholderName: 'A B', number: '4111 1111 1111 1111', expMonth: '4', expYear: '2030', code: '123' } },
    { type: 4, name: 'Me', identity: { firstName: 'Ada', middleName: null, lastName: 'Lovelace', email: 'a@b.c', phone: '1', address1: 'Street 1', address2: 'Flat 2', city: 'Pune', postalCode: '411001', country: 'IN' } },
  ] };
  const v = await newVault();
  assert.deepEqual(await v.addEntries(IE.importBitwarden(JSON.stringify(file))), { added: 3, failed: [] });
  const by = Object.fromEntries(v.getEntries().map((e) => [e.entryType, e]));
  assert.equal(by.note.notes, 'pass is 123');
  assert.deepEqual([by.card.card.number, by.card.card.cvv, by.card.card.holder], ['4111 1111 1111 1111', '123', 'A B']);
  assert.deepEqual([by.identity.identity.fullName, by.identity.identity.address], ['Ada Lovelace', 'Street 1, Flat 2']);
});

test('a card, a note and an identity survive a Bitwarden export and import', async () => {
  const v = await newVault();
  await v.addEntries([
    { siteName: 'Visa', entryType: 'card', card: { holder: 'A B', number: '4111', expMonth: '04', expYear: '2030', cvv: '123', pin: '9876' } },
    { siteName: 'Wifi', entryType: 'note', notes: 'n' },
    { siteName: 'Me', entryType: 'identity', identity: { fullName: 'Ada Lovelace', email: 'a@b.c', city: 'Pune' } },
  ]);
  const w = await newVault();
  await w.addEntries(IE.importBitwarden(IE.exportBitwardenJson(v.getEntries())));
  const pick = (x) => x.getEntries().map((e) => [e.siteName, e.entryType, e.card && { ...e.card, pin: '' }, e.identity, e.notes]).sort();
  assert.deepEqual(pick(w), pick(v));
  assert.equal(w.getEntries().find((e) => e.entryType === 'card').customFields[0].value, '9876', 'Bitwarden has no card PIN, so it travels as a hidden field');
});

test('LastPass secure notes come in as notes', async () => {
  const [e] = IE.importLastPass('url,username,password,totp,extra,name,grouping,fav\nhttp://sn,,,,"line 1\nline 2",Router,Home,0');
  assert.deepEqual([e.entryType, e.siteName, e.domain, e.notes], ['note', 'Router', '', 'line 1\nline 2']);
});

test('two accounts on one site both come in, and the second gets its user name in the title', async () => {
  const v = await newVault();
  const { added, failed } = await v.addEntries(IE.importChrome('name,url,username,password\ngoogle.com,https://google.com,a@x.com,1\ngoogle.com,https://google.com,b@x.com,2\ngoogle.com,https://google.com,a@x.com,1'));
  assert.equal(added, 2);
  assert.equal(failed.length, 1, 'the exact copy is still refused');
  assert.deepEqual(v.getEntries().map((e) => e.siteName).sort(), ['google.com', 'google.com (b@x.com)']);
});

test('OKey CSV out and back in: names that start with a sign, and 8 digit codes, are the same', async () => {
  const v = await newVault();
  await v.addEntry({ siteName: '-Dash', domain: 'dash.com', username: '@bob', password: "'=x", notes: '+1 555', totpSecret: 'JBSWY3DPEHPK3PXP', totpDigits: 8, totpPeriod: 60 });
  const w = await newVault();
  await w.addEntries(IE.importOkeyCsv(IE.exportCsv(v.getEntries())));
  const pick = (e) => [e.siteName, e.username, e.password, e.notes, e.totpSecret, e.totpDigits, e.totpPeriod];
  assert.deepEqual(pick(w.getEntries()[0]), pick(v.getEntries()[0]));
});

test('the export says how many items lose something in each file type', () => {
  const list = [{ entryType: 'password', attachments: [{}] }, { entryType: 'card', card: {} }, { entryType: 'identity', identity: {} }, { entryType: 'note' }, { entryType: 'password' }];
  assert.deepEqual([IE.notExported(list, 'csv').items, IE.notExported(list, 'bitwarden').items], [3, 1]);
});

// ---- backup restore ----

async function backup() {
  const v = await newVault();
  const { recoveryMnemonic: words } = await newRecoveryWords(v);
  await v.addEntry({ siteName: 'One', domain: 'one.com', username: 'u', password: 'p' });
  const { STORAGE_KEYS: K } = await import('../src/core/constants.js');
  const s = await v.storage.get([K.VAULT_SALT, K.KDF_PARAMS, K.WRAPPED_BY_RECOVERY]);
  return { words, file: JSON.parse(IE.exportOkeyBackup({ salt: s[K.VAULT_SALT], kdfParams: s[K.KDF_PARAMS], wrappedRecovery: s[K.WRAPPED_BY_RECOVERY], records: await v.exportRecords() })) };
}

test('a damaged backup writes nothing and says so in plain words', async () => {
  const { words, file } = await backup();
  const cases = { 'cut salt': { salt: file.salt.slice(0, 5) }, 'salt not base64': { salt: '%%%' }, 'cut key': { wrappedRecovery: file.wrappedRecovery.slice(0, 20) }, 'key not base64': { wrappedRecovery: '***' }, 'records not a list': { records: {} }, 'record without payload': { records: [{ id: 'x' }] }, 'version text': { version: '2' } };
  for (const [name, change] of Object.entries(cases)) {
    const store = new MemoryStorage();
    await assert.rejects(() => restoreFromBackup(new Vault(store), JSON.stringify({ ...file, ...change }), words, '5678'), (e) => {
      assert.ok(!(e instanceof TypeError) && !/atob|base64|undefined|decode/i.test(e.message), `${name}: ${e.message}`);
      return true;
    });
    assert.equal(store.map.size, 0, `${name}: nothing may be written`);
  }
});

test('odd records in a good backup: the readable ones open and the others are kept, not lost', async () => {
  const { words, file } = await backup();
  const good = file.records[0];
  file.records = [{ ...good, version: 'abc', displayOrder: null }, { ...good, id: 'other-id-1' }, { ...good, id: 'other-id-2', payload: 'broken' }];
  const store = new MemoryStorage();
  const v = new Vault(store);
  await restoreFromBackup(v, JSON.stringify(file), words, '5678');
  assert.deepEqual(v.getEntries().map((e) => e.siteName), ['One']);
  assert.equal(v.takeUndecryptableNotice(), 2);
  await v.addEntry({ siteName: 'Two', domain: 'two.com', username: 'u', password: 'p' });
  assert.equal((await v.exportRecords()).length, 4);
});
