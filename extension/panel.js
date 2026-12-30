/* StreamSync panel — pure DOM (createElement/textContent only). */
'use strict';

/* Cross-browser extension API handle: Firefox exposes `browser` natively;
 * Chromium MV3 also exposes a promise-based `browser`, but fall back to
 * `chrome` so storage / tabs / runtime / action APIs behave identically. */
const ext = globalThis.browser ?? globalThis.chrome;

const SHORT_LINK_BASE = 'https://streamsync-web.streamsync-app.workers.dev/r/';
const WEB_ORIGIN = 'https://streamsync-web.streamsync-app.workers.dev';
const DEFAULT_RELAY_ORIGIN = 'https://streamsync-relay.streamsync-app.workers.dev';
const OPTIONAL_ORIGINS = ['http://localhost/*', 'http://127.0.0.1/*'];

/* ---------- tiny DOM helpers ---------- */

const $ = (id) => document.getElementById(id);

function make(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function clearEl(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  const mm = String(h > 0 ? m % 60 : m);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for popup clipboard restrictions.
    try {
      const ta = make('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

function send(type, extra) {
  return ext.runtime.sendMessage({ type, ...(extra || {}) });
}

/* ---------- focus guard: never clobber user typing ---------- */

const lastEditAt = new Map(); // element -> timestamp of last user input

function trackEdits(el) {
  el.addEventListener('input', () => lastEditAt.set(el, Date.now()));
  el.addEventListener('change', () => lastEditAt.set(el, Date.now()));
}

function isProtected(el) {
  if (!el) return true;
  if (document.activeElement === el) return true;
  const t = lastEditAt.get(el);
  return typeof t === 'number' && Date.now() - t < 1500;
}

/** Set an input's value only when the user is not typing into it. */
function safeSetValue(el, value) {
  if (!el || isProtected(el)) return false;
  const str = value === null || value === undefined ? '' : String(value);
  if (el.value !== str) el.value = str;
  return true;
}

function safeSetChecked(el, checked) {
  if (!el) return;
  const want = Boolean(checked);
  if (el.checked !== want) el.checked = want;
}

/* ---------- app state ---------- */

let state = null;          // last getState payload
let refreshTimer = null;
let lastRefreshAt = 0;

/* ---------- optional-permission banner (localhost relays) ---------- */

function isLocalhostOrigin(origin) {
  try {
    const u = new URL(origin);
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

async function updatePermBanner() {
  const banner = $('perm-banner');
  if (!banner) return;
  const relay = safeValue($('relay-input'), state && state.settings ? state.settings.relayOrigin : '');
  if (!isLocalhostOrigin(relay)) {
    banner.classList.add('hidden');
    return;
  }
  let granted = false;
  try {
    granted = await ext.permissions.contains({ origins: OPTIONAL_ORIGINS });
  } catch {
    granted = true; // non-Firefox: permissions API unavailable, assume fine.
  }
  banner.classList.toggle('hidden', granted);
}

async function requestPerms() {
  try {
    const ok = await ext.permissions.request({ origins: OPTIONAL_ORIGINS });
    if (ok) {
      $('perm-banner').classList.add('hidden');
      flashStatus($('status-line'), 'Local relay permissions granted.');
    }
  } catch {
    flashStatus($('status-line'), 'Could not request permissions.', true);
  }
}

function safeValue(el, fallback) {
  if (!el) return fallback;
  return el.value.trim();
}

/* ---------- misc UI helpers ---------- */

let flashTimer = null;
function flashStatus(el, text, isError) {
  if (!el) return;
  el.textContent = text;
  el.style.color = isError ? 'var(--danger)' : '';
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    el.textContent = '';
    el.style.color = '';
  }, 4000);
}

function switchTab(name) {
  for (const tab of document.querySelectorAll('.tab')) {
    tab.classList.toggle('active', tab.dataset.tab === name);
  }
  for (const panel of document.querySelectorAll('.tab-panel')) {
    const on = panel.id === `tab-${name}`;
    panel.classList.toggle('active', on);
    panel.classList.toggle('hidden', !on);
  }
  if (name === 'directory') refreshDirectory();
}

/* v2.4: the background saves a panelTab preference during web-PWA handoff
 * (always 'now' — open on Now Playing in Listener mode). Apply it once, on
 * the first state payload, so the panel opens where the user expects. */
const PANEL_TABS = ['now', 'friends', 'directory', 'queue', 'settings'];
let panelTabApplied = false;
function applyPanelTabPref() {
  if (panelTabApplied || !state || !state.settings) return;
  const pref = state.settings.panelTab;
  if (PANEL_TABS.includes(pref)) {
    panelTabApplied = true;
    switchTab(pref);
  }
}

/* ---------- render everything ---------- */

let lastReactionSig = '';

function renderAll() {
  renderConnPill();
  renderStatusLine();
  renderModeUI();
  renderSettings();
  renderNowPlaying();
  renderFriends();
  renderQueue();
  renderSessionHistory();
  updateAutoplayHint();
  renderSuggestions();

  const s = (state && state.settings) || {};
  const sig = `${activeMode()}|${Boolean(s.allowSpicyEmotes)}`;
  if (sig !== lastReactionSig) {
    lastReactionSig = sig;
    renderReactions();
  }
  if (dirRooms.length || !$('dir-list').childElementCount) renderDirectory();
  updatePermBanner();
}

let pendingRefresh = false;
async function refresh(force) {
  const now = Date.now();
  if (!force && now - lastRefreshAt < 300) {
    if (!pendingRefresh) {
      pendingRefresh = true;
      setTimeout(() => {
        pendingRefresh = false;
        refresh(true);
      }, 320);
    }
    return;
  }
  lastRefreshAt = now;
  try {
    const res = await send('streamsync:getState');
    if (res && !res.error) {
      state = res;
      applyPanelTabPref();
      renderAll();
    }
  } catch {
    /* background not ready yet */
  }
}

/* ---------- init ---------- */

function init() {
  buildTagSelect();
  bindConnection();
  bindNowPlaying();
  bindSettings();
  bindTabsAndLists();
  bindFriendsControls();
  bindSessionHistoryControls();
  bindDirectoryRelay();
  bindRelayOrigin();
  bindHintsButton();
  bindPinButton();
  renderReactions();
  bindSetupOverlay();
  bindCustomTooltips();
  refreshKeyGuard(); // "Master Key Saved" card + Copy/Backup (no-op if absent)
  if ($('relay-input') && !$('relay-input').value) $('relay-input').value = DEFAULT_RELAY_ORIGIN;
  if ($('dir-relay-input') && !$('dir-relay-input').value) $('dir-relay-input').value = DEFAULT_RELAY_ORIGIN;

  refresh(true);
  // Progress ticker between snapshots.
  setInterval(tickNowPlaying, 500);
  // Poll state; storage pushes give near-instant updates too.
  setInterval(() => {
    if (document.visibilityState !== 'hidden') refresh();
  }, 1500);

  ext.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.status || changes.settings) refresh();
  });
}

init();
