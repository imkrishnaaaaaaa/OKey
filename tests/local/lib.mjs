/** Shared parts of the tests that run in a real browser. See README.md in this folder. */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { prepare } from './prepare.mjs';

export const DIR = process.env.OKEY_TEST_DIR || path.resolve(import.meta.dirname, '../../.test-build');
export const PIN = '4242';
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2', webmanifest: 'application/manifest+json' };

/** Serve a folder on this computer only. `pages` are extra { '/path': html }. */
export async function serve(root, port, pages = {}, headers = {}) {
  const server = createServer(async (req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
    if (pages[url]) { res.setHeader('content-type', TYPES[url.split('.').pop()] || 'text/html'); return res.end(pages[url]); }
    const file = path.join(root, path.normalize(url === '/' ? '/index.html' : url));
    try {
      const body = await readFile(file);
      res.setHeader('content-type', TYPES[file.split('.').pop()] || 'application/octet-stream');
      res.end(body);
    } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok); });
  return { pages, url: `http://localhost:${/** @type {any} */ (server.address()).port}`, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

export const build = () => prepare(DIR);
export const browser = () => chromium.launch({ channel: 'chromium' });

// Reading a cloud document that does not exist yet is normal for a new account.
const expected = (m) => /404/.test(m.text()) && m.location().url.startsWith('http://localhost:8080/');

/** A page that fails the test when OKey reports an error, or talks to anything but this computer. */
export async function openPage(context, url, { allow = [] } = {}) {
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.problems = [];
  page.on('pageerror', (e) => page.problems.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !expected(m)) page.problems.push(m.text()); });
  await context.route((u) => !['localhost', '127.0.0.1'].includes(u.hostname) && u.protocol.startsWith('http'), (route) => {
    if (!allow.some((a) => route.request().url().startsWith(a))) page.problems.push(`left this computer: ${route.request().url()}`);
    return route.abort();
  });
  await page.goto(url);
  return page;
}

export async function typePin(scope, pin = PIN) {
  const cells = scope.locator('.nb-pin-cell');
  let starts = 0;
  for (let i = 0; i < 4; i++) {
    if (i === 0 && ++starts > 8) throw new Error(`The PIN boxes do not take ${pin}`);
    await cells.nth(i).pressSequentially(pin[i]);
    // A digit can get lost while one PIN screen replaces another. The fourth one sends the PIN and empties the boxes.
    if (i < 3 && await cells.nth(i).inputValue({ timeout: 1000 }).catch(() => '') !== pin[i]) i = -1;
  }
}

/** Read the 24 words from the screen, and answer the three questions about them. */
export async function confirmWords(scope) {
  await scope.getByRole('button', { name: 'Show words' }).click();
  const words = await scope.locator('.ok-word').evaluateAll((els) => els.map((e) => e.lastChild.textContent.trim()));
  for (const box of await scope.locator('input[aria-label^="Word "]').all()) {
    await box.fill(words[Number((await box.getAttribute('aria-label')).slice(5)) - 1]);
  }
  return words;
}

/** From the "Create your PIN" screen to the vault list. */
export async function finishSetup(page) {
  await page.getByText('Create your PIN').waitFor();
  await typePin(page);
  await page.getByText('Confirm it').waitFor();
  await typePin(page);
  await page.getByText('Your recovery key').waitFor();
  const words = await confirmWords(page);
  await page.getByRole('button', { name: 'I saved it. Continue' }).click();
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByLabel('Search vault').waitFor();
  return words;
}

/** A box with a floating label, by the start of its label. */
export const field = (page, label) => page.locator('.nb-float', { has: page.locator(`label:text-matches("^${label}", "i")`) }).locator('input:visible').first();

export async function addLogin(page, { site, domain, user, pass }) {
  await page.getByLabel('Add login').first().click();
  await field(page, 'Site name').fill(site);
  await field(page, 'Domain').fill(domain);
  await field(page, 'Username').fill(user);
  await field(page, 'Password').fill(pass);
  await page.getByRole('button', { name: 'Add to vault' }).click();
  await page.getByRole('button', { name: `${site}, ` }).waitFor();
}

/* ---------- the fake Firebase ---------- */
export const newEmail = () => `test-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
const owner = { headers: { Authorization: 'Bearer owner' } };
const docs = 'http://localhost:8080/v1/projects/demo-okey/databases/(default)/documents';
export async function accounts() {
  const r = await fetch('http://localhost:9099/identitytoolkit.googleapis.com/v1/projects/demo-okey/accounts:query', { method: 'POST', body: '{}', headers: { ...owner.headers, 'content-type': 'application/json' } });
  return (await r.json()).userInfo || [];
}
export async function cloudDocs(uid, name) {
  const r = await fetch(`${docs}/users/${uid}/${name}`, owner);
  return (await r.json()).documents || [];
}
