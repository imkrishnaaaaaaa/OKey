import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { generateChecksums } from '../scripts/checksums.mjs';

test('generateChecksums writes sorted SHA-256 lines for dist/extension and dist/pwa', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okey-sums-'));
  try {
    await mkdir(path.join(dir, 'extension'), { recursive: true });
    await mkdir(path.join(dir, 'pwa'), { recursive: true });
    await writeFile(path.join(dir, 'extension', 'manifest.json'), '{"a":1}\n');
    await writeFile(path.join(dir, 'pwa', 'index.html'), '<h1>ok</h1>\n');

    const { outPath, count, lines } = await generateChecksums(dir);
    assert.equal(count, 2);
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^[0-9a-f]{64}  extension\/manifest\.json$/);
    assert.match(lines[1], /^[0-9a-f]{64}  pwa\/index\.html$/);
    assert.equal(await readFile(outPath, 'utf8'), lines.join('\n') + '\n');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
