#!/usr/bin/env node
/**
 * WCAG 2.2 AA contrast checker for OKey's Nebula design tokens.
 * Exits non-zero if any checked foreground/background token pair falls below 4.5:1.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const css = readFileSync(join(root, 'styles', 'nebula', 'tokens.css'), 'utf8');

function parseHexVars(text) {
  const vars = new Map();
  for (const m of text.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    vars.set(m[1], m[2].trim());
  }
  const resolveVar = (val, depth = 0) => {
    if (depth > 6) return val;
    const ref = /^var\((--[a-z0-9-]+)\)$/i.exec(val);
    if (!ref) return val;
    return resolveVar(vars.get(ref[1]) || val, depth + 1);
  };
  const hex = new Map();
  for (const [k, v] of vars) {
    const r = resolveVar(v);
    if (/^#[0-9a-f]{6}$/i.test(r)) hex.set(k, r.toLowerCase());
  }
  return hex;
}

function luminance(hex) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function ratio(fg, bg) {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const colors = parseHexVars(css);
const checks = [
  ['--text', '--surface', 4.5],
  ['--text', '--bg', 4.5],
  ['--text-mut', '--surface', 4.5],
  ['--text-dim', '--surface', 4.5],
  ['--text-dim', '--bg', 4.5],
  ['--accent', '--surface', 4.5],
  ['--nb-danger', '--surface', 4.5],
  ['--nb-success', '--surface', 4.5],
  ['--nb-warning', '--surface', 4.5],
  ['--surface', '--accent', 4.5],
];

let failed = 0;
for (const [fgName, bgName, min] of checks) {
  const fg = colors.get(fgName);
  const bg = colors.get(bgName);
  if (!fg || !bg) {
    console.error(`missing token: ${fgName} (${fg}) or ${bgName} (${bg})`);
    failed++;
    continue;
  }
  const r = ratio(fg, bg);
  const ok = r >= min;
  if (!ok) failed++;
  console.log(`${ok ? 'ok' : 'FAIL'} ${fgName} (${fg}) on ${bgName} (${bg}): ${r.toFixed(2)}:1 (min ${min}:1)`);
}

if (failed > 0) process.exit(1);
console.log(`all ${checks.length} WCAG AA token pairs passed`);
