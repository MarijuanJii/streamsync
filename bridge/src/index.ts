#!/usr/bin/env node
/**
 * StreamSync Phase 1 bridge CLI.
 *
 * Talks to Pear Desktop's built-in API Server on 127.0.0.1:26538
 * (`/api/v1/ws` + REST controls) on the local machine and bridges playback
 * state to/from a StreamSync relay. No native plugin UI and no external
 * MediaSession helper (those are later phases).
 *
 *   --mode host|listener --room <id> [--relay <origin>] [--key <master_secret>] [--offset 0]
 *   [--pear-token <jwt>]
 *
 * `--relay` defaults to the community relay (DEFAULT_RELAY_ORIGIN).
 *
 * Host:     event-driven publishing (track_change/play/pause immediate,
 *           seek debounced 250ms, 45s keepalive).
 * Listener: RTT clock-offset sync, `applyingRemote` echo-loop guard, and
 *           three-tier drift correction with hysteresis (<1.5s ignore,
 *           1.5s-4.0s rate 0.95x/1.05x until <=0.3s, 10s cap, >4.0s hard seek).
 */
import {
  DEFAULT_RELAY_ORIGIN,
  deriveRelayKey,
  roomWsUrl,
  sha256OfKey,
  stateJsonUrl,
  validRoomId,
  validateRelayOrigin,
  type HostStatePublish,
  type RoomStatePacket,
} from "../../shared/protocol.ts";

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exit(code?: number): never;
  on(event: string, listener: () => void): void;
};

// ---------------------------------------------------------------------------
// CLI args
// ---------------------------------------------------------------------------

interface CliArgs {
  mode: "host" | "listener";
  room: string;
  relay: string;
  key: string | null;
  offset: number; // seconds, default 0 (Stream Mode would pass -2.5)
  pearToken: string | null;
}

function parseArgs(argv: string[]): CliArgs {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq > 2) values.set(arg.slice(2, eq), arg.slice(eq + 1));
      else values.set(arg.slice(2), argv[i + 1] && !argv[i + 1]!.startsWith("--") ? argv[++i]! : "true");
    }
  }
  const mode = values.get("mode");
  if (mode !== "host" && mode !== "listener") {
    throw new Error("usage: --mode host|listener --room <id> [--relay <origin>] [--key <master_secret>] [--offset 0]");
  }
  const room = validRoomId(values.get("room") ?? "");
  if (!room) throw new Error("invalid --room (lowercase ^[a-z0-9_-]{3,32}$)");
  // Defaults to the community relay; http loopback only for local dev.
  const relayRaw = values.get("relay") ?? DEFAULT_RELAY_ORIGIN;
  // Bare https origin in production; http loopback only for local dev.
  const isDevRelay = /^http:\/\/(127\.0\.0\.1|localhost)([:/]|$)/.test(relayRaw);
  const relay = validateRelayOrigin(relayRaw, isDevRelay);
  if (!relay) throw new Error("invalid --relay (bare https:// origin; http loopback allowed only for local dev)");
  const offsetRaw = values.get("offset");
  const offset = offsetRaw === undefined ? 0 : Number(offsetRaw);
  if (!Number.isFinite(offset)) throw new Error("invalid --offset (seconds)");
  const pearToken =
    values.get("pear-token") ?? process.env.PEAR_API_TOKEN ?? process.env.PEAR_TOKEN ?? null;
  return { mode, room, relay, key: values.get("key") ?? null, offset, pearToken };
}

// ---------------------------------------------------------------------------
// Pear Desktop API Server (127.0.0.1:26538)
// ---------------------------------------------------------------------------

const PEAR_BASE = "http://127.0.0.1:26538";
const PEAR_WS_URL = "ws://127.0.0.1:26538/api/v1/ws";
const PEAR_CLIENT_ID = "streamsync-bridge";

// Pear Desktop API Server auth (AUTH_AT_FIRST by default):
// - REST: /api/* needs `Authorization: Bearer <JWT>` (HS256, payload {id,iat}).
// - WS:   /api/v1/ws needs `?token=<JWT>`; missing/invalid closes with 1008.
// - Obtain a token via POST /auth/{id} (outside /api), which prompts the user
//   once and returns { accessToken }. AUTH_AT_FIRST vs NONE is detected from
//   the 401 on an unauthenticated probe; NONE needs no token at all.
let pearAccessToken: string | null = null;
let pearAuthPromise: Promise<string | null> | null = null;

function setPearAccessToken(token: string | null): void {
  pearAccessToken = token && token.trim().length > 0 ? token.trim() : null;
  pearAuthPromise = pearAccessToken ? Promise.resolve(pearAccessToken) : null;
}

async function pearNeedsAuth(): Promise<boolean> {
  const res = await fetch(`${PEAR_BASE}/api/v1/song`);
  if (res.status === 204) return false;
  if (res.status === 401) return true;
  if (res.ok) return false;
  throw new Error(`Pear API Server unexpected HTTP ${res.status} on 127.0.0.1:26538`);
}

async function requestPearAccessToken(): Promise<string> {
  const res = await fetch(`${PEAR_BASE}/auth/${encodeURIComponent(PEAR_CLIENT_ID)}`, { method: "POST" });
  if (res.status === 403) {
    throw new Error("Pear API access denied — allow StreamSync in the Pear Desktop prompt and retry");
  }
  if (!res.ok) throw new Error(`Pear API auth failed: HTTP ${res.status}`);
  const body = asRecord(await res.json());
  const token = pickString(body.accessToken, body.access_token);
  if (!token) throw new Error("Pear API auth response missing accessToken");
  return token;
}

async function ensurePearAuth(): Promise<string | null> {
  if (pearAccessToken) return pearAccessToken;
  if (!pearAuthPromise) {
    pearAuthPromise = (async () => {
      if (!(await pearNeedsAuth())) return null;
      const token = await requestPearAccessToken();
      pearAccessToken = token;
      return token;
    })().catch((err: unknown) => {
      pearAuthPromise = null;
      throw err;
    });
  }
  return pearAuthPromise;
}

async function pearFetch(path: string, init?: RequestInit): Promise<Response> {
  const token = await ensurePearAuth();
  const headers = new Headers(init?.headers);
  if (token) headers.set("authorization", `Bearer ${token}`);
  return fetch(`${PEAR_BASE}${path}`, { ...init, headers });
}

interface PearSnapshot {
  video_id: string | null;
  next_video_id: string | null;
  artist: string | null;
  title: string | null;
  duration_s: number | null;
  pos: number;
  is_playing: boolean;
  status: HostStatePublish["status"];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function pickString(...values: unknown[]): string | null {
  for (const v of values) {
    if (typeof v === "string" && v.length > 0) return v;
  }
  return null;
}

function pickNumber(...values: unknown[]): number | null {
  for (const v of values) {
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return null;
}

/** Normalize the API Server song / PLAYER_INFO payloads into a snapshot. */
function snapshotFromPayload(payload: unknown, fallback?: PearSnapshot): PearSnapshot {
  const root = asRecord(payload);
  const playerState = asRecord(root.state ?? root.playerState ?? root.player ?? root);
  // GET /api/v1/song returns the song fields at the root; WS envelopes wrap
  // them in `song` (PLAYER_INFO, VIDEO_CHANGED) with player state alongside.
  const song = asRecord(root.song ?? root.songInfo ?? playerState.song ?? playerState.songInfo ?? root);
  const track = asRecord(song.track ?? playerState.track);
  const pos =
    pickNumber(
      playerState.position,
      root.position,
      playerState.elapsedSeconds,
      root.elapsedSeconds,
      song.elapsedSeconds,
      playerState.currentTime,
      playerState.pos,
    ) ?? fallback?.pos ?? 0;
  const duration =
    pickNumber(
      song.songDuration,
      playerState.songDuration,
      song.duration,
      playerState.duration,
      track.duration,
      song.lengthSeconds,
    ) ?? fallback?.duration_s ?? null;
  const title = pickString(song.title, track.title, playerState.title) ?? fallback?.title ?? null;
  const artist = pickString(song.artist, track.artist, playerState.artist) ?? fallback?.artist ?? null;
  let isPlaying = fallback?.is_playing ?? false;
  if (typeof playerState.isPlaying === "boolean") isPlaying = playerState.isPlaying;
  else if (typeof root.isPlaying === "boolean") isPlaying = root.isPlaying;
  else if (typeof song.isPaused === "boolean") isPlaying = !song.isPaused;
  else if (typeof playerState.isPaused === "boolean") isPlaying = !playerState.isPaused;
  else if (typeof playerState.paused === "boolean") isPlaying = !playerState.paused;
  else if (typeof playerState.playing === "boolean") isPlaying = playerState.playing;
  const isAd = `${artist ?? ""} ${title ?? ""}`.toLowerCase().includes("advertisement");
  return {
    video_id:
      pickString(song.videoId, song.video_id, track.videoId, playerState.videoId, playerState.video_id) ??
      fallback?.video_id ??
      null,
    next_video_id:
      pickString(
        song.nextVideoId,
        root.nextVideoId,
        playerState.nextVideoId,
        playerState.next_video_id,
      ) ??
      fallback?.next_video_id ??
      null,
    artist,
    title,
    duration_s: duration,
    pos,
    is_playing: isPlaying,
    status: isAd ? "ad_break" : isPlaying || title ? "live" : "idle",
  };
}

function idleSnapshot(): PearSnapshot {
  return {
    video_id: null,
    next_video_id: null,
    artist: null,
    title: null,
    duration_s: null,
    pos: 0,
    is_playing: false,
    status: "idle",
  };
}

async function fetchPearNextVideoId(): Promise<string | null> {
  try {
    const res = await pearFetch("/api/v1/queue/next");
    if (res.status !== 200) return null;
    const body = asRecord(await res.json());
    return pickString(body.videoId, body.video_id);
  } catch {
    return null;
  }
}

async function fetchPearSnapshot(fallback?: PearSnapshot): Promise<PearSnapshot> {
  let lastStatus: number | null = null;
  for (const path of ["/api/v1/song", "/api/v1/song-info"]) {
    let res: Response;
    try {
      res = await pearFetch(path);
    } catch (err) {
      if (!fallback) throw err;
      return fallback;
    }
    if (res.status === 204) return idleSnapshot(); // no song playing
    if (res.ok) {
      const snapshot = snapshotFromPayload(await res.json(), fallback);
      const nextVideoId = await fetchPearNextVideoId();
      if (nextVideoId) snapshot.next_video_id = nextVideoId;
      return snapshot;
    }
    lastStatus = res.status;
  }
  if (!fallback) {
    throw new Error(
      `Pear API Server request failed (HTTP ${lastStatus ?? "?"}) on 127.0.0.1:26538 (is the API Server plugin enabled?)`,
    );
  }
  return fallback;
}

const PEAR_CONTROL_ROUTES: Record<string, string> = {
  previous: "/api/v1/previous",
  next: "/api/v1/next",
  play: "/api/v1/play",
  pause: "/api/v1/pause",
  "toggle-play": "/api/v1/toggle-play",
  like: "/api/v1/like",
  dislike: "/api/v1/dislike",
  seek: "/api/v1/seek-to",
  "seek-to": "/api/v1/seek-to",
  "go-back": "/api/v1/go-back",
  "go-forward": "/api/v1/go-forward",
  shuffle: "/api/v1/shuffle",
  "switch-repeat": "/api/v1/switch-repeat",
  volume: "/api/v1/volume",
  fullscreen: "/api/v1/fullscreen",
  "toggle-mute": "/api/v1/toggle-mute",
};

async function pearControl(command: string, body?: Record<string, unknown>): Promise<boolean> {
  const route = PEAR_CONTROL_ROUTES[command];
  if (!route) return false; // not exposed by the API Server (e.g. playback rate, load)
  let payload = body;
  if (command === "seek" || command === "seek-to") {
    const seconds = pickNumber(body?.seconds, body?.position);
    if (seconds === null) return false;
    payload = { seconds };
  } else if (command === "go-back" || command === "go-forward") {
    const seconds = pickNumber(body?.seconds, body?.position);
    if (seconds !== null) payload = { seconds };
  }
  try {
    const res = await pearFetch(route, {
      method: "POST",
      ...(payload
        ? { headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }
        : {}),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function connectPearWs(
  onMessage: (snapshot: PearSnapshot, raw: unknown) => void,
  getFallback: () => PearSnapshot | undefined = () => undefined,
): Promise<WebSocket> {
  const token = await ensurePearAuth();
  const url = token ? `${PEAR_WS_URL}?token=${encodeURIComponent(token)}` : PEAR_WS_URL;
  const ws = new WebSocket(url);
  ws.addEventListener("message", (event: MessageEvent) => {
    try {
      const raw: unknown = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
      onMessage(snapshotFromPayload(raw, getFallback()), raw);
    } catch {
      // Ignore non-JSON frames.
    }
  });
  return ws;
}

function eventTypeOf(raw: unknown): string {
  const root = asRecord(raw);
  const type = pickString(root.type, root.event, root.name);
  return type ? type.toLowerCase() : "";
}

// ---------------------------------------------------------------------------
// Shared relay session (host publishing / key handling)
// ---------------------------------------------------------------------------

class RelaySession {
  private readonly args: CliArgs;
  private readonly relayKeyPromise: Promise<string>;

  constructor(args: CliArgs, masterSecret: string) {
    this.args = args;
    this.relayKeyPromise = deriveRelayKey(masterSecret);
  }

  get relayKey(): Promise<string> {
    return this.relayKeyPromise;
  }

  get room(): string {
    return this.args.room;
  }

  async claim(): Promise<void> {
    const relayKey = await this.relayKeyPromise;
    const res = await fetch(`${this.args.relay}/rooms/${this.args.room}/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ host_key_sha256: await sha256OfKey(relayKey) }),
    });
    if (res.status === 409) throw new Error("room already claimed by a different host key");
    if (!res.ok) throw new Error(`claim failed: HTTP ${res.status}`);
  }

  async publish(state: HostStatePublish): Promise<RoomStatePacket | null> {
    const relayKey = await this.relayKeyPromise;
    const res = await fetch(`${this.args.relay}/rooms/${this.args.room}/state`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${relayKey}`,
      },
      body: JSON.stringify(state),
    });
    if (res.status === 429) throw new Error("relay rate-limited (429) — backing off");
    if (!res.ok) throw new Error(`publish failed: HTTP ${res.status}`);
    return (await res.json()) as RoomStatePacket;
  }

  async fetchState(): Promise<RoomStatePacket> {
    const res = await fetch(stateJsonUrl(this.args.relay, this.args.room));
    if (!res.ok) throw new Error(`state fetch failed: HTTP ${res.status}`);
    return (await res.json()) as RoomStatePacket;
  }
}

function randomMasterSecret(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------------------
// Host mode: event-driven publishing, seek debounced 250ms, 45s keepalive
// ---------------------------------------------------------------------------

async function runHost(session: RelaySession): Promise<void> {
  await session.claim();
  let snapshot = await fetchPearSnapshot();
  let seekTimer: ReturnType<typeof setTimeout> | null = null;
  let publishing = false;
  let lastPos = snapshot.pos;
  let lastPosAt = Date.now();

  const publishNow = async (reason: string): Promise<void> => {
    if (publishing) return;
    publishing = true;
    try {
      snapshot = await fetchPearSnapshot(snapshot);
      await session.publish({
        status: snapshot.status,
        video_id: snapshot.video_id,
        next_video_id: snapshot.next_video_id,
        artist: snapshot.artist,
        title: snapshot.title,
        duration_s: snapshot.duration_s,
        pos: snapshot.pos,
        is_playing: snapshot.is_playing,
      });
      console.log(`[host] published (${reason}) pos=${snapshot.pos.toFixed(1)}s playing=${snapshot.is_playing}`);
    } catch (err) {
      console.error(`[host] publish (${reason}) failed:`, err instanceof Error ? err.message : err);
    } finally {
      publishing = false;
    }
  };

  const scheduleSeekPublish = (): void => {
    if (seekTimer) clearTimeout(seekTimer);
    seekTimer = setTimeout(() => void publishNow("seek"), 250); // seek debounced 250ms
  };

  await connectPearWs(
    (next, raw) => {
      const now = Date.now();
      const elapsedSinceLastUpdate = Math.max(0, (now - lastPosAt) / 1000);
      const expectedPos = lastPos + elapsedSinceLastUpdate;
      const positionDiff = Math.abs(next.pos - expectedPos);
      snapshot = next;
      lastPos = next.pos;
      lastPosAt = now;
      const type = eventTypeOf(raw);
      if (type === "position_changed" || type.includes("seek") || type.includes("position")) {
        // Ignore normal 1s POSITION_CHANGED ticks; only publish real seeks
        // where the reported position jumps >1.5s from expected playback.
        if (positionDiff > 1.5) scheduleSeekPublish();
      } else if (type === "video_changed" || type.includes("track") || type.includes("song")) {
        void publishNow("track_change");
      } else if (
        type === "player_state_changed" ||
        type === "play" ||
        type === "pause" ||
        type.includes("play-state") ||
        type.includes("playing") ||
        type.includes("paused")
      ) {
        // PLAYER_STATE_CHANGED carries isPlaying/position instead of the
        // direction in its event name; snapshot has already been merged.
        void publishNow(snapshot.is_playing ? "play" : "pause");
      } else {
        scheduleSeekPublish(); // unknown Pear events: treat as state churn, debounced
      }
    },
    () => snapshot,
  );

  setInterval(() => void publishNow("keepalive"), 45_000); // 45s keepalive
  await publishNow("track_change");
  console.log(`[host] live in room "${session.room}" — waiting for Pear events (Ctrl-C to stop)`);
  process.on("SIGINT", () => {
    void session
      .publish({ status: "idle", is_playing: false })
      .catch(() => undefined)
      .finally(() => process.exit(0));
  });
}

// ---------------------------------------------------------------------------
// Listener mode: RTT clock sync + applyingRemote guard + three-tier drift
// ---------------------------------------------------------------------------

const DRIFT_IGNORE_S = 1.5;
const DRIFT_HARD_SEEK_S = 4.0;
const DRIFT_SYNCED_S = 0.3;
const NUDGE_CAP_MS = 10_000;

class ListenerSync {
  /** Echo-loop guard: true while a programmatic seek/pause/rate is in flight. */
  applyingRemote = false;
  private manualPause = false;
  private clockOffsetMs = 0; // server_time - (t_send + rtt/2)
  private lastSeq = -1;
  private lastPacket: RoomStatePacket | null = null;
  private localPos = 0;
  private localPlaying = false;
  private nudgeStartedAt: number | null = null;
  private rate = 1;

  private readonly offsetSec: number;

  constructor(offsetSec: number) {
    this.offsetSec = offsetSec;
  }

  /** RTT ping/pong: clock_offset = server_time - (t_send + rtt / 2). */
  handlePong(t0: number, serverStamp: number): void {
    const rtt = Date.now() - t0;
    this.clockOffsetMs = serverStamp - (t0 + rtt / 2);
  }

  get clockOffset(): number {
    return this.clockOffsetMs;
  }

  targetPosFor(packet: RoomStatePacket, now = Date.now()): number {
    // target_pos = packet_pos + ((now + clock_offset) - server_stamp)/1000 + offset
    return packet.pos + ((now + this.clockOffsetMs - packet.server_stamp) / 1_000) + this.offsetSec;
  }

  onLocalSnapshot(snapshot: PearSnapshot): void {
    this.localPos = snapshot.pos;
    this.localPlaying = snapshot.is_playing;
    if (!this.applyingRemote && !snapshot.is_playing && snapshot.title) this.manualPause = true;
    if (!this.applyingRemote && snapshot.is_playing) this.manualPause = false;
  }

  get pausedByUser(): boolean {
    return this.manualPause;
  }

  /**
   * Apply a relay packet. Returns the control actions the caller must send
   * to Pear (so this class stays testable without the REST layer).
   */
  onPacket(packet: RoomStatePacket): string[] {
    if (packet.seq <= this.lastSeq) return []; // ignore stale packets (seq < last_seq)
    this.lastSeq = packet.seq;
    this.lastPacket = packet;
    if (packet.status === "ad_break" || packet.status === "idle") return ["pause"];
    if (!this.manualPause) return ["play", ...this.correctDrift(packet, Date.now())];
    return [];
  }

  /** Periodic re-evaluation between packets (extrapolated from the last packet). */
  tick(now = Date.now()): string[] {
    if (!this.lastPacket || this.manualPause || this.lastPacket.status !== "live") return [];
    return this.correctDrift(this.lastPacket, now);
  }

  private async applyRemote(action: () => Promise<unknown>): Promise<void> {
    this.applyingRemote = true;
    try {
      await action();
    } finally {
      // Cleared after the event tick so the resulting Pear event is swallowed.
      setTimeout(() => {
        this.applyingRemote = false;
      }, 0);
    }
  }

  /** Three-tier drift correction with hysteresis. */
  private correctDrift(packet: RoomStatePacket, now: number): string[] {
    const actions: string[] = [];
    const target = this.targetPosFor(packet, now);
    const drift = target - this.localPos; // >0 behind, <0 ahead
    const abs = Math.abs(drift);

    if (this.nudgeStartedAt !== null && abs <= DRIFT_SYNCED_S) {
      // Nudge converged (<= 0.3s): restore rate 1 (hysteresis exit).
      this.rate = 1;
      this.nudgeStartedAt = null;
      actions.push("rate:1");
      return actions;
    }

    if (abs < DRIFT_IGNORE_S && this.nudgeStartedAt === null) {
      // < 1.5s and not nudging: ignore. While nudging, keep correcting
      // until <= 0.3s (or the 10s cap), per the hysteresis rule.
      return actions;
    }

    if (abs > DRIFT_HARD_SEEK_S) {
      // > 4.0s: hard seek
      this.rate = 1;
      this.nudgeStartedAt = null;
      actions.push(`seek:${target.toFixed(3)}`, "rate:1");
      return actions;
    }

    // 1.5s-4.0s: rate 1.05x/0.95x until <=0.3s, capped at 10s.
    if (this.nudgeStartedAt === null) this.nudgeStartedAt = now;
    if (abs <= DRIFT_SYNCED_S || now - this.nudgeStartedAt > NUDGE_CAP_MS) {
      this.rate = 1;
      this.nudgeStartedAt = null;
      actions.push("rate:1");
      return actions;
    }
    const wanted = drift > 0 ? 1.05 : 0.95;
    if (wanted !== this.rate) {
      this.rate = wanted;
      actions.push(`rate:${wanted}`);
    }
    return actions;
  }

  /**
   * Execute action strings (from onPacket/tick) against Pear, guarded by
   * `applyingRemote` so resulting Pear events don't echo back as local ones.
   */
  async execute(actions: string[]): Promise<void> {
    for (const action of actions) {
      if (action === "play") await this.applyRemote(() => pearControl("play"));
      else if (action === "pause") await this.applyRemote(() => pearControl("pause"));
      else if (action.startsWith("seek:")) {
        const pos = Number(action.slice("seek:".length));
        await this.applyRemote(() => pearControl("seek", { seconds: pos }));
      } else if (action.startsWith("rate:")) {
        const rate = Number(action.slice("rate:".length));
        await this.applyRemote(() => pearControl("set-playback-rate", { rate }));
      }
    }
  }
}

async function runListener(args: CliArgs, session: RelaySession): Promise<void> {
  const sync = new ListenerSync(args.offset);
  let snapshot = await fetchPearSnapshot().catch(() => null);
  if (snapshot) sync.onLocalSnapshot(snapshot);
  await connectPearWs(
    (next) => {
      snapshot = next;
      sync.onLocalSnapshot(next);
    },
    () => snapshot ?? undefined,
  );

  const applyPacket = async (packet: RoomStatePacket): Promise<void> => {
    const actions = sync.onPacket(packet);
    if (packet.video_id && snapshot?.video_id !== packet.video_id) {
      // Track change: load the host's video in Pear before correcting drift.
      await pearControl("load", { videoId: packet.video_id }).catch(() => false);
    }
    await sync.execute(actions);
    snapshot = await fetchPearSnapshot(snapshot ?? undefined).catch(() => snapshot);
    if (snapshot) sync.onLocalSnapshot(snapshot);
  };

  const connectRelay = (): WebSocket => {
    const ws = new WebSocket(roomWsUrl(args.relay, args.room)) as WebSocket;
    const sendPing = (): void => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "ping", t0: Date.now() }));
      }
    };
    ws.addEventListener("open", () => {
      console.log(`[listener] connected to relay room "${args.room}"`);
      sendPing();
    });
    ws.addEventListener("message", (event: MessageEvent) => {
      try {
        const msg = JSON.parse(String(event.data)) as RoomStatePacket & { type?: string; t0?: number; server_stamp?: number };
        if (msg.type === "pong" && typeof msg.t0 === "number" && typeof msg.server_stamp === "number") {
          sync.handlePong(msg.t0, msg.server_stamp); // RTT clock-offset sync
          return;
        }
        if (msg.v === 1 && typeof msg.seq === "number") void applyPacket(msg);
      } catch {
        // Ignore malformed/non-JSON frames.
      }
    });
    ws.addEventListener("close", () => {
      console.error("[listener] relay socket closed — falling back to polling state.json");
      void pollLoop();
    });
    return ws;
  };

  let polling = false;
  const pollLoop = async (): Promise<void> => {
    if (polling) return;
    polling = true;
    try {
      while (polling) {
        const packet = await session.fetchState().catch(() => null);
        if (packet) await applyPacket(packet);
        await new Promise((resolve) => setTimeout(resolve, 5_000)); // 5-10s backoff window
      }
    } finally {
      polling = false;
    }
  };

  const relayWs = connectRelay();
  // Clock-offset refresh on join and every 5 minutes (SPEC.md §5): RTT ping.
  setInterval(() => {
    if (relayWs.readyState === WebSocket.OPEN) {
      relayWs.send(JSON.stringify({ type: "ping", t0: Date.now() }));
    }
  }, 5 * 60 * 1_000);
  setInterval(() => {
    void (async () => {
      const fresh = await fetchPearSnapshot(snapshot ?? undefined).catch(() => null);
      if (fresh) {
        sync.onLocalSnapshot(fresh);
        snapshot = fresh;
      }
      await sync.execute(sync.tick());
    })();
  }, 1_000);

  console.log(`[listener] joined room "${args.room}" via ${args.relay} (offset ${args.offset}s) — Ctrl-C to stop`);
  await new Promise<void>(() => undefined); // run until killed
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  setPearAccessToken(args.pearToken);
  let masterSecret = args.key;
  if (!masterSecret) {
    masterSecret = randomMasterSecret();
    console.log("[bridge] no --key given; generated a one-session master_secret (not persisted):");
    console.log(`[bridge]   master_secret=${masterSecret}`);
  }
  const session = new RelaySession(args, masterSecret);
  if (args.mode === "host") {
    await runHost(session);
  } else {
    await runListener(args, session);
  }
}

main().catch((err) => {
  console.error("[bridge] fatal:", err instanceof Error ? err.message : err);
  process.exit(1);
});
