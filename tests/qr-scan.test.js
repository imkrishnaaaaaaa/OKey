import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanOtpQr } from '../src/core/qr-scan.js';

test('scanOtpQr extracts and parses otpauth://totp URI', async () => {
  class FakeDetector {
    async detect() {
      return [{ rawValue: 'otpauth://totp/GitHub:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub' }];
    }
  }
  const out = await scanOtpQr({}, { BarcodeDetectorCtor: FakeDetector });
  assert.equal(out.issuer, 'GitHub');
  assert.equal(out.account, 'alice@example.com');
  assert.equal(out.secret, 'JBSWY3DPEHPK3PXP');
});

test('scanOtpQr rejects when BarcodeDetector is missing or no QR found', async () => {
  await assert.rejects(() => scanOtpQr({}, { BarcodeDetectorCtor: undefined }), /cannot scan/);
  class EmptyDetector {
    async detect() { return []; }
  }
  await assert.rejects(() => scanOtpQr({}, { BarcodeDetectorCtor: EmptyDetector }), /No otpauth/);
});

const OTP = 'otpauth://totp/GitHub:alice?secret=JBSWY3DPEHPK3PXP&issuer=GitHub';

test('without a built-in detector (iPhone, Android app, Firefox) the reader that the web app brings is used', async () => {
  const { setQrReader, isQrScanSupported } = await import('../src/core/qr-scan.js');
  assert.equal(isQrScanSupported({}), false);
  setQrReader(async () => OTP);
  try {
    assert.equal(isQrScanSupported({}), true);
    assert.equal((await scanOtpQr(new Blob(['x']), { BarcodeDetectorCtor: undefined })).secret, 'JBSWY3DPEHPK3PXP');
    class Blind { async detect() { return []; } }
    assert.equal((await scanOtpQr(new Blob(['x']), { BarcodeDetectorCtor: Blind, decodeBlob: async () => ({}) })).issuer, 'GitHub', 'second try when the detector sees nothing');
    setQrReader(async () => 'https://example.com');
    await assert.rejects(scanOtpQr(new Blob(['x']), { BarcodeDetectorCtor: undefined }), /No otpauth/);
  } finally { setQrReader(null); }
});
