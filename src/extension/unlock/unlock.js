/**
 * OKey Extension — Unlock iframe controller.
 *
 * Runs as an extension page inside a cross-origin iframe: page scripts can
 * neither read the PIN input nor forge chrome.runtime messages. Talks to the
 * service worker directly; tells the host page only "unlocked".
 */

import { unlockWait } from '../background/unlock-gate.js';

const pin = /** @type {HTMLInputElement} */ (document.getElementById('pin'));
const err = document.getElementById('err');
let busy = false;

pin.addEventListener('input', () => {
  pin.value = pin.value.replace(/[^0-9]/g, '').slice(0, 4);
  if (pin.value.length === 4) submit();
});

pin.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    parent.postMessage({ type: 'okey-unlock-close' }, location.ancestorOrigins?.[0] || '*');
  }
});

function setStatus(text, isError) {
  err.style.color = isError ? '#ef5e73' : '#6b6b78';
  err.textContent = text;
}

const UNLOCK_TIMEOUT_MS = 65_000;

function parentTarget() {
  const origin = location.ancestorOrigins?.[0];
  return origin && origin !== 'null' ? origin : '*';
}

function sendUnlock(pinValue) {
  return Promise.race([
    chrome.runtime.sendMessage({ type: 'UNLOCK_VAULT', pin: pinValue }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('TIMEOUT')), UNLOCK_TIMEOUT_MS)),
  ]);
}

async function submit() {
  if (busy || pin.value.length < 4) return;
  busy = true;
  pin.disabled = true;
  // From the third wrong PIN on the worker waits before the next try (4 s, up to 60 s). Count down, so it does not look stuck.
  const until = Date.now() + await unlockWait(chrome.storage.session).catch(() => 0);
  const say = () => {
    const left = Math.ceil((until - Date.now()) / 1000);
    if (left > 0) setStatus(`Wrong PIN before. Checking in ${left} s…`, false);
    else setStatus(Date.now() - until > 3000 ? 'Still working. This computer is busy…' : 'Unlocking…', false);
  };
  say();
  const slowNote = setInterval(say, 250);
  let ok = false;
  try {
    const res = await sendUnlock(pin.value);
    clearInterval(slowNote);
    if (res?.success) {
      ok = true;
      // Tell only the page that embeds this frame, not any window that might be listening.
      parent.postMessage({ type: 'okey-unlock-success' }, parentTarget());
      // If the host page didn't close this frame right away, don't stay stuck on "Unlocking…".
      setTimeout(() => {
        busy = false;
        pin.disabled = false;
        pin.value = '';
        setStatus('Unlocked. Click the OKey icon again.', false);
      }, 1000);
      return;
    }
    setStatus(res?.error || 'Incorrect PIN', true);
    shake();
  } catch (e) {
    clearInterval(slowNote);
    setStatus(
      e?.message === 'TIMEOUT'
        ? 'Unlock took too long. Wait a moment and try again.'
        : 'Could not reach OKey',
      true,
    );
    shake();
  } finally {
    clearInterval(slowNote);
    if (!ok) {
      busy = false;
      pin.disabled = false;
      pin.value = '';
      pin.focus();
    }
  }
}

function shake() {
  pin.classList.remove('shake');
  void pin.offsetWidth; // restart animation
  pin.classList.add('shake');
}

pin.focus();
