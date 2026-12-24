/**
 * Which Firebase config does the build use?
 *
 * src/lib/firebase-config.js is committed and holds placeholders, so a fresh clone
 * and CI always build. Real values go in src/lib/firebase-config.local.js, which
 * git ignores. When that file exists, the build uses it instead. Tests import the
 * placeholder file directly and never see the local one.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const localPath = (root) => path.join(root, 'src/lib/firebase-config.local.js');

/** @returns {'local'|'placeholder'} */
export const configInUse = (root) => (existsSync(localPath(root)) ? 'local' : 'placeholder');

/** Read authDomain from the active Firebase config file, or '' if placeholder/missing. */
export function firebaseAuthDomain(root) {
  const file = existsSync(localPath(root)) ? localPath(root) : path.join(root, 'src/lib/firebase-config.js');
  if (!existsSync(file)) return '';
  const match = readFileSync(file, 'utf8').match(/authDomain\s*:\s*['"]([^'"]+)['"]/);
  const host = match?.[1]?.trim() || '';
  if (!host || /YOUR_/i.test(host) || !/^[a-z0-9.-]+$/i.test(host)) return '';
  return host;
}

/** esbuild plugin: send every import of firebase-config.js to the local file, when there is one. */
export function localConfigPlugin(root) {
  return {
    name: 'okey-local-config',
    setup(build) {
      build.onResolve({ filter: /(^|\/)firebase-config\.js$/ }, (args) => {
        if (!existsSync(localPath(root))) return null;
        return { path: localPath(root) };
      });
    },
  };
}

/**
 * Files the built extension names but does not contain. The manifest points at
 * them, and so do the extension pages (script and stylesheet tags). A renamed
 * source file must fail the build, not ship a broken extension.
 * @returns {string[]} paths relative to the folder
 */
export function missingExtensionFiles(dir) {
  const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const want = new Set([
    manifest.action?.default_popup,
    manifest.background?.service_worker,
    ...Object.values(manifest.icons || {}),
    ...(manifest.content_scripts || []).flatMap((c) => [...(c.js || []), ...(c.css || [])]),
    ...(manifest.web_accessible_resources || []).flatMap((r) => r.resources),
    manifest.default_locale && `_locales/${manifest.default_locale}/messages.json`,
  ].filter(Boolean));
  for (const page of [...want].filter((f) => f.endsWith('.html'))) {
    const file = path.join(dir, page);
    if (!existsSync(file)) continue;
    const html = readFileSync(file, 'utf8');
    for (const [, ref] of html.matchAll(/(?:src|href)="([^":#?]+\.(?:js|css))"/g)) {
      // A URL cannot climb above the extension root, so '/' first, like the browser does.
      want.add(path.posix.normalize('/' + path.posix.join(path.posix.dirname(page), ref)).slice(1));
    }
  }
  want.add('offscreen/offscreen.html'); // opened by name from the service worker
  return [...want].filter((f) => !existsSync(path.join(dir, f)));
}
