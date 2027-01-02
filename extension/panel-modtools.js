/* StreamSync panel — mod tools (v2.4.4): client-side mod key derivation and
 * the Mod Studio link, shared by the Room Chat drawer (panel-stream-chat.js).
 * The key is derived exactly like shared/keys.ts deriveModKey: sha256 of
 * `${masterSecret}:mod${salt}` with salt 1 — web/mod-studio.js defaults its
 * salt to 1 and the extension stores no salt anywhere, so Ban/Delete and the
 * studio link use salt 1 and are gated on a master secret being present.
 * Loaded after panel.js; shares its global scope ($, ext, state, WEB_ORIGIN). */
'use strict';

let ssModKey = null;
let ssModKeySrc = '';

/** sha256-hex mod key for a master secret (null when no secret is set). */
async function ssGetModKey(secret) {
  if (typeof secret !== 'string' || !secret) return null;
  if (ssModKey && ssModKeySrc === secret) return ssModKey;
  const digest = await crypto.subtle.digest(
    'SHA-256', new TextEncoder().encode(`${secret}:mod1`),
  );
  ssModKey = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  ssModKeySrc = secret;
  return ssModKey;
}

function ssChatNote(text) {
  const el = $('ss-chat-status');
  if (el) el.textContent = text || '';
}

/** POST /room/<id>/mod with `authorization: Bearer <key>` (relay compares
 *  sha256(bearer) against the host claim hash). No-op without a master key. */
async function ssSendModAction(action, extra) {
  const s = (state && state.settings) || {};
  const key = await ssGetModKey(s.masterSecret);
  if (!key || !s.room || !s.relayOrigin) return;
  try {
    const res = await fetch(`${s.relayOrigin}/room/${encodeURIComponent(s.room)}/mod`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ action, ...extra }),
    });
    ssChatNote(res.ok ? `Mod action "${action}" sent.` : `Mod action failed (HTTP ${res.status}).`);
  } catch {
    ssChatNote('Mod action failed — relay unreachable.');
  }
  if (typeof pollRoomChat === 'function') pollRoomChat(true);
}

/** "🛡️ Open Full Mod Studio ↗": web-PWA origin + ?room=<id>&mod=<key> when a
 *  mod key exists, plain room link otherwise. Hidden until a room is set. */
async function renderStudioLink() {
  const link = $('ss-studio-link');
  if (!link) return;
  const s = (state && state.settings) || {};
  if (!s.room) {
    link.classList.add('hidden');
    return;
  }
  link.classList.remove('hidden');
  const key = await ssGetModKey(s.masterSecret);
  const params = new URLSearchParams({ room: s.room });
  if (key) params.set('mod', key);
  link.href = `${WEB_ORIGIN}/?${params.toString()}`;
  link.title = key
    ? 'Opens the web app with your mod key attached'
    : 'Opens this room in the web app';
}