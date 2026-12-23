/**
 * Draw every PNG icon from the two SVG files in assets/: extension, web app and Android.
 * Usage: node scripts/render-icons.mjs           draws them (needs `npx playwright install chromium` once)
 *        node scripts/render-icons.mjs --check   only checks that they exist
 */
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GROUND = 'linear-gradient(150deg,#8b7bf4 0%,#6552d9 48%,#43339f 100%)';
const PAGE = '#f5f5f7';

/**
 * art: which drawing. part: how much of the shorter side it takes. ground: what is behind it.
 * round: corner size in percent. Maskable and Android pictures have none, because the phone cuts them.
 */
export const ICON_TARGETS = [
  ...[16, 32, 48, 128].map((n) => ({ file: `src/extension/icons/icon-${n}.png`, w: n, h: n, art: 'orb', part: 1 })),
  ...[192, 512].map((n) => ({ file: `src/pwa/icons/icon-${n}.png`, w: n, h: n, art: 'app', part: 0.68, ground: GROUND, round: 23 })),
  { file: 'src/pwa/icons/icon-maskable-512.png', w: 512, h: 512, art: 'app', part: 0.56, ground: GROUND },
];
const RES = 'android/app/src/main/res';
const DENSITY = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const SPLASH = { mdpi: [320, 480], hdpi: [480, 800], xhdpi: [720, 1280], xxhdpi: [960, 1600], xxxhdpi: [1280, 1920] };
export const ANDROID_TARGETS = Object.entries(DENSITY).flatMap(([name, x]) => {
  const [short, long] = SPLASH[name];
  const splash = { art: 'orb', part: 0.34, ground: PAGE };
  return [
    { file: `${RES}/mipmap-${name}/ic_launcher.png`, w: 48 * x, h: 48 * x, art: 'app', part: 0.68, ground: GROUND, round: 23 },
    { file: `${RES}/mipmap-${name}/ic_launcher_round.png`, w: 48 * x, h: 48 * x, art: 'app', part: 0.66, ground: GROUND, round: 50 },
    { file: `${RES}/mipmap-${name}/ic_launcher_foreground.png`, w: 108 * x, h: 108 * x, art: 'app', part: 0.45 },
    { file: `${RES}/drawable-port-${name}/splash.png`, w: short, h: long, ...splash },
    { file: `${RES}/drawable-land-${name}/splash.png`, w: long, h: short, ...splash },
  ];
}).concat({ file: `${RES}/drawable/splash.png`, w: 480, h: 320, art: 'orb', part: 0.34, ground: PAGE });
const ALL = [...ICON_TARGETS, ...ANDROID_TARGETS];

export function checkIcons(root = ROOT) {
  const missing = ALL.filter((t) => !existsSync(path.join(root, t.file))).map((t) => t.file);
  return { ok: missing.length === 0, missing };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) {
    const res = checkIcons();
    if (!res.ok) { console.error('[render-icons] missing:', res.missing.join(', ')); process.exit(1); }
    console.log(`[render-icons] ok: ${ALL.length} icons present`);
    process.exit(0);
  }
  const { chromium } = await import('playwright');
  const svg = Object.fromEntries(['orb', 'app'].map((n) => [n, readFileSync(path.join(ROOT, 'assets', `okey-${n}.svg`), 'utf8')]));
  const browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage();
  for (const t of ALL) {
    const size = Math.round(Math.min(t.w, t.h) * t.part);
    await page.setViewportSize({ width: t.w, height: t.h });
    // The ground is on a box, not on the page: a page colour also fills the corners.
    await page.setContent(`<body style="margin:0"><div style="height:100vh;display:grid;place-items:center;background:${t.ground || 'transparent'};border-radius:${t.round || 0}%">
      <div style="width:${size}px;height:${size}px;line-height:0">${svg[t.art].replace('<svg ', '<svg width="100%" height="100%" ')}</div></div>`);
    mkdirSync(path.dirname(path.join(ROOT, t.file)), { recursive: true });
    await page.screenshot({ path: path.join(ROOT, t.file), omitBackground: true });
  }
  await browser.close();
  console.log(`[render-icons] wrote ${ALL.length} icons`);
}
