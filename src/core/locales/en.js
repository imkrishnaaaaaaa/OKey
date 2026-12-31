/**
 * Default English UI string catalog for OKey i18n.
 * Keep strings plain, short, and free of secret values.
 */
export const EN = Object.freeze({
  'settings.biometric': 'Biometric unlock',
  'settings.autofill': 'Fill in other apps',
  'settings.autofill.hint': 'Android shows "Fill with OKey" at login boxes, and asks to save a login you typed. In Chrome, also turn on Settings > Autofill services > Autofill using another service.',
  'settings.biometric.hint': 'Quick unlock using your device fingerprint or face (PIN stays fallback).',
  'health.title': 'Vault health',
  'health.allClear': 'All clear',
  'health.duplicates': 'Duplicate logins',
  'diagnostics.title': 'Diagnostics',
  'diagnostics.optInHint': 'Local-only counters on this device. Passwords, secrets, and domains are never recorded.',
  'diagnostics.enable': 'Collect local diagnostics',
  'diagnostics.clear': 'Clear counters',
  'diagnostics.version': 'App version',
  'diagnostics.entries': 'Saved items',
  'diagnostics.lastSyncError': 'Last sync error code',
  'diagnostics.cacheSize': 'Local cache size',
  'diagnostics.none': 'None',
  'type.password': 'Login',
  'type.note': 'Note',
  'type.card': 'Card',
  'type.identity': 'Identity',
  'qr.scanImage': 'Scan QR image',
  'qr.camera': 'Scan with camera',
  'qr.cameraFailed': 'The camera scanner could not start. Use a picture of the code instead.',
  'qr.noCode': 'No otpauth:// QR code found in that image.',
});
