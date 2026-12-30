/**
 * StreamSync sync engine — listener-poll module (extracted from backend.ts).
 *
 * Pure functions over the structural host interface; owns no engine state.
 */

import { QUOTA_ERROR, errorMessage, fetchWithTimeout, formatResponseError, isRecord } from './relay-client';
import { isPlatformDailyLimit429, stateJsonUrl, type RoomStatePacket } from './protocol';
import { WS_OPEN, type StreamSyncMode } from './types';
import { POLL_INTERVAL_MS, POLL_PING_INTERVAL_MS, isFiniteNumber } from './engine-shared';
import { parseRoomPacket } from './packet-parsers';

/** Structural view of the SyncEngine members this module drives. */
export interface ListenerPollHost {
  controllers: Set<AbortController>;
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
  listeners: number | null;
  error: string | null;
  ws: WebSocket | null;
  wsPingTimer: ReturnType<typeof setInterval> | null;
  pollTimer: ReturnType<typeof setInterval> | null;
  pollInFlight: boolean;
  relayWantsPoll: boolean;
  listenerId: string;
  lastPingAt: number | null;
  applyPacket(packet: RoomStatePacket, epoch: number): Promise<void>;
  emitStatus(force?: boolean): void;
  isDefaultRelay(): boolean;
  pollOnce(epoch: number): Promise<void>;
}

export function sendWsPing(host: ListenerPollHost, ws: WebSocket): void {
  if (ws.readyState !== WS_OPEN) return;
  try {
    ws.send(JSON.stringify({ type: 'ping', t0: Date.now() }));
  } catch {
    // Socket is closing; close handler will fall back to polling.
  }
}

export function clearWsPing(host: ListenerPollHost): void {
  if (host.wsPingTimer) {
    clearInterval(host.wsPingTimer);
    host.wsPingTimer = null;
  }
}

export function startPolling(host: ListenerPollHost, epoch: number): void {
  if (epoch !== host.epoch || !host.running || host.mode !== 'listener') {
    return;
  }
  if (host.pollTimer) return;
  host.transport = 'poll';
  host.pollTimer = setInterval(() => {
    host.pollOnce(epoch).catch(() => {});
  }, POLL_INTERVAL_MS);
  host.pollOnce(epoch).catch(() => {});
}

export function stopPolling(host: ListenerPollHost): void {
  if (host.pollTimer) {
    clearInterval(host.pollTimer);
    host.pollTimer = null;
  }
}

export async function pollOnce(host: ListenerPollHost, epoch: number): Promise<void> {
  if (epoch !== host.epoch || !host.running || host.mode !== 'listener') {
    return;
  }
  if (host.pollInFlight) return;
  host.pollInFlight = true;
  try {
    if (host.ws && host.ws.readyState === WS_OPEN && !host.relayWantsPoll) {
      // WebSocket is healthy; polling is only needed while connecting or
      // after the relay requests poll mode.
      const pollTimerActive = host.pollTimer !== null;
      if (pollTimerActive) return;
    }

    const now = Date.now();
    if (
      host.lastPingAt === null ||
      now - host.lastPingAt >= POLL_PING_INTERVAL_MS
    ) {
      host.lastPingAt = now;
      try {
        const pingRes = await fetchWithTimeout(
          `${host.relayOrigin}/rooms/${host.room}/ping`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ listener_id: host.listenerId }),
          },
          5_000,
          host.controllers,
        );
        if (pingRes.ok) {
          const body: unknown = await pingRes.json().catch(() => null);
          if (isRecord(body) && isFiniteNumber(body.listeners)) {
            host.listeners = body.listeners;
            host.emitStatus();
          }
        } else if (host.isDefaultRelay() && pingRes.status === 429) {
          const bodyText = await pingRes.text().catch(() => '');
          if (isPlatformDailyLimit429(pingRes.status, bodyText)) {
            host.error = QUOTA_ERROR;
            host.emitStatus();
          }
        }
      } catch {
        // Presence beacon is best-effort.
      }
    }
    if (epoch !== host.epoch) return;

    const t0 = Date.now();
    let res: Response;
    try {
      res = await fetchWithTimeout(
        stateJsonUrl(host.relayOrigin, host.room),
        { headers: { accept: 'application/json' } },
        5_000,
        host.controllers,
      );
    } catch (err) {
      if (epoch !== host.epoch) return;
      host.connected = false;
      if (host.transport === 'poll') {
        host.error = `Poll failed: ${errorMessage(err)}`;
        host.emitStatus();
      }
      return;
    }
    const t1 = Date.now();
    if (epoch !== host.epoch) return;
    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      host.connected = false;
      if (host.isDefaultRelay() && isPlatformDailyLimit429(res.status, bodyText)) {
        host.error = QUOTA_ERROR;
      } else {
        host.error = `State fetch failed: HTTP ${res.status}${formatResponseError(bodyText)}`;
      }
      host.emitStatus();
      return;
    }
    host.connected = true;
    if (
      !(host.ws && host.ws.readyState === WS_OPEN && !host.relayWantsPoll)
    ) {
      host.transport = 'poll';
    }

    if (!host.clockSynced) {
      const dateHeader = res.headers.get('date');
      if (dateHeader) {
        const serverMs = Date.parse(dateHeader);
        if (Number.isFinite(serverMs)) {
          // HTTP-date has one-second resolution; +500ms minimizes the worst
          // case until a WebSocket pong supplies an exact RTT offset.
          const halfRtt = (t0 + t1) / 2;
          host.clockOffsetMs = serverMs + 500 - halfRtt;
          host.rttMs = Math.max(0, t1 - t0);
          host.clockSynced = true;
        }
      }
    }

    let body: unknown;
    try {
      body = await res.json();
    } catch {
      host.error = 'State response was not valid JSON.';
      host.emitStatus();
      return;
    }
    const packet = parseRoomPacket(body);
    if (!packet || packet.room !== host.room) {
      host.error = 'State response was not a valid v1 room packet.';
      host.emitStatus();
      return;
    }
    host.error = null;
    await host.applyPacket(packet, epoch);
  } finally {
    host.pollInFlight = false;
    host.emitStatus();
  }
}
