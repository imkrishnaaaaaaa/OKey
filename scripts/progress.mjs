/**
 * Count the checkboxes in BACKLOG.md and write the progress table at its top.
 * Usage: npm run progress   (after ticking a box)
 */
import { readFileSync, writeFileSync } from 'node:fs';

const FILE = new URL('../BACKLOG.md', import.meta.url);
const START = '<!-- progress:start (npm run progress writes this part) -->';
const END = '<!-- progress:end -->';

const text = readFileSync(FILE, 'utf8');
const rows = text.split(/^## /m).slice(1).map((part) => ({
  name: part.split('\n', 1)[0].trim(),
  done: (part.match(/^\s*- \[x\]/gim) || []).length,
  open: (part.match(/^\s*- \[ \]/gm) || []).length,
})).filter((r) => r.done + r.open);
rows.push({ name: '**Total**', done: rows.reduce((n, r) => n + r.done, 0), open: rows.reduce((n, r) => n + r.open, 0) });

const line = ({ name, done, open }) => {
  const share = done / (done + open);
  const filled = Math.floor(share * 20); // rounds down, so a full bar means done
  return `| ${name} | \`${'#'.repeat(filled)}${'.'.repeat(20 - filled)}\` | ${Math.floor(share * 100)}% | ${done} | ${open} |`;
};
const table = ['| Section | Progress | | Done | Open |', '|---|---|---:|---:|---:|', ...rows.map(line)].join('\n');

const from = text.indexOf(START);
const to = text.indexOf(END);
if (from < 0 || to < from) throw new Error('BACKLOG.md has lost its progress markers');
writeFileSync(FILE, `${text.slice(0, from)}${START}\n${table}\n${text.slice(to)}`);
console.log(table);
