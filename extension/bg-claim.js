/* StreamSync background — claim (Modularization Pass 4): room claim + state publish to relay (mirrors backend.ts). Extracted
 * verbatim from background.js; loaded via importScripts. */
'use strict';

/* ---------- room claim + state publish (mirrors backend.ts) ---------- */

async function ensureKeys() {
  const cfg = await getSettings();
  if (!cfg.masterSecret) throw new Error('Set a master secret first.');
  relayKey = await deriveRelayKey(cfg.masterSecret);
  directoryKey = await deriveDirectoryKey(cfg.masterSecret);
}

/**
 * Claim flow (mirrors backend.ts runHost): try POST /state first — a 2xx
 * proves the room is already claimed by our key, so we skip /claim entirely
 * (claims are rate-limited 3/hour/IP). 403 = held by another key. Only a 404
 * (room_not_claimed) falls through to POST /claim with host_key_sha256.
 */
async function tryClaim(room, relayOrigin) {
  // Prefer publishing the real snapshot; fall back to an idle body so a fresh
  // worker still exercises the state-first path.
  const body = lastSnapshot ? hostStateBody() : {
    protocol: PROTOCOL_VERSION,
    status: 'idle',
    video_id: null,
    artist: null,
    title: null,
    duration_s: null,
    pos: 0,
    is_playing: false,
  };
  const postState = () =>
    fetchWithTimeout(
      `${relayOrigin}/rooms/${room}/state`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${relayKey}` },
        body: JSON.stringify(body),
      },
      10_000,
    );

  let res;
  try {
    res = await postState();
  } catch {
    status.error = 'Could not reach the relay.';
    return 'unavailable';
  }
  if (res.ok) return 'claimed';
  if (res.status === 403) {
    status.error = 'Room is already claimed by a different host key.';
    return 'unavailable';
  }
  if (res.status !== 404) {
    const text = await res.text().catch(() => '');
    status.error = `Room state publish failed: HTTP ${res.status}${text ? ` ${text.slice(0, 120)}` : ''}.`;
    return 'unavailable';
  }

  // 404 → the room is unclaimed; claim it with our key hash + webhook URL.
  const hostKeyHash = await sha256Hex(relayKey);
  let res2;
  try {
    res2 = await fetchWithTimeout(
      `${relayOrigin}/rooms/${room}/claim`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          host_key_sha256: hostKeyHash,
          discord_webhook_url: String(settings.webhookUrl || '').trim().slice(0, 256),
        }),
      },
      10_000,
    );
  } catch {
    status.error = 'Could not reach the relay.';
    return 'unavailable';
  }
  await res2.text().catch(() => undefined); // drain so fetch releases
  if (res2.status === 409) {
    // Claim may have been released between our state attempt and this call —
    // retry /state once with our key (cheap, does not touch the claim limit).
    try {
      const retry = await postState();
      if (retry.ok) return 'claimed';
    } catch { /* ignore */ }
    status.error = 'Room is already claimed by a different host key.';
    return 'unavailable';
  }
  if (!res2.ok) {
    status.error = res2.status === 429
      ? 'Claim rate limit reached (max 3 new rooms/hour per IP) or daily limit — reuse an existing Room ID + Secret, or try again shortly.'
      : `Room claim failed: HTTP ${res2.status}.`;
    return 'unavailable';
  }
  return 'claimed';
}

function hostStateBody() {
  const s = lastSnapshot;
  const body = {
    protocol: PROTOCOL_VERSION,
    status: s && s.videoId ? (s.ad ? 'ad_break' : s.paused ? 'paused' : 'live') : 'idle',
    video_id: s && s.videoId ? s.videoId : null,
    artist: s && s.artist ? String(s.artist).slice(0, 200) : null,
    title: s && s.title ? String(s.title).slice(0, 200) : null,
    duration_s: s && Number.isFinite(s.duration) ? s.duration : null,
    pos: s && Number.isFinite(s.pos) ? Math.max(0, s.pos + (settings.streamMode ? -2.5 : 0)) : 0,
    is_playing: Boolean(s && !s.paused),
    listed: settings.listed,
    tag: settings.tag,
    allow_suggestions: settings.allowSuggestions,
    allow_queue: settings.allowQueue,
    allow_spicy_emotes: settings.allowSpicyEmotes,
    max_queue_duration_s: settings.maxQueueDurationS,
    ducking,
  };
  if (settings.syncHostVolume) body.host_volume = effectiveHostVolume();
  // Always publish these as strings — the relay clears on empty string.
  body.stream_url = String(settings.streamUrl || '').trim().slice(0, 256);
  // v2.3.2: multi-stream set for the listeners' switcher pills. Always publish
  // all three keys — the relay drops invalid/empty entries; {} clears to null.
  body.streams = {
    youtube: String(settings.streamYoutube || '').trim().slice(0, 256),
    twitch: String(settings.streamTwitch || '').trim().slice(0, 256),
    kick: String(settings.streamKick || '').trim().slice(0, 256),
  };
  body.discord_url = String(settings.discordUrl || '').trim().slice(0, 120);
  body.accent_color = String(settings.accentColor || '').trim().slice(0, 7);
  body.discord_webhook_url = String(settings.webhookUrl || '').trim().slice(0, 256);
  // v2.3: playlist title + link for the listeners' Now Playing badge. Always
  // published as strings — empty string clears them on the relay.
  body.playlist_title = activePlaylistTitle;
  body.playlist_url = activePlaylistUrl;
  return body;
}

async function publishState() {
  if (!settings.room || !relayKey) return;
  const body = hostStateBody();
  // The relay wipes the entire room_queue on any idle publish. While an
  // import is busy (or its trailing window hasn't elapsed), hold back idle
  // publishes so freshly added tracks survive until the first track loads.
  if (body.status === 'idle' && Date.now() < queueImportBusyUntil) return;
  try {
    const res = await fetchWithTimeout(
      `${settings.relayOrigin}/rooms/${settings.room}/state`,
      {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${relayKey}` },
        body: JSON.stringify(body),
      },
      8_000,
    );
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      status.error = `Room publish failed: HTTP ${res.status}${text ? ` ${text.slice(0, 100)}` : ""}`;
      emitStatus();
    } else if (status.error && status.error.startsWith("Room publish failed")) {
      status.error = null;
      emitStatus();
    }
  } catch {
    // Transient publish failures are fine; the next tick retries.
  }
}

