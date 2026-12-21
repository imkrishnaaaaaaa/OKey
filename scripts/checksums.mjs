/**
 * Generate SHA-256 checksums for built files in dist/extension and dist/pwa.
 * Output format matches `sha256sum -c`: "<hex>  <relative-path>".
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function walk(dir) {
  const out = [];
  const items = await readdir(dir, { withFileTypes: true });
  for (const item of items) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) out.push(...await walk(full));
    else if (item.isFile()) out.push(full);
  }
  return out;
}

export async function generateChecksums(distDir = path.join(ROOT, 'dist')) {
  const targets = ['extension', 'pwa'].map((name) => path.join(distDir, name)).filter(existsSync);
  if (!targets.length) throw new Error(`No build output found in ${distDir}. Run npm run build first.`);

  const files = [];
  for (const target of targets) files.push(...await walk(target));
  files.sort((a, b) => a.localeCompare(b));

  const lines = [];
  for (const file of files) {
    const data = await readFile(file);
    const hash = createHash('sha256').update(data).digest('hex');
    const rel = path.relative(distDir, file).split(path.sep).join('/');
    lines.push(`${hash}  ${rel}`);
  }
  const outPath = path.join(distDir, 'SHA256SUMS.txt');
  await writeFile(outPath, lines.join('\n') + '\n', 'utf8');
  return { outPath, count: lines.length, lines };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { outPath, count } = await generateChecksums();
  console.log(`[checksums] wrote ${count} entries to ${path.relative(ROOT, outPath)}`);
}
