/**
 * Photograph the main screens. For looking at a design change, and for the store pictures.
 * Usage: node tests/local/screens.mjs <folder> [popup|phone|wide|store]
 * With `store` as the size it also makes the pictures for the stores, see storePictures().
 */
import path from 'node:path';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { DIR, browser, build, field, finishSetup, openPage, serve, typePin } from './lib.mjs';

const SIZES = {
  popup: { viewport: { width: 420, height: 600 }, deviceScaleFactor: 2 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true },
  wide: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
  // Google Play refuses a picture that is more than twice as high as wide.
  play: { viewport: { width: 390, height: 760 }, deviceScaleFactor: 2.8, hasTouch: true },
};
// Made up names: store pictures must not show other companies' brands.
const LOGINS = [
  ['Harbor Bank', 'harborbank.example', 'maya@example.com', 'T7!kvQ2zLm9@wXe4', 'JBSWY3DPEHPK3PXP'],
  ['Mailbox', 'mailbox.example', 'maya@example.com', 'uV5^hhGe2_kkPz77', 'KRSXG5CTMVRXEZLU'],
  ['City Library', 'library.example', 'maya.r', 'Rw8#nnTq0-ybLs31', ''],
  ['Photo Studio', 'studio.example', 'maya@example.com', 'p4Rk&vio-Let.88t', ''],
  ['Tunes', 'tunes.example', 'maya-music', 'cM3~jjAx9*ddQw10', ''],
];

const out = path.resolve(process.argv[2] || 'screens');
mkdirSync(out, { recursive: true });
if (!process.env.OKEY_TEST_BUILT) build();
const site = await serve(path.join(DIR, 'dist/pwa'), 0);
const chrome = await browser();

async function run(size) {
  const context = await chrome.newContext(SIZES[size]);
  await context.clock.install({ time: new Date(2026, 5, 9, 9, 41) }); // the lock screen greets by the time of day
  // The install bar and the test browser's own state are not part of the design.
  const page = await openPage(context, site.url);
  const shot = async (name) => { await page.waitForTimeout(900); await page.screenshot({ path: path.join(out, `${size}-${name}.png`) }); };
  await shot('01-welcome');
  await page.getByRole('button', { name: 'Use OKey offline for now' }).click();
  await page.getByText('Create your PIN').waitFor();
  await page.locator('.nb-pin-cell').first().pressSequentially('4');
  await shot('02-pin');
  await page.locator('.nb-pin-cell').first().focus();
  await finishSetup(page);
  await shot('03-empty');
  for (const [name, domain, user, pass, totp] of LOGINS) {
    await page.getByLabel('Add login').first().click();
    await field(page, 'Site name').fill(name);
    await field(page, 'Domain').fill(domain);
    await field(page, 'Username').fill(user);
    await field(page, 'Password').fill(pass);
    if (totp) await field(page, 'TOTP').fill(totp);
    await page.getByRole('button', { name: 'Add to vault' }).click();
    await page.getByRole('button', { name: `${name}, ` }).waitFor();
  }
  await page.waitForTimeout(2600); // the last toast
  // A code turns red in its last seconds, so wait for a new one.
  const freshCode = () => page.waitForFunction(() => Date.now() % 30_000 < 12_000, null, { timeout: 25_000 });
  await freshCode();
  await shot('04-list');
  await page.getByRole('button', { name: 'Harbor Bank, ' }).click();
  await freshCode();
  await shot('05-detail');
  await page.getByRole('button', { name: 'Edit item' }).click();
  await shot('06-edit');
  for (const [name, hash] of [['07-generator', '#/generator'], ['08-settings', '#/settings'], ['09-health', '#/health']]) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    await shot(name);
  }
  await page.evaluate(() => { location.hash = '#/settings'; });
  await page.getByRole('button', { name: 'Change PIN' }).click();
  await shot('10-dialog');
  await page.keyboard.press('Escape');
  await page.getByLabel('Lock vault').locator('visible=true').first().click();
  await shot('11-lock');
  await typePin(page, '1111');
  await page.getByText(/Wrong PIN/).waitFor();
  await page.screenshot({ path: path.join(out, `${size}-12-wrong-pin.png`) });
  await context.close();
}
/** Pictures with the exact sizes the stores and the web app manifest ask for. */
async function storePictures() {
  await Promise.all(['popup', 'play', 'wide'].map(run));
  const root = path.resolve(import.meta.dirname, '../..');
  const store = path.join(root, 'docs/store');
  mkdirSync(store, { recursive: true });
  const read = (name) => `data:image/png;base64,${readFileSync(path.join(out, name)).toString('base64')}`;
  const page = await chrome.newPage();
  const font = `data:font/woff2;base64,${readFileSync(path.join(root, 'src/pwa/fonts/Nunito-var-latin.woff2')).toString('base64')}`;
  const draw = async (file, width, height, body) => {
    await page.setViewportSize({ width, height });
    await page.setContent(`<style>@font-face{font-family:Nunito;src:url(${font});font-weight:200 1000}
      body{margin:0;height:100vh;box-sizing:border-box;display:flex;align-items:center;font-family:Nunito;color:#fff;background:linear-gradient(150deg,#8b7bf4,#6552d9 48%,#43339f)}
      h1{font-size:56px;line-height:1.08;letter-spacing:-.03em;margin:0;font-weight:800;text-wrap:balance} img{display:block}</style>${body}`);
    await page.waitForTimeout(200);
    await page.screenshot({ path: file });
  };
  // Chrome Web Store: 1280 x 800
  for (const [i, shot, text] of [[1, '04-list', 'Every login, one click away'], [2, '07-generator', 'Strong passwords, made here'], [3, '09-health', 'See what needs fixing']]) {
    await draw(path.join(store, `chrome-${i}.png`), 1280, 800, `<h1 style="flex:1;padding:0 72px">${text}</h1><img src="${read(`popup-${shot}.png`)}" style="height:640px;border-radius:26px;margin-right:88px;box-shadow:0 30px 80px rgba(20,12,70,.45)">`);
  }
  // Google Play: the banner is 1024 x 500, the phone pictures are used as they are
  const mark = readFileSync(path.join(root, 'assets/okey-app.svg'), 'utf8').replace('<svg ', '<svg width="260" height="260" ');
  await draw(path.join(store, 'play-banner.png'), 1024, 500, `<div style="margin:0 64px 0 96px;line-height:0">${mark}</div><h1>OKey<span style="display:block;margin-top:10px;max-width:420px;text-wrap:balance;font-size:32px;letter-spacing:-.01em;font-weight:700;opacity:.92">Passwords and 2FA, sealed on your phone</span></h1>`);
  const shots = ['04-list', '05-detail', '07-generator', '09-health', '11-lock'];
  shots.forEach((name, i) => copyFileSync(path.join(out, `play-${name}.png`), path.join(store, `play-${i + 1}.png`)));
  // Shown by the browser when it offers to install the web app
  copyFileSync(path.join(out, 'play-04-list.png'), path.join(root, 'src/pwa/icons/screen-phone-1.png'));
  copyFileSync(path.join(out, 'play-07-generator.png'), path.join(root, 'src/pwa/icons/screen-phone-2.png'));
  copyFileSync(path.join(out, 'wide-05-detail.png'), path.join(root, 'src/pwa/icons/screen-wide-1.png'));
}
if (process.argv[3] === 'store') await storePictures();
else await Promise.all((process.argv[3] ? [process.argv[3]] : ['popup', 'phone', 'wide']).map(run));
await chrome.close();
await site.close();
console.log(out);
