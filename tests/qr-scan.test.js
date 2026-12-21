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
