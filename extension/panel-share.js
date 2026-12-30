/* StreamSync panel — share (Modularization Pass 4): share links: short link, Discord message, web listener + overlay URLs. Extracted from
 * panel.js; loaded before it, shares its global scope. */
'use strict';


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
