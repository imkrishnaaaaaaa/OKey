/**
 * OKey — Core: Constants & configuration defaults
 *
 * Single source of truth for tunables shared across the extension and PWA.
 * Platform-agnostic (no chrome.*, no DOM).
 */

export const APP = Object.freeze({
  NAME: 'OKey',
  VERSION: '2.3.0',
  SCHEMA_VERSION: '1.0.0',
  /** Bumped when the at-rest vault container format changes. */
  VAULT_FORMAT_VERSION: 2,
  /** Bumped when an individual entry's schema changes. */
  ENTRY_SCHEMA_VERSION: 1,
  MAX_ENTRIES: 10000,
  MAX_PASSWORD_HISTORY: 10,
  MAX_ATTACHMENT_BYTES: 32000,
  MAX_ATTACHMENTS: 3,
  MAX_SITE_NAME_LENGTH: 30,
});

/**
 * Key Derivation Function parameters.
 *
 * Argon2id is preferred (memory-hard, GPU/ASIC resistant). PBKDF2 is the
 * fallback when WASM is unavailable. Parameters are persisted per-vault so a
 * vault created on a strong device still verifies on a weaker one.
 */
export const KDF = Object.freeze({
  ARGON2_TIME: 3,            // iterations (t)
  ARGON2_MEMORY_KIB: 65536,  // 64 MiB (m)
  ARGON2_PARALLELISM: 1,     // single lane — deterministic across platforms
  ARGON2_HASH_LENGTH: 32,    // 256-bit output
  PBKDF2_ITERATIONS: 600000, // OWASP 2024 for PBKDF2-HMAC-SHA256
  PBKDF2_HASH: 'SHA-256',
  SALT_LENGTH: 32,
});

/** AES-GCM symmetric encryption constants. */
export const CRYPTO = Object.freeze({
  ALGORITHM: 'AES-GCM',
  KEY_LENGTH: 256,
  IV_LENGTH: 12,   // 96-bit nonce (GCM recommended)
  TAG_LENGTH: 128, // 128-bit auth tag (bits)
  SALT_LENGTH: 32,
});

/** Auto-lock (seconds), clipboard, and session security defaults. */
export const SECURITY = Object.freeze({
  DEFAULT_AUTO_LOCK_SECONDS: 300,
  MIN_AUTO_LOCK_SECONDS: 30,
  MAX_AUTO_LOCK_SECONDS: 1800,
  PWA_RELOAD_KEY_SECONDS: 120, // how long the PWA keeps the unlock key in sessionStorage so a reload does not ask for the PIN
  /** Re-open popup within this window → restore unlocked session without re-typing. */
  DEFAULT_CLIPBOARD_CLEAR_SECONDS: 30,
  MIN_CLIPBOARD_CLEAR_SECONDS: 10,
  MAX_CLIPBOARD_CLEAR_SECONDS: 120,
  IDLE_DETECTION_INTERVAL: 15,
  MIN_MASTER_PASSWORD_LENGTH: 4, // 4-digit PIN
  MAX_FAILED_UNLOCKS: 30,
  WARN_FAILED_UNLOCKS: 25,
});

/** Sync timing and retry strategy. */
export const SYNC = Object.freeze({
  DEFAULT_INTERVAL_MINUTES: 1440, // 24h
  MIN_INTERVAL_MINUTES: 15,
  MAX_INTERVAL_MINUTES: 10080,    // 7 days (must be ≥ DEFAULT; previously 60 — bug)
  TOMBSTONE_RETENTION_DAYS: 30,
  ALARM_NAME: 'okey-sync',
  AUTO_LOCK_ALARM: 'okey-auto-lock',
  CLIPBOARD_ALARM: 'okey-clipboard-clear',
  SOON_ALARM: 'okey-sync-soon', // one sync shortly after a change in the popup
  DRAFT_ALARM: 'okey-draft-sweep', // drops logins the user did not answer about
});

/** TOTP defaults (RFC 6238). */
export const TOTP = Object.freeze({
  DEFAULT_PERIOD: 30,
  DEFAULT_DIGITS: 6,
  DEFAULT_ALGORITHM: 'SHA-1',
  /** Accept codes ±1 step to tolerate clock skew when validating. */
});

/** Password generator defaults. */
export const PASSWORD_GEN = Object.freeze({
  DEFAULT_LENGTH: 20,
  MIN_LENGTH: 8,
  MAX_LENGTH: 128,
  DEFAULT_UPPERCASE: true,
  DEFAULT_LOWERCASE: true,
  DEFAULT_NUMBERS: true,
  DEFAULT_SYMBOLS: true,
  SYMBOL_SET: '!@#$%^&*()_+-=[]{}|;:,.<>?',
  PASSPHRASE_DEFAULT_WORDS: 5,
  PASSPHRASE_SEPARATOR: '-',
});

/** User settings synced via the cloud (non-sensitive). */
export const DEFAULT_SETTINGS = Object.freeze({
  autoLockTimeout: SECURITY.DEFAULT_AUTO_LOCK_SECONDS,
  clipboardClearTimeout: SECURITY.DEFAULT_CLIPBOARD_CLEAR_SECONDS,
  biometricEnabled: false,
  syncIntervalMinutes: SYNC.DEFAULT_INTERVAL_MINUTES,
  breachCheckEnabled: false,
  diagnosticsEnabled: false,
  autoSubmitEnabled: true, // a click on the lock icon is a deliberate action, so OKey presses Next or Sign in after it fills
  autoFillSingleMatch: false,
  offerToSave: true, // ask to save a login the user typed on a site. Nothing is saved without a click.
  faviconsEnabled: false,
  theme: 'light',
  passwordGeneratorDefaults: {
    length: PASSWORD_GEN.DEFAULT_LENGTH,
    uppercase: PASSWORD_GEN.DEFAULT_UPPERCASE,
    lowercase: PASSWORD_GEN.DEFAULT_LOWERCASE,
    numbers: PASSWORD_GEN.DEFAULT_NUMBERS,
    symbols: PASSWORD_GEN.DEFAULT_SYMBOLS,
  },
});

/**
 * Storage keys (clean-slate `okey_` namespace).
 */
export const STORAGE_KEYS = Object.freeze({
  VAULT_DATA: 'okey_vault',
  VAULT_SALT: 'okey_salt',
  KDF_PARAMS: 'okey_kdf_params',
  WRAPPED_BY_MASTER: 'okey_wrapped_master',
  WRAPPED_BY_RECOVERY: 'okey_wrapped_recovery',
  LAST_RECOVERY_CHECK_AT: 'okey_last_recovery_check', // when the user last proved they still have the 24 words
  RECOVERY_VERSION: 'okey_recovery_version', // counts new recovery keys, so sync can tell which wrap is newer
  VAULT_METADATA: 'okey_metadata',
  SETTINGS: 'okey_settings',
  LEGACY_OFFLINE_QUEUE: 'okey_offline_queue', // no longer written. Only deleted from old installs.
  LAST_SYNC_AT: 'okey_last_sync',
  SYNC_STATE_KEYS: 'okey_sync_state_keys', // names of the per-account cursor and ledger keys, so a wipe can remove them
  RECENTS: 'okey_recents',
  THEME: 'okey_theme',
  SETUP_COMPLETE: 'okey_setup_complete',
  FAVICON_CACHE: 'okey_favicon_cache',
  BREACH_CACHE: 'okey_breach_cache',
  BIOMETRIC_CRED_ID: 'okey_biometric_cred_id',
  BIOMETRIC_WRAPPED: 'okey_biometric_wrapped',
  SCHEMA_MIGRATED: 'okey_schema_migrated',
  FAILED_UNLOCK_ATTEMPTS: 'okey_failed_unlocks',
  PIN_UI_FAILURES: 'okey_pin_ui_failures',
  PIN_LOCKED_UNTIL: 'okey_pin_locked_until',
  DEVICE_ID: 'okey_device_id',
  DIAGNOSTICS_LOG: 'okey_diagnostics_log',
  REKEY_CLOUD_PENDING: 'okey_rekey_cloud_pending',
  REKEY_PREVIOUS_KEYS: 'okey_rekey_previous_keys',
  KEY_CHECK: 'okey_key_check', // lets an old key be told from the right one
  SETTINGS_PENDING: 'okey_settings_pending', // a settings change the cloud does not have yet
  NEVER_SAVE: 'okey_never_save', // hashes of the sites where the user wants no offer to save a login
  APP_LINKS: 'okey_app_links', // Android autofill: which login the user picked for which app
});

export const ENTRY_TYPES = Object.freeze({
  PASSWORD: 'password',
  TOTP: 'totp',
  NOTE: 'note',
  CARD: 'card',
  IDENTITY: 'identity',
});

