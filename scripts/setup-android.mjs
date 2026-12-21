#!/usr/bin/env node
/**
 * Check Android / Capacitor prerequisites and print (or execute with --init)
 * the exact setup steps on your personal computer.
 */
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const runInit = process.argv.includes('--init');

function hasCmd(cmd) {
  try {
    execFileSync('which', [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const checks = [
  ['Node.js', hasCmd('node')],
  ['Java (JDK 17+)', hasCmd('java')],
  ['Android SDK', existsSync(process.env.ANDROID_HOME || join(homedir(), 'Library', 'Android', 'sdk')) || existsSync(join(homedir(), 'Android', 'Sdk'))],
  ['Built PWA (dist/pwa)', existsSync(join(root, 'dist', 'pwa', 'index.html'))],
  ['Capacitor config', existsSync(join(root, 'capacitor.config.json'))],
  ['Capacitor packages', existsSync(join(root, 'node_modules', '@capacitor', 'core'))],
  ['Android folder', existsSync(join(root, 'android'))],
];

for (const [label, ok] of checks) {
  console.log(`${ok ? 'ok  ' : 'miss'} ${label}`);
}

if (!runInit) {
  console.log('\nNext steps on your personal PC:');
  console.log('1. npm run build:pwa');
  console.log('2. npm install @capacitor/core @capacitor/app && npm install -D @capacitor/cli @capacitor/android');
  console.log('3. npx cap add android');
  console.log('4. npx cap sync android');
  console.log('5. npx cap open android  (build debug APK or signed release AAB)');
  process.exit(0);
}

if (!existsSync(join(root, 'node_modules', '@capacitor', 'core'))) {
  console.error('\nCapacitor packages are not installed yet. Run step 2 above with internet access.');
  process.exit(1);
}

if (!existsSync(join(root, 'android'))) {
  execFileSync('npx', ['cap', 'add', 'android'], { cwd: root, stdio: 'inherit' });
}
execFileSync('npx', ['cap', 'sync', 'android'], { cwd: root, stdio: 'inherit' });
console.log('\nAndroid project synced. Open it with: npx cap open android');
