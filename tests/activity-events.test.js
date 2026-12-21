import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The content script cannot run here. These read the source for the rules that keep a page from holding the vault open.
const content = readFileSync(new URL('../src/extension/content/content.js', import.meta.url), 'utf8');
const worker = readFileSync(new URL('../src/extension/background/service-worker.js', import.meta.url), 'utf8');

test('only real user input counts as activity: a script can scroll or type by itself', () => {
  const list = content.match(/\[('pointerdown'[^\]]*)\]\.forEach/)[1];
  assert.match(list, /pointerdown/); assert.match(list, /keydown/); assert.match(list, /wheel/); assert.match(list, /touchstart/);
  assert.doesNotMatch(list, /scroll|'input'/);
});

test('the worker passes touch to getCachedDek as an options object, and listing logins never touches', () => {
  assert.match(worker, /getCachedDek\(\{ touch \}\)/);
  assert.doesNotMatch(worker, /getCachedDek\(type/);
  assert.match(worker, /openTransientVault\(\{ touch: false \}\)/);
});

// ---- auto-submit follows a real click in the picker, not the "Other logins" flag (F91) ----
test('a click in the picker (PICK or ADDED) is a user click even when picked is false; page-load fill is not', () => {
  assert.match(content, /fillAndRememberCredential\(anchorEl, ev\.data\.id, ev\.data\.picked === true, true\)/, 'PICK');
  assert.match(content, /fillAndRememberCredential\(anchorEl, ev\.data\.id, true, true\)/, 'ADDED');
  assert.match(content, /fillAndRememberCredential\(anchorEl, res\.matches\[0\]\.id, false, false\)/, 'single match on load');
  assert.match(content, /activeSessionUserClicked = userClicked === true/, 'set when the fill starts');
  assert.match(content, /userClicked: activeSessionUserClicked/, 'sent to the worker so a later page keeps it');
  assert.match(content, /activeSessionUserClicked = res\.session\.userClicked === true/, 'restored on the next page');
});

test('the lock icon waits for a possible second click, ignores script clicks, and Enter does the single click action (F114)', () => {
  assert.match(content, /badgeClickTimer = setTimeout\(/);
  assert.match(content, /if \(!e\.isTrusted\) return;[\s\S]{0,80}onBadgeClick/);
  assert.match(content, /e\.shiftKey/);
  assert.match(content, /badgeAction\(\{/);
  assert.match(content, /fillAndRememberCredential\(el, mine\[0\]\.id, false, true\)/, 'a click on the icon is a user click');
});

test('the content script uses the full visibility check before it fills any box (F93)', () => {
  assert.match(content, /import \{ isReallyVisible, pageApi[^}]*\} from '\.\/visibility\.js'/);
  assert.match(content, /return isReallyVisible\(el, pageApi\(\)\)/);
});

test('content script guards chrome.runtime so a reloaded extension never throws on sendMessage', () => {
  const direct = content.match(/chrome\.runtime\.sendMessage\(/g) || [];
  assert.equal(direct.length, 1, 'only sendMsg() calls chrome.runtime.sendMessage');
  assert.match(content, /function runtimeReady\(\)/);
  assert.match(content, /function sendMsg\(message\)/);
  assert.match(content, /OKey was updated\. Reload this page/);
});
