/**
 * OKey UI icons. One hand for all of them: a 24 px grid, a 1.75 line with round ends, and one soft
 * fill for the body of the thing, the same idea as the keyhole mark. Colour comes from the text.
 * `html:` only ever receives these constants, never data.
 */

const s = (body) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
  + body + '</svg>';
/** The soft fill. Goes on the shape that is the body of the icon. */
const soft = 'fill="currentColor" fill-opacity=".13"';
const p = (d, more = '') => `<path d="${d}" ${more}/>`;
const c = (cx, cy, r, more = '') => `<circle cx="${cx}" cy="${cy}" r="${r}" ${more}/>`;
const box = (x, y, w, h, rx, more = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ${more}/>`;
const dot = (x, y, r = 1.15) => c(x, y, r, 'fill="currentColor" stroke="none"');

export const I = {
  // The keyhole orb (same mark as the app icon): outer ring, main ring, soft core, keyhole.
  logo: s('<circle cx="12" cy="12" r="11.2" stroke-opacity=".4" stroke-width=".9"/><circle cx="12" cy="12" r="9.3" stroke-width="1.9"/><circle cx="12" cy="12" r="7" fill="currentColor" fill-opacity=".16" stroke="none"/><path d="M12 7.84a2.236 2.236 0 0 1 .858 4.29L13.716 16.16H10.284l.858-4.03A2.236 2.236 0 0 1 12 7.84z" fill="currentColor" stroke="none"/>'),

  // Moving around
  search: s(c(10.75, 10.75, 6.25, soft) + p('m19.75 19.75-4.5-4.5')),
  close: s(p('m6.75 6.75 10.5 10.5M17.25 6.75 6.75 17.25')),
  back: s(p('m14.25 5.5-6.5 6.5 6.5 6.5')),
  chevron: s(p('m9.75 6.5 5.5 5.5-5.5 5.5')),
  plus: s(p('M12 5.25v13.5M5.25 12h13.5')),
  check: s(p('m5.5 12.75 4.25 4.25L18.75 7.5', 'stroke-width="2.1"')),

  // Things done to a login
  copy: s(box(8.75, 8.75, 11.5, 11.5, 3, soft) + p('M5.75 15.25A2.5 2.5 0 0 1 3.75 12.8V6.75a3 3 0 0 1 3-3h6.05a2.5 2.5 0 0 1 2.45 2')),
  eye: s(p('M2.75 12S6 5.75 12 5.75 21.25 12 21.25 12 18 18.25 12 18.25 2.75 12 2.75 12Z', soft) + c(12, 12, 2.75)),
  eyeOff: s(p('M10 5.95a8.6 8.6 0 0 1 2-.2c6 0 9.25 6.25 9.25 6.25a16.4 16.4 0 0 1-2.45 3.2M6.5 7.45A15.6 15.6 0 0 0 2.75 12S6 18.25 12 18.25a8.9 8.9 0 0 0 4.35-1.1M10.05 10.1a2.75 2.75 0 0 0 3.85 3.85M4 4l16 16')),
  star: s(p('m12 3.75 2.5 5.1 5.6.8-4.05 3.95.95 5.6L12 16.55 7 19.2l.95-5.6L3.9 9.65l5.6-.8Z')),
  starOn: s(p('m12 3.75 2.5 5.1 5.6.8-4.05 3.95.95 5.6L12 16.55 7 19.2l.95-5.6L3.9 9.65l5.6-.8Z', 'fill="currentColor"')),
  pinIcon: s(p('M9.25 3.75h5.5M10 3.75v5.2c0 .6-.28 1.15-.77 1.5l-1.7 1.2c-.48.35-.78.9-.78 1.5 0 .88.72 1.6 1.6 1.6h7.3c.88 0 1.6-.72 1.6-1.6 0-.6-.3-1.15-.78-1.5l-1.7-1.2a1.85 1.85 0 0 1-.77-1.5v-5.2', soft) + p('M12 14.75v5.5')),
  trash: s(p('M6.35 7.25 7 17.9a2.5 2.5 0 0 0 2.5 2.35h5A2.5 2.5 0 0 0 17 17.9l.65-10.65', soft) + p('M4.5 7.25h15M9.25 7.25V5.5A1.75 1.75 0 0 1 11 3.75h2a1.75 1.75 0 0 1 1.75 1.75v1.75M10.25 11.25v5M13.75 11.25v5')),
  wand: s(p('m4.75 19.25 9.9-9.9M12.9 7.6l3.5 3.5') + p('M17.5 3.25v3.5M15.75 5h3.5M20 12.25v2.5M18.75 13.5h2.5M9.75 3.75v2.5M8.5 5H11')),
  sparkle: s(p('M10.75 4.5c.85 4 2.5 5.65 6.5 6.5-4 .85-5.65 2.5-6.5 6.5-.85-4-2.5-5.65-6.5-6.5 4-.85 5.65-2.5 6.5-6.5Z', soft) + p('M18.25 15.75v4M16.25 17.75h4M18.75 4v2.5M17.5 5.25H20')),

  // What a login holds
  user: s(c(12, 8, 3.75, soft) + p('M4.75 19.75c.85-3.3 3.65-5 7.25-5s6.4 1.7 7.25 5')),
  key: s(c(8, 16, 4.25, soft) + p('M11.05 12.95 19.5 4.5M15.5 8.5l2.75 2.75M18.25 5.75 20 7.5')),
  lock: s(box(4.75, 10.5, 14.5, 9.75, 3, soft) + p('M8 10.5V7.75a4 4 0 0 1 8 0v2.75M12 14.25v2.25')),
  shield: s(p('M12 3.25 5 5.9v5.35c0 4.55 2.9 7.75 7 9.5 4.1-1.75 7-4.95 7-9.5V5.9Z', soft) + p('m9 11.9 2.15 2.15 4-4.1')),
  clock: s(c(12, 12, 8.25, soft) + p('M12 7.5V12l3 1.75')),

  // Vault and account
  gear: s(p('M4.25 7.5h8M17.75 7.5h2M4.25 16.5h2M11.75 16.5h8') + c(15, 7.5, 2.6, soft) + c(9, 16.5, 2.6, soft)),
  refresh: s(p('M19.5 12a7.5 7.5 0 0 1-13.4 4.65M4.5 12a7.5 7.5 0 0 1 13.4-4.65M18.25 3.75v3.75H14.5M5.75 20.25V16.5H9.5')),
  cloud: s(p('M7.25 18.75a4.25 4.25 0 0 1-.55-8.46 5.75 5.75 0 0 1 11.05 1.02 3.75 3.75 0 0 1-.75 7.44Z', soft)),
  exportIcon: s(p('M4.25 14.75v2.5a3 3 0 0 0 3 3h9.5a3 3 0 0 0 3-3v-2.5M12 15.25V4M7.75 8.25 12 4l4.25 4.25')),
  importIcon: s(p('M4.25 14.75v2.5a3 3 0 0 0 3 3h9.5a3 3 0 0 0 3-3v-2.5M12 4v11.25M7.75 11 12 15.25 16.25 11')),
  logout: s(p('M9.75 20.25H6.75a3 3 0 0 1-3-3V6.75a3 3 0 0 1 3-3h3M15.75 16.25 20 12l-4.25-4.25M20 12H9.75')),
  warn: s(p('M10.35 4.65 3.2 17a1.9 1.9 0 0 0 1.65 2.85h14.3A1.9 1.9 0 0 0 20.8 17L13.65 4.65a1.9 1.9 0 0 0-3.3 0Z', soft) + p('M12 9.25v4') + dot(12, 16.35, 1)),

  // Rows in Settings
  pulse: s(p('M3.25 12H7l2.5-6.5 4.75 13L16.75 12h4')),
  finger: s(p('M4.75 13.25V12a7.25 7.25 0 0 1 10.9-6.26M18.25 8.4c.65 1.05 1 2.3 1 3.6v1.75M8.25 17.75c.4-1.15.6-2.35.6-3.6V12a3.15 3.15 0 0 1 6.3 0v2c0 1.85-.3 3.55-.85 5.15M12 11.75v2.5c0 2.15-.45 4.1-1.25 5.75')),
  clipboard: s(box(5.25, 5, 13.5, 15.25, 3, soft) + box(9, 3.25, 6, 3.75, 1.5, 'fill="var(--surface, #fff)"') + p('M9 11.75h6M9 15.25h3.5')),
  pinpad: s(box(3.25, 7.75, 17.5, 8.5, 3, soft) + dot(7.75, 12) + dot(12, 12) + dot(16.25, 12)),
  words: s(p('M10 7h9.25M10 12h9.25M10 17h5.75') + dot(5.5, 7) + dot(5.5, 12) + dot(5.5, 17)),
  device: s(box(6.75, 3.25, 10.5, 17.5, 2.75, soft) + p('M11 17.75h2')),
  form: s(box(3.25, 7, 17.5, 10, 3, soft) + p('M7.25 10.25v3.5M10.5 12h5.75')),
  send: s(p('M4.25 12h14.5M13 6.25 18.75 12 13 17.75')),
  globe: s(c(12, 12, 8.25, soft) + p('M3.75 12h16.5M12 3.75c2.6 2.5 3.6 5.2 3.6 8.25s-1 5.75-3.6 8.25c-2.6-2.5-3.6-5.2-3.6-8.25s1-5.75 3.6-8.25Z')),
  archive: s(p('M5.25 9.25v7.5a3 3 0 0 0 3 3h7.5a3 3 0 0 0 3-3v-7.5', soft) + box(3.75, 4.25, 16.5, 5, 1.75, soft) + p('M10 13h4')),

  // Google's own mark. Its colours are fixed.
  google: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path fill="#EA4335" d="M12 5.04c1.62 0 3.06.56 4.2 1.66l3.12-3.12C17.46 1.85 14.96.82 12 .82 7.7.82 3.98 3.28 2.18 6.86l3.66 2.84C6.71 7.03 9.14 5.04 12 5.04Z"/><path fill="#4285F4" d="M23.18 12.26c0-.92-.08-1.58-.26-2.27H12v4.3h6.44c-.13 1.08-.83 2.7-2.39 3.8l3.57 2.77c2.14-1.98 3.56-4.89 3.56-8.6Z"/><path fill="#FBBC05" d="M5.84 14.3A6.63 6.63 0 0 1 5.48 12c0-.8.13-1.58.34-2.3L2.18 6.86A11.22 11.22 0 0 0 .82 12c0 1.81.44 3.53 1.36 5.14l3.66-2.84Z"/><path fill="#34A853" d="M12 23.18c2.96 0 5.45-.98 7.28-2.65l-3.57-2.77c-.95.66-2.23 1.12-3.71 1.12-2.86 0-5.29-1.99-6.16-4.66l-3.66 2.84c1.8 3.58 5.52 6.12 9.82 6.12Z"/></svg>',
};
