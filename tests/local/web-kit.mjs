/** What the web app tests share: a browser, a served copy of the app, and the steps every test needs. */
import path from 'node:path';
import { DIR, browser, build, finishSetup, openPage, serve, typePin } from './lib.mjs';

export const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, permissions: ['clipboard-read', 'clipboard-write'] };
export const PASSWORD = 'account-pass-1';
export const dialog = (page) => page.getByRole('dialog');
export const openSettings = (page) => page.getByLabel('Settings').first().click();

/** @type {any} */ export let web;
/** @type {any} */ export let chrome;
export async function start() {
  if (!process.env.OKEY_TEST_BUILT) build();
  web = await serve(path.join(DIR, 'dist/pwa'), 0);
  chrome = await browser();
}
export async function stop() { await chrome?.close(); await web?.close(); }

export async function fresh(opts = PHONE) {
  const context = await chrome.newContext(opts);
  const page = await openPage(context, web.url);
  return { context, page };
}
/** A vault made offline. */
export async function offlineVault(opts) {
  const { context, page } = await fresh(opts);
  await page.getByRole('button', { name: 'Use OKey offline for now' }).click();
  const words = await finishSetup(page);
  return { context, page, words };
}
export async function connect(page, email, create) {
  await openSettings(page);
  await page.getByRole('button', { name: 'Continue with email' }).click();
  if (create) await page.getByRole('button', { name: 'New here? Create account' }).click();
  await dialog(page).getByLabel('Email').fill(email);
  await dialog(page).getByLabel('Account password').fill(PASSWORD);
  await dialog(page).getByRole('button', { name: create ? 'Create account' : 'Sign in', exact: true }).click();
  await dialog(page).waitFor({ state: 'detached' });
}
export async function syncNow(page) {
  await page.getByLabel('Sync now').first().click();
  await page.locator('.ok-dot.ok, .ok-dot.err').first().waitFor();
}
/** A second device: sign in on the welcome screen and restore with the words. */
export async function secondDevice(email, words) {
  const { context, page } = await fresh();
  await page.getByRole('button', { name: 'Continue with email' }).click();
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).first().click();
  await page.getByText('Welcome back').waitFor();
  await page.getByPlaceholder(/24 recovery words/).fill(words.join(' '));
  await typePin(page.locator('.nb-pin-group').nth(0));
  await typePin(page.locator('.nb-pin-group').nth(1));
  await page.getByLabel('Search vault').waitFor();
  return { context, page };
}
