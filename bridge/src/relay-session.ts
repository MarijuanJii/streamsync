/**
 * Shared relay session (room claim, keyed state publish/fetch) and host mode:
 * event-driven publishing, seek debounced 250ms, 45s keepalive. Split out of
 * index.ts in Pass 4 (verbatim move; behavior unchanged).
 */
import {
  deriveRelayKey,
  sha256OfKey,
  stateJsonUrl,
  type HostStatePublish,
  type RoomStatePacket,
} from "../../shared/protocol.ts";
import type { CliArgs } from "./cli.ts";
import { connectPearWs, eventTypeOf, fetchPearSnapshot } from "./pear-client.ts";

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exit(code?: number): never;
  on(event: string, listener: () => void): void;
};

// ---------------------------------------------------------------------------
// Shared relay session (host publishing / key handling)
// ---------------------------------------------------------------------------

export class RelaySession {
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

export function randomMasterSecret(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------------------
// Host mode: event-driven publishing, seek debounced 250ms, 45s keepalive
// ---------------------------------------------------------------------------

export async function runHost(session: RelaySession): Promise<void> {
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
