import { h } from './kit.js';
import { nativePlugin } from '../core/native.js';
import { bytesToBase64 } from '../core/encoding.js';

// Android adds an ending of its own when the type and the name do not match (okey-backup.json.txt).
const TYPES = { json: 'application/json', csv: 'text/csv' };

/**
 * Give the user a file. A browser downloads it. The Android app ignores downloads
 * without an error, so there the phone's own "Save as" screen opens instead.
 * @param {string} name
 * @param {string|Uint8Array} content
 * @returns {Promise<boolean>} false when the user closed "Save as" without saving
 */
export async function saveFile(name, content, mime = TYPES[name.split('.').pop()] || 'text/plain') {
  const app = nativePlugin();
  if (app) {
    const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
    return !!(await app.saveFile({ name, mime, dataBase64: bytesToBase64(bytes) }))?.saved;
  }
  const url = URL.createObjectURL(new Blob([/** @type {BlobPart} */ (content)], { type: mime }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
