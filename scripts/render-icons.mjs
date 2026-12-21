/**
 * Render extension and PWA PNG icons from assets/okey-orb.svg using headless Chrome.
 * Usage: node scripts/render-icons.mjs [--check]
 * Zero npm dependencies.
 */
import { existsSync, readFileSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SVG_PATH = path.join(ROOT, 'assets', 'okey-orb.svg');

export const ICON_TARGETS = [
  { file: 'src/extension/icons/icon-16.png', size: 16, maskable: false },
  { file: 'src/extension/icons/icon-32.png', size: 32, maskable: false },
  { file: 'src/extension/icons/icon-48.png', size: 48, maskable: false },
  { file: 'src/extension/icons/icon-128.png', size: 128, maskable: false },
  { file: 'src/pwa/icons/icon-192.png', size: 192, maskable: false },
  { file: 'src/pwa/icons/icon-512.png', size: 512, maskable: false },
  { file: 'src/pwa/icons/icon-maskable-512.png', size: 512, maskable: true },
];

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'google-chrome',
  'chromium',
  'chromium-browser',
];

function findChrome() {
  for (const bin of CHROME_CANDIDATES) {
    if (bin.startsWith('/') && existsSync(bin)) return bin;
    const probe = spawnSync('which', [bin], { encoding: 'utf8' });
    if (probe.status === 0 && probe.stdout.trim()) return probe.stdout.trim();
  }
  return null;
}

function htmlFor(svg, size, maskable) {
  const pad = maskable ? Math.round(size * 0.12) : 0;
  const bg = maskable ? '#f5f5f7' : 'transparent';
  const inner = size - pad * 2;
  return `<!doctype html><html><body style="margin:0;width:${size}px;height:${size}px;background:${bg};display:flex;align-items:center;justify-content:center;overflow:hidden"><div style="width:${inner}px;height:${inner}px">${svg}</div></body></html>`;
}

export function checkIcons(root = ROOT) {
  const missing = ICON_TARGETS.filter((t) => !existsSync(path.join(root, t.file))).map((t) => t.file);
  return { ok: missing.length === 0, missing };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) {
    const res = checkIcons();
    if (!res.ok) {
      console.error('[render-icons] missing:', res.missing.join(', '));
      process.exit(1);
    }
    console.log(`[render-icons] ok: ${ICON_TARGETS.length} icons present`);
    process.exit(0);
  }
  const chrome = findChrome();
  if (!chrome) {
    console.error('[render-icons] Chrome or Chromium not found.');
    process.exit(1);
  }
  const svg = readFileSync(SVG_PATH, 'utf8');
  for (const target of ICON_TARGETS) {
    const out = path.join(ROOT, target.file);
    mkdirSync(path.dirname(out), { recursive: true });
    const tmpHtml = out + '.tmp.html';
    writeFileSync(tmpHtml, htmlFor(svg, target.size, target.maskable), 'utf8');
    try {
      const r = spawnSync(chrome, [
        '--headless=new', '--disable-gpu', '--hide-scrollbars',
        '--default-background-color=00000000',
        `--window-size=${target.size},${target.size}`,
        `--screenshot=${out}`,
        `file://${tmpHtml}`,
      ], { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(r.stderr || `exit ${r.status}`);
      console.log(`[render-icons] wrote ${target.file} (${target.size}px)`);
    } finally {
      if (existsSync(tmpHtml)) unlinkSync(tmpHtml);
    }
  }
}
