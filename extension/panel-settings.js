/* StreamSync panel — mode switch, connection settings, host-key guard wiring (extracted from panel.js; loaded before it, shares its global scope). */
'use strict';

/* ---------- mode switch + connection settings ---------- */

const MODES = ['off', 'host', 'listener'];

function activeMode() {
  return (state && state.settings && state.settings.mode) || 'off';
}

async function setMode(mode) {
  if (!MODES.includes(mode)) return;
  if (!state) state = { settings: {}, status: {} };
  if (!state.settings) state.settings = {};
  state.settings.mode = mode;
  renderModeUI();
  const patch = { mode };
  const room = safeValue($('room-input'), '');
  const relay = safeValue($('relay-input'), '');
  if (room) patch.room = room;
  if (relay) patch.relayOrigin = relay;
  const res = await send('streamsync:configure', { patch });
  if (res && res.error) {
    flashStatus($('status-line'), String(res.error), true);
  }
  await refresh(true);
}

function renderModeUI() {
  const mode = activeMode();
  for (const btn of document.querySelectorAll('.mode-btn')) {
    const on = btn.dataset.mode === mode;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
  }
  const applyBtn = $('save-apply');
  if (applyBtn) {
    applyBtn.textContent = mode === 'host' ? 'Start Hosting' : mode === 'listener' ? 'Join Room' : 'Save Settings';
  }
  // Secret field is host-only.
  $('secret-field').classList.toggle('hidden', mode !== 'host');
  // Role-gated sections.
  for (const el of document.querySelectorAll('.host-only')) {
    el.classList.toggle('hidden', mode !== 'host');
  }
  for (const el of document.querySelectorAll('.listener-only')) {
    el.classList.toggle('hidden', mode !== 'listener');
  }
}

async function applyConnection() {
  const room = safeValue($('room-input'), '');
  const relay = safeValue($('relay-input'), '');
  const secretEl = $('secret-input');
  const patch = { mode: activeMode(), room };
  if (relay) patch.relayOrigin = relay;
  if (activeMode() === 'host' && secretEl.value.trim()) {
    // Host-key guard: never silently replace an already-saved master key.
    const incoming = secretEl.value.trim();
    const guard = globalThis.StreamSyncHostKeyGuard;
    if (guard && !(await guard.confirmBeforeOverwrite(incoming))) return;
    patch.masterSecret = incoming;
  }
  const res = await send('streamsync:configure', { patch });
  if (res && res.error) {
    const errEl = $('error-line');
    if (errEl) {
      errEl.textContent = String(res.error);
      errEl.classList.remove('hidden');
    }
    return;
  }
  // Persisted immediately by the background; clear the secret box for safety.
  if (secretEl.value) {
    lastEditAt.set(secretEl, Date.now());
    secretEl.value = '';
  }
  flashStatus($('status-line'), 'Saved.');
  await refreshKeyGuard();
  await refresh();
}

async function generateSecret() {
  const res = await send('streamsync:generateSecret');
  if (res && res.secret) {
    const el = $('secret-input');
    el.value = res.secret;
    lastEditAt.set(el, Date.now());
    // Host-key guard: a generated key must not overwrite a saved one without
    // explicit confirmation — otherwise show it but keep the saved key.
    const guard = globalThis.StreamSyncHostKeyGuard;
    if (guard && !(await guard.confirmBeforeOverwrite(res.secret))) {
      flashStatus($('status-line'), 'Generated, but NOT saved — existing master key kept.', true);
      return;
    }
    // Persist right away so a misclick doesn't lose it.
    await send('streamsync:setSetting', { key: 'masterSecret', value: res.secret });
    const errEl = $('error-line');
    if (errEl) {
      errEl.textContent = 'Master secret generated and saved locally.';
      errEl.style.color = 'var(--accent, #7c6cff)';
      errEl.classList.remove('hidden');
    }
    await refreshKeyGuard();
  }
}

/* ---------- host-key guard wiring (shared/host-key-guard.js) ---------- */

async function refreshKeyGuard() {
  const guard = globalThis.StreamSyncHostKeyGuard;
  if (!guard) return;
  await guard.mount($('key-guard-slot'), (msg, isError) => flashStatus($('status-line'), msg, Boolean(isError)));
}

let relayValidateTimer = null;
function scheduleRelayValidate() {
  clearTimeout(relayValidateTimer);
  relayValidateTimer = setTimeout(async () => {
    const origin = safeValue($('relay-input'), '');
    const warn = $('relay-warning');
    if (!origin) {
      warn.classList.add('hidden');
      return;
    }
    const res = await send('streamsync:validateRelay', { origin });
    if (res && res.ok) {
      warn.classList.add('hidden');
    } else {
      warn.textContent = 'Not a valid http(s) origin — check for typos.';
      warn.classList.remove('hidden');
    }
    await updatePermBanner();
  }, 400);
}
