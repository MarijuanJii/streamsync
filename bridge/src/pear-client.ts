/**
 * Pear Desktop API Server client (127.0.0.1:26538): auth, REST controls,
 * song snapshots and the PLAYER_INFO websocket. Split out of index.ts in
 * Pass 4 (verbatim move; behavior unchanged).
 */
import { type HostStatePublish } from "../../shared/protocol.ts";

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

export function setPearAccessToken(token: string | null): void {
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

export interface PearSnapshot {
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

export async function fetchPearSnapshot(fallback?: PearSnapshot): Promise<PearSnapshot> {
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

export async function pearControl(command: string, body?: Record<string, unknown>): Promise<boolean> {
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

export async function connectPearWs(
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

export function eventTypeOf(raw: unknown): string {
  const root = asRecord(raw);
  const type = pickString(root.type, root.event, root.name);
  return type ? type.toLowerCase() : "";
}
