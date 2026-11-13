import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { localConfigPlugin, configInUse } from '../build-config.mjs';

/** A tiny project: src/lib/firebase-config.js (placeholder) used by src/app.js. */
async function project({ withLocal }) {
  const root = await mkdtemp(path.join(tmpdir(), 'okey-cfg-'));
  await mkdir(path.join(root, 'src/lib'), { recursive: true });
  await writeFile(path.join(root, 'src/lib/firebase-config.js'), "export const KEY = 'PLACEHOLDER';\n");
  if (withLocal) await writeFile(path.join(root, 'src/lib/firebase-config.local.js'), "export const KEY = 'REAL-LOCAL';\n");
  await writeFile(path.join(root, 'src/lib/firebase.js'), "import { KEY } from './firebase-config.js';\nexport const key = KEY;\n");
  await writeFile(path.join(root, 'src/app.js'), "import { key } from './lib/firebase.js';\nconsole.log(key);\n");
  return root;
}

async function bundle(root) {
  const out = await esbuild.build({
    entryPoints: [path.join(root, 'src/app.js')], bundle: true, write: false, format: 'esm',
    plugins: [localConfigPlugin(root)], logLevel: 'silent',
  });
  return out.outputFiles[0].text;
}

test('the build uses the local config when the file exists', async () => {
  const root = await project({ withLocal: true });
  const code = await bundle(root);
  assert.match(code, /REAL-LOCAL/);
  assert.doesNotMatch(code, /PLACEHOLDER/);
  assert.equal(configInUse(root), 'local');
});

test('the build uses the committed placeholder when there is no local file', async () => {
  const root = await project({ withLocal: false });
  const code = await bundle(root);
  assert.match(code, /PLACEHOLDER/);
  assert.equal(configInUse(root), 'placeholder');
});

test('missingExtensionFiles reports a file the manifest or a page names but the build lacks', async () => {
  const { missingExtensionFiles } = await import('../build-config.mjs');
  const dir = await mkdtemp(path.join(tmpdir(), 'okey-ext-'));
  await mkdir(path.join(dir, 'popup'), { recursive: true });
  await mkdir(path.join(dir, 'offscreen'), { recursive: true });
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify({
    action: { default_popup: 'popup/popup.html' },
    background: { service_worker: 'background/service-worker.js' },
  }));
  await writeFile(path.join(dir, 'popup/popup.html'), '<link href="popup.css" rel="stylesheet"><script src="popup.js"></script>');
  await writeFile(path.join(dir, 'offscreen/offscreen.html'), '');
  await writeFile(path.join(dir, 'popup/popup.js'), '');
  assert.deepEqual(missingExtensionFiles(dir).sort(), ['background/service-worker.js', 'popup/popup.css']);
});
