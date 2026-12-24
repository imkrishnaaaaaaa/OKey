import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPickerRegistry } from '../src/extension/lib/picker-registry.js';

test('a tab is open for picker requests only after its content script registered it, and only for a while', () => {
  let clock = 1_000;
  const r = createPickerRegistry({ ttlMs: 5_000, now: () => clock });
  assert.equal(r.isOpen(7), false, 'a frame the page built on its own gets nothing');
  r.open(7);
  assert.equal(r.isOpen(7), true);
  assert.equal(r.isOpen(8), false, 'another tab is not open');
  clock += 4_999; assert.equal(r.isOpen(7), true);
  clock += 2; assert.equal(r.isOpen(7), false, 'it expires');
});

test('closing the panel closes the tab', () => {
  const r = createPickerRegistry();
  r.open(3); r.close(3);
  assert.equal(r.isOpen(3), false);
});

test('N6: storage-backed picker registry survives a simulated worker restart', async () => {
  const data = {};
  const storage = {
    get: async (k) => ({ [k]: data[k] }),
    set: async (o) => Object.assign(data, o),
    remove: async (k) => { delete data[k]; },
  };
  let clock = 10_000;
  const r1 = createPickerRegistry({ storage, ttlMs: 5_000, now: () => clock });
  await r1.open(42);
  const r2 = createPickerRegistry({ storage, ttlMs: 5_000, now: () => clock });
  assert.equal(await r2.isOpen(42), true);
  clock += 5_001;
  assert.equal(await r2.isOpen(42), false);
  await r1.open(99);
  await r2.close(99);
  assert.equal(await r1.isOpen(99), false);
});

test('the worker answers a picker frame only while its panel is registered, and the unlock message must come from the frame\'s own origin (F92)', () => {
  const worker = readFileSync(new URL('../src/extension/background/service-worker.js', import.meta.url), 'utf8');
  const content = readFileSync(new URL('../src/extension/content/content.js', import.meta.url), 'utf8');
  assert.match(worker, /isPickerFrameSender\(sender, chrome\.runtime\.id\) && (?:await )?pickers\.isOpen\(sender\.tab\.id\)/);
  assert.match(worker, /case MSG\.PICKER_OPENED/);
  assert.match(worker, /case MSG\.PICKER_OPENED:\s*\/\/[^\n]*\n[^\n]*\n\s*if \(isExtensionPageSender/, 'a picker frame cannot register itself');
  assert.match(content, /type: MSG\.PICKER_OPENED/);
  assert.match(content, /type: MSG\.PICKER_CLOSED/);
  assert.match(content, /ev\.origin !== unlockOrigin && ev\.origin !== realOrigin/);
  assert.match(content, /const realOrigin = 'chrome-extension:\/\/' \+ chrome\.runtime\.id;/);
});

test('unlock iframe auto-submits without a button and shows feedback on wrong PIN', () => {
  const html = readFileSync(new URL('../src/extension/unlock/unlock.html', import.meta.url), 'utf8');
  const js = readFileSync(new URL('../src/extension/unlock/unlock.js', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /<button[^>]*id="go"/);
  assert.match(js, /pin\.value\.length === 4\) submit\(\)/);
  assert.match(js, /if \(busy \|\| pin\.value\.length < 4\) return;/);
  assert.match(js, /Incorrect PIN/);
});

test('F89: a click in the panel is accepted only after the panel was visible long enough, and a login that does not match the site needs a second step', () => {
  const content = readFileSync(new URL('../src/extension/content/content.js', import.meta.url), 'utf8');
  const picker = readFileSync(new URL('../src/extension/picker/picker.js', import.meta.url), 'utf8');
  assert.match(content, /trackVisibility: true/);
  assert.match(content, /visibleLongEnough\(panelVisibleSince, Date\.now\(\)\)/);
  assert.match(content, /case PICKER_MSG\.PICK:\s*\n\s*if \(!panelClickAllowed\(\)\) return;/);
  assert.match(content, /case PICKER_MSG\.ADDED:\s*\n\s*if \(!panelClickAllowed\(\)\) return;/);
  assert.match(picker, /Fill anyway/);
  assert.match(picker, /state\.view = 'confirm'/);
});
