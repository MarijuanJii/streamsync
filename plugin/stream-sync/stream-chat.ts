// StreamSync plugin — v2.4.4 stream chat + appearance mirror of the extension
// panel: listener jump pills, follow-accent/theme controls, a Room Chat drawer
// (HTTP-polled history — no second socket), and the Mod Studio link.
// Self-contained: initStreamChat() appends its own container to document.body
// and reads room/relay/secret from renderer-state `state`. DOM nodes only.

import { state } from './renderer-state';
import { stateJsonUrl } from './proto-origins';
import { sha256OfKey } from './proto-keys';
import { buildStreamChatDom } from './stream-chat-dom';
import { renderStreamChatMessage } from './stream-chat-render';

const WEB_ORIGIN = 'https://streamsync-web.streamsync-app.workers.dev';
const PREFS_KEY = 'ssStreamChatPrefs';
const SS_CHAT_MAX_SHOWN = 60;
const STREAM_BASES: Record<string, string[]> = {
  youtube: ['youtube.com', 'youtu.be'], twitch: ['twitch.tv'], kick: ['kick.com'],
};
const JUMP_META: Record<string, [string, string]> = {
  youtube: ['🔴 YouTube ↗', 'ss-jump-youtube'],
  twitch: ['🟣 Twitch ↗', 'ss-jump-twitch'],
  kick: ['🟢 Kick ↗', 'ss-jump-kick'],
};

interface StreamChatPrefs { followAccent: boolean; theme: string }

function loadPrefs(): StreamChatPrefs {
  try { return { followAccent: false, theme: 'default', ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; }
  catch { return { followAccent: false, theme: 'default' }; }
}
function savePrefs(p: StreamChatPrefs): void {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* blocked */ }
}

/** https + allowlisted host (or subdomain) only; anything else is hidden. */
function validStreamUrl(platform: string, raw: unknown): boolean {
  if (typeof raw !== 'string' || !raw) return false;
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== 'https:') return false;
  const host = u.hostname.toLowerCase();
  return (STREAM_BASES[platform] ?? []).some((b) => host === b || host.endsWith(`.${b}`));
}

/** Mod key: sha256 of `${masterSecret}:mod1` — same derivation as the panel. */
function modKeyOf(secret: string): Promise<string> {
  return sha256OfKey(`${secret}:mod1`);
}

// Timers + container of the previous init, so createPanel() re-runs never
// stack duplicate drawers or orphan polling intervals.
let chatTimers: Array<ReturnType<typeof setInterval>> = [];

export function initStreamChat(): void {
  for (const t of chatTimers) clearInterval(t);
  chatTimers = [];
  document.getElementById('ss-stream-chat')?.remove();
  const dom = buildStreamChatDom();
  document.body.append(dom.root);

  let prefs = loadPrefs();
  dom.followBox.checked = prefs.followAccent;
  dom.themeSel.value = prefs.theme;
  dom.followBox.addEventListener('change', () => { prefs.followAccent = dom.followBox.checked; savePrefs(prefs); });
  dom.themeSel.addEventListener('change', () => { prefs.theme = dom.themeSel.value; savePrefs(prefs); });
  let chatOpen = false;
  dom.toggle.addEventListener('click', () => {
    chatOpen = !chatOpen;
    dom.body.classList.toggle('hidden', !chatOpen);
    dom.toggle.setAttribute('aria-expanded', String(chatOpen));
    if (chatOpen) void pollChat(true);
  });

  let jumpSig = '';
  function renderPills(streams: Record<string, unknown> | null): void {
    const links: Array<[string, string]> = [];
    if (state.config.mode === 'listener' && streams) {
      for (const p of ['youtube', 'twitch', 'kick']) {
        if (validStreamUrl(p, streams[p])) links.push([p, String(streams[p])]);
      }
    }
    const sig = links.map(([p, u]) => `${p}:${u}`).join('|');
    if (sig === jumpSig) return;
    jumpSig = sig;
    dom.jumpRow.replaceChildren();
    dom.jumpRow.classList.toggle('hidden', links.length === 0);
    for (const [p, url] of links) {
      const meta = JUMP_META[p];
      if (!meta) continue;
      const a = document.createElement('a');
      a.className = `ss-jump-pill ${meta[1]}`;
      a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
      a.textContent = meta[0];
      dom.jumpRow.append(a);
    }
  }

  function applyAccent(hostAccent: string): void {
    const ok = /^#[0-9a-fA-F]{6}$/.test(hostAccent);
    dom.root.style.setProperty('--ss-accent', prefs.followAccent && ok ? hostAccent : '#e13238');
  }

  async function pollState(): Promise<void> {
    const cfg = state.config;
    if (!cfg.room || !cfg.relay) { dom.root.classList.add('hidden'); return; }
    dom.root.classList.remove('hidden');
    let streams: Record<string, unknown> | null = null;
    let accent = cfg.mode === 'host' ? cfg.accentColor : '';
    try {
      const res = await fetch(stateJsonUrl(cfg.relay, cfg.room));
      if (res.ok) {
        const j = await res.json() as { streams?: Record<string, unknown>; accent_color?: string };
        streams = j.streams ?? null;
        if (typeof j.accent_color === 'string') accent = j.accent_color;
      }
    } catch { /* unreachable — fall back to local config */ }
    renderPills(streams);
    applyAccent(accent);
    const params = new URLSearchParams({ room: cfg.room });
    if (cfg.masterSecret) params.set('mod', await modKeyOf(cfg.masterSecret));
    dom.studio.href = `${WEB_ORIGIN}/?${params.toString()}`;
    dom.studio.classList.remove('hidden');
  }

  let chatSig = '';
  async function pollChat(force = false): Promise<void> {
    const cfg = state.config;
    if (!chatOpen || !cfg.room || !cfg.relay) return;
    let messages: unknown = null;
    try {
      const res = await fetch(`${cfg.relay}/room/${encodeURIComponent(cfg.room)}/chat`);
      if (res.ok) messages = (await res.json() as { messages?: unknown }).messages;
    } catch { /* keep last rendered list */ }
    if (!Array.isArray(messages)) {
      if (!dom.list.childElementCount) dom.status.textContent = 'Chat unavailable — relay unreachable.';
      return;
    }
    const ring = (messages as Array<Record<string, unknown>>).slice(-SS_CHAT_MAX_SHOWN);
    const sig = ring.map((m) => String(m.id ?? '')).join(',');
    if (!force && sig === chatSig) return;
    chatSig = sig;
    dom.status.textContent = '';
    dom.list.replaceChildren();
    const canMod = Boolean(cfg.masterSecret);
    for (const msg of ring) dom.list.append(renderStreamChatMessage(msg, canMod, sendMod));
    if (!ring.length) dom.status.textContent = 'No messages yet — say hi!';
    dom.list.scrollTop = dom.list.scrollHeight;
  }

  async function sendMod(action: string, extra: Record<string, unknown>): Promise<void> {
    const cfg = state.config;
    if (!cfg.masterSecret || !cfg.room || !cfg.relay) return;
    const key = await modKeyOf(cfg.masterSecret);
    try {
      const res = await fetch(`${cfg.relay}/room/${encodeURIComponent(cfg.room)}/mod`, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ action, ...extra }),
      });
      dom.status.textContent = res.ok ? `Mod action "${action}" sent.` : `Mod action failed (HTTP ${res.status}).`;
    } catch { dom.status.textContent = 'Mod action failed — relay unreachable.'; }
    void pollChat(true);
  }

  void pollState();
  chatTimers.push(setInterval(() => { void pollState(); }, 3000));
  chatTimers.push(setInterval(() => { void pollChat(); }, 3000));
}
