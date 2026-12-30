/**
 * Listener mode: RTT clock sync + applyingRemote guard + three-tier drift
 * correction. Split out of index.ts in Pass 4 (verbatim move; behavior
 * unchanged).
 */
import { roomWsUrl, type RoomStatePacket } from "../../shared/protocol.ts";
import type { CliArgs } from "./cli.ts";
import { connectPearWs, fetchPearSnapshot, pearControl, type PearSnapshot } from "./pear-client.ts";
import type { RelaySession } from "./relay-session.ts";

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

export async function runListener(args: CliArgs, session: RelaySession): Promise<void> {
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
