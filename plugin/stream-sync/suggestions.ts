/**
 * StreamSync sync engine — suggestions module (extracted from backend.ts).
 *
 * Pure functions over the structural host interface; owns no engine state.
 */

import { isRecord } from './relay-client';
import { type PublishReason } from './protocol';
import { WS_OPEN, type PlayerSnapshot, type RemoteAction, type StreamSyncConfig, type StreamSyncMode, type TrackSuggestion } from './types';
import { SUGGEST_META_TIMEOUT_MS } from './engine-shared';
import { extractVideoId } from './youtube-meta';

/** Structural view of the SyncEngine members this module drives. */
export interface SuggestionsHost {
  config: StreamSyncConfig;
  epoch: number;
  running: boolean;
  mode: StreamSyncMode;
  suggestions: TrackSuggestion[];
  ws: WebSocket | null;
  dispatchRemote(actions: RemoteAction[], epoch: number): Promise<void>;
  emitStatus(force?: boolean): void;
  enqueueHostPublish(reason: PublishReason, overrideSnapshot?: PlayerSnapshot): void;
  requestSnapshot(timeoutMs?: number): Promise<PlayerSnapshot | null>;
}

/**
 * Listener "Suggest a Track": accepts a YouTube Music URL or bare 11-char
 * video id and sends it over the room socket. The relay validates,
 * rate-limits and forwards to the host only.
 */
export async function suggestTrack(host: SuggestionsHost, raw: unknown): Promise<{ ok: boolean; error?: string }> {
  if (!host.running || host.mode !== 'listener') {
    return {
      ok: false,
      error: 'Suggestions are only available in Listener mode.',
    };
  }
  const ws = host.ws;
  if (!ws || ws.readyState !== WS_OPEN) {
    return { ok: false, error: 'Not connected to the relay yet.' };
  }
  const payload = isRecord(raw) ? raw : { input: raw };
  const videoId = extractVideoId(payload.input ?? raw);
  if (!videoId) {
    return {
      ok: false,
      error: 'Enter a YouTube Music link or an 11-character video ID.',
    };
  }
  const rawSender =
    typeof payload.sender === 'string'
      ? payload.sender.trim()
      : host.config.displayName.trim();
  const displayName = rawSender.slice(0, 24);
  let title: string | undefined;
  // Bound the optional metadata lookup with one shared deadline so a slow
  // oembed/watch fetch cannot stall the suggestion indefinitely.
  const metaController = new AbortController();
  const metaTimer = setTimeout(
    () => metaController.abort(),
    SUGGEST_META_TIMEOUT_MS,
  );
  try {
    const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const res = await fetch(
      `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watchUrl)}`,
      { signal: metaController.signal },
    );
    if (res.ok) {
      const meta = (await res.json()) as {
        title?: unknown;
        author_name?: unknown;
      };
      if (typeof meta.title === 'string' && meta.title.trim().length > 0) {
        const songTitle = meta.title.trim();
        const author =
          typeof meta.author_name === 'string'
            ? meta.author_name.replace(/\s*-\s*Topic$/i, '').trim()
            : '';
        title = (
          author.length > 0 ? `${songTitle} — ${author}` : songTitle
        ).slice(0, 120);
      }
    }
    if (!title) {
      const pageRes = await fetch(watchUrl, {
        signal: metaController.signal,
      });
      if (pageRes.ok) {
        const html = await pageRes.text();
        const m = /<title>([^<]+)<\/title>/i.exec(html);
        if (m?.[1]) {
          const cleaned = m[1].replace(/\s*-\s*YouTube\s*$/i, '').trim();
          if (cleaned.length > 0 && cleaned.toLowerCase() !== 'youtube') {
            title = cleaned.slice(0, 120);
          }
        }
      }
    }
  } catch {
    // Optional metadata lookup; fall back to videoId if unavailable.
  } finally {
    clearTimeout(metaTimer);
  }
  // The socket may have closed or been replaced during the metadata lookup.
  if (host.ws !== ws || ws.readyState !== WS_OPEN) {
    return {
      ok: false,
      error: 'Relay connection closed while fetching track info.',
    };
  }
  try {
    ws.send(
      JSON.stringify({
        type: 'suggest',
        video_id: videoId,
        ...(title ? { title } : {}),
        ...(displayName.length > 0 ? { sender: displayName } : {}),
      }),
    );
  } catch {
    return { ok: false, error: 'Could not send the suggestion.' };
  }
  return { ok: true };
}

/**
 * Host resolves a pending suggestion: dismiss it, or load and play it now.
 * Playing reuses the normal remote-action path so the renderer loads the
 * track and the host publishes the new state like any other change.
 */
export function resolveSuggestion(host: SuggestionsHost, raw: unknown): { ok: boolean; error?: string } {
  if (!host.running || host.mode !== 'host') {
    return {
      ok: false,
      error: 'Suggestions can only be resolved in Host mode.',
    };
  }
  if (!isRecord(raw) || typeof raw.id !== 'string') {
    return { ok: false, error: 'Invalid suggestion payload.' };
  }
  const action = raw.action;
  if (action !== 'play' && action !== 'dismiss') {
    return { ok: false, error: 'Invalid suggestion action.' };
  }
  const index = host.suggestions.findIndex((s) => s.id === raw.id);
  if (index === -1) {
    return { ok: false, error: 'That suggestion is no longer pending.' };
  }
  const [suggestion] = host.suggestions.splice(index, 1);
  host.emitStatus(true);
  if (action === 'play' && suggestion) {
    const ep = host.epoch;
    const suggestedVideoId = suggestion.videoId;
    host.dispatchRemote(
      [
        { type: 'load', videoId: suggestion.videoId, startSeconds: 0 },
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
        // The renderer may drop player events while applying the remote
        // action, so publish only once the snapshot confirms the suggested
        // track is actually loaded and playing in this session.
        if (
          !snapshot ||
          ep !== host.epoch ||
          snapshot.videoId !== suggestedVideoId ||
          snapshot.paused
        ) {
          return;
        }
        host.enqueueHostPublish('track_change', snapshot);
      })
      .catch(() => {});
  }
  return { ok: true };
}
