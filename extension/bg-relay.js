/* StreamSync background — relay transport: WS client + host socket, clock pings,
 * publish debounce, polling fallback, and duck/host-volume broadcast state.
 * Extracted from background.js; loaded via importScripts (classic scripts share
 * the service-worker global scope). */
'use strict';

/* ---------- ducking + host volume (mirrors backend.ts) ---------- */

function effectiveHostVolume() {
  return clamp01(hostBaseVolume * (ducking ? settings.duckLevel : 1));
}

let duckPublishTimer = null;
function scheduleDuckPublish() {
  if (!settings.syncHostVolume) return;
  if (duckPublishTimer) clearTimeout(duckPublishTimer);
  duckPublishTimer = setTimeout(() => {
    duckPublishTimer = null;
    publishState();
  }, 300);
}

async function toggleDuck() {
  if (settings.mode !== 'host') return;
  ducking = !ducking;
  status.ducking = ducking;
  emitStatus();
  // Duck the host's own player locally (ramped in content.js).
  dispatchRemote({ actions: [{ type: 'duck', ducking, level: settings.duckLevel }] });
  // Host socket broadcasts the state to listeners immediately.
  sendHostWs({ type: 'duck', ducking, duck_level: settings.duckLevel });
  scheduleDuckPublish();
}

/* ---------- WebSocket transport (mirrors backend.ts) ---------- */

function handlePacket(parsed) {
  const packet = parsed.packet || parsed;
  if (!packet || typeof packet !== 'object') return;
  lastPacket = packet;
  status.packet = packet;
  applyQueueUpdate(packet);
  dispatchFollowVolume(packet);
  // v2.3: in listener mode the relay packet is the source of truth for what is
  // playing (host mode tracks via snapshots in hostTick instead — hooking both
  // would fight over the debounce window during transitions).
  if (settings.mode === 'listener') {
    recordSessionTrack(packet.video_id, packet.title, packet.artist);
  }
  emitStatus();
}

// Listener volume-follow: mirrors renderer.ts applyFollowVolume. The relay
// packet carries the host's (already duck-scaled) volume; content.js ramps
// local playback under that ceiling. Epsilon-guarded so we never spam.
let lastFollowDispatch = null; // number | null
function dispatchFollowVolume(packet) {
  if (settings.mode !== 'listener') return;
  const hv = Number(packet.host_volume);
  const desired =
    settings.followHostVolume && Number.isFinite(hv) ? Math.min(1, Math.max(0, hv)) : null;
  if (
    lastFollowDispatch !== null &&
    desired !== null &&
    Math.abs(lastFollowDispatch - desired) < 0.005
  ) {
    return;
  }
  if (lastFollowDispatch === desired) return;
  lastFollowDispatch = desired;
  dispatchRemote({ actions: [{ type: 'volumeFollow', value: desired }] });
}

function connectWs() {
  const cfg = settings;
  if (!cfg.room) return;
  closeWs();
  epoch += 1;
  const myEpoch = epoch;
  let sock;
  try {
    sock = new WebSocket(roomWsUrl(cfg.relayOrigin, cfg.room));
  } catch {
    scheduleWsRetry(myEpoch);
    return;
  }
  ws = sock;

  sock.onopen = () => {
    if (myEpoch !== epoch) return;
    status.connected = true;
    status.transport = 'ws';
    status.error = null;
    clockSynced = false;
    emitStatus();
    // Clock-offset sync on join, then every 5 minutes (RTT ping/pong).
    sendWsPing();
    startWsPingTimer();
    // Listener sockets can also carry queue votes / adds / reactions.
  };

  sock.onmessage = (event) => {
    if (myEpoch !== epoch) return;
    let parsed;
    try {
      parsed = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object') return;
    // Relay broadcasts raw RoomStatePacket objects (with `v` / `status` / `video_id` and no `type`).
    if (
      parsed.type === 'state' ||
      parsed.type === 'packet' ||
      typeof parsed.video_id === 'string' ||
      typeof parsed.status === 'string' ||
      typeof parsed.seq === 'number'
    ) {
      handlePacket(parsed);
      return;
    }
    if (typeof parsed.type !== 'string') return;
    if (parsed.type === 'pong') {
      const rtt = Date.now() - (parsed.t0 || Date.now());
      clockOffsetMs = (parsed.server_stamp || Date.now()) - (Date.now() - rtt / 2);
      clockSynced = true;
      return;
    }
    if (parsed.type === 'reaction') {
      // Forward emoji reactions to the YouTube tab so content.js floats them.
      if (typeof parsed.emoji === 'string' && isValidReaction(parsed.emoji)) {
        dispatchToContentTabs({ type: 'streamsync:react', emoji: parsed.emoji, sender: parsed.sender || null });
      }
      return;
    }
    // Any other frame may carry a state/queue packet (relay broadcasts full packets).
    if (parsed.packet || Array.isArray(parsed.queue)) handlePacket(parsed);
  };

  sock.onclose = () => {
    if (myEpoch !== epoch) return;
    status.connected = false;
    scheduleWsRetry(myEpoch);
  };

  sock.onerror = () => {
    if (myEpoch !== epoch) return;
    // onclose follows; nothing to do here.
  };
}

function scheduleWsRetry(myEpoch) {
  if (myEpoch !== epoch) return;
  setTimeout(() => {
    if (myEpoch === epoch && settings.mode !== 'off') connectWs();
  }, WS_RETRY_MS);
}

function closeWs() {
  const sock = ws;
  ws = null;
  if (sock) {
    sock.onopen = sock.onmessage = sock.onclose = sock.onerror = null;
    try { sock.close(); } catch { /* ignore */ }
  }
}

/* ---------- v2.3.2: relay-driven "skip current track" hint ---------- */

function handleSkipHint() {
  if (settings.mode !== 'host') return;
  const s = lastSnapshot;
  // Seek to just before the end: the element fires 'ended' naturally, which
  // drives the existing auto-advance path (queue head or radio next track).
  if (!s || !Number.isFinite(s.duration) || s.duration <= 0.5) return;
  dispatchRemote({ actions: [{ type: 'seek', seconds: Math.max(0, s.duration - 0.4) }] });
}

/* ---------- host socket (hello with relay key → receives suggestions + duck state) ---------- */

function connectHostWs() {
  const cfg = settings;
  if (cfg.mode !== 'host' || !cfg.room || !relayKey) return;
  closeHostWs();
  let sock;
  try {
    sock = new WebSocket(roomWsUrl(cfg.relayOrigin, cfg.room));
  } catch {
    return;
  }
  hostWs = sock;

  sock.onopen = () => {
    if (hostWs !== sock) return;
    try {
      sock.send(JSON.stringify({ type: 'hello', role: 'host', key: relayKey }));
    } catch { /* ignore */ }
    status.hostWsConnected = true;
    emitStatus();
  };

  sock.onmessage = (event) => {
    if (hostWs !== sock) return;
    let parsed;
    try {
      parsed = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object') return;
    // Typed frames first: a forwarded suggestion carries a video_id string, so
    // it must be handled before the raw-packet heuristic below.
    if (typeof parsed.type === 'string') {
      if (parsed.type === 'hello_ok') {
        status.listeners = Number(parsed.listeners) || 0;
        emitStatus();
        return;
      }
      if (parsed.type === 'suggestion') {
        if (!settings.allowSuggestions) return;
        const id = typeof parsed.id === 'string' ? parsed.id : String(Date.now());
        suggestions.push({
          id,
          video_id: String(parsed.video_id || ''),
          title: parsed.title ? String(parsed.title).slice(0, 200) : null,
          sender: parsed.sender ? String(parsed.sender).slice(0, 32) : null,
          received_at: Date.now(),
        });
        if (suggestions.length > SUGGESTIONS_MAX) suggestions.shift();
        emitStatus();
        return;
      }
      if (parsed.type === 'reaction') {
        // Host also sees reactions; forward to content tab for the floating bar.
        if (typeof parsed.emoji === 'string' && isValidReaction(parsed.emoji)) {
          dispatchToContentTabs({ type: 'streamsync:react', emoji: parsed.emoji, sender: parsed.sender || null });
        }
        return;
      }
      if (parsed.type === 'queue_skip_hint') {
        // v2.3.2: Host Studio "Skip Current Track" — best-effort seek to the
        // end so the normal track-end path advances (queue head / radio next).
        handleSkipHint();
        return;
      }
    }
    // The relay broadcasts raw RoomStatePacket objects (publishQueueUpdate and
    // state publishes) carrying `v` / `status` / `video_id` / `seq` but no
    // `type`. Mirrors the listener handler: without this the host never sees
    // queue updates, so play/remove/vote echoes never reach the local mirror.
    if (
      parsed.packet ||
      Array.isArray(parsed.queue) ||
      typeof parsed.video_id === 'string' ||
      typeof parsed.status === 'string' ||
      typeof parsed.seq === 'number'
    ) {
      handlePacket(parsed);
    }
  };

  sock.onclose = () => {
    if (hostWs !== sock) return;
    hostWs = null;
    status.hostWsConnected = false;
    emitStatus();
    // Re-handshake after a delay so the relay can recover.
    setTimeout(() => {
      if (settings.mode === 'host' && !hostWs) connectHostWs();
    }, WS_RETRY_MS);
  };

  sock.onerror = () => { /* onclose follows */ };
}

function closeHostWs() {
  const sock = hostWs;
  hostWs = null;
  if (sock) {
    sock.onopen = sock.onmessage = sock.onclose = sock.onerror = null;
    try { sock.close(); } catch { /* ignore */ }
  }
}

function sendHostWs(msg) {
  if (hostWs && hostWs.readyState === WebSocket.OPEN) {
    try { hostWs.send(JSON.stringify(msg)); } catch { /* ignore */ }
  }
}

/* ---------- WS clock pings (mirrors backend.ts sendWsPing) ---------- */

function sendWsPing() {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try { ws.send(JSON.stringify({ type: 'ping', t0: Date.now() })); } catch { /* ignore */ }
  }
}

let wsPingInterval = null;
function startWsPingTimer() {
  stopWsPingTimer();
  wsPingInterval = setInterval(sendWsPing, CLOCK_PING_INTERVAL_MS);
}
function stopWsPingTimer() {
  if (wsPingInterval) { clearInterval(wsPingInterval); wsPingInterval = null; }
}

/* ---------- host publish debounce (push snapshots arrive every ~2s) ---------- */

let publishDebounceTimer = null;
function schedulePublish() {
  if (settings.mode !== 'host' || !status.running) return;
  if (publishDebounceTimer) clearTimeout(publishDebounceTimer);
  publishDebounceTimer = setTimeout(() => {
    publishDebounceTimer = null;
    publishState();
  }, 500);
}

/* ---------- polling fallback (mirrors backend.ts) ---------- */

async function pollState() {
  const cfg = settings;
  if (!cfg.room || (ws && ws.readyState === WebSocket.OPEN && status.connected)) return;
  try {
    const res = await fetchWithTimeout(stateJsonUrl(cfg.relayOrigin, cfg.room), {}, 8_000);
    if (!res.ok) return;
    const data = await res.json();
    handlePacket(data);
  } catch {
    // Offline / relay down — keep last packet.
  }
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(pollState, POLL_INTERVAL_MS);
}

function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}

