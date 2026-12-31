/**
 * StreamSync status shaping helpers (extracted from backend.ts).
 *
 * Pure: idle status template, debug-info formatting, config equality.
 */

import { type QueueItem } from './protocol';
import { PLUGIN_VERSION, buildInviteLink, type EngineStatus, type StreamSyncConfig } from './types';

export function idleStatus(config: StreamSyncConfig): EngineStatus {
  return {
    pluginVersion: PLUGIN_VERSION,
    running: false,
    mode: config.mode,
    room: config.room,
    relay: config.relay,
    directoryRelay: config.directoryRelay,
    streamMode: config.streamMode,
    listed: config.listed,
    tag: config.tag,
    allowSuggestions: config.mode === 'host' ? config.allowSuggestions : false,
    allowQueue: config.mode === 'host' ? config.allowQueue : false,
    allowSpicyEmotes: config.mode === 'host' ? config.allowSpicyEmotes : false,
    maxQueueDurationS: config.mode === 'host' ? config.maxQueueDurationS : 0,
    queue: [] as QueueItem[],
    suggestions: [],
    connected: false,
    transport: 'none',
    clockSynced: false,
    clockOffsetMs: 0,
    rttMs: null,
    driftS: null,
    playbackRate: null,
    manualPause: false,
    applyingRemote: false,
    ducking: false,
    hostVolume: null,
    lastSeq: -1,
    lastPacketAt: null,
    listeners: null,
    nowPlaying: null,
    relayVersion: null,
    minPluginVersion: null,
    error: null,
    inviteLink: buildInviteLink(config.room, config.relay),
    discordUrl: config.discordUrl.trim().slice(0, 120),
    playlistTitle: '',
    playlistUrl: '',
    sessionHistory: [],
  };
}

export function formatDebugInfo(status: EngineStatus): string {
  return [
    'StreamSync Debug Info',
    `plugin_version: ${status.pluginVersion}`,
    `running: ${status.running}`,
    `mode: ${status.mode}`,
    `room: ${status.room || '(unset)'}`,
    `relay: ${status.relay || '(unset)'}`,
    `directory_relay: ${status.directoryRelay || '(unset)'}`,
    `stream_mode: ${status.streamMode}`,
    `listed: ${status.listed}`,
    `tag: ${status.tag}`,
    `allow_suggestions: ${status.allowSuggestions}`,
    `suggestions_pending: ${status.suggestions.length}`,
    `connected: ${status.connected}`,
    `transport: ${status.transport}`,
    `clock_synced: ${status.clockSynced}`,
    `clock_offset_ms: ${status.clockOffsetMs.toFixed(1)}`,
    `rtt_ms: ${status.rttMs === null ? 'null' : status.rttMs.toFixed(1)}`,
    `drift_s: ${status.driftS === null ? 'null' : status.driftS.toFixed(3)}`,
    `playback_rate: ${status.playbackRate === null ? 'null' : status.playbackRate.toFixed(3)}`,
    `manual_pause: ${status.manualPause}`,
    `applying_remote: ${status.applyingRemote}`,
    `ducking: ${status.ducking}`,
    `host_volume: ${status.hostVolume === null ? 'null' : status.hostVolume.toFixed(3)}`,
    `last_seq: ${status.lastSeq}`,
    `last_packet_at: ${status.lastPacketAt === null ? 'null' : new Date(status.lastPacketAt).toISOString()}`,
    `listeners: ${status.listeners === null ? 'null' : status.listeners}`,
    `now_playing: ${
      status.nowPlaying
        ? `${status.nowPlaying.artist ?? '?'} - ${status.nowPlaying.title ?? status.nowPlaying.videoId ?? '?'} @ ${status.nowPlaying.pos.toFixed(1)}s${status.nowPlaying.paused ? ' (paused)' : ''}`
        : 'null'
    }`,
    `relay_version: ${status.relayVersion ?? 'null'}`,
    `min_plugin_version: ${status.minPluginVersion ?? 'null'}`,
    `error: ${status.error ?? 'null'}`,
    `invite_link: ${status.inviteLink || '(unset)'}`,
  ].join('\n');
}

export function configsEqual(a: StreamSyncConfig, b: StreamSyncConfig): boolean {
  return (
    a.enabled === b.enabled &&
    a.mode === b.mode &&
    a.room === b.room &&
    a.relay === b.relay &&
    a.directoryRelay === b.directoryRelay &&
    a.masterSecret === b.masterSecret &&
    a.streamMode === b.streamMode &&
    a.listed === b.listed &&
    a.tag === b.tag &&
    a.allowSuggestions === b.allowSuggestions &&
    a.allowQueue === b.allowQueue &&
    a.allowSpicyEmotes === b.allowSpicyEmotes &&
    a.maxQueueDurationS === b.maxQueueDurationS &&
    a.syncHostVolume === b.syncHostVolume &&
    a.duckLevel === b.duckLevel &&
    a.streamUrl === b.streamUrl &&
    a.streamYoutube === b.streamYoutube &&
    a.streamTwitch === b.streamTwitch &&
    a.streamKick === b.streamKick &&
    a.discordUrl === b.discordUrl &&
    a.accentColor === b.accentColor &&
    a.discordWebhookUrl === b.discordWebhookUrl
  );
}
