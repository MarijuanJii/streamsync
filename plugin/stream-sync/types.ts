/**
 * StreamSync plugin-local types and small pure helpers.
 * No sync decisions live here; the engine is in backend.ts.
 */

import {
  DIRECTORY_TAGS,
  isValidDirectoryTag,
  normalizeRoomId,
  validRoomId,
  type DirectoryTag,
  type PublishReason,
} from "./protocol";
import type { PluginConfig } from "@/types/plugins";

export const PLUGIN_VERSION = "1.0.0";

/** Stream Mode plays the listener 2.5s behind the host stream. */
export const STREAM_MODE_OFFSET_S = -2.5;

export type StreamSyncMode = "off" | "host" | "listener";

export interface StreamSyncConfig extends PluginConfig {
  /** Execution mode. `off` keeps the plugin loaded but makes no network calls. */
  mode: StreamSyncMode;
  room: string;
  /** Bare relay origin, e.g. https://relay.example.com */
  relay: string;
  /**
   * Optional central/community directory origin. When set and different from
   * `relay`, host listings are also checked in there with `directory_key`.
   */
  directoryRelay: string;
  /** Local-only host secret. Derived keys are sent, never this value. */
  masterSecret: string;
  streamMode: boolean;
  /** Publish as a public/verified room on the configured relay. */
  listed: boolean;
  tag: DirectoryTag;
}

export const defaultConfig: StreamSyncConfig = {
  enabled: false,
  mode: "off",
  room: "",
  relay: "",
  directoryRelay: "",
  masterSecret: "",
  streamMode: false,
  listed: false,
  tag: "variety",
};

export function normalizeConfig(
  input: Partial<StreamSyncConfig> | null | undefined,
): StreamSyncConfig {
  const raw = input ?? {};
  const mode: StreamSyncMode =
    raw.mode === "host" || raw.mode === "listener" || raw.mode === "off"
      ? raw.mode
      : defaultConfig.mode;
  const tag: DirectoryTag = isValidDirectoryTag(raw.tag)
    ? raw.tag
    : defaultConfig.tag;
  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : defaultConfig.enabled,
    mode,
    room: normalizeRoomId(raw.room),
    relay: typeof raw.relay === "string" ? raw.relay.trim() : "",
    directoryRelay:
      typeof raw.directoryRelay === "string" ? raw.directoryRelay.trim() : "",
    masterSecret:
      typeof raw.masterSecret === "string" ? raw.masterSecret.trim() : "",
    streamMode: raw.streamMode === true,
    listed: raw.listed === true,
    tag,
  };
}

/** `{ type, snapshot }` rendered on the main <video> element. */
export interface PlayerSnapshot {
  videoId: string | null;
  title: string | null;
  artist: string | null;
  duration: number | null;
  currentTime: number;
  paused: boolean;
  playbackRate: number;
  isAd: boolean;
  at: number;
  /** Optional reason supplied by the renderer for diagnostics. */
  reason?: string;
}

export type PlayerEventType =
  | "play"
  | "pause"
  | "seek"
  | "rate"
  | "track_change"
  | "state";

export interface PlayerEvent {
  type: PlayerEventType;
  snapshot: PlayerSnapshot;
}

/** Actions the main-process engine asks the renderer to apply. */
export type RemoteAction =
  | { type: "load"; videoId: string; startSeconds: number }
  | { type: "seek"; seconds: number }
  | { type: "rate"; rate: number }
  | { type: "play" }
  | { type: "pause" };

export interface ApplyRemotePayload {
  requestId: string;
  actions: RemoteAction[];
}

export interface DirectoryFetchResult {
  ok: boolean;
  origin?: string;
  payload?: import("./protocol").DirectoryPayload;
  error?: string;
}

/** IPC channel names shared by backend, renderer and menu. */
export const IPC = {
  status: "stream-sync:status",
  getStatus: "stream-sync:get-status",
  getDebugInfo: "stream-sync:get-debug-info",
  fetchDirectory: "stream-sync:fetch-directory",
  requestSnapshot: "stream-sync:request-snapshot",
  snapshotResponse: "stream-sync:snapshot-response",
  playerEvent: "stream-sync:player-event",
  applyRemote: "stream-sync:apply-remote",
  remoteApplied: "stream-sync:remote-applied",
  openPanel: "stream-sync:open-panel",
} as const;

export interface EngineStatus {
  pluginVersion: string;
  running: boolean;
  mode: StreamSyncMode;
  room: string;
  relay: string;
  directoryRelay: string;
  streamMode: boolean;
  listed: boolean;
  tag: DirectoryTag;
  connected: boolean;
  transport: "none" | "ws" | "poll";
  clockSynced: boolean;
  clockOffsetMs: number;
  rttMs: number | null;
  driftS: number | null;
  /** Current local player playback rate, from the latest renderer snapshot. */
  playbackRate: number | null;
  manualPause: boolean;
  applyingRemote: boolean;
  lastSeq: number;
  lastPacketAt: number | null;
  listeners: number | null;
  relayVersion: string | null;
  minPluginVersion: string | null;
  error: string | null;
  inviteLink: string;
}

export type DirectorySort = "popular" | "new";

export function randomHex(bytes: number): string {
  const buf = new Uint8Array(Math.max(1, Math.floor(bytes)));
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Random lowercase room id (8 hex chars, always valid under ^[a-z0-9_-]{3,32}$). */
export function randomRoomId(): string {
  return randomHex(4);
}

export function buildInviteLink(room: string, relay: string): string {
  const normalizedRoom = validRoomId(room);
  if (!normalizedRoom) return "";
  const params = new URLSearchParams();
  if (relay.trim().length > 0) params.set("relay", relay.trim());
  const query = params.toString();
  return `https://streamsync.app/join/${encodeURIComponent(normalizedRoom)}${
    query ? `?${query}` : ""
  }`;
}

export function tagLabel(tag: string): string {
  if (tag === "all") return "All";
  const spaced = tag.replace(/-/g, " ");
  return spaced.length > 0
    ? spaced.charAt(0).toUpperCase() + spaced.slice(1)
    : spaced;
}

export const ALL_DIRECTORY_TAGS: readonly DirectoryTag[] = DIRECTORY_TAGS;

export type { DirectoryTag, PublishReason };
