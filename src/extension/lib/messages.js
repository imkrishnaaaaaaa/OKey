/**
 * OKey Extension — Message types for popup ↔ service worker ↔ content script.
 */
export const MSG = Object.freeze({
  // Vault lifecycle (status is derived from session presence)
  UNLOCK_VAULT: 'UNLOCK_VAULT',
  GOOGLE_SIGN_IN: 'GOOGLE_SIGN_IN',

  // Settings
  GET_SETTINGS: 'GET_SETTINGS',
  UPDATE_SETTINGS: 'UPDATE_SETTINGS',

  // Clipboard
  COPY_TO_CLIPBOARD: 'COPY_TO_CLIPBOARD',
  CANCEL_CLIPBOARD_CLEAR: 'CANCEL_CLIPBOARD_CLEAR',
  PICKER_OPENED: 'PICKER_OPENED', // the content script opened its panel after a real click
  PICKER_CLOSED: 'PICKER_CLOSED',

  // Sync
  TRIGGER_SYNC: 'TRIGGER_SYNC',

  // Site detection / autofill
  GET_CURRENT_SITE: 'GET_CURRENT_SITE',
  GET_SITE_CREDENTIALS: 'GET_SITE_CREDENTIALS',
  GET_CREDENTIAL_SECRET: 'GET_CREDENTIAL_SECRET',
  TOUCH_SESSION: 'TOUCH_SESSION',
  ADD_CREDENTIAL: 'ADD_CREDENTIAL',

  // A generated password the user may still want to save (content script only)
  REMEMBER_GENERATED: 'REMEMBER_GENERATED',
  GET_GENERATED_OFFER: 'GET_GENERATED_OFFER',
  SAVE_GENERATED: 'SAVE_GENERATED',
  DISMISS_GENERATED: 'DISMISS_GENERATED',

  // Autofill session tracking
  SET_ACTIVE_FILLING_SESSION: 'SET_ACTIVE_FILLING_SESSION',
  GET_ACTIVE_FILLING_SESSION: 'GET_ACTIVE_FILLING_SESSION',
  CLEAR_ACTIVE_FILLING_SESSION: 'CLEAR_ACTIVE_FILLING_SESSION',

  // Extension windows
});
