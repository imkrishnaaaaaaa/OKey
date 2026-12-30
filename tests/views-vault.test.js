import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, MemoryStorage } from './helpers.js';

const dom = installFakeDom();
globalThis.requestAnimationFrame ??= (f) => f();
const { Vault } = await import('../src/core/vault.js');
const { DEFAULT_SETTINGS } = await import('../src/core/constants.js');
const { ctx, attachCore, setView, trySync, configureShell } = await import('../src/ui/app-core.js');
const { resetVaultViewState, refreshVaultList } = await import('../src/extension/ui/views-vault.js');

const flush = () => new Promise((r) => setTimeout(r, 20));
const cards = (root) => root.findAll((n) => n.className?.startsWith?.('ok-entry '));

test('a background sync keeps what the user typed in the search box', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  await vault.setup('4242');
  await vault.addEntry({ siteName: 'GitHub', domain: 'github.com', username: 'u', password: 'p' });
  await vault.addEntry({ siteName: 'GitLab', domain: 'gitlab.com', username: 'u', password: 'p' });

  setView('list');
  await flush();
  const app = dom.getElementById('app');
  const searchBox = () => app.find((n) => n.tag === 'input' && n.attrs.placeholder?.startsWith('Search'));
  const box = searchBox();
  box.value = 'gitlab';
  box.dispatch('input');
  await flush();
  assert.equal(cards(app).length, 1);

  // A sync brings in one more match while the user is typing.
  ctx.user = { uid: 'u1' };
  ctx.cloudSync = {
    async sync() { await vault.addEntry({ siteName: 'GitLab EU', domain: 'gitlab.eu', username: 'u', password: 'p' }); return { pushed: 0, pulled: 1 }; },
    async pullSettings(s) { return s; },
  };
  await trySync();
  await flush();

  assert.equal(searchBox(), box, 'the same search box is still on screen');
  assert.equal(box.value, 'gitlab');
  assert.equal(cards(app).length, 2, 'the new match is listed');
});

test('the list screen has an "Add login" button that opens the edit form', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  await vault.setup('4242');
  await vault.addEntry({ siteName: 'GitHub', domain: 'github.com', username: 'u', password: 'p' });

  setView('list');
  await flush();
  const app = dom.getElementById('app');
  const add = app.find((n) => n.tag === 'button' && n.attrs['aria-label'] === 'Add login');
  assert.ok(add, 'there is a way to add a second login');
  add.click();
  await flush();
  assert.ok(app.find((n) => n.tag === 'button' && n.textContent === 'Add to vault'), 'the edit form is open');
});

test('the footer is the last thing on every unlocked screen, with "Edit item" above it', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  await vault.setup('4242');
  const e = await vault.addEntry({ siteName: 'GitHub', domain: 'github.com', username: 'u', password: 'p' });

  for (const [view, arg] of [['list'], ['detail', e.id], ['edit', e.id], ['generator'], ['settings']]) {
    if (view === 'edit' || view === 'generator') continue; // these have no footer
    setView(view, arg);
    await flush();
    const kids = dom.getElementById('app').children;
    const last = kids[kids.length - 1];
    assert.equal(last.className, 'ok-footer', `${view}: footer is last`);
  }
  setView('detail', e.id);
  await flush();
  const kids = dom.getElementById('app').children;
  const editAt = kids.findIndex((k) => k.find((n) => n.tag === 'button' && n.textContent === 'Edit item'));
  assert.ok(editAt >= 0 && editAt < kids.length - 1, '"Edit item" is above the footer');
});

test('generator length can be typed and updates the output in real time', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  await vault.setup('4242');

  setView('generator');
  await flush();
  const app = dom.getElementById('app');
  const num = app.find((n) => n.tag === 'input' && n.attrs.type === 'number' && n.attrs['aria-label'] === 'Password length');
  const slider = app.find((n) => n.tag === 'input' && n.attrs.type === 'range');
  const out = app.find((n) => n.className?.includes?.('ok-gen-output'));
  assert.ok(num, 'the length has a number box');
  assert.ok(slider && out, 'the slider and output are there');

  num.value = '32';
  num.dispatch('input');
  await flush();
  assert.equal(slider.value, '32', 'the slider follows the typed value');
  assert.equal(out.textContent.length, 32, 'the password is 32 characters right away');

  slider.value = '12';
  slider.dispatch('input');
  await flush();
  assert.equal(num.value, '12', 'typing and dragging stay in sync');
  assert.equal(out.textContent.length, 12);

  num.value = '200';
  num.dispatch('change');
  await flush();
  assert.equal(num.value, '64', 'a too-large value is clamped');
  assert.equal(out.textContent.length, 64);
});

test('after lock the list repaint closure is dropped, so no logins stay in memory', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  await vault.setup('4242');
  await vault.addEntry({ siteName: 'GitHub', domain: 'github.com', username: 'u', password: 'p' });
  setView('list');
  await flush();
  const app = dom.getElementById('app');
  const count = () => cards(app).length;
  const before = count();
  resetVaultViewState();
  await vault.addEntry({ siteName: 'GitLab', domain: 'gitlab.com', username: 'u', password: 'p' });
  refreshVaultList();
  await flush();
  assert.equal(count(), before, 'refresh does nothing once the view state was reset');
});

test('Change PIN: a double click on Continue with a wrong PIN counts one try, and the first box has focus', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  await vault.setup('4242');
  setView('settings');
  await flush();
  const app = dom.getElementById('app');
  const open = app.find((n) => n.tag === 'button' && n.textContent === 'Change PIN');
  assert.ok(open, 'Settings has a Change PIN button');
  open.click();
  await flush();
  const cells = dom.body.findAll((n) => n.tag === 'input' && n.className === 'nb-pin-cell');
  cells.slice(0, 4).forEach((c, i) => { c.value = '0000'[i]; c.dispatch('input'); });
  const go = dom.body.find((n) => n.tag === 'button' && n.textContent === 'Continue');
  const origUnlock = Vault.prototype.unlock;
  let tries = 0;
  Vault.prototype.unlock = async function () { tries++; await new Promise((r) => setTimeout(r, 5)); throw new Error('Incorrect master PIN'); };
  try {
    go.click(); go.click();
    await new Promise((r) => setTimeout(r, 40));
  } finally { Vault.prototype.unlock = origUnlock; }
  assert.equal(tries, 1);
});

test('select mode keeps the search text and the same search box', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  resetVaultViewState();
  await vault.setup('4242');
  await vault.addEntry({ siteName: 'GitHub', domain: 'github.com', username: 'u', password: 'p' });
  await vault.addEntry({ siteName: 'GitLab', domain: 'gitlab.com', username: 'u', password: 'p' });
  setView('list');
  await flush();
  const app = dom.getElementById('app');
  const searchBox = () => app.find((n) => n.tag === 'input' && n.attrs.placeholder?.startsWith('Search'));
  const box = searchBox();
  box.value = 'git';
  box.dispatch('input');
  await flush();
  cards(app)[0].dispatch('contextmenu', { preventDefault() {} }); // long press: start selecting
  await flush();
  assert.equal(searchBox(), box, 'same search box');
  assert.equal(box.value, 'git', 'text is still there');
  const boxes = app.findAll((n) => n.tag === 'input' && n.className === 'nb-checkbox');
  assert.ok(boxes.length >= 1, 'rows now show checkboxes');
  cards(app)[1].click(); // tap a second row
  await flush();
  assert.equal(searchBox(), box);
  assert.equal(box.value, 'git');
  resetVaultViewState();
});

test('import says how many rows were skipped and why, and cannot be started twice', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  await vault.setup('4242');
  const realAdd = vault.addEntries.bind(vault);
  let adds = 0;
  vault.addEntries = async (list) => { adds++; await new Promise((r) => setTimeout(r, 2)); return realAdd(list); };
  setView('settings');
  await flush();
  const app = dom.getElementById('app');
  app.find((n) => n.tag === 'button' && n.textContent === 'From file…').click();
  await flush();
  const file = dom.body.find((n) => n.tag === 'input' && n.attrs.type === 'file');
  const csv = 'name,url,username,password\nok1,https://a.com,u,p\nok1 again,https://a.com,u,p\nok2,https://c.com,u,p\n';
  file.files = [{ text: async () => csv }];
  const go = dom.body.find((n) => n.tag === 'button' && n.children.some((c) => c.text === 'Import'));
  go.click(); go.click();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(adds, 1, 'the file was imported once');
  const textOf = (n) => (n.text ?? n.textContent ?? '') + (n.children || []).map(textOf).join('');
  const toasts = dom.body.findAll((n) => n.className?.startsWith?.('nb-toast ')).map(textOf);
  assert.ok(toasts.some((t) => /Imported 2 of 3/.test(t) && /1 skipped/.test(t) && /domain and username already exists/.test(t)), toasts.join(' | '));
});

test('a login row is a plain div: one real button opens the login, copy buttons are siblings, and the keyboard opens it', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  resetVaultViewState();
  await vault.setup('4242');
  await vault.addEntry({ siteName: 'GitHub', domain: 'github.com', username: 'u', password: 'p' });
  setView('list');
  await flush();
  const app = dom.getElementById('app');
  const [card] = cards(app);
  assert.equal(card.tag, 'div');
  assert.equal(card.attrs.role, undefined, 'no role="button" on a row that holds buttons');
  const open = card.find((n) => n.tag === 'button' && n.className === 'ok-entry-open');
  assert.ok(open, 'the title is a real button');
  assert.equal(open.findAll((n) => n !== open && ['button', 'input'].includes(n.tag)).length, 0, 'it holds no other control');
  assert.equal(app.findAll((n) => n.tag === 'button' && n.findAll((x) => x !== n && x.tag === 'button').length).length, 0, 'no button holds another button');
  const copyBtns = card.findAll((n) => n.tag === 'button' && /^Copy /.test(n.attrs['aria-label'] || ''));
  assert.equal(copyBtns.length, 2, 'copy buttons are next to it');
  card.dispatch('click', { detail: 0 }); // Enter on the button is a click with detail 0 that bubbles to the row (the fake DOM does not bubble)
  await flush();
  assert.equal(ctx.selectedId, vault.getEntries()[0].id, 'Enter opens the row');
});

test('right click selects the row and the press timer does not toggle it off again (F111)', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  resetVaultViewState();
  await vault.setup('4242');
  await vault.addEntry({ siteName: 'GitHub', domain: 'github.com', username: 'u', password: 'p' });
  setView('list');
  await flush();
  const app = dom.getElementById('app');
  const [card] = cards(app);
  card.dispatch('pointerdown');
  card.dispatch('contextmenu', { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 700));
  const [again] = cards(app);
  const box = again.find((n) => n.tag === 'input' && n.className === 'nb-checkbox');
  assert.ok(box && box.checked !== false, 'the row is still selected');
  const del = app.find((n) => n.tag === 'button' && /^Delete \(/.test(n.textContent));
  assert.equal(del.textContent, 'Delete (1)');
  resetVaultViewState();
});

test('the Settings toggles show their label once', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  await vault.setup('4242');
  setView('settings');
  await flush();
  const app = dom.getElementById('app');
  for (const label of ['Fill single match', 'Auto-submit after fill']) {
    assert.equal(app.findAll((x) => x.tag === 'span' && x.textContent === label).length, 1, `"${label}" appears once`);
  }
  // The PWA cannot fill pages, so it does not show these two.
  configureShell({ webApp: true });
  try {
    setView('settings'); await flush();
    for (const label of ['Fill single match', 'Auto-submit after fill']) {
      assert.equal(app.findAll((x) => x.tag === 'span' && x.textContent === label).length, 0, `"${label}" hidden in the PWA`);
    }
  } finally { configureShell({}); }
});

test('editing a login that no longer exists goes back to the list instead of an empty form', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  await vault.setup('4242');
  setView('edit', 'deleted-on-another-device');
  await flush();
  const app = dom.getElementById('app');
  assert.ok(app.find((n) => n.tag === 'input' && n.attrs.placeholder?.startsWith('Search')), 'the list is showing');
});

test('Generator: the last character type cannot be switched off, and a length of 0 keeps the current length', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  await vault.setup('4242');
  setView('generator');
  await flush();
  const app = dom.getElementById('app');
  const switches = app.findAll((n) => n.tag === 'input' && n.attrs.type === 'checkbox');
  assert.equal(switches.length, 4);
  for (const sw of switches) { sw.checked = false; sw.dispatch('change'); }
  assert.ok(switches.some((s) => s.checked), 'one stays on, so the screen matches the output');
  const num = app.find((n) => n.tag === 'input' && n.attrs['aria-label'] === 'Password length');
  // The fake DOM does not copy the value attribute into .value, a browser does.
  const range = app.find((n) => n.tag === 'input' && n.attrs.type === 'range');
  range.value = range.attrs.value; num.value = num.attrs.value;
  const before = num.value;
  num.value = '0'; num.dispatch('change');
  assert.equal(num.value, before, 'zero keeps the current length');
  num.value = ''; num.dispatch('change');
  assert.equal(num.value, before, 'empty keeps the current length');
});

// ---- F115: a click on the icon opens the site and copies the password; a click on the row opens the login ----

async function listWithLogins(extra = []) {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  resetVaultViewState();
  await vault.setup('4242');
  const entry = await vault.addEntry({ siteName: 'GitHub', domain: 'github.com', username: 'alice', password: 'GH-SECRET' });
  for (const x of extra) await vault.addEntry(x);
  setView('list');
  await flush();
  return { entry, app: dom.getElementById('app') };
}
const launchBtn = (root) => root.find((n) => n.tag === 'button' && (n.attrs?.class || n.className || '').includes('ok-entry-launch'));

function fakeClipboard(steps) {
  Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: {
    writeText: async (t) => { steps.push(['copy', t]); }, readText: async () => '' } });
}

test('icon click (PWA): copies the password first, then opens the site in a new tab, and does not open the login', async () => {
  const { setClipboardPolicy } = await import('../src/ui/kit.js');
  setClipboardPolicy({ seconds: () => 0.05 });
  const steps = [];
  globalThis.window = { open: (...a) => steps.push(['open', ...a]) };
  fakeClipboard(steps);
  try {
    const { app } = await listWithLogins();
    const btn = launchBtn(app);
    assert.ok(btn, 'the icon is its own button');
    assert.equal(btn.attrs['aria-label'], 'Open github.com and copy password');
    ctx.selectedId = null;
    btn.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(steps[0], ['copy', 'GH-SECRET']);
    assert.equal(steps[1][0], 'open');
    assert.equal(steps[1][1], 'https://github.com');
    assert.match(steps[1][3], /noopener/);
    assert.match(steps[1][3], /noreferrer/);
    assert.equal(ctx.selectedId, null, 'the login did not open');
  } finally { setClipboardPolicy({ seconds: () => 30 }); delete globalThis.window; }
});

test('icon click (extension popup): opens the site with chrome.tabs.create after the copy', async () => {
  const { setClipboardPolicy } = await import('../src/ui/kit.js');
  setClipboardPolicy({ seconds: () => 0.05 });
  const steps = [];
  const hadChrome = 'chrome' in globalThis; const oldChrome = globalThis.chrome;
  globalThis.chrome = { ...(oldChrome || {}), tabs: { create: (o) => steps.push(['tab', o]) } };
  globalThis.window = { open: () => steps.push(['window.open']) };
  fakeClipboard(steps);
  try {
    const { app } = await listWithLogins();
    launchBtn(app).click();
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(steps, [['copy', 'GH-SECRET'], ['tab', { url: 'https://github.com', active: true }]]);
  } finally {
    setClipboardPolicy({ seconds: () => 30 }); delete globalThis.window;
    if (hadChrome) globalThis.chrome = oldChrome; else delete globalThis.chrome;
  }
});

test('row click opens the login at once, with no timer and no new tab', async () => {
  const opened = [];
  globalThis.window = { open: (...a) => opened.push(a) };
  try {
    const { app, entry } = await listWithLogins();
    cards(app)[0].dispatch('click', { detail: 1 });
    assert.equal(ctx.selectedId, entry.id, 'opened without waiting');
    assert.equal(opened.length, 0);
  } finally { delete globalThis.window; }
});

test('a login with no usable website (no domain, an IP, a code-only item) has a plain icon, and a click opens the login', async () => {
  const { app } = await listWithLogins([
    { siteName: 'Router', domain: '192.168.1.1', username: 'admin', password: 'x' },
    { siteName: 'Notes', domain: '', username: 'me', password: 'y' },
    { siteName: 'Bank code', domain: 'bank.com', entryType: 'totp', totpSecret: 'JBSWY3DPEHPK3PXP' },
  ]);
  const all = cards(app);
  assert.equal(all.length, 4);
  const withButton = all.filter((c) => launchBtn(c));
  assert.equal(withButton.length, 1, 'only GitHub gets the open-site button');
});

test('import: OKey\'s own CSV is detected, dropped rows are counted, and an empty result is an error that keeps the dialog', async () => {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  await vault.setup('4242');
  setView('settings');
  await flush();
  const app = dom.getElementById('app');
  const textOf = (n) => (n.text ?? n.textContent ?? '') + (n.children || []).map(textOf).join('');
  const run = async (csv) => {
    setView('settings'); await flush();
    app.find((n) => n.tag === 'button' && n.textContent === 'From file…').click();
    await flush();
    const lastToast = () => dom.body.findAll((n) => n.className?.startsWith?.('nb-toast ')).pop();
    const before = lastToast();
    dom.body.find((n) => n.tag === 'input' && n.attrs.type === 'file').files = [{ text: async () => csv }];
    dom.body.find((n) => n.tag === 'button' && n.children.some((c) => c.text === 'Import')).click();
    // Wait for the message itself. A fixed wait is too short on a busy computer.
    for (const end = Date.now() + 5000; Date.now() < end && (!lastToast() || lastToast() === before);) await flush();
    return textOf(lastToast() || {});
  };
  const own = 'Site Name,Domain,Username,Password,TOTP Secret,Notes,Tags,Type\nGitHub,github.com,alice,-pw1,,,,password\n,,,,,,,password\nGitLab,gitlab.com,bob,pw2,,,,password\n';
  const msg = await run(own);
  assert.match(msg, /Imported 2 of 3/);
  assert.match(msg, /1 skipped/);
  assert.equal(vault.getEntries().length, 2);
  const none = await run('name,url,username,password\n,,u,p\n');
  assert.match(none, /No logins found/);
  assert.ok(dom.body.find((n) => n.tag === 'input' && n.attrs.type === 'file'), 'the dialog stays open');
});

// ---- the add form (F104) ----

async function openNewForm() {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  await vault.setup('4242');
  setView('edit');
  await flush();
  const app = dom.getElementById('app');
  const form = app.find((n) => n.tag === 'form');
  const byLabel = (l) => app.find((n) => n.className === 'nb-field nb-float' && n.children.some((c) => c.tag === 'label' && c.textContent === l))?.find((n) => n.tag === 'input');
  return { vault, app, form, byLabel };
}

test('add form: it is a real form, an empty submit marks and focuses Site name, and only Site name has a star', async () => {
  const { app, form, byLabel } = await openNewForm();
  assert.ok(form, 'the boxes are inside a <form>');
  assert.ok(byLabel('Site name *') && byLabel('Domain') && byLabel('Password'), 'all boxes use the same floating label style');
  for (const l of ['Site name *', 'Domain', 'Username / email', 'Password']) byLabel(l).value = ''; // the fake DOM has no default value
  form.dispatch('submit', { preventDefault() {} });
  await flush();
  const name = byLabel('Site name *');
  assert.equal(name.attrs['aria-invalid'], 'true');
  assert.equal(dom.activeElement, name, 'focus is in the box');
  assert.ok(app.find((n) => n.className === 'nb-field-error' && /site name or a domain/i.test(n.textContent)), 'one short line says what is needed');
});

test('add form: Enter (a submit) saves once, and submitting twice adds one login', async () => {
  const { vault, form, byLabel } = await openNewForm();
  const set = (l, v) => { const i = byLabel(l); i.value = v; i.dispatch('input'); };
  set('Site name *', 'Acme'); set('Domain', 'acme.com'); set('Username / email', 'me@acme.com'); set('Password', 'pw-123');
  form.dispatch('submit', { preventDefault() {} });
  form.dispatch('submit', { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(vault.getEntries().length, 1);
});

test('add form: auto-detects site name and domain from active tab and caps site name at 30 chars', async () => {
  const appEl = dom.getElementById('app');
  if (!appEl.parent) dom.body.append(appEl);
  globalThis.chrome = {
    runtime: {
      sendMessage: async (msg) => {
        if (msg?.type === 'GET_CURRENT_SITE') {
          return {
            success: true,
            url: 'https://www.somename.com/login/step1',
            title: 'A very long website name that exceeds thirty characters | Sign in',
            domain: 'somename.com',
          };
        }
        return null;
      },
    },
  };
  try {
    const { byLabel } = await openNewForm();
    await flush();
    const name = byLabel('Site name *');
    const domain = byLabel('Domain');
    assert.equal(name.attrs.maxlength, '30');
    assert.ok(name.value.length > 0 && name.value.length <= 30, `got "${name.value}" (${name.value.length})`);
    assert.equal(domain.value, 'somename.com');
  } finally {
    delete globalThis.chrome;
  }
});

test('add form: refuses a site name longer than 30 characters and normalizes www.site.com/*', async () => {
  const { vault, form, byLabel } = await openNewForm();
  for (const l of ['Site name *', 'Domain', 'Username / email', 'Password']) byLabel(l).value = '';
  const set = (l, v) => { const i = byLabel(l); i.value = v; i.dispatch('input'); };
  set('Site name *', 'x'.repeat(35)); set('Domain', 'www.somename.com/*'); set('Password', 'pw-123');
  form.dispatch('submit', { preventDefault() {} });
  await flush();
  assert.equal(vault.getEntries().length, 0);
  assert.equal(byLabel('Site name *').attrs['aria-invalid'], 'true');

  set('Site name *', 'SomeName');
  form.dispatch('submit', { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(vault.getEntries().length, 1);
  assert.equal(vault.getEntries()[0].domain, 'somename.com');
});
