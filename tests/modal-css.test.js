import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../styles/nebula/components.css', import.meta.url), 'utf8');

test('a long dialog scrolls inside the screen instead of being cut off', () => {
  const rule = css.match(/\.nb-modal \{[^}]*\}/)[0];
  assert.match(rule, /max-height:\s*calc\(100dvh/);
  assert.match(rule, /overflow-y:\s*auto/);
});

test('toasts sit above the primary button of a screen (its top edge is about 120 px from the bottom) (F105)', () => {
  const rule = css.match(/\.nb-toast-container \{[^}]*\}/)[0];
  const px = Number(rule.match(/bottom:\s*calc\((\d+)px/)[1]);
  assert.ok(px >= 130, `bottom offset is ${px}px`);
});

test('the PWA stylesheet does not pull the toast back down onto the button (F105)', () => {
  const app = readFileSync(new URL('../src/pwa/app.css', import.meta.url), 'utf8');
  const m = app.match(/\.nb-toast-container \{[^}]*bottom:\s*calc\((\d+)px/);
  assert.ok(!m || Number(m[1]) >= 130, `PWA toast offset ${m && m[1]}px`);
});

test('on a full screen the boxes and the main button stop at the same width (F109)', () => {
  const screens = readFileSync(new URL('../styles/nebula/screens.css', import.meta.url), 'utf8');
  const cap = (selector) => {
    const m = screens.match(new RegExp(`${selector.replace(/[.]/g, '\\.')}[^{]*\\{[^}]*max-width:\\s*(\\d+)px`));
    return m && Number(m[1]);
  };
  const boxCap = cap('.ok-fullscreen .nb-textarea');
  assert.ok(boxCap, 'boxes are capped');
  assert.equal(cap('.ok-fullscreen .nb-btn-block'), boxCap);
});
