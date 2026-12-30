/**
 * StreamSync sync engine — reactions-commands module (extracted from backend.ts).
 *
 * Pure functions over the structural host interface; owns no engine state.
 */

import { fetchWithTimeout, isRecord } from './relay-client';
import { isValidReaction, isValidVideoId, stateJsonUrl, type PublishReason, type RoomStatePacket } from './protocol';
import { IPC, WS_OPEN, type PlayerSnapshot, type RemoteAction, type StreamSyncConfig, type StreamSyncMode } from './types';
import { REACTION_MIN_INTERVAL_MS } from './engine-shared';
import { type BackendContext } from '@/types/contexts';

/** Structural view of the SyncEngine members this module drives. */
export interface CommandsHost {
  ctx: BackendContext<StreamSyncConfig>;
  config: StreamSyncConfig;
  controllers: Set<AbortController>;
  epoch: number;
  running: boolean;
  mode: StreamSyncMode;
  room: string;
  relayOrigin: string;
  hostWs: WebSocket | null;
  hostPacket: RoomStatePacket | null;
  ws: WebSocket | null;
  lastReactAt: number;
  dispatchRemote(actions: RemoteAction[], epoch: number): Promise<void>;
  emitStatus(force?: boolean): void;
  enqueueHostPublish(reason: PublishReason, overrideSnapshot?: PlayerSnapshot): void;
  requestSnapshot(timeoutMs?: number): Promise<PlayerSnapshot | null>;
  sendQueueRemove(id: string): void;
}

/**
 * Sends a reaction over whichever room socket this engine owns (host:
 * hostWs, listener: ws). The relay validates the emoji, rate-limits per
 * socket and broadcasts to every socket in the room. Reactions may be
 * anonymous: an empty sender is simply omitted.
 */
export function sendReaction(host: CommandsHost, raw: unknown): { ok: boolean; error?: string } {
  if (!host.running) {
    return { ok: false, error: 'Engine is not running.' };
  }
  const payload = isRecord(raw) ? raw : { emoji: raw };
  const emoji = payload.emoji;
  if (!isValidReaction(emoji)) {
    return { ok: false, error: 'That reaction is not allowed.' };
  }
  const ws = host.mode === 'host' ? host.hostWs : host.ws;
  if (!ws || ws.readyState !== WS_OPEN) {
    return { ok: false, error: 'Not connected to the relay yet.' };
  }
  const now = Date.now();
  if (now - host.lastReactAt < REACTION_MIN_INTERVAL_MS) {
    return { ok: false, error: 'Slow down — one reaction at a time.' };
  }
  host.lastReactAt = now;

  const rawSender =
    typeof payload.sender === 'string'
      ? payload.sender.trim()
      : host.config.displayName.trim();
  const sender = rawSender.slice(0, 32);
  try {
    ws.send(
      JSON.stringify({
        type: 'react',
        emoji,
        ...(sender.length > 0 ? { sender } : {}),
      }),
    );
  } catch {
    return { ok: false, error: 'Could not send the reaction.' };
  }
  return { ok: true };
}

/** Validates an incoming relay reaction broadcast and forwards it to the renderer. */
export function forwardReaction(host: CommandsHost, parsed: Record<string, unknown>): void {
  const emoji = parsed.emoji;
  if (!isValidReaction(emoji)) return;
  const sender =
    typeof parsed.sender === 'string' && parsed.sender.trim().length > 0
      ? parsed.sender.trim().slice(0, 32)
      : null;
  try {
    host.ctx.ipc.send(IPC.reaction, { emoji, sender });
  } catch {
    // Renderer may be gone during shutdown.
  }
}

/** Toggles this socket's vote on a queue item (relay enforces allow_queue). */
export function queueVote(host: CommandsHost, raw: unknown): { ok: boolean; error?: string } {
  if (!host.running) {
    return { ok: false, error: 'Engine is not running.' };
  }
  const id = isRecord(raw) && typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) return { ok: false, error: 'Missing queue item id.' };
  const ws = host.mode === 'host' ? host.hostWs : host.ws;
  if (!ws || ws.readyState !== WS_OPEN) {
    return { ok: false, error: 'Not connected to the relay yet.' };
  }
  try {
    ws.send(JSON.stringify({ type: 'queue_vote', id }));
  } catch {
    return { ok: false, error: 'Could not send the vote.' };
  }
  return { ok: true };
}

/** Host removes a queue item over the host socket (relay requires host auth). */
export function queueRemove(host: CommandsHost, raw: unknown): { ok: boolean; error?: string } {
  if (!host.running || host.mode !== 'host') {
    return { ok: false, error: 'Only the host can remove queue items.' };
  }
  const id = isRecord(raw) && typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) return { ok: false, error: 'Missing queue item id.' };
  const ws = host.hostWs;
  if (!ws || ws.readyState !== WS_OPEN) {
    return { ok: false, error: 'Not connected to the relay yet.' };
  }
  try {
    ws.send(JSON.stringify({ type: 'queue_remove', id }));
  } catch {
    return { ok: false, error: 'Could not remove the queue item.' };
  }
  return { ok: true };
}

/** Host plays a queue item now and drops it from the queue. */
export async function queuePlay(host: CommandsHost, raw: unknown): Promise<{ ok: boolean; error?: string }> {
  if (!host.running || host.mode !== 'host') {
    return { ok: false, error: 'Queue playback is host-only.' };
  }
  const id = isRecord(raw) && typeof raw.id === 'string' ? raw.id.trim() : '';
  let item = (host.hostPacket?.queue ?? []).find((q) => q.id === id);
  if (!item) {
    // Local mirror may be stale (e.g. right after startup, before the first
    // relay broadcast landed): pull the authoritative packet once and retry.
    try {
      const res = await fetchWithTimeout(
        stateJsonUrl(host.relayOrigin, host.room),
        {},
        6_000,
        host.controllers,
      );
      if (res.ok) {
        const data: unknown = await res.json().catch(() => null);
        if (isRecord(data) && Array.isArray(data.queue)) {
          host.hostPacket = {
            ...(host.hostPacket ?? {}),
            ...data,
            queue: data.queue,
          } as unknown as RoomStatePacket;
          host.emitStatus();
        }
      }
    } catch {
      /* fall through to the not-found error below */
    }
    item = (host.hostPacket?.queue ?? []).find((q) => q.id === id);
  }
  if (!item || !isValidVideoId(item.video_id)) {
    return { ok: false, error: 'That queue item is no longer available.' };
  }
  // The host's intent is explicit: drop it from the queue immediately and
  // let the broadcast packet refresh both panels.
  host.sendQueueRemove(id);
  const ep = host.epoch;
  const videoId = item.video_id;
  host.dispatchRemote(
    [
      { type: 'load', videoId, startSeconds: 0 },
      { type: 'rate', rate: 1 },
      { type: 'play' },
    ],
    ep,
  )
    .then(async () => {
      await new Promise((r) => setTimeout(r, 700));
      if (ep !== host.epoch || !host.running) return;
      const snapshot = await host.requestSnapshot(500);
      host.emitStatus(true);
      // Publish only once the snapshot confirms the queued track is loaded
      // and playing (same pattern as resolveSuggestion).
      if (
        !snapshot ||
        ep !== host.epoch ||
        snapshot.videoId !== videoId ||
        snapshot.paused
      ) {
        return;
      }
      host.enqueueHostPublish('track_change', snapshot);
    })
    .catch(() => {});
  return { ok: true };
}
