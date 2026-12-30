/**
 * StreamSync sync engine — listener-run module (extracted from backend.ts).
 *
 * Pure functions over the structural host interface; owns no engine state.
 */

import { errorMessage, isRecord } from './relay-client';
import { roomWsUrl, type RoomStatePacket } from './protocol';
import { type RemoteAction, type StreamSyncMode } from './types';
import { CLOCK_PING_INTERVAL_MS, WS_RETRY_MS } from './engine-shared';
import { parseRoomPacket } from './packet-parsers';

/** Structural view of the SyncEngine members this module drives. */
export interface ListenerRunHost {
  epoch: number;
  running: boolean;
  mode: StreamSyncMode;
  room: string;
  relayOrigin: string;
  connected: boolean;
  transport: 'none' | 'ws' | 'poll';
  clockSynced: boolean;
  clockOffsetMs: number;
  rttMs: number | null;
  manualPause: boolean;
  lastPacket: RoomStatePacket | null;
  error: string | null;
  ws: WebSocket | null;
  wsPingTimer: ReturnType<typeof setInterval> | null;
  wsRetryTimer: ReturnType<typeof setTimeout> | null;
  relayWantsPoll: boolean;
  tickTimer: ReturnType<typeof setInterval> | null;
  applyPacket(packet: RoomStatePacket, epoch: number): Promise<void>;
  clearWsPing(): void;
  computeDriftActions(packet: RoomStatePacket, now: number): RemoteAction[];
  connectRelayWs(epoch: number): void;
  dispatchRemote(actions: RemoteAction[], epoch: number): Promise<void>;
  emitStatus(force?: boolean): void;
  forwardReaction(parsed: Record<string, unknown>): void;
  listenerTick(epoch: number): Promise<void>;
  pollOnce(epoch: number): Promise<void>;
  scheduleWsReconnect(epoch: number, delayMs?: number): void;
  sendWsPing(ws: WebSocket): void;
  startPolling(epoch: number): void;
  stopPolling(): void;
}

export function runListener(host: ListenerRunHost, epoch: number): void {
  host.connectRelayWs(epoch);
  host.tickTimer = setInterval(() => {
    host.listenerTick(epoch).catch(() => {});
  }, 1_000);
  // Pull the current state immediately; the relay does not replay the last
  // packet on WebSocket connect.
  host.pollOnce(epoch).catch(() => {});
  host.emitStatus(true);
}

export function scheduleWsReconnect(host: ListenerRunHost, epoch: number, delayMs: number = WS_RETRY_MS): void {
  if (epoch !== host.epoch || !host.running || host.mode !== 'listener') {
    return;
  }
  if (host.relayWantsPoll) return;
  if (host.wsRetryTimer) clearTimeout(host.wsRetryTimer);
  host.wsRetryTimer = setTimeout(() => {
    host.wsRetryTimer = null;
    if (epoch !== host.epoch || !host.running || host.mode !== 'listener') {
      return;
    }
    if (host.relayWantsPoll || host.ws) return;
    host.connectRelayWs(epoch);
  }, delayMs);
}

export function connectRelayWs(host: ListenerRunHost, epoch: number): void {
  if (epoch !== host.epoch || !host.running || host.mode !== 'listener') {
    return;
  }
  let ws: WebSocket;
  try {
    ws = new WebSocket(roomWsUrl(host.relayOrigin, host.room));
  } catch (err) {
    host.error = `WebSocket unavailable (${errorMessage(err)}); polling every 3s.`;
    host.transport = 'poll';
    host.startPolling(epoch);
    host.scheduleWsReconnect(epoch);
    host.emitStatus(true);
    return;
  }
  host.ws = ws;

  ws.addEventListener('open', () => {
    if (epoch !== host.epoch || host.ws !== ws) {
      try {
        ws.close();
      } catch {
        // Ignore.
      }
      return;
    }
    host.connected = true;
    host.transport = 'ws';
    host.error = null;
    host.stopPolling();
    if (host.wsRetryTimer) {
      clearTimeout(host.wsRetryTimer);
      host.wsRetryTimer = null;
    }
    host.sendWsPing(ws);
    if (host.wsPingTimer) clearInterval(host.wsPingTimer);
    // Clock-offset refresh on join and every 5 minutes (RTT ping/pong).
    host.wsPingTimer = setInterval(() => {
      if (host.ws === ws) host.sendWsPing(ws);
    }, CLOCK_PING_INTERVAL_MS);
    host.emitStatus(true);
  });

  ws.addEventListener('message', (event: MessageEvent) => {
    if (epoch !== host.epoch || host.ws !== ws) return;
    const data = typeof event.data === 'string' ? event.data : '';
    if (!data) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    if (!isRecord(parsed)) return;
    if (
      parsed.type === 'pong' &&
      typeof parsed.t0 === 'number' &&
      typeof parsed.server_stamp === 'number'
    ) {
      const now = Date.now();
      const rtt = Math.max(0, now - parsed.t0);
      host.rttMs = rtt;
      const halfRtt = rtt / 2;
      host.clockOffsetMs = parsed.server_stamp - (parsed.t0 + halfRtt);
      host.clockSynced = true;
      host.emitStatus();
      if (
        host.lastPacket &&
        host.lastPacket.status === 'live' &&
        host.lastPacket.is_playing === true &&
        !host.manualPause
      ) {
        const actions = host.computeDriftActions(host.lastPacket, now);
        if (actions.length > 0)
          host.dispatchRemote(actions, epoch).catch(() => {});
      }
      return;
    }
    if (parsed.type === 'reaction') {
      host.forwardReaction(parsed);
      return;
    }
    const packet = parseRoomPacket(parsed);
    if (!packet || packet.room !== host.room) return;
    host.applyPacket(packet, epoch).catch(() => {});
  });

  ws.addEventListener('error', () => {
    if (epoch !== host.epoch || host.ws !== ws) return;
    host.error = 'Relay WebSocket error — using 3s polling fallback.';
    host.emitStatus();
    if (ws.readyState !== 2 && ws.readyState !== 3) {
      host.startPolling(epoch);
    }
  });

  ws.addEventListener('close', () => {
    if (host.ws !== ws) return;
    host.ws = null;
    host.clearWsPing();
    host.connected = false;
    if (epoch !== host.epoch || !host.running || host.mode !== 'listener') {
      return;
    }
    host.transport = 'poll';
    host.error = host.error ?? 'Relay WebSocket closed — polling every 3s.';
    host.startPolling(epoch);
    if (!host.relayWantsPoll) host.scheduleWsReconnect(epoch);
    host.emitStatus(true);
  });
}
