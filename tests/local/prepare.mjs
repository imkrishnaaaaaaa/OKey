/**
 * Make a copy of OKey that talks only to the Firebase emulators on this computer, and build it.
 * The real src/lib/firebase-config.local.js is never copied.
 * Usage: node tests/local/prepare.mjs <empty folder>
 */
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');

export function prepare(dir) {
  mkdirSync(dir, { recursive: true });
  for (const name of ['src', 'styles', 'docs', 'android', 'package.json', 'capacitor.config.json', 'build.mjs', 'build-config.mjs', 'build-pages.mjs', 'build-id.mjs']) {
    cpSync(path.join(ROOT, name), path.join(dir, name), {
      recursive: true,
      filter: (file) => !file.endsWith('.local.js') && !/\/android\/(\.gradle|app\/build)(\/|$)/.test(file),
    });
  }
  if (!existsSync(path.join(dir, 'node_modules'))) symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));
  cpSync(path.join(ROOT, 'tests/local/firebase-config.js'), path.join(dir, 'src/lib/firebase-config.local.js'));

  // The page may only connect to addresses in its policy, so the emulators are added in the copy.
  const page = path.join(dir, 'src/pwa/index.html');
  const html = readFileSync(page, 'utf8');
  const open = html.replace("connect-src 'self'", "connect-src 'self' http://localhost:8080 http://localhost:9099");
  if (open === html) throw new Error('index.html has no connect-src to extend');
  writeFileSync(page, open);

  execFileSync('node', ['build.mjs'], { cwd: dir, stdio: 'pipe' });
  return dir;
}

if (process.argv[1] === import.meta.filename) {
  if (!process.argv[2]) throw new Error('Say which folder to build in');
  console.log(prepare(path.resolve(process.argv[2])));
}
