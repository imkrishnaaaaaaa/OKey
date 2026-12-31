/** The Android app on an emulator, with the fake Firebase. Run: npm run test:android */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { _android } from 'playwright';
import { DIR, PIN, accounts, addLogin, cloudDocs, finishSetup, newEmail, typePin } from './lib.mjs';

const PKG = 'app.okey.vault';
const SERIAL = process.env.OKEY_EMULATOR || 'emulator-5580';
const ADB = `${process.env.ANDROID_HOME || `${process.env.HOME}/Library/Android/sdk`}/platform-tools/adb`;
const adb = (...args) => execFileSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8' });
const sh = (cmd) => adb('shell', cmd).trim();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Look at the screen until `find` returns something. */
async function until(find, what, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(400)) {
    const hit = await find();
    if (hit) return hit;
  }
  throw new Error(`Timed out: ${what}`);
}
/** What Android itself has on screen: system screens and other apps. */
function nodes() {
  try {
    sh('uiautomator dump /sdcard/okey.xml >/dev/null 2>&1');
    return [...sh('cat /sdcard/okey.xml').matchAll(/<node ([^>]*)>/g)].map(([, a]) => {
      const at = Object.fromEntries([...a.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
      const [x1, y1, x2, y2] = at.bounds.match(/\d+/g).map(Number);
      return { ...at, x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
    });
  } catch { return []; }
}
async function seen(re) {
  let last = [];
  try {
    return await until(() => { last = nodes(); return last.find((n) => re.test(n.text) || re.test(n['content-desc'])); }, String(re));
  } catch (e) { throw new Error(`${e.message}. In front: ${front()}. On screen: ${last.map((n) => n.text).filter(Boolean).join(' | ')} (${last.length} parts)`); }
}
const tap = async (re) => { const n = await seen(re); sh(`input tap ${n.x} ${n.y}`); };
const front = () => sh('dumpsys activity activities').match(/topResumedActivity=.*? ([\w.]+\/[\w.]+)/)?.[1] || '';

let device;
/** @type {import('playwright').Page} */
let page;
const webPage = async () => (await device.webView({ pkg: PKG })).page();
async function ensurePage() {
  if (!page || page.isClosed()) {
    await until(() => device.webViews().some((v) => v.pkg() === PKG), 'OKey WebView', 15_000);
    page = await webPage();
    page.setDefaultTimeout(30_000);
  }
  return page;
}

/** After a restart Android hides normal apps until the screen PIN is typed once. enrolFinger() below sets that PIN. */
async function unlockPhone() {
  const state = () => sh('dumpsys user').match(/state: \[0=(\w+)/)?.[1] || '';
  await until(() => state().startsWith('RUNNING'), 'the phone has started', 60_000);
  if (state() !== 'RUNNING_LOCKED') return;
  sh('input keyevent WAKEUP; wm dismiss-keyguard');
  await wait(1500);
  sh('input text 1111; input keyevent ENTER');
  await until(() => state() === 'RUNNING_UNLOCKED', 'the phone is unlocked. The screen PIN must be 1111', 20_000);
}

before(async () => {
  await unlockPhone();
  try { adb('uninstall', PKG); } catch { /* it was not installed */ }
  adb('install', path.join(DIR, 'android/app/build/outputs/apk/debug/app-debug.apk'));
  // The shared storage opens some seconds after the unlock.
  await until(() => { try { sh('ls /sdcard/Download'); return true; } catch { return false; } }, 'the phone storage', 60_000);
  sh('rm -f /sdcard/Download/okey-backup*');
  for (const port of [8080, 9099]) adb('reverse', `tcp:${port}`, `tcp:${port}`);
  sh('svc power stayon true; wm dismiss-keyguard');
  sh(`am start -W -n ${PKG}/.MainActivity`);
  device = (await _android.devices()).find((d) => d.serial() === SERIAL);
  page = await webPage();
  page.setDefaultTimeout(30_000);
});
after(async () => { await device?.close(); });

test('the app starts, a vault can be made, and the vault key is not in web storage', async () => {
  // Right after an install the emulator is busy and can lose the first tap.
  const start = page.getByRole('button', { name: 'Use OKey offline for now' });
  await until(async () => { await start.click({ timeout: 2000 }).catch(() => {}); return page.getByText('Create your PIN').isVisible(); }, 'the first screen');
  await finishSetup(page);
  assert.equal(await page.evaluate(() => JSON.stringify(sessionStorage)), '{}');
  assert.equal(await page.evaluate(async () => (await navigator.serviceWorker?.getRegistrations())?.length ?? 0), 0);
  await addLogin(page, { site: 'GitHub', domain: 'github.com', user: 'octo', pass: 'gh-pass-1' });
});

test('the header keeps clear of the status bar', async () => {
  // Older web views are pushed under the bar by Android, newer ones get the distance as padding. Either is fine.
  const inPage = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.ok-header')).paddingTop));
  const scale = Number(sh('wm density').match(/\d+$/)[0]) / 160;
  const view = await until(() => nodes().find((n) => n.class === 'android.webkit.WebView'), 'the web view'); // a busy phone can give no list
  const top = inPage + Number(view.bounds.match(/,(\d+)/)[1]) / scale;
  const bar = Number(sh('dumpsys window').match(/type=statusBars frame=\[0,0\]\[\d+,(\d+)\]/)[1]) / scale;
  assert.ok(top >= Math.floor(bar), `padding ${top}, bar ${bar}`);
});

test('email account: the vault reaches the fake cloud', async () => {
  const email = newEmail();
  await page.getByLabel('Settings').first().click();
  await page.getByRole('button', { name: 'Continue with email' }).click();
  await page.getByRole('button', { name: 'New here? Create account' }).click();
  await page.getByRole('dialog').getByLabel('Email').fill(email);
  await page.getByRole('dialog').getByLabel('Account password').fill('account-pass-1');
  await page.getByRole('dialog').getByRole('button', { name: 'Create account', exact: true }).click();
  await page.getByText('Synced', { exact: true }).first().waitFor();
  const uid = (await accounts()).find((u) => u.email === email).localId;
  assert.equal((await cloudDocs(uid, 'entries')).length, 1);
});

test('a backup is saved through "Save as" with the right name, and a cancel is not called saved', async () => {
  await ensurePage();
  await page.getByRole('button', { name: 'Encrypted .json' }).click();
  await seen(/okey-backup\.json$/);
  sh('input keyevent BACK');
  await until(() => front().startsWith(PKG), 'back in OKey', 8_000).catch(() => { sh('input keyevent BACK'); });
  await until(() => front().startsWith(PKG), 'back in OKey');
  await ensurePage();
  assert.equal(await page.getByText('Encrypted backup saved').count(), 0);
  await page.getByRole('button', { name: 'Encrypted .json' }).click();
  await tap(/^save$/i);
  await ensurePage();
  await page.getByText('Encrypted backup saved').waitFor();
  const files = sh('find /sdcard/ -name "okey-backup*" 2>/dev/null').split('\n');
  assert.equal(path.basename(files.at(-1)), 'okey-backup.json');
  assert.match(sh(`cat "${files.at(-1)}"`), /wrappedRecovery/);
});

test('Back: closes a dialog, then goes to the list, then leaves the app without closing it', async () => {
  await ensurePage();
  await page.getByRole('button', { name: 'Bitwarden / CSV' }).click();
  await page.getByRole('dialog').waitFor();
  sh('input keyevent BACK');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.match(page.url(), /settings/);
  sh('input keyevent BACK');
  await page.getByLabel('Search vault').waitFor();
  sh('input keyevent BACK');
  await until(() => !front().startsWith(PKG), 'the home screen');
  sh(`am start -n ${PKG}/.MainActivity`);
  await ensurePage();
  await page.getByLabel('Search vault').waitFor();
});

test('a copied password is cleared by the phone, also while another app is in front', async () => {
  await ensurePage();
  await page.getByRole('button', { name: 'GitHub, ' }).click();
  await page.evaluate(() => window.Capacitor.Plugins.OKeyNative.copySecret({ text: 'gh-pass-1', clearAfterSeconds: 4 }));
  const clip = () => sh('dumpsys clipboard');
  assert.doesNotMatch(clip(), /gh-pass-1/, 'the text is not shown in system reports');
  sh('input keyevent HOME');
  await wait(6000);
  sh(`am start -n ${PKG}/.MainActivity`);
  await wait(800);
  await ensurePage();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText().catch(() => 'refused')).then((t) => t.includes('gh-pass-1')), false);
});

test('screenshots of OKey are black', async () => {
  sh(`am start -n ${PKG}/.MainActivity`);
  await wait(500);
  const flags = sh('dumpsys window windows').split('Window #').find((w) => w.includes(`${PKG}/${PKG}.MainActivity`)) || '';
  assert.match(flags, /SECURE/);
});

test('turned sideways: nothing is cut off, the vault stays open, and there is no wide empty strip on top', async () => {
  await ensurePage();
  const look = () => page.evaluate(() => ({ wide: innerWidth > innerHeight, w: innerWidth, h: innerHeight, scroll: document.documentElement.scrollWidth,
    top: parseFloat(getComputedStyle(document.querySelector('.ok-header')).paddingTop), footer: document.querySelector('.ok-footer').getBoundingClientRect().bottom,
    body: document.querySelector('.ok-body').getBoundingClientRect().height }));
  sh('settings put system accelerometer_rotation 0; settings put system user_rotation 1');
  try {
    await until(async () => (await look()).wide, 'the sideways screen');
    await wait(1500);
    const side = await look();
    assert.ok(side.scroll <= side.w + 1, JSON.stringify(side));
    assert.ok(side.footer <= side.h + 1, JSON.stringify(side));
    assert.ok(side.top < 40 && side.body > side.h * 0.45, JSON.stringify(side));
  } finally { sh('settings put system user_rotation 0'); }
  await until(async () => !(await look()).wide, 'the upright screen');
});

test('an okey:// link opens its screen, also when the app was locked', async () => {
  await ensurePage();
  sh(`am start -a android.intent.action.VIEW -d okey://generator ${PKG}`);
  await page.getByText('Generator').first().waitFor();
  await page.getByLabel('Lock vault').click();
  sh(`am start -a android.intent.action.VIEW -d okey://health ${PKG}`);
  await typePin(page, PIN);
  await page.getByText('Vault health').first().waitFor();
});

/** The OKey window that knows another app is waiting. The normal OKey window is open too. */
const pickerPage = async () => (await until(async () => {
  for (const view of device.webViews().filter((v) => v.pkg() === PKG)) {
    for (const one of (await view.page()).context().pages()) {
      if (await one.evaluate(() => window.Capacitor.Plugins.OKeyNative.autofillRequest().then((r) => !!r.fields)).catch(() => false)) return one;
    }
  }
}, 'the OKey screen over the other app'));

test('filling in another app: pick a login once, and next time it is offered for that app', { timeout: 90_000 }, async () => {
  try { adb('uninstall', 'com.example.login'); } catch { /* not installed */ }
  adb('install', process.env.OKEY_LOGIN_APK);
  sh(`settings put secure autofill_service ${PKG}/.OKeyAutofillService`);
  await until(() => page.evaluate(() => window.Capacitor.Plugins.OKeyNative.autofillStatus().then((x) => x.enabled)), 'OKey sees that it is the autofill service');
  // The second time the user name box has the type of a password box (N21 in review.md).
  for (const round of ['first', 'second']) {
    sh(`am force-stop com.example.login; am start -W -n com.example.login/.LoginActivity ${round === 'second' ? '--ez odd true' : ''}`);
    // Android can focus the first box by itself. Then OKey's row is open already and hides the boxes from the list.
    await until(async () => {
      const row = (await seen(/^(Fill with OKey|User name|Customer number)$/)), isRow = row.text === 'Fill with OKey';
      sh(`input tap ${row.x} ${row.y}`);
      return isRow;
    }, "OKey's row under the box");
    const picker = await pickerPage();
    // Real key presses, so this also proves that the first PIN box is ready to type in when the window opens.
    await until(() => picker.evaluate(() => document.hasFocus() && document.activeElement.getAttribute('aria-label') === 'PIN digit 1'), 'the first PIN box has focus');
    await wait(500);
    sh(`input text ${PIN}`);
    await picker.getByText('Fill in Test Bank').waitFor();
    assert.equal(await picker.getByText('Only pick a login that belongs to it').count(), round === 'first' ? 1 : 0);
    await picker.getByRole('button', { name: 'GitHub, ' }).click();
    const boxes = await until(() => { const b = nodes().filter((n) => n.class === 'android.widget.EditText').map((n) => n.text); return b.includes('gh-pass-1') && b; }, 'the boxes are filled', 25_000);
    assert.deepEqual(boxes, ['octo', 'gh-pass-1'], 'the user name in the first box, the password in the second');
    assert.match(front(), /^com\.example\.login/);
  }
});

test("OKey stays away from Android's own screens, such as the one that asks for the phone's PIN", async () => {
  try { sh('locksettings set-pin 1111'); } catch { /* PIN 1111 may already be set */ }
  sh('am force-stop com.android.settings; am start -a android.settings.FINGERPRINT_ENROLL');
  await until(() => /ConfirmLockPassword/i.test(front()), "the phone's PIN screen");
  await wait(2500); // OKey's row would be here by now
  const texts = nodes().map((n) => n.text);
  sh('input keyevent BACK; input keyevent HOME');
  assert.ok(texts.some((t) => /PIN/.test(t)) && !texts.includes('Fill with OKey'), texts.join(' | '));
});

test('large text, dark mode and flight mode: nothing is cut off, and a login made offline is synced later', { timeout: 90_000 }, async () => {
  // Android starts the app's window again when the text size changes. OKey is locked then.
  const again = async () => {
    await wait(2500);
    // The process is the same, so the connection would still hand out the old window.
    await device.close();
    device = (await _android.devices()).find((d) => d.serial() === SERIAL);
    page = await until(async () => { const p = await webPage().catch(() => null); return await p?.evaluate(() => !!document.querySelector('.nb-pin-cell, .ok-footer')).catch(() => false) && p; }, 'the new window of OKey');
    page.setDefaultTimeout(30_000);
    if (await page.locator('.nb-pin-cell').count()) await typePin(page, PIN);
    await page.locator('.ok-footer').waitFor();
  };
  sh(`am start -n ${PKG}/.MainActivity`);
  await again();
  try {
    sh('settings put system font_scale 1.5; cmd uimode night yes');
    await again();
    for (const to of ['settings', 'generator', 'health', 'new', '']) {
      await page.evaluate((h) => { location.hash = `#/${h}`; }, to);
      await wait(700);
      const [wide, screen] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      assert.ok(wide <= screen + 1, `#/${to} is ${wide} wide on a screen of ${screen}`);
      if (process.env.OKEY_SHOTS) await page.screenshot({ path: `${process.env.OKEY_SHOTS}/big_${to}.png` });
    }
  } finally { sh('settings put system font_scale 1.0; cmd uimode night no'); }
  await again();
  sh('cmd connectivity airplane-mode enable');
  try {
    await page.getByText(/^Offline\./).waitFor();
    await addLogin(page, { site: 'Plane', domain: 'plane.example', user: 'p', pass: 'pl-pass-1' });
  } finally { sh('cmd connectivity airplane-mode disable'); }
  await page.getByText(/^Offline\./).waitFor({ state: 'hidden' });
  await page.getByText('Synced', { exact: true }).first().waitFor();
});

/** Type a login into the other app and press its button. Then Android asks. */
async function typeInOtherApp(user, pass) {
  sh('am force-stop com.example.login; am start -W -n com.example.login/.LoginActivity');
  // While OKey's row is open, Android shows nothing else in its list of the screen. So look up all places first.
  await seen(/^(Fill with OKey|Customer number)$/);
  if (nodes().some((n) => n.text === 'Fill with OKey')) sh('input keyevent BACK');
  const [name, secret, go] = await until(() => { const b = nodes().filter((n) => /EditText|Button/.test(n.class)); return b.length === 3 && b; }, 'the login boxes');
  // Letters get lost while OKey's row opens over the box, so look at the result and type again if needed.
  const inBoxes = () => nodes().filter((n) => /EditText/.test(n.class)).map((n) => n.text);
  for (const [i, box, text] of [[0, name, user], [1, secret, pass]]) {
    await until(async () => {
      sh(`input tap ${box.x} ${box.y}`);
      await wait(1000);
      sh(`input keyevent KEYCODE_MOVE_END ${'KEYCODE_DEL '.repeat(20)}`);
      sh(`input text ${text}`);
      await wait(300);
      return inBoxes()[i] === text;
    }, `${text} is in the box`, 40_000);
  }
  sh(`input tap ${go.x} ${go.y}`);
}
/** Say yes to Android's question, and type the PIN on the OKey screen that opens. */
async function openSaver() {
  await tap(/^(save|update)$/i);
  const saver = await pickerPage();
  await until(() => saver.evaluate(() => document.hasFocus() && document.activeElement.getAttribute('aria-label') === 'PIN digit 1'), 'the first PIN box has focus');
  await wait(500);
  sh(`input text ${PIN}`);
  return saver;
}
const saverGone = () => until(() => !/Autofill/.test(front()), 'the OKey screen closes');

test('a login typed in another app is saved after the PIN, filled in there, and its new password updates it', { timeout: 150_000 }, async () => {
  // First a no, with the phone's Back button. Nothing may be saved.
  await typeInOtherApp('typed-user', 'not-this-one');
  let saver = await openSaver();
  await saver.getByText('Save login for Test Bank').waitFor();
  sh('input keyevent BACK');
  await saverGone();

  await typeInOtherApp('typed-user', 'typed-pass-1');
  saver = await openSaver();
  await saver.getByText('Save login for Test Bank').waitFor();
  assert.deepEqual([await saver.getByLabel('User name').inputValue(), await saver.locator('#ok-save-pw').inputValue()], ['typed-user', 'typed-pass-1']);
  await saver.getByRole('button', { name: 'Save login' }).click();
  await saverGone();

  await typeInOtherApp('typed-user', 'typed-pass-2');
  saver = await openSaver();
  await saver.getByText('Update login for Test Bank').waitFor();
  await saver.getByRole('button', { name: 'Update password' }).click();
  await saverGone();

  sh('am start -W -n com.example.login/.LoginActivity');
  await until(async () => { const row = await seen(/^(Fill with OKey|Customer number)$/); sh(`input tap ${row.x} ${row.y}`); return row.text === 'Fill with OKey'; }, "OKey's row under the box");
  const picker = await pickerPage();
  await until(() => picker.evaluate(() => document.hasFocus() && document.activeElement.getAttribute('aria-label') === 'PIN digit 1'), 'the first PIN box has focus');
  await wait(500);
  sh(`input text ${PIN}`);
  await picker.getByRole('button', { name: 'Test Bank, typed-user' }).click();
  const boxes = await until(() => { const b = nodes().filter((n) => n.class === 'android.widget.EditText').map((n) => n.text); return b.includes('typed-pass-2') && b; }, 'the boxes are filled', 25_000);
  assert.deepEqual(boxes, ['typed-user', 'typed-pass-2']);
  // OKey filled this login, so Android has nothing to ask.
  await tap(/^Sign in$/i);
  await wait(2500);
  assert.equal(nodes().some((n) => /to OKey\?/.test(n.text)), false);
});

test('Android closes the app in the background: it comes back locked, with everything saved, also what another window saved', { timeout: 60_000 }, async () => {
  sh('input keyevent HOME');
  await wait(1000);
  sh(`am kill ${PKG}; am force-stop ${PKG}; am start -W -n ${PKG}/.MainActivity`);
  await wait(1500);
  page = await webPage();
  page.setDefaultTimeout(30_000);
  await page.getByText('Enter your master PIN to continue').waitFor();
  await typePin(page, PIN);
  await page.getByRole('button', { name: 'GitHub, ' }).waitFor();
  await page.getByRole('button', { name: 'Test Bank, typed-user' }).waitFor();
});

/** Set up a screen lock and one finger the way a user does. The emulator has a fake sensor. */
async function enrolFinger() {
  if (/count.*[1-9]|"count":[1-9]/.test(sh('dumpsys fingerprint').match(/"prints":\[[^\]]*\]/)?.[0] || '')) return;
  try { sh('locksettings set-pin 1111'); } catch { /* PIN 1111 may already be set */ }
  sh('am start -a android.settings.FINGERPRINT_ENROLL');
  await until(() => /ConfirmLockPassword|FingerprintEnroll/i.test(front()), 'PIN or fingerprint screen', 15_000);
  await wait(1500);
  await until(async () => {
    if (!/ConfirmLockPassword/i.test(front())) return true;
    const pinArea = nodes().find((n) => /EditText/.test(n.class) || /PIN area/i.test(n['content-desc'] || ''));
    if (pinArea) { sh(`input tap ${pinArea.x} ${pinArea.y}`); await wait(500); }
    sh('input keyevent KEYCODE_DEL KEYCODE_DEL KEYCODE_DEL KEYCODE_DEL');
    for (const d of '1111') { sh(`input keyevent ${7 + Number(d)}`); await wait(120); }
    sh('input keyevent ENTER');
    await wait(2000);
    return false;
  }, "the phone's PIN is accepted", 40_000);
  await until(async () => {
    const all = nodes();
    if (all.some((n) => /^(done|fingerprint added)/i.test(n.text))) return true;
    const next = all.find((n) => /^(more|i agree|agree|next|start|continue)$/i.test(n.text) && n.enabled === 'true');
    if (next) sh(`input tap ${next.x} ${next.y}`);
    else adb('emu', 'finger', 'touch', '1');
    return false;
  }, 'the finger is enrolled', 60_000);
  sh('input keyevent HOME');
}

test('fingerprint: turn it on, lock, unlock with the finger, and a cancel leaves the PIN', { timeout: 110_000 }, async () => {
  await enrolFinger();
  sh(`am start -n ${PKG}/.MainActivity`);
  if (await page.locator('.nb-pin-cell').count()) await typePin(page, PIN);
  await page.locator('.ok-footer').waitFor();
  await page.evaluate(() => { location.hash = '#/settings'; });
  await page.locator('.ok-switch-row', { hasText: 'Biometric unlock' }).locator('label').click();
  await seen(/Turn on fingerprint unlock/);
  adb('emu', 'finger', 'touch', '1');
  await page.getByText('Biometric unlock enabled').waitFor();
  await page.getByLabel('Lock vault').click();
  await page.getByRole('button', { name: 'Use biometric unlock' }).click();
  await tap(/^Use PIN$/i);
  await page.getByText('Fingerprint check cancelled').waitFor();
  await page.getByRole('button', { name: 'Use biometric unlock' }).click();
  await seen(/^Unlock OKey$/);
  adb('emu', 'finger', 'touch', '1');
  await page.locator('.ok-footer').waitFor();
});
