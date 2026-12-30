/**
 * StreamSync backend lifecycle + IPC glue (extracted from backend.ts).
 *
 * Owns the shared mutable runtime state (backend context, engine instance,
 * active config, duck-shortcut registration) and the createBackend definition.
 */

import { validRoomId, validateRelayOrigin } from './protocol';
import { IPC, defaultConfig, normalizeConfig, normalizeDuckShortcut, randomHex, type EngineStatus, type StreamSyncConfig } from './types';
import { fetchDirectoryFromOrigin } from './packet-parsers';
import { idleStatus, formatDebugInfo, configsEqual } from './debug-status';
import { takePendingInviteUrls } from './invite-buffer';
import { type BackendContext } from '@/types/contexts';
import { app, globalShortcut } from 'electron';
import { createBackend } from '@/utils';
import { SyncEngine } from './engine-core';

// ---------------------------------------------------------------------------
// Backend lifecycle + IPC glue
// ---------------------------------------------------------------------------

let backendContext: BackendContext<StreamSyncConfig> | null = null;
let engine: SyncEngine | null = null;
let activeConfig: StreamSyncConfig = normalizeConfig(defaultConfig);
let eventListenersInstalled = false;

function getCurrentStatus(): EngineStatus {
  return engine?.getStatus() ?? idleStatus(activeConfig);
}

export function getDebugInfo(): string {
  return formatDebugInfo(getCurrentStatus());
}

function installEventListeners(): void {
  if (eventListenersInstalled || !backendContext) return;
  eventListenersInstalled = true;
  backendContext.ipc.on(IPC.playerEvent, (raw: unknown) => {
    engine?.handlePlayerEvent(raw);
  });
  backendContext.ipc.on(
    IPC.snapshotResponse,
    (requestId: unknown, rawSnapshot: unknown) => {
      engine?.handleSnapshotResponse(requestId, rawSnapshot);
    },
  );
  backendContext.ipc.on(IPC.remoteApplied, (requestId: unknown) => {
    engine?.handleRemoteAck(requestId);
  });
}

function startEngineFor(
  ctx: BackendContext<StreamSyncConfig>,
  config: StreamSyncConfig,
): void {
  engine?.stop(false);
  engine = null;
  activeConfig = config;
  const next = new SyncEngine(ctx, config);
  engine = next;
  next.start();
}

function handleInviteUri(rawUrl: string): boolean {
  if (!backendContext) return false;
  const lower = rawUrl.toLowerCase();
  if (!lower.startsWith('pear://') && !lower.startsWith('youtubemusic://')) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  const action = (
    parsed.hostname || parsed.pathname.replace(/^\/+/, '')
  ).toLowerCase();
  if (action !== 'join') return false;
  const room = (parsed.searchParams.get('room') ?? '').trim().toLowerCase();
  if (!validRoomId(room)) return false;
  const relayParam = (parsed.searchParams.get('relay') ?? '').trim();
  const nextPatch: Partial<StreamSyncConfig> = {
    mode: 'listener',
    room,
  };
  const validRelay = validateRelayOrigin(relayParam);
  if (validRelay !== null) {
    nextPatch.relay = validRelay;
  }
  const updated = normalizeConfig({ ...activeConfig, ...nextPatch });
  activeConfig = updated;
  Promise.resolve(backendContext.setConfig(nextPatch)).catch(() => undefined);
  startEngineFor(backendContext, activeConfig);
  if (backendContext.window && !backendContext.window.isDestroyed()) {
    if (backendContext.window.isMinimized()) backendContext.window.restore();
    backendContext.window.show();
    backendContext.window.focus();
  }
  return true;
}

// ---------------------------------------------------------------------------
// v1.5: Electron global shortcut for ducking (host opt-in)
// ---------------------------------------------------------------------------

let globalDuckRegistered = false;
let registeredDuckShortcut = '';

function unregisterGlobalDuckShortcut(): void {
  if (!globalDuckRegistered) return;
  try {
    globalShortcut.unregister(registeredDuckShortcut);
  } catch {
    // Already unregistered or invalid accelerator.
  }
  globalDuckRegistered = false;
  registeredDuckShortcut = '';
}

/**
 * Registers (or re-registers) the duck shortcut for the given config. Safe to
 * call repeatedly: no-op when the same accelerator is already registered.
 */
function syncGlobalDuckShortcut(config: StreamSyncConfig): void {
  const accelerator = config.globalDuckShortcut
    ? normalizeDuckShortcut(config.duckShortcut)
    : '';
  if (!accelerator) {
    unregisterGlobalDuckShortcut();
    return;
  }
  if (globalDuckRegistered && registeredDuckShortcut === accelerator) return;
  unregisterGlobalDuckShortcut();
  try {
    const ok = globalShortcut.register(accelerator, () => {
      engine?.toggleDuck();
    });
    if (ok) {
      globalDuckRegistered = true;
      registeredDuckShortcut = accelerator;
    }
  } catch {
    // Registration failed (e.g. accelerator taken by another app): the
    // renderer-side keydown binding still works while the window is focused.
  }
}

// Stable module-level references so start()/stop() add/remove the exact same
// listeners (no leaked handlers across plugin restarts).
const onSecondInstance = (_event: unknown, argv: string[]): void => {
  for (const arg of argv) {
    if (handleInviteUri(arg)) break;
  }
};
const onOpenUrl = (
  event: { preventDefault?: () => void },
  url: string,
): void => {
  if (handleInviteUri(url)) {
    event.preventDefault?.();
  }
};

export const backend = createBackend<object, StreamSyncConfig>({
  async start(ctx) {
    backendContext = ctx;
    activeConfig = normalizeConfig(await ctx.getConfig());
    if (!activeConfig.saveRelay && (activeConfig.relay !== defaultConfig.relay || (activeConfig.directoryRelay && activeConfig.directoryRelay !== defaultConfig.relay))) {
      activeConfig = { ...activeConfig, relay: defaultConfig.relay, directoryRelay: defaultConfig.relay };
      await ctx.setConfig(activeConfig);
    }

    // Host mode persists a generated master secret so derived keys stay stable
    // across room restarts.
    if (
      activeConfig.mode === 'host' &&
      activeConfig.masterSecret.length === 0
    ) {
      activeConfig = { ...activeConfig, masterSecret: randomHex(24) };
      Promise.resolve(
        ctx.setConfig({ masterSecret: activeConfig.masterSecret }),
      ).catch(() => undefined);
    }

    installEventListeners();

    syncGlobalDuckShortcut(activeConfig);

    ctx.ipc.handle(IPC.getStatus, () => getCurrentStatus());
    ctx.ipc.handle(IPC.getDebugInfo, () => getDebugInfo());
    ctx.ipc.handle(IPC.snapToHost, () => {
      engine?.snapToHost();
    });
    ctx.ipc.handle(IPC.fetchDirectory, (origin: unknown) =>
      fetchDirectoryFromOrigin(origin),
    );
    ctx.ipc.handle(
      IPC.suggestTrack,
      (raw: unknown) =>
        engine?.suggestTrack(raw) ?? {
          ok: false,
          error: 'Engine is not running.',
        },
    );
    ctx.ipc.handle(
      IPC.resolveSuggestion,
      (raw: unknown) =>
        engine?.resolveSuggestion(raw) ?? {
          ok: false,
          error: 'Engine is not running.',
        },
    );
    ctx.ipc.handle(
      IPC.sendReaction,
      (raw: unknown) =>
        engine?.sendReaction(raw) ?? {
          ok: false,
          error: 'Engine is not running.',
        },
    );
    ctx.ipc.handle(
      IPC.queueVote,
      (raw: unknown) =>
        engine?.queueVote(raw) ?? {
          ok: false,
          error: 'Engine is not running.',
        },
    );
    ctx.ipc.handle(
      IPC.queueRemove,
      (raw: unknown) =>
        engine?.queueRemove(raw) ?? {
          ok: false,
          error: 'Engine is not running.',
        },
    );
    ctx.ipc.handle(
      IPC.queuePlay,
      (raw: unknown) =>
        engine?.queuePlay(raw) ?? {
          ok: false,
          error: 'Engine is not running.',
        },
    );
    ctx.ipc.handle(
      IPC.queueImportBulk,
      (raw: unknown) =>
        engine?.queueImportBulk(raw) ?? Promise.resolve({
          ok: false,
          error: 'Engine is not running.',
        }),
    );
    // v2.3: host clears the entire Up-Next Queue (and its saved snapshot).
    ctx.ipc.handle(
      IPC.clearQueue,
      () =>
        engine?.clearHostQueue() ?? Promise.resolve({
          ok: false,
          error: 'Engine is not running.',
        }),
    );
    // v2.3: host imports a YouTube/YTM playlist into the queue. The engine
    // method never throws — parse/fetch failures come back as { ok, error }.
    ctx.ipc.handle(
      IPC.playlistImport,
      (raw: unknown) =>
        engine?.queueImportPlaylist(raw) ?? Promise.resolve({
          ok: false,
          error: 'Engine is not running.',
        }),
    );
    ctx.ipc.handle(IPC.toggleDuck, () =>
      engine?.toggleDuck() ?? { ok: false, error: 'Engine is not running.' },
    );
    // v2.3: wipe the local session track history and push the updated status.
    ctx.ipc.handle(IPC.sessionHistoryClear, () => {
      engine?.clearSessionHistory();
    });

    app.on('second-instance', onSecondInstance);
    app.on('open-url', onOpenUrl);

    startEngineFor(ctx, activeConfig);
    // Replay invite URLs buffered by the early open-url listener in
    // src/index.ts (macOS cold launch), then fall back to argv scanning.
    for (const url of takePendingInviteUrls()) {
      if (handleInviteUri(url)) break;
    }
    for (const arg of process.argv) {
      if (handleInviteUri(arg)) break;
    }
  },

  stop(ctx) {
    engine?.stop(true);
    engine = null;
    backendContext = null;
    unregisterGlobalDuckShortcut();
    app.off('second-instance', onSecondInstance);
    app.off('open-url', onOpenUrl);
    ctx.ipc.removeHandler(IPC.getStatus);
    ctx.ipc.removeHandler(IPC.getDebugInfo);
    ctx.ipc.removeHandler(IPC.snapToHost);
    ctx.ipc.removeHandler(IPC.fetchDirectory);
    ctx.ipc.removeHandler(IPC.suggestTrack);
    ctx.ipc.removeHandler(IPC.resolveSuggestion);
    ctx.ipc.removeHandler(IPC.sendReaction);
    ctx.ipc.removeHandler(IPC.queueVote);
    ctx.ipc.removeHandler(IPC.queueRemove);
    ctx.ipc.removeHandler(IPC.queuePlay);
    ctx.ipc.removeHandler(IPC.queueImportBulk);
    ctx.ipc.removeHandler(IPC.playlistImport);
    ctx.ipc.removeHandler(IPC.clearQueue);
    ctx.ipc.removeHandler(IPC.toggleDuck);
    ctx.ipc.removeHandler(IPC.sessionHistoryClear);
  },

  onConfigChange(newConfig) {
    if (!backendContext) return;
    let normalized = normalizeConfig(newConfig);
    if (normalized.mode === 'host' && normalized.masterSecret.length === 0) {
      normalized = { ...normalized, masterSecret: randomHex(24) };
      Promise.resolve(
        backendContext.setConfig({ masterSecret: normalized.masterSecret }),
      ).catch(() => undefined);
    }
    // Duck shortcut fields are not part of configsEqual (they do not affect
    // the engine session), so re-register the global shortcut explicitly.
    syncGlobalDuckShortcut(normalized);
    const changed = !configsEqual(activeConfig, normalized);
    activeConfig = normalized;
    if (!changed) return;
    startEngineFor(backendContext, activeConfig);
  },
});
