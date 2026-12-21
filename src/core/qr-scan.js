/**
 * OKey Core: Client-side QR scanning helper for 2FA otpauth:// codes.
 * Uses the native browser BarcodeDetector API when available (zero extra
 * dependencies). Falls back cleanly with a plain-English error otherwise.
 */
import { parseOtpAuthUri } from './totp.js';

export function isQrScanSupported(win = globalThis) {
  return typeof win?.BarcodeDetector === 'function';
}

/**
 * Scan an ImageBitmap/HTMLImageElement/Blob source for an otpauth:// QR code.
 * @param {ImageBitmapSource} source
 * @param {{ BarcodeDetectorCtor?: new (opts?: { formats?: string[] }) => { detect: (s: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>> }, decodeBlob?: (b: Blob) => Promise<ImageBitmapSource> }} [opts]
 */
export async function scanOtpQr(source, {
  BarcodeDetectorCtor = globalThis.BarcodeDetector,
  decodeBlob = (blob) => globalThis.createImageBitmap(blob),
} = {}) {
  if (typeof BarcodeDetectorCtor !== 'function') {
    throw new Error('Your browser cannot scan QR images directly. Paste the otpauth:// link instead.');
  }
  const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
  const target = (typeof Blob !== 'undefined' && source instanceof Blob)
    ? await decodeBlob(source)
    : source;
  const codes = await detector.detect(target);
  const raw = (codes || []).map((c) => c?.rawValue || '').find((v) => /^otpauth:\/\/totp\//i.test(v));
  if (!raw) throw new Error('No otpauth:// QR code found in that image.');
  return { rawUri: raw, ...parseOtpAuthUri(raw) };
}
