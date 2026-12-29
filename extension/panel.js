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

/* ---------- share links (mirror web/app.js buildRoomUrl) ---------- */

function currentRoom() {
  return (state && state.settings && state.settings.room) || safeValue($('room-input'), '');
}

function currentRelay() {
  const r = (state && state.settings && state.settings.relayOrigin) || safeValue($('relay-input'), '');
  return r || DEFAULT_RELAY_ORIGIN;
}

function buildShortLink() {
  const room = currentRoom();
  if (!room) return '';
  let url = `${SHORT_LINK_BASE}${encodeURIComponent(room)}`;
  const relay = currentRelay();
  if (relay && relay !== DEFAULT_RELAY_ORIGIN) {
    url += `?relay=${encodeURIComponent(relay)}`;
  }
  return url;
}

function buildDiscordMessage() {
  const room = currentRoom();
  const url = buildShortLink();
  if (!room || !url) return '';
  return `🎧 **StreamSync — Room: ${room}** — Listen in sync (iOS / Android / Web / Desktop): ${url}`;
}

function buildWebListenerUrl() {
  const room = currentRoom();
  const relay = currentRelay();
  const u = new URL(WEB_ORIGIN);
  if (room) u.searchParams.set("room", room);
  if (relay && relay !== DEFAULT_RELAY_ORIGIN) u.searchParams.set("relay", relay);
  return u.toString();
}

function buildOverlayUrl() {
  const room = currentRoom();
  if (!room) return '';
  let url = `${WEB_ORIGIN}/overlay.html?room=${encodeURIComponent(room)}`;
  const relay = currentRelay();
  if (relay && relay !== DEFAULT_RELAY_ORIGIN) {
    url += `&relay=${encodeURIComponent(relay)}`;
  }
  return url;
}

/* ---------- Host / Listener / Interface settings ---------- */

const TEXT_SETTINGS = [
  ['set-discord', 'discordUrl'],
  ['set-stream', 'streamUrl'],
  ['set-webhook', 'webhookUrl'],
  ['set-nickname', 'nickname'],
];

const CHECK_SETTINGS = [
  ['stream-mode', 'streamMode'],
  ['set-saverelay', 'saveRelay'],
  ['set-listed', 'listed'],
  ['set-allow-suggestions', 'allowSuggestions'],
  ['set-allow-queue', 'allowQueue'],
  ['set-spicy', 'allowSpicyEmotes'],
  ['set-syncvol', 'syncHostVolume'],
  ['set-vod', 'recordVod'],
  ['set-followvol', 'followHostVolume'],
  ['q-autoplay', 'autoPlayQueue'],
  ['set-hide-setup', 'hideSetupOverlay'],
];

const debounceTimers = new Map(); // key -> timer

function setSettingDebounced(key, value) {
  clearTimeout(debounceTimers.get(key));
  debounceTimers.set(
    key,
    setTimeout(async () => {
      const res = await send('streamsync:setSetting', { key, value });
      if (res && res.error) flashStatus($('status-line'), String(res.error), true);
      else await refresh();
    }, 600),
  );
}

async function setSettingNow(key, value) {
  const res = await send('streamsync:setSetting', { key, value });
  if (res && res.error) flashStatus($('status-line'), String(res.error), true);
  else await refresh();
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

/* ---------- wiring ---------- */

function bindSettings() {
  for (const [id, key] of CHECK_SETTINGS) {
    $(id).addEventListener('change', (ev) => setSettingNow(key, ev.target.checked));
  }
  for (const [id, key] of TEXT_SETTINGS) {
    const el = $(id);
    trackEdits(el);
    el.addEventListener('input', () => setSettingDebounced(key, el.value.trim()));
  }

  $('set-tag').addEventListener('change', (ev) => setSettingNow('tag', ev.target.value));
  $('set-hints').addEventListener('change', (ev) => setSettingNow('hintsMode', ev.target.value));

  $('set-maxdur').addEventListener('change', (ev) => {
    const v = Math.max(0, Math.min(21600, Math.round(Number(ev.target.value) || 0)));
    setSettingNow('maxQueueDurationS', v);
  });

  $('set-duck').addEventListener('input', (ev) => {
    const v = Number(ev.target.value);
    $('set-duckval').textContent = `${Math.round(v * 100)}%`;
  });
  $('set-duck').addEventListener('change', (ev) => setSettingNow('duckLevel', Number(ev.target.value)));

  $('set-duck-toggle').addEventListener('click', async () => {
    const res = await send('streamsync:toggleDuck');
    if (res && res.error) flashStatus($('status-line'), String(res.error), true);
    else await refresh();
  });

  $('set-accent').addEventListener('change', (ev) => setSettingNow('accentColor', ev.target.value));
  $('set-accent-clear').addEventListener('click', () => setSettingNow('accentColor', ''));

  $('vod-export').addEventListener('click', exportVod);
  $('vod-chapters').addEventListener('click', copyChapters);
  $('vod-clear').addEventListener('click', async () => {
    await send('streamsync:vodClear');
    flashStatus($('vod-feedback'), 'Setlist cleared.');
  });
}

function bindConnection() {
  const roomEl = $('room-input');
  const secretEl = $('secret-input');
  const relayEl = $('relay-input');
  for (const el of [roomEl, secretEl, relayEl]) trackEdits(el);

  relayEl.addEventListener('input', scheduleRelayValidate);

  for (const btn of document.querySelectorAll('.mode-btn')) {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  }

  $('save-apply').addEventListener('click', applyConnection);
  const openMusicBtn = $('open-music-tab');
  if (openMusicBtn) {
    openMusicBtn.addEventListener('click', async () => {
      const res = await send('streamsync:openMusicTab');
      if (res && res.error) flashStatus($('status-line'), String(res.error), true);
      else await refresh();
    });
  }
  $('listener-open-web').addEventListener('click', () => {
    window.open(buildWebListenerUrl(), '_blank', 'noopener,noreferrer');
  });
  $('stop-btn').addEventListener('click', async () => {
    const res = await send('streamsync:stop');
    if (res && !res.error) {
      state = res;
      renderAll();
    }
  });

  $('room-generate').addEventListener('click', () => {
    const bytes = new Uint8Array(5);
    crypto.getRandomValues(bytes);
    const id = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
    roomEl.value = id;
    lastEditAt.set(roomEl, Date.now());
  });

  $('secret-generate').addEventListener('click', generateSecret);
  $('perm-grant').addEventListener('click', requestPerms);

  // Enter in the room field applies.
  roomEl.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') applyConnection();
  });
}

function bindTabsAndLists() {
  for (const tab of document.querySelectorAll('.tab')) {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  }

  $('dir-sort').addEventListener('change', renderDirectory);
  $('dir-refresh').addEventListener('click', refreshDirectory);
  $('dir-random').addEventListener('click', joinRandomRoom);

  const qAdd = $('q-add-input');
  trackEdits(qAdd);
  $('q-add-btn').addEventListener('click', addQueueTrack);
  qAdd.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') addQueueTrack();
  });

  // One delegated listener for every queue row button (▲ / ▶ / ✕). Rows are
  // rebuilt on refresh, but #q-list itself is persistent — so a click always
  // lands even if a re-render happens between mousedown and click.
  $('q-list').addEventListener('click', async (ev) => {
    const btn = ev.target.closest('button[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    if (!id) return;
    if (btn.dataset.action === 'play') {
      const res = await send('streamsync:queuePlay', { id });
      if (res && res.error) flashStatus($('q-feedback'), String(res.error), true);
    } else if (btn.dataset.action === 'remove') {
      await send('streamsync:queueRemove', { id });
    } else if (btn.dataset.action === 'vote') {
      await send('streamsync:queueVote', { id });
    }
  });

  const qBulk = $('q-bulk');
  trackEdits(qBulk);
  $('q-bulk-btn').addEventListener('click', bulkImportQueue);

  const qPlaylist = $('q-playlist-input');
  trackEdits(qPlaylist);
  $('q-playlist-btn').addEventListener('click', importPlaylist);
  qPlaylist.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') importPlaylist();
  });

  // Host-only: wipe the whole queue (relay + saved snapshot via background).
  $('q-clear').addEventListener('click', clearQueue);

  const sugInput = $('sug-input');
  trackEdits(sugInput);
  $('sug-btn').addEventListener('click', sendSuggestion);
  sugInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') sendSuggestion();
  });
}

/* ---------- hints: 3-state toggle + title tooltips (Fix 2) ---------- */

const HINT_MODES = ['on', 'hover', 'off'];

/**
 * In "off" mode, suppress the native title tooltips on setting hints too
 * (On/Hover keep them). Original titles are stashed and restored.
 *
 * Additionally, mirror every .ss-hint's textContent as a native title on its
 * control wrapper (.field / .check / .row, else the parent element) whenever
 * hintsMode is 'on' or 'hover', so hovering ANY field, label, input, or
 * checkbox shows the full explanation tooltip. Titles we set are marked with
 * data-ss-hint-title and removed again in 'off' mode (pre-existing titles on
 * unrelated elements are never touched).
 */
function applyHintTitles(mode) {
  for (const el of document.querySelectorAll(".hint[title], .hint[data-title-stash], .hint[data-ss-tooltip]")) {
    if (!el.hasAttribute("data-title-stash") && el.hasAttribute("title")) {
      el.setAttribute("data-title-stash", el.getAttribute("title"));
    }
    if (mode === "on" && el.hasAttribute("data-title-stash")) {
      el.setAttribute("title", el.getAttribute("data-title-stash"));
    } else {
      el.removeAttribute("title");
    }
    if (mode === "hover" && el.hasAttribute("data-title-stash")) {
      el.setAttribute("data-ss-tooltip", el.getAttribute("data-title-stash"));
    } else {
      el.removeAttribute("data-ss-tooltip");
    }
  }

  const wantsHoverTip = mode === "hover";
  for (const hint of document.querySelectorAll(".ss-hint")) {
    const target = hint.closest(".setting-group, .field, .check, .row");
    if (!target || target.classList.contains("card")) continue;
    target.removeAttribute("title");
    target.removeAttribute("data-ss-hint-title");
    const text = (hint.textContent || "").trim();
    if (wantsHoverTip && text) {
      target.setAttribute("data-ss-tooltip", text);
    } else {
      target.removeAttribute("data-ss-tooltip");
    }
  }

  const tip = $("ss-tooltip");
  if (tip && mode !== "hover") tip.classList.add("hidden");
}

function bindCustomTooltips() {
  const tip = $("ss-tooltip");
  if (!tip) return;
  let activeEl = null;

  const positionTip = (ev) => {
    if (tip.classList.contains("hidden")) return;
    const pad = 10;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = tip.getBoundingClientRect();
    let x = ev.clientX + 12;
    let y = ev.clientY + 14;
    if (x + rect.width + pad > vw) x = Math.max(pad, vw - rect.width - pad);
    if (y + rect.height + pad > vh) y = Math.max(pad, ev.clientY - rect.height - 10);
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  };

  document.addEventListener("pointerover", (ev) => {
    if (document.body.dataset.hints !== "hover") return;
    const el = ev.target && ev.target.closest ? ev.target.closest("[data-ss-tooltip]") : null;
    if (!el) return;
    const text = el.getAttribute("data-ss-tooltip");
    if (!text) return;
    activeEl = el;
    tip.textContent = text;
    tip.classList.remove("hidden");
    positionTip(ev);
  });

  document.addEventListener("pointermove", positionTip);

  document.addEventListener("pointerout", (ev) => {
    if (!activeEl) return;
    const next = ev.relatedTarget && ev.relatedTarget.closest ? ev.relatedTarget.closest("[data-ss-tooltip]") : null;
    if (next !== activeEl) {
      activeEl = null;
      tip.classList.add("hidden");
    }
  });
}

function bindHintsButton() {
  $('hints-btn').addEventListener('click', () => {
    const cur = (state && state.settings && state.settings.hintsMode)
      || document.body.dataset.hints || 'on';
    const idx = HINT_MODES.indexOf(cur);
    const next = HINT_MODES[(idx + 1) % HINT_MODES.length];
    setSettingNow('hintsMode', next);
  });
}

/* ---------- directory relay input (Fix 3) ---------- */

let dirEmptyTimer = null;

function bindDirectoryRelay() {
  const el = $('dir-relay-input');
  trackEdits(el);

  const commit = async () => {
    clearTimeout(dirEmptyTimer);
    dirEmptyTimer = null;
    const raw = el.value.trim();
    // Empty input falls back to the shared community relay (renderer.ts pattern).
    const next = raw.length === 0 ? DEFAULT_RELAY_ORIGIN : raw;
    if (el.value !== next) {
      el.value = next;
      lastEditAt.set(el, Date.now());
    }
    const cur = (state && state.settings && state.settings.directoryRelay) || '';
    if (cur !== next) await setSettingNow('directoryRelay', next);
  };

  el.addEventListener('input', () => {
    clearTimeout(dirEmptyTimer);
    dirEmptyTimer = null;
    if (el.value.trim().length === 0) {
      dirEmptyTimer = setTimeout(commit, 400);
    }
  });
  el.addEventListener('change', commit);
  el.addEventListener('blur', commit);
}

/* ---------- relay origin input: empty → default restore (Fix 3, mirrors directory relay) ---------- */

let relayEmptyTimer = null;

function bindRelayOrigin() {
  const el = $('relay-input');
  // trackEdits(el) already runs in bindConnection().

  const commit = async () => {
    clearTimeout(relayEmptyTimer);
    relayEmptyTimer = null;
    const raw = el.value.trim();
    // Empty input falls back to the shared community relay (same as directory relay).
    const next = raw.length === 0 ? DEFAULT_RELAY_ORIGIN : raw;
    if (el.value !== next) {
      el.value = next;
      lastEditAt.set(el, Date.now());
    }
    const cur = (state && state.settings && state.settings.relayOrigin) || '';
    if (cur !== next) await setSettingNow('relayOrigin', next);
  };

  el.addEventListener('input', () => {
    clearTimeout(relayEmptyTimer);
    relayEmptyTimer = null;
    if (el.value.trim().length === 0) {
      relayEmptyTimer = setTimeout(commit, 400);
    }
  });
  el.addEventListener('change', commit);
  el.addEventListener('blur', commit);
}

/* ---------- header actions: Pin (Fix 5) ---------- */

function bindPinButton() {
  $('pin-btn').addEventListener('click', async () => {
    try {
      if (ext.sidebarAction && typeof ext.sidebarAction.open === 'function') {
        await ext.sidebarAction.open();
        return;
      }
    } catch { /* sidebar unavailable — fall back to a popup window */ }
    try {
      await ext.windows.create({
        url: ext.runtime.getURL('panel.html'),
        type: 'popup',
        width: 420,
        height: 760,
      });
    } catch (err) {
      flashStatus($('status-line'), `Pin failed: ${String(err.message || err)}`, true);
    }
  });
}

/* ---------- Quick Setup overlay (Fix 1) + music tab (Fix 4) ---------- */

async function ensureMusicTab() {
  try {
    const tabs = await ext.tabs.query({
      url: ['https://music.youtube.com/*', 'https://www.youtube.com/*'],
    });
    if (!tabs || tabs.length === 0) {
      await ext.tabs.create({ url: 'https://music.youtube.com' });
    }
  } catch { /* tabs API unavailable — nothing to do */ }
}

async function bindSetupOverlay() {
  const overlay = $('setup-overlay');
  $('setup-dismiss').addEventListener('click', async () => {
    overlay.classList.add('hidden');
    document.body.classList.remove('setup-open');
    await ensureMusicTab();
  });

  // hideSetupOverlay: skip the modal entirely (the panel behind stays usable,
  // so still make sure a music tab exists). The setting is only in background
  // storage at init time, so read it before deciding — the overlay ships
  // hidden in the HTML, so there is no flash while this resolves.
  let hide = false;
  try {
    const stored = await ext.storage.local.get('settings');
    hide = Boolean(stored && stored.settings && stored.settings.hideSetupOverlay);
  } catch { /* storage unavailable — show the overlay */ }
  if (hide) {
    await ensureMusicTab();
    return;
  }

  // Shown on every panel open; the panel behind it is blurred via body.setup-open.
  document.body.classList.add('setup-open');
  overlay.classList.remove('hidden');
  const dismiss = $('setup-dismiss');
  if (typeof dismiss.focus === 'function') dismiss.focus();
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
