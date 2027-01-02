/* StreamSync panel — Room Chat drawer + jump pills (v2.4.4).
 * The drawer does NOT open a second socket: the background worker owns both
 * relay sockets and never forwards chat frames, so we poll the relay's public
 * read-only history endpoint GET /room/<id>/chat over plain HTTP instead.
 * Ban/Delete buttons (host/mod only, master key present) live in
 * panel-modtools.js and POST /room/<id>/mod with Bearer auth.
 * Loaded after panel.js / panel-appearance.js / panel-modtools.js; shares
 * their global scope ($, make, clearEl, state, WEB_ORIGIN, ssRenderChatText). */
'use strict';

/* ---------- stream URL validation + jump pills ---------- */

const SS_STREAM_BASES = {
  youtube: ['youtube.com', 'youtu.be'],
  twitch: ['twitch.tv'],
  kick: ['kick.com'],
};
const SS_JUMP_META = {
  youtube: ['🔴 YouTube ↗', 'ss-jump-youtube'],
  twitch: ['🟣 Twitch ↗', 'ss-jump-twitch'],
  kick: ['🟢 Kick ↗', 'ss-jump-kick'],
};

/** https + allowlisted host (or subdomain of it) only; anything else is hidden. */
function ssValidStreamUrl(platform, raw) {
  if (typeof raw !== 'string' || !raw) return false;
  let u;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== 'https:') return false;
  const host = u.hostname.toLowerCase();
  return SS_STREAM_BASES[platform].some(
    (base) => host === base || host.endsWith(`.${base}`),
  );
}

let ssJumpSig = '';
function renderJumpPills() {
  const row = $('ss-jump-row');
  if (!row) return;
  const s = (state && state.settings) || {};
  const streams = (state && state.lastPacket && state.lastPacket.streams) || null;
  const links = [];
  if (s.mode === 'listener' && streams) {
    for (const platform of ['youtube', 'twitch', 'kick']) {
      if (ssValidStreamUrl(platform, streams[platform])) links.push([platform, streams[platform]]);
    }
  }
  const sig = links.map(([p, u]) => `${p}:${u}`).join('|');
  if (sig === ssJumpSig) return;
  ssJumpSig = sig;
  clearEl(row);
  row.classList.toggle('hidden', links.length === 0);
  for (const [platform, url] of links) {
    const [label, cls] = SS_JUMP_META[platform];
    const a = make('a', `ss-jump-pill ${cls}`, label);
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    row.appendChild(a);
  }
}

/* ---------- Room Chat drawer (HTTP polling, no second socket) ---------- */

let ssChatOpen = false;
let ssChatSig = '';
const SS_CHAT_MAX_SHOWN = 60;

function ssRenderChatMessage(msg, canMod) {
  const li = make('li', 'ss-chat-msg');
  const head = make('div', 'ss-chat-head');
  head.appendChild(make('span', 'ss-chat-sender', msg.sender || 'anon'));
  const ts = new Date(Number(msg.ts) || Date.now());
  head.appendChild(make('span', 'ss-chat-ts',
    `${String(ts.getHours()).padStart(2, '0')}:${String(ts.getMinutes()).padStart(2, '0')}`));
  li.appendChild(head);
  const body = make('div', 'ss-chat-text');
  body.appendChild(ssRenderChatText(msg.text)); // allowlisted emotes only, DOM nodes
  li.appendChild(body);
  if (canMod) {
    const btns = make('div', 'ss-chat-modbtns');
    const ban = make('button', 'secondary small danger', 'Ban');
    ban.type = 'button';
    ban.addEventListener('click', () => {
      ssSendModAction('ban', { chatter_id: msg.chatter_id || msg.sender });
    });
    const del = make('button', 'secondary small danger', 'Delete');
    del.type = 'button';
    del.addEventListener('click', () => {
      ssSendModAction('delete_msg', { id: msg.id });
    });
    btns.append(ban, del);
    li.appendChild(btns);
  }
  return li;
}

async function pollRoomChat(force) {
  const s = (state && state.settings) || {};
  if (!ssChatOpen || !s.room || !s.relayOrigin) return;
  let messages = null;
  try {
    const res = await fetch(`${s.relayOrigin}/room/${encodeURIComponent(s.room)}/chat`);
    if (res.ok) messages = (await res.json()).messages;
  } catch { /* relay unreachable — keep the last rendered list */ }
  if (!Array.isArray(messages)) {
    if (!$('ss-chat-list').childElementCount) ssChatNote('Chat unavailable — relay unreachable.');
    return;
  }
  const ring = messages.slice(-SS_CHAT_MAX_SHOWN); // ring buffer is oldest-first
  const sig = ring.map((m) => m.id).join(',');
  if (!force && sig === ssChatSig) return;
  ssChatSig = sig;
  ssChatNote('');
  const list = $('ss-chat-list');
  clearEl(list);
  const canMod = Boolean(s.masterSecret); // host/mod only: a master key is in the panel
  for (const msg of ring) list.appendChild(ssRenderChatMessage(msg, canMod));
  if (!ring.length) ssChatNote('No messages yet — say hi!');
  list.scrollTop = list.scrollHeight;
}

function bindChatDrawer() {
  const toggle = $('ss-chat-toggle');
  if (!toggle) return;
  toggle.addEventListener('click', () => {
    ssChatOpen = !ssChatOpen;
    $('ss-chat-body').classList.toggle('hidden', !ssChatOpen);
    toggle.setAttribute('aria-expanded', String(ssChatOpen));
    if (ssChatOpen) pollRoomChat(true);
  });
  // One shared timer: polls only while the drawer is open and a room is set.
  setInterval(() => { pollRoomChat(false); }, 3000);
}

/* ---------- main tick: pills, accent, studio link, card visibility ---------- */

function ssAccentSource() {
  const s = (state && state.settings) || {};
  const packet = (state && state.lastPacket) || null;
  if (packet && typeof packet.accent_color === 'string') return packet.accent_color;
  return s.mode === 'host' ? s.accentColor : '';
}

setInterval(() => {
  if (!state || !state.settings) return;
  renderJumpPills();
  ssApplyAccent(ssAccentSource());
  renderStudioLink();
  const card = $('ss-chat-card');
  if (card) card.classList.toggle('hidden', !state.settings.room);
}, 1500);

bindChatDrawer();