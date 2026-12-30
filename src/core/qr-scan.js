/**
 * OKey Core: Client-side QR scanning helper for 2FA otpauth:// codes.
 * Uses the browser's own BarcodeDetector when there is one. iPhones, Firefox and the
 * Android app have none, so the web app brings its own reader (src/pwa/lib/qr-reader.js).
 * The extension does not, to keep its popup small.
 */
import { buildOtpAuthUri, parseOtpAuthUri } from './totp.js';
import { isMigrationLink, onlyAccount } from './otp-migration.js';

/** @type {((blob: Blob) => Promise<string|null>) | null} */
let reader = null;
/** @param {((blob: Blob) => Promise<string|null>) | null} fn returns the text of the QR code in a picture, or null */
export function setQrReader(fn) { reader = fn; }

export function isQrScanSupported(win = globalThis) {
  return !!reader || typeof win?.BarcodeDetector === 'function';
}

const isOtp = (text) => /^otpauth:\/\/totp\//i.test(text || '') || isMigrationLink(text);

/**
 * The text of the 2FA QR code in a picture, or '' when there is none.
 * @param {ImageBitmapSource} source
 * @param {{ BarcodeDetectorCtor?: new (opts?: { formats?: string[] }) => { detect: (s: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>> }, decodeBlob?: (b: Blob) => Promise<ImageBitmapSource> }} [opts]
 */
export async function readOtpQr(source, {
  BarcodeDetectorCtor = globalThis.BarcodeDetector,
  decodeBlob = (blob) => globalThis.createImageBitmap(blob),
} = {}) {
  const isBlob = typeof Blob !== 'undefined' && source instanceof Blob;
  if (typeof BarcodeDetectorCtor !== 'function' && !(reader && isBlob)) {
    throw new Error('Your browser cannot scan QR images directly. Paste the otpauth:// link instead.');
  }
  let raw = '';
  if (typeof BarcodeDetectorCtor === 'function') {
    const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
    const bitmap = isBlob ? await decodeBlob(source) : null;
    try {
      const codes = await detector.detect(bitmap || source);
      raw = (codes || []).map((c) => c?.rawValue || '').find(isOtp) || '';
    } finally {
      /** @type {any} */ (bitmap)?.close?.();
    }
  }
  if (!raw && reader && isBlob) raw = await reader(source) || '';
  return isOtp(raw) ? raw : '';
}

/** Read a picture with the 2FA code of one account. */
export const scanOtpQr = async (source, opts) => otpFromQrText(await readOtpQr(source, opts));

/** @param {string} raw the text of a QR code. Throws when it is not a 2FA code. */
export function otpFromQrText(raw) {
  if (!isOtp(raw)) throw new Error('No otpauth:// QR code found in that image.');
  if (!isMigrationLink(raw)) return { rawUri: raw, ...parseOtpAuthUri(raw) };
  const one = onlyAccount(raw);
  return { rawUri: buildOtpAuthUri(one), ...one };
}
