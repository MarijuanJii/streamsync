/**
 * StreamSync renderer: lightweight UI panel, local player state reporting and
 * remote action execution. No network/timers/drift logic lives here; the
 * main-process backend owns the sync engine.
 */
import { createRenderer } from '@/utils';

import {
  ACCENT_COLOR_RE,
  DIRECTORY_TAGS,
  SELF_HOST_GUIDE_URL,
  isValidDiscordWebhookUrl,
  isValidReaction,
  type DirectoryEntry,
  type DirectoryPayload,
  type DirectoryTag,
} from './protocol';
import {
  getArtist,
  getCurrentTime,
  getDuration,
  getPlaybackRate,
  getTitle,
  getVideoElement,
  getVideoId,
  isAdPlaying,
  isMuted,
  isPaused,
  toggleMuted,
  pauseVideo,
  playVideo,
  setCurrentTime,
  setPlaybackRate,
} from './selectors';
import {
  IPC,
  STREAM_MODE_OFFSET_S,
  buildInviteLink,
  buildDiscordMessage,
  buildOverlayUrl,
  defaultConfig,
  normalizeConfig,
  randomHex,
  randomRoomId,
  tagLabel,
  type DirectoryFetchResult,
  type DirectorySort,
  type EngineStatus,
  type NowPlayingInfo,
  type PlayerEvent,
  type PlayerEventType,
  type PlayerSnapshot,
  type RemoteAction,
  type StreamSyncConfig,
} from './types';

import type { RendererContext } from '@/types/contexts';
import type { MusicPlayer } from '@/types/music-player';

// ---------------------------------------------------------------------------
// Module state (single plugin instance)
// ---------------------------------------------------------------------------

let ctx: RendererContext<StreamSyncConfig> | null = null;
let playerApi: MusicPlayer | null = null;
let config: StreamSyncConfig = normalizeConfig(defaultConfig);
let status: EngineStatus | null = null;
let applyingRemote = false;
// Monotonic dispatch id. Incremented by teardown and by a genuine local
// pause so an in-flight remote dispatch can cancel its remaining actions.
let remoteDispatchId = 0;
let remoteGuardUntil = 0;
let remoteReleaseTimer: ReturnType<typeof setTimeout> | null = null;
// Number of handleApplyRemote dispatches currently running. Only the last
// dispatch to finish may schedule the suppression release, so an older
// timed-out dispatch cannot clear applyingRemote while a newer dispatch is
// still running.
let remoteDispatchInFlight = 0;
let activeEchoTypes: Set<PlayerEventType> = new Set();
// Explicitly queued manual toggle type (latest wins). Deriving the type from
// snapshot.paused at flush time could mislabel a remote play echo as a manual
// pause (or vice versa) when state changed during the suppression window.
let pendingManualToggle: 'pause' | 'play' | null = null;
let manualFlushTimer: ReturnType<typeof setTimeout> | null = null;
let manualFlushAttempts = 0;
let rateAdjusted = false;
let pendingLoad: { videoId: string; startSeconds: number } | null = null;

let hasTrackIdentity = false;
let lastVideoId: string | null = null;
let lastTitle: string | null = null;

// Track-end tracking for queue auto-play (v2.3). `endedFlag` is set when the
// current track ends (or when a radio-advance swap is detected) and rides
// along in every snapshot until cleared — the backend consumes it to advance
// the queue even when YTM's radio already swapped to a new video before our
// 'ended' pause landed. `loadTargetVideoId` suppresses the radio-advance
// heuristic while one of OUR loads is swapping the track, so an auto-played
// next track is never mistaken for another ended track.
let endedFlag = false;
let endedVideoId: string | null = null;
let loadTargetVideoId: string | null = null;
let loadAttemptAt = 0;
let lastSampleVideoId: string | null = null;
let lastSampleNearEnd = false;

let domListeners: Array<{ type: string; listener: EventListener }> = [];
let apiListenersAttached = false;
let videoDataListener: (() => void) | null = null;

let panel: HTMLElement | null = null;
let ui: PanelUI | null = null;
let directory: DirectoryPayload | null = null;
let directoryRequestId = 0;
let directoryOrigin = '';
let directoryLoading = false;
let directoryError: string | null = null;
let directorySort: DirectorySort = 'popular';
let directoryTag: DirectoryTag | 'all' = 'all';
let feedbackTimer: ReturnType<typeof setTimeout> | null = null;
let nowPlayingTimer: number | null = null;

// ---------------------------------------------------------------------------
// Live emoji reactions (v1.3)
// ---------------------------------------------------------------------------

/** Cap on simultaneously floating emojis over the Now Playing card. */
const MAX_FLOATING_EMOJI = 24;

/** Maximum lines accepted by the bulk tracklist importer (v2.0). */
const BULK_IMPORT_MAX_LINES = 25;

// ---------------------------------------------------------------------------
// VOD setlist recorder (Host mode)
// ---------------------------------------------------------------------------

interface VodSetlistEvent {
  video_id: string | null;
  title: string | null;
  artist: string | null;
  pos: number;
  is_playing: boolean;
  status: 'live' | 'idle' | 'ad_break' | 'paused';
  vod_offset_ms: number;
}

let vodRecording = false;
let vodEvents: VodSetlistEvent[] = [];
let vodRecordStartedAt = 0;
// Key of the last recorded state so only genuine transitions are captured.
let lastVodKey: string | null = null;

// ---------------------------------------------------------------------------
// v1.5 host volume sync + audio ducking
// ---------------------------------------------------------------------------

/** Unducked local volume captured when a host duck fade starts. */
let duckBaseVolume: number | null = null;
/** Listener ceiling captured when "Follow Host Volume" is enabled. */
let followBaseVolume: number | null = null;
/** Last applied listener follow target (avoids restarting the ramp). */
let lastFollowTarget: number | null = null;
let volumeRampTimer: ReturnType<typeof setInterval> | null = null;

// ---------------------------------------------------------------------------
// Mini/Compact gaming view (v1.9)
// ---------------------------------------------------------------------------

/** localStorage key for the compact-mode toggle (persisted across sessions). */
const COMPACT_STORAGE_KEY = 'streamsync-compact-mode';
const HINTS_STORAGE_KEY = 'streamsync-hint-mode-v2';

interface PanelUI {
  root: HTMLElement;
  body: HTMLElement;
  collapse: HTMLButtonElement;
  compactToggle: HTMLButtonElement;
  hintsToggle: HTMLButtonElement;
  dot: HTMLElement;
  modeButtons: HTMLButtonElement[];
  nowCard: HTMLElement;
  reactionBar: HTMLElement;
  djToggle: HTMLButtonElement;
  djDrawer: HTMLElement;
  reactionOverlay: HTMLElement;
  npThumb: HTMLImageElement;
  npTitle: HTMLElement;
  npArtist: HTMLElement;
  npBadge: HTMLElement;
  npPlaylist: HTMLAnchorElement;
  npProgressBar: HTMLElement;
  npProgressFill: HTMLElement;
  npSeekTip: HTMLElement;
  npTime: HTMLElement;
  npPlayPause: HTMLButtonElement;
  npMute: HTMLButtonElement;
  npInvite: HTMLButtonElement;
  npSnap: HTMLButtonElement;
  statusSummary: HTMLElement;
  statusDetails: HTMLElement;
  errorLine: HTMLElement;
  relayInput: HTMLInputElement;
  saveRelay: HTMLInputElement;
  localhostWarning: HTMLElement;
  directoryInput: HTMLInputElement;
  roomInput: HTMLInputElement;
  generateRoom: HTMLButtonElement;
  secretField: HTMLElement;
  secretInput: HTMLInputElement;
  generateSecret: HTMLButtonElement;
  copyInvite: HTMLButtonElement;
  copyDiscord: HTMLButtonElement;
  copyOverlay: HTMLButtonElement;
  inviteText: HTMLElement;
  hostOptions: HTMLElement;
  streamMode: HTMLInputElement;
  openPanelOnStartup: HTMLInputElement;
  listed: HTMLInputElement;
  allowSuggestions: HTMLInputElement;
  allowQueue: HTMLInputElement;
  allowSpicyEmotes: HTMLInputElement;
  maxQueueDurationSelect: HTMLSelectElement;
  autoPlayQueue: HTMLInputElement;
  syncHostVolume: HTMLInputElement;
  streamUrlInput: HTMLInputElement;
  discordUrlInput: HTMLInputElement;
  accentColorSwatch: HTMLInputElement;
  accentColorInput: HTMLInputElement;
  discordWebhookInput: HTMLInputElement;
  bulkImportToggle: HTMLButtonElement;
  bulkImportPanel: HTMLElement;
  bulkImportInput: HTMLTextAreaElement;
  bulkImportSend: HTMLButtonElement;
  bulkImportStatus: HTMLElement;
  duckLevelSelect: HTMLSelectElement;
  duckShortcutInput: HTMLInputElement;
  globalDuckShortcut: HTMLInputElement;
  duckToggle: HTMLButtonElement;
  duckStatus: HTMLElement;
  listenerOptions: HTMLElement;
  followHostVolume: HTMLInputElement;
  duckBadge: HTMLElement;
  tagSelect: HTMLSelectElement;
  directoryOriginText: HTMLElement;
  refreshDirectory: HTMLButtonElement;
  joinRandom: HTMLButtonElement;
  sortButtons: HTMLButtonElement[];
  tagPills: HTMLButtonElement[];
  directoryList: HTMLElement;
  suggestionsCard: HTMLElement;
  suggestionsList: HTMLElement;
  suggestCard: HTMLElement;
  suggestInput: HTMLInputElement;
  displayNameInput: HTMLInputElement;
  suggestSend: HTMLButtonElement;
  queueCard: HTMLElement;
  queueList: HTMLElement;
  queueControls: HTMLElement;
  clearQueueBtn: HTMLButtonElement;
  playlistImportInput: HTMLInputElement;
  playlistImportBtn: HTMLButtonElement;
  playlistImportReplace: HTMLInputElement;
  playlistImportStatus: HTMLElement;
  sessionHistoryCard: HTMLElement;
  sessionHistoryList: HTMLElement;
  sessionHistoryEmpty: HTMLElement;
  sessionHistoryCount: HTMLElement;
  sessionHistoryClear: HTMLButtonElement;
  copyDebug: HTMLButtonElement;
  vodSection: HTMLElement;
  vodToggle: HTMLButtonElement;
  vodExport: HTMLButtonElement;
  vodChapters: HTMLButtonElement;
  vodStatus: HTMLElement;
  feedback: HTMLElement;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isApplyingRemote(): boolean {
  return applyingRemote || Date.now() < remoteGuardUntil;
}

// ---------------------------------------------------------------------------
// v1.5 host volume + ducking (renderer side)
// ---------------------------------------------------------------------------

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Smoothly ramps video.volume to `target` over ~300ms. */
function rampVideoVolume(target: number): void {
  if (volumeRampTimer) {
    clearInterval(volumeRampTimer);
    volumeRampTimer = null;
  }
  const video = getVideoElement();
  if (!video) return;
  const clamped = clamp01(target);
  const start = video.volume;
  const delta = clamped - start;
  if (Math.abs(delta) < 0.005) {
    video.volume = clamped;
    return;
  }
  const steps = 6; // ~300ms at 50ms intervals
  let step = 0;
  volumeRampTimer = setInterval(() => {
    const el = getVideoElement();
    if (!el) {
      if (volumeRampTimer) {
        clearInterval(volumeRampTimer);
        volumeRampTimer = null;
      }
      return;
    }
    step += 1;
    const t = Math.min(1, step / steps);
    el.volume = clamp01(start + delta * t);
    if (t >= 1 && volumeRampTimer) {
      clearInterval(volumeRampTimer);
      volumeRampTimer = null;
    }
  }, 50);
}

/** Host: fades local playback volume when the duck state changes. */
function applyDuckState(ducking: boolean, duckLevel: number): void {
  const video = getVideoElement();
  if (!video) return;
  if (ducking) {
    if (duckBaseVolume === null) duckBaseVolume = clamp01(video.volume);
    rampVideoVolume(duckBaseVolume * clamp01(duckLevel));
  } else {
    const base = duckBaseVolume ?? clamp01(video.volume);
    duckBaseVolume = null;
    rampVideoVolume(base);
  }
}

/** Listener: applies host_volume (when following) under the local ceiling. */
function applyFollowVolume(): void {
  const s = status;
  if (
    !config.followHostVolume ||
    config.mode !== 'listener' ||
    !s ||
    typeof s.hostVolume !== 'number' ||
    !Number.isFinite(s.hostVolume)
  ) {
    return;
  }
  const video = getVideoElement();
  if (!video) return;
  if (followBaseVolume === null) followBaseVolume = clamp01(video.volume);
  const target = clamp01(followBaseVolume * clamp01(s.hostVolume));
  if (
    lastFollowTarget !== null &&
    Math.abs(lastFollowTarget - target) < 0.005
  ) {
    return;
  }
  lastFollowTarget = target;
  rampVideoVolume(target);
}

/** Stops following the host volume and restores the pre-follow ceiling. */
function clearFollowVolume(): void {
  const restore = followBaseVolume;
  followBaseVolume = null;
  lastFollowTarget = null;
  if (restore !== null) rampVideoVolume(restore);
}

/** Invokes the backend duck toggle (button, shortcut, menu action). */
function invokeToggleDuck(): void {
  if (!ctx) return;
  Promise.resolve(ctx.ipc.invoke(IPC.toggleDuck))
    .then((raw: unknown) => {
      const res = isRecord(raw) ? raw : null;
      if (res && res.ok === false) {
        showFeedback(String(res.error ?? 'Duck toggle failed.'));
      }
      renderStatus();
    })
    .catch((err: unknown) => {
      showFeedback(
        `Duck toggle failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
}

/** Parses an Electron-style accelerator such as "CommandOrControl+Shift+D". */
function duckShortcutMatches(event: KeyboardEvent): boolean {
  const raw = config.duckShortcut.trim();
  if (!raw) return false;
  const parts = raw
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return false;
  const keyPart = parts[parts.length - 1];
  if (!keyPart) return false;
  let needMod = false;
  let needMeta = false;
  let needCtrl = false;
  let needShift = false;
  let needAlt = false;
  for (const part of parts.slice(0, -1)) {
    switch (part.toLowerCase()) {
      case 'commandorcontrol':
      case 'cmdorctrl':
        needMod = true;
        break;
      case 'command':
      case 'cmd':
      case 'meta':
        needMeta = true;
        break;
      case 'control':
      case 'ctrl':
        needCtrl = true;
        break;
      case 'shift':
        needShift = true;
        break;
      case 'alt':
      case 'option':
        needAlt = true;
        break;
    }
  }
  let modOk: boolean;
  if (needMod) {
    modOk = event.metaKey || event.ctrlKey;
  } else if (needMeta) {
    modOk = event.metaKey;
  } else if (needCtrl) {
    modOk = event.ctrlKey;
  } else {
    // No modifier requested: an exact match forbids extra modifiers.
    modOk = !event.metaKey && !event.ctrlKey;
  }
  modOk = modOk && needShift === event.shiftKey && needAlt === event.altKey;
  if (!modOk) return false;
  const key = event.key;
  if (keyPart.length === 1) {
    return key.toUpperCase() === keyPart.toUpperCase();
  }
  if (keyPart.toLowerCase() === 'space') {
    return key === ' ' || key === 'Space';
  }
  return key.toLowerCase() === keyPart.toLowerCase();
}

// ---------------------------------------------------------------------------
// Local snapshot + event reporting
// ---------------------------------------------------------------------------

function buildSnapshot(reason?: string): PlayerSnapshot {
  const video = getVideoElement();
  const data = playerApi?.getVideoData();
  const apiVideoId =
    typeof data?.video_id === 'string' && data.video_id.length > 0
      ? data.video_id
      : null;
  const apiTitle =
    typeof data?.title === 'string' && data.title.length > 0
      ? data.title
      : null;
  const apiArtist =
    typeof data?.author === 'string' && data.author.length > 0
      ? data.author
      : null;

  const videoId = getVideoId() ?? apiVideoId;
  const title = getTitle() ?? apiTitle;
  const artist = getArtist() ?? apiArtist;

  let currentTime = getCurrentTime();
  if (!video && playerApi && typeof playerApi.getCurrentTime === 'function') {
    const fromApi = playerApi.getCurrentTime();
    if (Number.isFinite(fromApi) && fromApi >= 0) currentTime = fromApi;
  }

  let duration = getDuration();
  if (duration <= 0) {
    let fromApi = 0;
    if (playerApi && typeof playerApi.getDuration === 'function') {
      fromApi = playerApi.getDuration();
    }
    if (!Number.isFinite(fromApi) || fromApi <= 0) {
      const parsed = Number(
        (data as Record<string, unknown> | undefined)?.lengthSeconds,
      );
      fromApi = Number.isFinite(parsed) ? parsed : 0;
    }
    if (Number.isFinite(fromApi) && fromApi > 0) duration = fromApi;
  }

  let paused = video ? isPaused() : true;
  if (!video && playerApi && typeof playerApi.getPlayerState === 'function') {
    paused = playerApi.getPlayerState() !== 1;
  }

  let playbackRate = getPlaybackRate();
  if (!video && playerApi && typeof playerApi.getPlaybackRate === 'function') {
    const fromApi = playerApi.getPlaybackRate();
    if (Number.isFinite(fromApi) && fromApi > 0) playbackRate = fromApi;
  }

  // Radio-advance detection (v2.3): if the previous sample sat within ~3s of
  // its end and the videoId has now changed, YTM's radio/autoplay queue swapped
  // tracks before our 'ended' pause landed (or 'ended' never fired at all
  // because the element was swapped). Mark it ended so the backend can still
  // advance the queue. Skipped while one of our own loads is in flight — that
  // swap is a StreamSync dispatch, not a track ending (the 20s bound re-arms
  // the heuristic if the load never lands).
  const loadInFlight =
    loadTargetVideoId !== null && Date.now() - loadAttemptAt < 20_000;
  if (
    lastSampleVideoId &&
    lastSampleNearEnd &&
    videoId !== lastSampleVideoId &&
    !loadInFlight
  ) {
    endedFlag = true;
    endedVideoId = lastSampleVideoId;
  }
  lastSampleVideoId = videoId;
  lastSampleNearEnd =
    duration > 0 && Number.isFinite(duration) && currentTime >= duration - 3;

  const snapshot: PlayerSnapshot = {
    videoId,
    title,
    artist,
    duration: duration > 0 && Number.isFinite(duration) ? duration : null,
    currentTime: Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0,
    paused,
    playbackRate:
      Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1,
    isAd: isAdPlaying(),
    ended: endedFlag,
    at: Date.now(),
  };
  // v1.5: report player volume so the backend can publish host_volume.
  if (video && Number.isFinite(video.volume)) {
    snapshot.volume = Math.min(1, Math.max(0, video.volume));
  }
  if (reason) snapshot.reason = reason;
  return snapshot;
}

/** Returns true when this is the first identity or the track changed. */
function updateTrackIdentity(snapshot: PlayerSnapshot): {
  changed: boolean;
  first: boolean;
} {
  const first = !hasTrackIdentity;
  const changed =
    hasTrackIdentity &&
    (snapshot.videoId !== lastVideoId || snapshot.title !== lastTitle);
  hasTrackIdentity = true;
  lastVideoId = snapshot.videoId;
  lastTitle = snapshot.title;
  return { changed, first };
}

function emitPlayerEvent(requestedType: PlayerEventType): void {
  if (!ctx) return;
  const snapshot = buildSnapshot(requestedType);
  const { changed } = updateTrackIdentity(snapshot);
  if (vodRecording) recordVodTransition(snapshot);
  const type: PlayerEventType =
    changed && requestedType !== 'track_change'
      ? 'track_change'
      : requestedType;
  if (applyingRemote || Date.now() < remoteGuardUntil) {
    // A remote dispatch is in flight. Echoes of that dispatch are dropped,
    // but a genuine play/pause toggle by the user must not be lost: queue it
    // and flush once the suppression window closes.
    if ((type === 'play' || type === 'pause') && !activeEchoTypes.has(type)) {
      if (type === 'pause') {
        // A genuine local pause overrides any in-flight remote play: cancel
        // the dispatch so it cannot resume playback afterwards.
        remoteDispatchId += 1;
      }
      queueManualToggle(type);
    }
    return;
  }
  const event: PlayerEvent = { type, snapshot };
  try {
    ctx.ipc.send(IPC.playerEvent, event);
  } catch {
    // Renderer shutting down.
  }
}

function handleSnapshotRequest(requestId: unknown): void {
  if (!ctx || typeof requestId !== 'string') return;
  const snapshot = buildSnapshot('snapshot');
  const { changed } = updateTrackIdentity(snapshot);
  if (vodRecording) recordVodTransition(snapshot);
  ctx.ipc.send(IPC.snapshotResponse, requestId, snapshot);
  if (changed && !isApplyingRemote()) {
    const event: PlayerEvent = { type: 'track_change', snapshot };
    ctx.ipc.send(IPC.playerEvent, event);
  }
}

function attachDomListeners(): void {
  const onEvent =
    (type: PlayerEventType): EventListener =>
    (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLVideoElement)) return;
      if (type === 'play') {
        // A genuine play of the SAME track that ended (user hit replay) clears
        // the ended flag. A play of a DIFFERENT video is YTM's radio advancing —
        // keep the flag so the backend auto-plays the next queue track instead.
        if (endedFlag && getVideoId() === endedVideoId) {
          endedFlag = false;
          endedVideoId = null;
        }
        if (loadTargetVideoId && getVideoId() === loadTargetVideoId) {
          // Our load landed and playback started on the target track.
          loadTargetVideoId = null;
        }
      }
      emitPlayerEvent(type);
    };

  // The moment a track ends, freeze it (v2.3): pause immediately so YTM's
  // radio cannot continue unattended — any further movement must come through
  // an explicit StreamSync dispatch — and report the ended flag right away so
  // the backend can advance the queue. Emitted as 'state' (not 'pause') so a
  // track end is never recorded as a genuine manual pause.
  const onEnded: EventListener = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLVideoElement)) return;
    endedFlag = true;
    endedVideoId = getVideoId();
    try {
      target.pause();
    } catch {
      // Element may already be detached by an SPA swap.
    }
    emitPlayerEvent('state');
  };
  document.addEventListener('ended', onEnded, true);
  domListeners.push({ type: 'ended', listener: onEnded });

  const map: Array<[string, PlayerEventType]> = [
    ['play', 'play'],
    ['pause', 'pause'],
    ['seeking', 'seek'],
    ['seeked', 'seek'],
    ['ratechange', 'rate'],
    ['loadedmetadata', 'state'],
    ['durationchange', 'state'],
    ['emptied', 'state'],
  ];
  for (const [domEvent, playerType] of map) {
    const listener = onEvent(playerType);
    document.addEventListener(domEvent, listener, true);
    domListeners.push({ type: domEvent, listener });
  }

  // v1.5: duck shortcut while the app window has focus (the backend may also
  // register it as a global shortcut; ignore typing inside form controls).
  const duckKey = (rawEvent: Event): void => {
    if (!(rawEvent instanceof KeyboardEvent)) return;
    const event = rawEvent;
    if (!duckShortcutMatches(event)) return;
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLElement && target.isContentEditable)
    ) {
      return;
    }
    event.preventDefault();
    invokeToggleDuck();
  };
  document.addEventListener('keydown', duckKey, true);
  domListeners.push({ type: 'keydown', listener: duckKey });
}

function detachDomListeners(): void {
  for (const { type, listener } of domListeners) {
    document.removeEventListener(type, listener, true);
  }
  domListeners = [];
}

// ---------------------------------------------------------------------------
// VOD setlist recorder implementation
// ---------------------------------------------------------------------------

function deriveVodStatus(snapshot: PlayerSnapshot): VodSetlistEvent['status'] {
  if (snapshot.isAd) return 'ad_break';
  if (!snapshot.videoId) return 'idle';
  if (snapshot.paused) return 'paused';
  return 'live';
}

/** Records a host state transition while the VOD recorder is running. */
function recordVodTransition(snapshot: PlayerSnapshot): void {
  const status = deriveVodStatus(snapshot);
  const key = `${snapshot.videoId ?? ''}|${status}`;
  if (key === lastVodKey) return; // Not a transition; skip duplicates.
  lastVodKey = key;
  vodEvents.push({
    video_id: snapshot.videoId,
    title: snapshot.title,
    artist: snapshot.artist,
    pos: snapshot.currentTime,
    is_playing: !snapshot.paused && status === 'live',
    status,
    vod_offset_ms: Math.max(0, Date.now() - vodRecordStartedAt),
  });
  updateVodUI();
}

function startVodRecording(): void {
  vodEvents = [];
  lastVodKey = null;
  vodRecordStartedAt = Date.now();
  vodRecording = true;
  // Capture the current state immediately so the first event anchors at 0ms.
  recordVodTransition(buildSnapshot('vod-record-start'));
  updateVodUI();
}

function stopVodRecording(): void {
  vodRecording = false;
  lastVodKey = null;
  updateVodUI();
}

function buildVodSetlistJson(): string {
  return JSON.stringify(
    {
      v: 1,
      room: config.room,
      recorded_at: new Date().toISOString(),
      events: vodEvents,
    },
    null,
    2,
  );
}

function formatChapterTimestamp(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${String(hours).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** YouTube chapter lines (`00:00 Artist - Title`), deduping consecutive identical tracks. */
function buildVodChapters(): string {
  const lines: string[] = [];
  let lastKey: string | null = null;
  for (const event of vodEvents) {
    if (!event.video_id) continue;
    const key = `${event.video_id}|${event.artist ?? ''}|${event.title ?? ''}`;
    if (key === lastKey) continue;
    lastKey = key;
    const artist = event.artist && event.artist.length > 0 ? event.artist : 'Unknown Artist';
    const title = event.title && event.title.length > 0 ? event.title : 'Unknown Title';
    lines.push(`${formatChapterTimestamp(event.vod_offset_ms)} ${artist} - ${title}`);
  }
  return lines.join('\n');
}

function exportVodSetlist(): void {
  if (vodEvents.length === 0) {
    showFeedback('No VOD events recorded yet.');
    return;
  }
  try {
    const blob = new Blob([buildVodSetlistJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    const room = config.room && config.room.length > 0 ? config.room : 'room';
    anchor.href = url;
    anchor.download = `streamsync-vod-setlist-${room}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5_000);
    showFeedback('VOD setlist exported.');
  } catch {
    // Fall back to clipboard when downloads are unavailable.
    copyText(buildVodSetlistJson()).then((ok) => {
      showFeedback(ok ? 'Download blocked; setlist copied instead.' : 'Could not export setlist.');
    });
  }
}

function updateVodUI(): void {
  if (!ui) return;
  ui.vodToggle.textContent = vodRecording
    ? `■ Stop Recording (${vodEvents.length})`
    : '● Record VOD Setlist';
  ui.vodToggle.classList.toggle('ss-active', vodRecording);
  const hasEvents = vodEvents.length > 0;
  ui.vodExport.style.display = hasEvents ? '' : 'none';
  ui.vodChapters.style.display = hasEvents ? '' : 'none';
  ui.vodStatus.textContent = vodRecording
    ? `Recording host transitions… ${vodEvents.length} event${vodEvents.length === 1 ? '' : 's'}.`
    : hasEvents
      ? `${vodEvents.length} event${vodEvents.length === 1 ? '' : 's'} recorded.`
      : '';
}


// ---------------------------------------------------------------------------
// Remote action execution
// ---------------------------------------------------------------------------

function sanitizeRemoteActions(raw: unknown): RemoteAction[] {
  if (!Array.isArray(raw)) return [];
  const actions: RemoteAction[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.type !== 'string') continue;
    if (item.type === 'load' && typeof item.videoId === 'string') {
      actions.push({
        type: 'load',
        videoId: item.videoId,
        startSeconds:
          typeof item.startSeconds === 'number' &&
          Number.isFinite(item.startSeconds)
            ? Math.max(0, item.startSeconds)
            : 0,
      });
    } else if (
      item.type === 'seek' &&
      typeof item.seconds === 'number' &&
      Number.isFinite(item.seconds)
    ) {
      actions.push({ type: 'seek', seconds: Math.max(0, item.seconds) });
    } else if (
      item.type === 'rate' &&
      typeof item.rate === 'number' &&
      Number.isFinite(item.rate) &&
      item.rate > 0
    ) {
      actions.push({ type: 'rate', rate: item.rate });
    } else if (item.type === 'play') {
      actions.push({ type: 'play' });
    } else if (item.type === 'pause') {
      actions.push({ type: 'pause' });
    }
  }
  return actions;
}

async function executeRemoteAction(
  action: RemoteAction,
  dispatchId: number,
): Promise<void> {
  if (action.type === 'load') {
    // A fresh dispatch supersedes any pending track-end signal, and marks the
    // target so buildSnapshot's radio-advance heuristic stays quiet while the
    // SPA swaps streams.
    endedFlag = false;
    endedVideoId = null;
    loadTargetVideoId = action.videoId;
    loadAttemptAt = Date.now();
    const watchHref = `/watch?v=${encodeURIComponent(action.videoId)}`;
    const ytApp = document.querySelector('ytmusic-app');
    if (ytApp) {
      const link = document.createElement('a');
      link.href = watchHref;
      link.style.display = 'none';
      ytApp.appendChild(link);
      link.click();
      link.remove();
    }
    if (playerApi && typeof playerApi.loadVideoById === 'function') {
      playerApi.loadVideoById(action.videoId, action.startSeconds, 'default');
      pendingLoad = null;
    } else {
      pendingLoad = {
        videoId: action.videoId,
        startSeconds: action.startSeconds,
      };
    }
    return;
  }
  if (action.type === 'seek') {
    if (!setCurrentTime(action.seconds)) {
      playerApi?.seekTo?.(action.seconds);
    }
    return;
  }
  if (action.type === 'rate') {
    rateAdjusted = Math.abs(action.rate - 1) > 0.001;
    if (!setPlaybackRate(action.rate)) {
      playerApi?.setPlaybackRate?.(action.rate);
    }
    return;
  }
  if (action.type === 'play') {
    const ok = await playVideo();
    // A local pause or teardown during the await cancels this dispatch; do
    // not resume playback through the player API fallback.
    if (!ok && dispatchId === remoteDispatchId) playerApi?.playVideo?.();
    // Suppress a local 'play' echo only when playback actually started, so
    // a failed remote play cannot swallow a genuine local play event.
    if (dispatchId === remoteDispatchId && (ok || !isPaused())) {
      activeEchoTypes.add('play');
    }
    return;
  }
  if (action.type === 'pause') {
    if (!pauseVideo()) playerApi?.pauseVideo?.();
  }
}

async function handleApplyRemote(rawPayload: unknown): Promise<void> {
  if (!ctx || !isRecord(rawPayload)) return;
  const requestId = rawPayload.requestId;
  if (typeof requestId !== 'string') return;
  const actions = sanitizeRemoteActions(rawPayload.actions);
  const dispatchId = ++remoteDispatchId;
  remoteDispatchInFlight += 1;
  applyingRemote = true;
  remoteGuardUntil = Math.max(remoteGuardUntil, Date.now() + 250);
  activeEchoTypes = echoTypesForActions(actions);
  if (remoteReleaseTimer) clearTimeout(remoteReleaseTimer);
  try {
    for (const action of actions) {
      // A teardown or a genuine local pause cancels the remaining actions.
      if (dispatchId !== remoteDispatchId) break;
      await executeRemoteAction(action, dispatchId);
    }
  } finally {
    remoteDispatchInFlight -= 1;
    if (remoteReleaseTimer) clearTimeout(remoteReleaseTimer);
    if (!ctx) {
      // Teardown won the race; stopRenderer already reset the suppression
      // state, so do not resurrect timers or report back.
      applyingRemote = false;
    } else {
      remoteGuardUntil = Math.max(remoteGuardUntil, Date.now() + 250);
      // Only the last in-flight dispatch owns the suppression release: an
      // older timed-out dispatch must not clear applyingRemote while a newer
      // dispatch is still running. A dispatch cancelled by a genuine local
      // pause also lands here with nothing else in flight, so the state
      // cannot stay stuck suppressed.
      if (remoteDispatchInFlight === 0) {
        remoteReleaseTimer = setTimeout(() => {
          remoteReleaseTimer = null;
          applyingRemote = false;
          remoteGuardUntil = Date.now() + 150;
        }, 200);
      }
      try {
        ctx.ipc.send(IPC.remoteApplied, requestId);
      } catch {
        // Ignore shutdown races.
      }
    }
  }
}

/** Player event types a dispatch is expected to echo back from the DOM. */
function echoTypesForActions(actions: RemoteAction[]): Set<PlayerEventType> {
  const types = new Set<PlayerEventType>();
  for (const action of actions) {
    if (action.type === 'load') {
      types.add('state');
      types.add('track_change');
    } else if (action.type !== 'play') {
      // 'play' is registered only once playback actually starts (see
      // executeRemoteAction), so a failed remote play cannot suppress a
      // genuine local play event.
      types.add(action.type);
    }
  }
  return types;
}

/**
 * Queues a genuine play/pause toggle that was suppressed while a remote
 * dispatch was being applied, and schedules a flush once the suppression
 * window closes.
 */
function queueManualToggle(toggle: 'pause' | 'play'): void {
  // Latest toggle wins: a pause following a play during the window (or vice
  // versa) should only report the last one.
  pendingManualToggle = toggle;
  if (manualFlushTimer) return;
  manualFlushAttempts = 0;
  manualFlushTimer = setTimeout(flushPendingManualToggle, 150);
}

function flushPendingManualToggle(): void {
  manualFlushTimer = null;
  const queued = pendingManualToggle;
  if (!ctx || queued === null) return;
  if (isApplyingRemote()) {
    // Suppression window still open (or a new dispatch started); retry with
    // a bound so a stuck state cannot spin forever.
    if (manualFlushAttempts >= 20) {
      pendingManualToggle = null;
      manualFlushAttempts = 0;
      return;
    }
    manualFlushAttempts += 1;
    manualFlushTimer = setTimeout(flushPendingManualToggle, 150);
    return;
  }
  pendingManualToggle = null;
  manualFlushAttempts = 0;
  // Report the live player state at flush time so a toggle made during the
  // window cannot go stale (e.g. the user already toggled back), but send the
  // explicitly queued type: deriving it from snapshot.paused could mislabel a
  // remote play echo as a manual pause when state changed mid-window.
  const snapshot = buildSnapshot('manual_toggle');
  try {
    ctx.ipc.send(IPC.playerEvent, { type: queued, snapshot });
  } catch {
    // Renderer shutting down.
  }
}

// ---------------------------------------------------------------------------
// Panel DOM + interactions
// ---------------------------------------------------------------------------

function requireEl<T extends Element>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`StreamSync panel element missing: ${selector}`);
  return el;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showFeedback(message: string): void {
  if (!ui) return;
  ui.feedback.textContent = message;
  if (feedbackTimer) clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => {
    feedbackTimer = null;
    if (ui) ui.feedback.textContent = '';
  }, 2_600);
}

async function copyText(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to textarea fallback.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    area.style.pointerEvents = 'none';
    document.body.appendChild(area);
    area.focus();
    area.select();
    const ok =
      typeof document.execCommand === 'function' &&
      document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function activeDirectoryOrigin(): string {
  return (config.directoryRelay.trim() || config.relay.trim()).trim();
}

function updateConfig(patch: Partial<Omit<StreamSyncConfig, 'enabled'>>): void {
  if (!ctx) return;
  const previousOrigin = activeDirectoryOrigin();
  const wasOff = config.mode === 'off';
  config = normalizeConfig({ ...config, ...patch });
  syncConfigUI();
  // The directory is fetched per origin; reload (or clear) when the effective
  // origin changes so the list never shows rooms from a stale relay. Also
  // load on an off→active transition (Off-mode startup stays free of network
  // requests) or whenever an active mode has no directory loaded yet.
  const nextOrigin = activeDirectoryOrigin();
  if (
    nextOrigin !== previousOrigin ||
    (config.mode !== 'off' && (wasOff || directory === null))
  ) {
    loadDirectory().catch(() => {});
  }
  Promise.resolve(ctx.setConfig(patch)).catch((err: unknown) => {
    showFeedback(
      `Could not save settings: ${err instanceof Error ? err.message : String(err)}`,
    );
  });
}

function syncConfigUI(): void {
  if (!ui) return;
  for (const button of ui.modeButtons) {
    const active = button.dataset.mode === config.mode;
    button.classList.toggle('ss-active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  if (document.activeElement !== ui.relayInput)
    ui.relayInput.value = config.relay;
  if (document.activeElement !== ui.directoryInput)
    ui.directoryInput.value = config.directoryRelay;
  if (document.activeElement !== ui.roomInput) ui.roomInput.value = config.room;
  if (document.activeElement !== ui.secretInput)
    ui.secretInput.value = config.masterSecret;
  if (document.activeElement !== ui.displayNameInput) {
    ui.displayNameInput.value = config.displayName;
  }
  ui.hostOptions.style.display = config.mode === 'host' ? '' : 'none';
  ui.secretField.style.display = config.mode === 'host' ? '' : 'none';
  ui.vodSection.style.display = config.mode === 'host' ? '' : 'none';
  if (config.mode !== 'host' && vodRecording) stopVodRecording();
  ui.saveRelay.checked = config.saveRelay;
  ui.openPanelOnStartup.checked = config.openPanelOnStartup;
  ui.streamMode.checked = config.streamMode;
  ui.listed.checked = config.listed;
  ui.allowSuggestions.checked = config.allowSuggestions;
  ui.allowQueue.checked = config.allowQueue;
  ui.allowSpicyEmotes.checked = config.allowSpicyEmotes;
  ui.maxQueueDurationSelect.value = String(config.maxQueueDurationS);
  ui.autoPlayQueue.checked = config.autoPlayQueue;
  ui.syncHostVolume.checked = config.syncHostVolume;
  if (document.activeElement !== ui.streamUrlInput)
    ui.streamUrlInput.value = config.streamUrl;
  if (document.activeElement !== ui.discordUrlInput)
    ui.discordUrlInput.value = config.discordUrl;
  if (document.activeElement !== ui.accentColorInput)
    ui.accentColorInput.value = config.accentColor;
  if (document.activeElement !== ui.discordWebhookInput)
    ui.discordWebhookInput.value = config.discordWebhookUrl;
  ui.accentColorSwatch.value = ACCENT_COLOR_RE.test(config.accentColor)
    ? config.accentColor
    : '#6366f1';
  ui.duckLevelSelect.value = String(config.duckLevel);
  if (document.activeElement !== ui.duckShortcutInput)
    ui.duckShortcutInput.value = config.duckShortcut;
  ui.globalDuckShortcut.checked = config.globalDuckShortcut;
  ui.followHostVolume.checked = config.followHostVolume;
  ui.listenerOptions.style.display =
    config.mode === 'listener' ? '' : 'none';
  ui.tagSelect.value = config.tag;
  const invite = buildInviteLink(config.room, config.relay);
  ui.inviteText.textContent =
    invite || 'Set a valid room and relay to create an invite link.';
  ui.copyInvite.disabled = invite.length === 0;
  ui.copyDiscord.disabled = buildDiscordMessage(config.room, config.relay).length === 0;
  ui.copyOverlay.disabled = buildOverlayUrl(config.room, config.relay).length === 0;
  ui.inviteText.title = invite;
  ui.root.classList.toggle('ss-mode-off', config.mode === 'off');
  const isLocalRelay = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test((config.relay || '').trim());
  ui.localhostWarning.style.display = config.mode === 'host' && isLocalRelay ? '' : 'none';
  if (!config.mode || config.mode === 'off') {
    // Keep the panel visible so the mode can be changed back.
  }
}

function formatPlaybackRate(rate: number): string {
  const label = `${rate.toFixed(2)}x`;
  if (rate > 1.001) return `${label} (catch-up)`;
  if (rate < 0.999) return `${label} (slow-down)`;
  return label;
}

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

/** Interpolates the host position forward while playback is not paused. */
function nowPlayingPos(np: NowPlayingInfo): number {
  if (np.paused) return np.pos;
  const elapsed = Math.max(0, (Date.now() - np.updatedAt) / 1_000);
  let pos = np.pos + elapsed;
  if (np.duration !== null && np.duration > 0) {
    pos = Math.min(pos, np.duration);
  }
  return pos;
}

function ensureNowPlayingTimer(): void {
  if (nowPlayingTimer) return;
  nowPlayingTimer = window.setInterval(() => {
    if (ui && status?.nowPlaying) updateNowProgress();
  }, 500);
}

let hoveringProgress = false;

/** Refreshes only the ticking progress bar + time label. */
function updateNowProgress(): void {
  if (!ui) return;
  const np = status?.nowPlaying ?? null;
  if (!np) return;
  const pos = nowPlayingPos(np);
  const duration = np.duration !== null && np.duration > 0 ? np.duration : null;
  ui.npProgressFill.style.width = duration
    ? `${Math.min(100, Math.max(0, (pos / duration) * 100)).toFixed(2)}%`
    : '0%';
  if (!hoveringProgress) {
    ui.npTime.textContent = duration
      ? `${formatClock(pos)} / ${formatClock(duration)}`
      : formatClock(pos);
  }
  ui.npPlayPause.textContent = isPaused() ? '▶ Play' : '⏸ Pause';
  ui.npMute.textContent = isMuted() ? '🔇 Unmute' : '🔊 Mute';
}

/** Listener: send the typed track (URL or video id) to the host via the backend. */
/** Host: bulk-import a pasted tracklist into the Up-Next Queue (v2.0). */
function bulkImportQueue(): void {
  if (!ctx || !ui) return;
  const lines = ui.bulkImportInput.value
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) {
    ui.bulkImportStatus.textContent = 'Paste at least one link or track.';
    return;
  }
  const capped = lines.slice(0, BULK_IMPORT_MAX_LINES);
  const truncated = lines.length > capped.length;
  ui.bulkImportSend.disabled = true;
  ui.bulkImportStatus.textContent = `Importing ${capped.length} track${capped.length === 1 ? '' : 's'}…`;
  Promise.resolve(ctx.ipc.invoke(IPC.queueImportBulk, { lines: capped }))
    .then((raw: unknown) => {
      if (!ui) return;
      const result = isRecord(raw) ? raw : null;
      if (result && result.ok === true) {
        const added = typeof result.added === 'number' ? result.added : 0;
        const skipped = typeof result.skipped === 'number' ? result.skipped : 0;
        let message = `Added ${added} track${added === 1 ? '' : 's'} to the queue.`;
        if (skipped > 0) message += ` Skipped ${skipped} unmatched line${skipped === 1 ? '' : 's'}.`;
        if (truncated) message += ` Only the first ${BULK_IMPORT_MAX_LINES} lines were used.`;
        ui.bulkImportStatus.textContent = message;
        showFeedback(message);
        if (added > 0) ui.bulkImportInput.value = '';
      } else {
        const message =
          typeof result?.error === 'string'
            ? result.error
            : 'Bulk import failed.';
        ui.bulkImportStatus.textContent = message;
        showFeedback(message);
      }
    })
    .catch((err: unknown) => {
      if (!ui) return;
      const message = `Bulk import failed: ${err instanceof Error ? err.message : String(err)}`;
      ui.bulkImportStatus.textContent = message;
      showFeedback(message);
    })
    .finally(() => {
      if (ui) ui.bulkImportSend.disabled = false;
    });
}

/** True only for plain https:// YouTube/YT Music links we are willing to link to. */
function isSafePlaylistUrl(value: string): boolean {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return host === 'music.youtube.com' || host === 'www.youtube.com';
  } catch {
    return false;
  }
}

/** Host: import a YouTube/YT Music playlist URL into the Up-Next Queue (v2.3). */
function importPlaylistFromUrl(): void {
  if (!ctx || !ui) return;
  const url = ui.playlistImportInput.value.trim();
  if (!url) {
    ui.playlistImportStatus.textContent = 'Paste a playlist link first.';
    return;
  }
  const replace = ui.playlistImportReplace.checked;
  // Playlist parsing + per-track metadata can take tens of seconds — show
  // feedback and lock the button until it settles.
  ui.playlistImportBtn.disabled = true;
  ui.playlistImportStatus.textContent = 'Loading playlist…';
  Promise.resolve(ctx.ipc.invoke(IPC.playlistImport, { url, replace }))
    .then((raw: unknown) => {
      if (!ui) return;
      const result = isRecord(raw) ? raw : null;
      if (result && result.ok === true) {
        const added = typeof result.added === 'number' ? result.added : 0;
        const total = typeof result.total === 'number' ? result.total : null;
        const cleared = typeof result.cleared === 'number' ? result.cleared : 0;
        const bits: string[] = [];
        if (cleared > 0) {
          bits.push(`cleared ${cleared} queued track${cleared === 1 ? '' : 's'}`);
        }
        bits.push(
          total !== null && added < total
            ? `queued ${added} of ${total} tracks`
            : `imported ${added} track${added === 1 ? '' : 's'}`,
        );
        if (result.started === true) bits.push('started playing the first track');
        const message = `Playlist: ${bits.join(', ')}.`;
        ui.playlistImportStatus.textContent = message;
        showFeedback(message);
        ui.playlistImportInput.value = '';
      } else {
        const message =
          typeof result?.error === 'string' ? result.error : 'Playlist import failed.';
        ui.playlistImportStatus.textContent = message;
        showFeedback(message);
      }
    })
    .catch((err: unknown) => {
      if (!ui) return;
      const message = `Playlist import failed: ${err instanceof Error ? err.message : String(err)}`;
      ui.playlistImportStatus.textContent = message;
      showFeedback(message);
    })
    .finally(() => {
      if (ui) ui.playlistImportBtn.disabled = false;
    });
}

/** Host: clear the entire Up-Next Queue and its persisted host snapshot. */
function clearQueueRemote(): void {
  if (!ctx || !ui) return;
  ui.clearQueueBtn.disabled = true;
  Promise.resolve(ctx.ipc.invoke(IPC.clearQueue))
    .then((raw: unknown) => {
      if (!ui) return;
      const result = isRecord(raw) ? raw : null;
      if (result && result.ok === true) {
        const removed = typeof result.removed === 'number' ? result.removed : 0;
        showFeedback(
          removed > 0
            ? `Cleared ${removed} track${removed === 1 ? '' : 's'} from the queue.`
            : 'Queue is already empty.',
        );
      } else {
        const message =
          typeof result?.error === 'string' ? result.error : 'Could not clear the queue.';
        showFeedback(message);
      }
    })
    .catch((err: unknown) => {
      showFeedback(
        `Could not clear the queue: ${err instanceof Error ? err.message : String(err)}`,
      );
    })
    .finally(() => {
      if (ui) ui.clearQueueBtn.disabled = false;
    });
}

/** Wipe the local session track history; the backend pushes fresh status. */
function clearSessionHistory(): void {
  if (!ctx) return;
  Promise.resolve(ctx.ipc.invoke(IPC.sessionHistoryClear))
    .then(() => {
      showFeedback('Session history cleared.');
    })
    .catch((err: unknown) => {
      showFeedback(
        `Could not clear session history: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
}

function sendTrackSuggestion(): void {
  if (!ctx || !ui) return;
  const value = ui.suggestInput.value.trim();
  if (!value) return;
  const sender = ui.displayNameInput.value.trim();
  if (sender !== config.displayName) {
    updateConfig({ displayName: sender });
  }
  Promise.resolve(ctx.ipc.invoke(IPC.suggestTrack, { input: value, sender }))
    .then((raw: unknown) => {
      if (!ui) return;
      const result = isRecord(raw) ? raw : null;
      if (result && result.ok === true) {
        ui.suggestInput.value = '';
        showFeedback('Suggestion sent to the host.');
      } else {
        showFeedback(
          typeof result?.error === 'string'
            ? result.error
            : 'Could not send the suggestion.',
        );
      }
    })
    .catch((err: unknown) => {
      showFeedback(
        `Suggest failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
}

/** Host: play or dismiss a pending listener suggestion. */
function resolveSuggestionRemote(id: string, action: 'play' | 'dismiss'): void {
  if (!ctx) return;
  if (action === 'play') showFeedback('Loading suggested track…');
  Promise.resolve(ctx.ipc.invoke(IPC.resolveSuggestion, { id, action }))
    .then((raw: unknown) => {
      const result = isRecord(raw) ? raw : null;
      if (!result || result.ok !== true) {
        showFeedback(
          typeof result?.error === 'string'
            ? result.error
            : 'Could not resolve that suggestion.',
        );
      }
    })
    .catch((err: unknown) => {
      showFeedback(
        `Suggestion failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
}

/** Listener or host: toggle this socket's vote on a queue item (v1.4). */
function queueVoteRemote(id: string): void {
  if (!ctx) return;
  Promise.resolve(ctx.ipc.invoke(IPC.queueVote, { id }))
    .then((raw: unknown) => {
      const result = isRecord(raw) ? raw : null;
      if (result && result.ok === true) return;
      showFeedback(
        typeof result?.error === 'string'
          ? result.error
          : 'Could not send the vote.',
      );
    })
    .catch((err: unknown) => {
      showFeedback(
        `Vote failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
}

/** Host: remove a queue item via the backend (v1.4). */
function queueRemoveRemote(id: string): void {
  if (!ctx) return;
  Promise.resolve(ctx.ipc.invoke(IPC.queueRemove, { id }))
    .then((raw: unknown) => {
      const result = isRecord(raw) ? raw : null;
      if (result && result.ok === true) return;
      showFeedback(
        typeof result?.error === 'string'
          ? result.error
          : 'Could not remove that queue item.',
      );
    })
    .catch((err: unknown) => {
      showFeedback(
        `Queue remove failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
}

/** Host: play a queue item now via the backend (v1.4). */
function queuePlayRemote(id: string): void {
  if (!ctx) return;
  showFeedback('Loading queued track…');
  Promise.resolve(ctx.ipc.invoke(IPC.queuePlay, { id }))
    .then((raw: unknown) => {
      const result = isRecord(raw) ? raw : null;
      if (result && result.ok === true) return;
      showFeedback(
        typeof result?.error === 'string'
          ? result.error
          : 'Could not play that queue item.',
      );
    })
    .catch((err: unknown) => {
      showFeedback(
        `Queue play failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
}

/** Send a reaction to the room via the backend (host or listener mode). */
function sendReaction(emoji: string): void {
  if (!ctx) return;
  Promise.resolve(ctx.ipc.invoke(IPC.sendReaction, { emoji }))
    .then((raw: unknown) => {
      const result = isRecord(raw) ? raw : null;
      if (result && result.ok === true) return;
      showFeedback(
        typeof result?.error === 'string'
          ? result.error
          : 'Could not send the reaction.',
      );
    })
    .catch((err: unknown) => {
      showFeedback(
        `Reaction failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
}

/** Handle a relay reaction broadcast forwarded by the backend. */
function handleReaction(raw: unknown): void {
  if (!isRecord(raw)) return;
  if (!isValidReaction(raw.emoji)) return;
  spawnFloatingEmoji(raw.emoji);
}

/** Spawn one float-up emoji over the Now Playing card (capped, self-removing). */
function spawnFloatingEmoji(emoji: string): void {
  if (!ui) return;
  const overlay = ui.reactionOverlay;
  while (overlay.children.length >= MAX_FLOATING_EMOJI) {
    overlay.removeChild(overlay.firstElementChild!);
  }
  const span = document.createElement('span');
  span.className = 'ss-floating-emoji';
  span.textContent = emoji;
  span.style.left = `${8 + Math.random() * 76}%`;
  span.style.setProperty('--drift', `${((Math.random() * 2 - 1) * 36).toFixed(1)}px`);
  span.addEventListener('animationend', () => {
    span.remove();
  });
  overlay.appendChild(span);
}

/** Host suggestions card + listener suggest input; both driven purely by status. */
function renderSuggestions(s: EngineStatus | null): void {
  if (!ui) return;

  const suggestions = s !== null && s.mode === 'host' ? s.suggestions : [];
  ui.suggestionsCard.style.display = suggestions.length > 0 ? '' : 'none';
  if (suggestions.length === 0) {
    ui.suggestionsList.innerHTML = '';
  } else {
    ui.suggestionsList.innerHTML = suggestions
      .map((item) => {
        const label =
          item.title && item.title.length > 0 ? item.title : item.videoId;
        const senderLabel =
          item.sender && item.sender.length > 0 && item.sender !== 'Listener'
            ? `<span class="ss-suggestion-sender" title="Suggested by ${escapeHtml(item.sender)}">from ${escapeHtml(item.sender)}</span>`
            : '';
        const thumbUrl = `https://i.ytimg.com/vi/${encodeURIComponent(item.videoId)}/default.jpg`;
        return (
          '<div class="ss-suggestion-row">' +
          `<img class="ss-suggestion-thumb" src="${thumbUrl}" alt="" referrerpolicy="no-referrer" onerror="this.style.display='none'" />` +
          '<div class="ss-suggestion-body">' +
          `<div class="ss-suggestion-title" title="${escapeHtml(label)}">${escapeHtml(label)}</div>` +
          '<div class="ss-suggestion-foot">' +
          senderLabel +
          '<div class="ss-suggestion-btns">' +
          `<button type="button" class="ss-button ss-small ss-suggestion-play" data-id="${escapeHtml(item.id)}" title="Load and play this track now">▶ Play Now</button>` +
          `<button type="button" class="ss-button ss-small ss-suggestion-dismiss" data-id="${escapeHtml(item.id)}" title="Dismiss this suggestion" aria-label="Dismiss suggestion">✕</button>` +
          '</div>' +
          '</div>' +
          '</div>' +
          '</div>'
        );
      })
      .join('');
    for (const button of Array.from(
      ui.suggestionsList.querySelectorAll<HTMLButtonElement>('button[data-id]'),
    )) {
      button.addEventListener('click', () => {
        const id = button.dataset.id;
        if (!id) return;
        resolveSuggestionRemote(
          id,
          button.classList.contains('ss-suggestion-play') ? 'play' : 'dismiss',
        );
      });
    }
  }

  const showSuggestInput =
    s !== null && s.mode === 'listener' && s.allowSuggestions === true;
  ui.suggestCard.style.display = showSuggestInput ? '' : 'none';
}

/**
 * Up-Next Queue card (v1.4), rendered in BOTH host and listener panels.
 * Shown when the queue is enabled (host toggle / relay allow_queue) or when
 * it already holds tracks. Hosts get Play Now + remove; listeners get a ▲
 * vote button whenever the host allows voting.
 */
function renderQueue(s: EngineStatus | null): void {
  if (!ui) return;
  const queue = s?.queue ?? [];
  const allowVote = s !== null && s.allowQueue === true;
  const isHost = s !== null && s.mode === 'host';
  // v2.3: host-only Clear Queue control, shown while the queue holds tracks.
  ui.queueControls.style.display = isHost && queue.length > 0 ? '' : 'none';
  const show = allowVote || queue.length > 0;
  ui.queueCard.style.display = show ? '' : 'none';
  if (!show) {
    ui.queueList.innerHTML = '';
    return;
  }
  if (queue.length === 0) {
    ui.queueList.innerHTML =
      '<div class=\"ss-queue-empty ss-hint\">No tracks queued yet — the top voted track plays next.</div>';
    return;
  }
  ui.queueList.innerHTML = queue
    .map((item) => {
      const label =
        item.title && item.title.length > 0 ? item.title : item.video_id;
      const artistLabel =
        item.artist && item.artist.length > 0
          ? ` · ${escapeHtml(item.artist)}`
          : '';
      const byLabel =
        item.added_by && item.added_by.length > 0 && item.added_by !== 'Listener'
          ? `<span class="ss-queue-by" title="Added by ${escapeHtml(item.added_by)}">by ${escapeHtml(item.added_by)}</span>`
          : '';
      const thumbUrl = `https://i.ytimg.com/vi/${encodeURIComponent(item.video_id)}/default.jpg`;
      const votesLabel = `▲ ${item.votes}`;
      let btns: string;
      if (isHost) {
        btns =
          `<button type="button" class="ss-button ss-small ss-queue-play" data-id="${escapeHtml(item.id)}" title="Load and play this track now">▶ Play Now</button>` +
          `<button type="button" class="ss-button ss-small ss-queue-remove" data-id="${escapeHtml(item.id)}" title="Remove from queue" aria-label="Remove from queue">✕</button>`;
      } else if (allowVote) {
        btns = `<button type="button" class="ss-button ss-small ss-queue-vote" data-id="${escapeHtml(item.id)}" title="Upvote this track (tap again to undo)" aria-label="Upvote">${votesLabel}</button>`;
      } else {
        btns = `<span class="ss-queue-votes" title="Voting is turned off by the host">${votesLabel}</span>`;
      }
      return (
        '<div class="ss-queue-row">' +
        `<img class="ss-queue-thumb" src="${thumbUrl}" alt="" referrerpolicy="no-referrer" onerror="this.style.display='none'" />` +
        '<div class="ss-queue-body">' +
        `<div class="ss-queue-title" title="${escapeHtml(label)}">${escapeHtml(label)}${artistLabel}</div>` +
        '<div class="ss-queue-foot">' +
        byLabel +
        `<div class="ss-queue-btns">${btns}</div>` +
        '</div>' +
        '</div>' +
        '</div>'
      );
    })
    .join('');
  for (const button of Array.from(
    ui.queueList.querySelectorAll<HTMLButtonElement>('button[data-id]'),
  )) {
    button.addEventListener('click', () => {
      const id = button.dataset.id;
      if (!id) return;
      if (button.classList.contains('ss-queue-play')) queuePlayRemote(id);
      else if (button.classList.contains('ss-queue-remove')) {
        queueRemoveRemote(id);
      } else if (button.classList.contains('ss-queue-vote')) {
        queueVoteRemote(id);
      }
    });
  }
}

/**
 * v2.3: "Played this session" — collapsible list of tracks played since
 * StreamSync started, newest first. Built with safe DOM APIs only.
 */
function renderSessionHistory(s: EngineStatus | null): void {
  if (!ui) return;
  const entries = [...(s?.sessionHistory ?? [])].sort((a, b) => b.at - a.at);
  ui.sessionHistoryCard.style.display = '';
  ui.sessionHistoryCount.textContent =
    entries.length > 0
      ? `${entries.length} track${entries.length === 1 ? '' : 's'}`
      : '';
  ui.sessionHistoryEmpty.style.display = entries.length === 0 ? '' : 'none';
  ui.sessionHistoryList.textContent = '';
  for (const entry of entries) {
    const title =
      entry.title && entry.title.length > 0 ? entry.title : entry.videoId;
    const row = document.createElement('div');
    row.className = 'ss-session-history-row';
    row.textContent =
      entry.artist && entry.artist.length > 0
        ? `${entry.artist} — ${title}`
        : title;
    row.title = row.textContent;
    ui.sessionHistoryList.appendChild(row);
  }
}

function renderNowPlaying(s: EngineStatus | null): void {
  if (!ui) return;
  const live = s !== null && s.running && s.mode !== 'off';
  ui.nowCard.style.display = live ? '' : 'none';
  ui.reactionBar.style.display = live ? '' : 'none';
  // v2.1: the host DJ emote drawer (+ / 🎧💿⚡) is host-only; listeners and
  // idle sessions never see it, and it collapses whenever it should hide.
  const isHost = live && s !== null && s.mode === 'host';
  ui.djToggle.style.display = isHost ? '' : 'none';
  if (!isHost) ui.djDrawer.style.display = 'none';
  if (!live) return;
  ensureNowPlayingTimer();

  const np = s?.nowPlaying ?? null;
  const listeners = s?.listeners ?? null;

  // Active listener badge.
  if (listeners !== null && listeners > 0) {
    ui.npBadge.textContent = `🎧 ${listeners} listening`;
    ui.npBadge.style.display = '';
  } else {
    ui.npBadge.style.display = 'none';
  }

  // v2.3: playlist badge — pill shown when the host plays from a playlist;
  // only becomes a clickable link for plain https:// YouTube/YT Music URLs.
  const playlistTitle = s?.playlistTitle ?? '';
  if (playlistTitle.length > 0) {
    ui.npPlaylist.textContent = `Playlist: ${playlistTitle} ↗`;
    ui.npPlaylist.title = playlistTitle;
    const safe = isSafePlaylistUrl(s?.playlistUrl ?? '');
    if (safe) ui.npPlaylist.setAttribute('href', s?.playlistUrl ?? '');
    else ui.npPlaylist.removeAttribute('href');
    ui.npPlaylist.classList.toggle('ss-now-playlist-link', safe);
    ui.npPlaylist.style.display = '';
  } else {
    ui.npPlaylist.style.display = 'none';
  }

  // Thumbnail + track identity.
  if (np && np.videoId) {
    const thumbSrc = `https://i.ytimg.com/vi/${encodeURIComponent(np.videoId)}/mqdefault.jpg`;
    if (ui.npThumb.getAttribute('src') !== thumbSrc) {
      ui.npThumb.style.visibility = '';
      ui.npThumb.setAttribute('src', thumbSrc);
    }
    ui.npThumb.style.display = '';
    ui.npTitle.textContent = np.title ?? 'Unknown title';
    ui.npArtist.textContent = np.artist ?? '';
  } else {
    ui.npThumb.style.display = 'none';
    ui.npTitle.textContent = np?.title ?? 'Waiting for host…';
    ui.npArtist.textContent = np?.artist ?? '';
  }

  // Snap-back button: listener mode only; shown when paused, drifted, or >1.5s off.
  const trackDrifted =
    np !== null &&
    np.videoId !== null &&
    lastVideoId !== null &&
    lastVideoId !== np.videoId;
  const timeDrifted =
    s?.driftS !== null && s?.driftS !== undefined && Math.abs(s.driftS) > 1.5;
  const outOfSync = (s?.manualPause ?? false) || trackDrifted || timeDrifted;
  if (config.mode === 'listener' && outOfSync) {
    ui.npSnap.style.display = '';
    ui.npSnap.classList.add('ss-snap-highlight');
  } else {
    ui.npSnap.style.display = 'none';
    ui.npSnap.classList.remove('ss-snap-highlight');
  }

  updateNowProgress();
}

/** True when a backend error is the community relay daily-quota message. */
function isQuotaError(error: string): boolean {
  return error.includes('daily free limit');
}

/**
 * Renders an engine/directory error into `el`. Quota errors additionally get
 * a quick link to the Self-Hosting Setup Guide so users can escape the
 * community relay's daily free limit.
 */
function renderErrorWithGuideLink(el: HTMLElement, error: string): void {
  el.textContent = error;
  if (!isQuotaError(error)) return;
  const link = document.createElement('a');
  link.href = SELF_HOST_GUIDE_URL;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.className = 'ss-quota-link';
  link.textContent = 'Open the Self-Hosting Setup Guide →';
  el.appendChild(link);
}

function renderStatus(): void {
  if (!ui) return;
  const s = status;
  const modeLabel =
    config.mode === 'host'
      ? 'Host'
      : config.mode === 'listener'
        ? 'Listener'
        : 'Off';
  if (!s) {
    ui.statusSummary.textContent = `${modeLabel} — waiting for backend status…`;
    ui.dot.className = 'ss-dot ss-dot-idle';
    ui.statusDetails.innerHTML = '';
    ui.errorLine.textContent = '';
    ui.duckBadge.style.display = 'none';
    renderNowPlaying(null);
    renderSuggestions(null);
    renderQueue(null);
    return;
  }
  const stateLabel = s.running ? 'running' : 'stopped';
  const connectedLabel = s.connected ? 'connected' : 'disconnected';
  ui.statusSummary.textContent = `${modeLabel} ${stateLabel} · ${connectedLabel} · ${s.transport}`;
  ui.dot.className = `ss-dot ${
    s.error
      ? 'ss-dot-error'
      : s.running && s.connected
        ? 'ss-dot-live'
        : s.running
          ? 'ss-dot-warn'
          : 'ss-dot-idle'
  }`;
  const rows: Array<[string, string]> = [
    ['Room', s.room || '(unset)'],
    ['Relay', s.relay || '(unset)'],
    ['Directory relay', s.directoryRelay || '(unset)'],
    ['Transport', `${s.transport}${s.connected ? '' : ' (offline)'}`],
    [
      'Clock',
      s.clockSynced
        ? `synced · offset ${s.clockOffsetMs >= 0 ? '+' : ''}${s.clockOffsetMs.toFixed(0)}ms${s.rttMs !== null ? ` · rtt ${s.rttMs.toFixed(0)}ms` : ''}`
        : 'not synced',
    ],
    [
      'Drift',
      s.driftS === null
        ? '—'
        : `${s.driftS >= 0 ? '+' : ''}${s.driftS.toFixed(2)}s`,
    ],
    [
      'Playback rate',
      s.playbackRate === null ? '—' : formatPlaybackRate(s.playbackRate),
    ],
    [
      'Stream Mode',
      s.streamMode ? `on (${STREAM_MODE_OFFSET_S.toFixed(1)}s offset)` : 'off',
    ],
    ['Manual pause', s.manualPause ? 'yes' : 'no'],
    [
      'Seq / packet',
      `${s.lastSeq}${s.lastPacketAt ? ` · ${new Date(s.lastPacketAt).toLocaleTimeString()}` : ''}`,
    ],
    ['Listeners', s.listeners === null ? '—' : String(s.listeners)],
    [
      'Relay version',
      s.relayVersion
        ? `${s.relayVersion}${s.minPluginVersion ? ` (min plugin ${s.minPluginVersion})` : ''}`
        : '—',
    ],
    ['Applying remote', s.applyingRemote ? 'yes' : 'no'],
    ['Ducking', s.ducking ? 'on' : 'off'],
    [
      'Host volume',
      typeof s.hostVolume === 'number' && Number.isFinite(s.hostVolume)
        ? `${Math.round(s.hostVolume * 100)}%`
        : '—',
    ],
  ];
  ui.statusDetails.innerHTML = rows
    .map(
      ([label, value]) =>
        `<div class="ss-status-row"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`,
    )
    .join('');
  ui.errorLine.textContent = '';
  if (s.error) {
    renderErrorWithGuideLink(ui.errorLine, s.error);
  }
  ui.errorLine.style.display = s.error ? 'block' : 'none';
  // v1.5: duck button/status + listener "host speaking" badge.
  const ducking = s.ducking === true;
  ui.duckToggle.textContent = ducking ? '🎙 Unduck Audio' : '🎙 Duck Audio';
  ui.duckToggle.classList.toggle('ss-duck-active', ducking);
  const hostVolumeLabel =
    typeof s.hostVolume === 'number' && Number.isFinite(s.hostVolume)
      ? `${Math.round(s.hostVolume * 100)}%`
      : null;
  ui.duckStatus.textContent = ducking
    ? `Ducked to ${hostVolumeLabel ?? `${Math.round(config.duckLevel * 100)}%`}`
    : config.syncHostVolume
      ? 'Host volume sync on'
      : '';
  ui.duckBadge.style.display =
    ducking && config.mode === 'listener' ? '' : 'none';
  applyFollowVolume();
  renderNowPlaying(s);
  renderSuggestions(s);
  renderQueue(s);
  renderSessionHistory(s);
}

function renderDirectory(): void {
  if (!ui) return;
  const origin = activeDirectoryOrigin();
  ui.directoryOriginText.textContent = origin
    ? `Browsing ${directoryOrigin || origin}`
    : 'Set a relay or directory origin to browse.';

  for (const button of ui.sortButtons) {
    button.classList.toggle('ss-active', button.dataset.sort === directorySort);
    button.setAttribute(
      'aria-pressed',
      button.dataset.sort === directorySort ? 'true' : 'false',
    );
  }
  for (const pill of ui.tagPills) {
    const active = (pill.dataset.tag ?? 'all') === directoryTag;
    pill.classList.toggle('ss-active', active);
    pill.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  // Random join is only possible when the loaded directory has a live room
  // matching the active genre filter.
  ui.joinRandom.disabled =
    directoryLoading || liveDirectoryEntries().length === 0;

  const list = ui.directoryList;
  list.textContent = '';
  if (directoryLoading) {
    const loading = document.createElement('div');
    loading.className = 'ss-empty';
    loading.textContent = 'Loading public directory…';
    list.appendChild(loading);
    return;
  }
  if (directoryError) {
    const error = document.createElement('div');
    error.className = 'ss-empty ss-empty-error';
    renderErrorWithGuideLink(error, directoryError);
    list.appendChild(error);
    return;
  }
  if (!directory) {
    const empty = document.createElement('div');
    empty.className = 'ss-empty';
    empty.textContent = origin
      ? 'Press Refresh to load the public directory.'
      : 'Enter a relay or directory origin first.';
    list.appendChild(empty);
    return;
  }

  const rooms = directory.rooms.filter(
    (entry) => directoryTag === 'all' || entry.tag === directoryTag,
  );
  const sorted = [...rooms].sort((a, b) => {
    if (directorySort === 'popular') {
      const diff = (b.listeners ?? 0) - (a.listeners ?? 0);
      if (diff !== 0) return diff;
    }
    if (b.started_at !== a.started_at) return b.started_at - a.started_at;
    return a.room.localeCompare(b.room);
  });

  if (sorted.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'ss-empty';
    empty.textContent =
      directory.rooms.length === 0
        ? 'No live rooms listed right now.'
        : 'No rooms match this genre filter.';
    list.appendChild(empty);
    return;
  }

  for (const entry of sorted) {
    const card = document.createElement('div');
    card.className = 'ss-directory-card';

    const head = document.createElement('div');
    head.className = 'ss-directory-head';
    const roomName = document.createElement('strong');
    roomName.textContent = entry.room;
    const badge = document.createElement('span');
    badge.className = `ss-badge ${entry.verified ? 'ss-badge-verified' : 'ss-badge-community'}`;
    badge.textContent = entry.verified ? 'Verified' : 'Community Relay';
    head.append(roomName, badge);

    const meta = document.createElement('div');
    meta.className = 'ss-directory-meta';
    const bits = [
      tagLabel(entry.tag),
      entry.status === 'live' ? 'live' : entry.status,
    ];
    if (typeof entry.listeners === 'number') {
      bits.push(
        `${entry.listeners} listener${entry.listeners === 1 ? '' : 's'}`,
      );
    }
    try {
      bits.push(new URL(entry.relay_url).host);
    } catch {
      bits.push(entry.relay_url);
    }
    meta.textContent = bits.join(' · ');

    const nowPlaying = document.createElement('div');
    nowPlaying.className = 'ss-directory-now';
    nowPlaying.textContent = entry.now_playing || 'Nothing playing';
    nowPlaying.title = entry.now_playing || 'Nothing playing';

    const actions = document.createElement('div');
    actions.className = 'ss-directory-actions';
    const join = document.createElement('button');
    join.type = 'button';
    join.className = 'ss-button ss-button-primary ss-small';
    join.textContent = 'Join as Listener';
    join.addEventListener('click', () => {
      joinDirectoryEntry(entry).catch(() => {});
    });
    actions.appendChild(join);

    card.append(head, meta, nowPlaying, actions);
    list.appendChild(card);
  }
}

async function joinDirectoryEntry(entry: DirectoryEntry): Promise<void> {
  const origin = activeDirectoryOrigin();
  config = normalizeConfig({
    ...config,
    mode: 'listener',
    room: entry.room,
    relay: entry.relay_url,
    directoryRelay: config.directoryRelay.trim() || origin,
  });
  syncConfigUI();
  if (ctx) {
    try {
      await ctx.setConfig({
        mode: 'listener',
        room: entry.room,
        relay: entry.relay_url,
        directoryRelay: config.directoryRelay,
      });
      showFeedback(`Joining ${entry.room} as listener…`);
    } catch (err) {
      showFeedback(
        `Could not join room: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

/** Live rooms in the loaded directory that match the active genre filter. */
function liveDirectoryEntries(): DirectoryEntry[] {
  if (!directory) return [];
  return directory.rooms.filter(
    (entry) =>
      entry.status === 'live' &&
      (directoryTag === 'all' || entry.tag === directoryTag),
  );
}

/** Pick a random live room (respecting the genre filter) and join it as listener. */
async function joinRandomRoom(): Promise<void> {
  const hasOrigin = activeDirectoryOrigin().length > 0;
  if (!directory && !directoryLoading && hasOrigin) {
    await loadDirectory();
  }
  const entries = liveDirectoryEntries();
  if (entries.length === 0) {
    showFeedback(
      directoryError
        ? directoryError
        : directory
          ? 'No live rooms match the current genre filter.'
          : hasOrigin
            ? 'Public directory is not loaded yet — press Refresh and try again.'
            : 'Set a relay or directory origin first.',
    );
    return;
  }
  const pick = entries[Math.floor(Math.random() * entries.length)];
  if (pick) {
    await joinDirectoryEntry(pick);
  }
}

async function loadDirectory(): Promise<void> {
  if (!ctx) return;
  const chosen = activeDirectoryOrigin();
  const requestId = ++directoryRequestId;
  if (!chosen) {
    directoryOrigin = '';
    directory = null;
    directoryError = null;
    directoryLoading = false;
    renderDirectory();
    return;
  }
  directoryOrigin = chosen;
  directoryLoading = true;
  directoryError = null;
  renderDirectory();
  try {
    const result = (await ctx.ipc.invoke(
      IPC.fetchDirectory,
      chosen,
    )) as DirectoryFetchResult;
    // A newer loadDirectory() call may have superseded this one while the
    // invoke was in flight; drop stale responses.
    if (requestId !== directoryRequestId) return;
    if (result.ok && result.payload) {
      directory = result.payload;
      directoryOrigin = result.origin ?? chosen;
      directoryError = null;
    } else {
      directory = null;
      directoryError = result.error ?? 'Directory request failed.';
    }
  } catch (err) {
    if (requestId !== directoryRequestId) return;
    directory = null;
    directoryError = `Directory request failed: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    if (requestId === directoryRequestId) {
      directoryLoading = false;
      renderDirectory();
    }
  }
}

function createPanel(): void {
  if (panel) panel.remove();
  panel = document.createElement('div');
  panel.id = 'stream-sync-panel';
  panel.className = 'stream-sync-panel ss-onboarding-active';

  const tagOptions = DIRECTORY_TAGS.map(
    (tag) => `<option value="${tag}">${escapeHtml(tagLabel(tag))}</option>`,
  ).join('');
  const pills = [
    '<button type="button" class="ss-pill ss-active" data-tag="all" aria-pressed="true">All</button>',
    ...DIRECTORY_TAGS.map(
      (tag) =>
        `<button type="button" class="ss-pill" data-tag="${tag}" aria-pressed="false">${escapeHtml(tagLabel(tag))}</button>`,
    ),
  ].join('');

  panel.innerHTML = `
    <div class="ss-header">
      <div class="ss-title-wrap">
        <span class="ss-dot ss-dot-idle" data-el="dot"></span>
        <div>
          <div class="ss-title">StreamSync</div>
          <div class="ss-summary" data-el="statusSummary">Initializing…</div>
        </div>
      </div>
      <button type="button" class="ss-button ss-small" data-el="hintsToggle" aria-label="Toggle helper descriptions" aria-pressed="true" title="Show or hide helper descriptions">? Hints</button>
      <button type="button" class="ss-button ss-small" data-el="compactToggle" aria-label="Toggle compact gaming view" aria-pressed="false" title="Compact gaming view — hide extra sections while keeping Now Playing, reactions, queue and suggestions">▫ Compact</button>
      <button type="button" class="ss-icon-button" data-el="collapse" aria-label="Collapse StreamSync panel" title="Collapse panel">−</button>
    </div>
    <div class="ss-onboard-overlay" data-el="onboardOverlay" role="dialog" aria-modal="true" aria-labelledby="ss-onboard-title">
      <div class="ss-onboard-card">
        <div class="ss-onboard-title" id="ss-onboard-title">Quick Setup Before You Start</div>
        <ol class="ss-onboard-steps">
          <li><strong>Choose a Room ID</strong> — type any room name or click <em>Generate</em>.</li>
          <li><strong>Generate a Master Secret once</strong> (if Hosting) — click <em>Generate</em> one time only; it stays saved on this device to protect your room.</li>
          <li><strong>Pick your Relay</strong> — use the default global relay out of the box, or self-host your own free Cloudflare relay and paste its URL.</li>
        </ol>
        <label class="ss-check" style="margin: 8px 0 4px;">
          <input type="checkbox" data-el="onboardNeverShow" />
          <span>Don't show welcome overlay on startup</span>
        </label>
        <button type="button" class="ss-button ss-primary ss-onboard-dismiss" data-el="onboardDismiss">Got it — Open StreamSync</button>
      </div>
    </div>
    <div class="ss-body" data-el="body">
      <div class="ss-section ss-now-card" data-el="nowCard" style="display:none">
        <div class="ss-label">Now Playing</div>
        <div class="ss-now-row">
          <img class="ss-now-thumb" data-el="npThumb" alt="" referrerpolicy="no-referrer" />
          <div class="ss-now-meta">
            <div class="ss-now-title" data-el="npTitle"></div>
            <div class="ss-now-artist" data-el="npArtist"></div>
            <div class="ss-now-progress" data-el="npProgressBar"><div class="ss-now-progress-fill" data-el="npProgressFill"></div></div>
            <div class="ss-now-time" data-el="npTime">0:00</div>
            <a class="ss-now-playlist" data-el="npPlaylist" style="display:none" target="_blank" rel="noopener noreferrer"></a>
          </div>
        </div>
        <div class="ss-now-actions">
          <span class="ss-now-badge" data-el="npBadge"></span>
          <button type="button" class="ss-button ss-small" data-el="npPlayPause" title="Play or pause local playback">⏸ Pause</button>
          <button type="button" class="ss-button ss-small" data-el="npMute" title="Mute or unmute local audio without losing sync">🔊 Mute</button>
          <button type="button" class="ss-button ss-small" data-el="npInvite" title="Copy room invite link">🔗 Invite</button>
          <button type="button" class="ss-button ss-small ss-snap" data-el="npSnap" title="Clear manual pause and re-sync to the host immediately" style="display:none">⏪ Snap back to Host</button>
        </div>
        <div class="ss-reaction-overlay" data-el="reactionOverlay" aria-hidden="true"></div>
      </div>

      <div class="ss-section ss-reaction-bar" data-el="reactionBar" style="display:none">
        <span class="ss-label ss-label-inline">React</span>
        <button type="button" class="ss-reaction-btn" data-emoji="🔥" title="Send 🔥" aria-label="Send fire reaction">🔥</button>
        <button type="button" class="ss-reaction-btn" data-emoji="❤️" title="Send ❤️" aria-label="Send heart reaction">❤️</button>
        <button type="button" class="ss-reaction-btn" data-emoji="💀" title="Send 💀" aria-label="Send skull reaction">💀</button>
        <button type="button" class="ss-reaction-btn" data-emoji="😭" title="Send 😭" aria-label="Send crying face reaction">😭</button>
        <button type="button" class="ss-reaction-btn" data-emoji="😂" title="Send 😂" aria-label="Send laughing reaction">😂</button>
        <button type="button" class="ss-reaction-btn" data-emoji="🫡" title="Send 🫡" aria-label="Send salute reaction">🫡</button>
        <button type="button" class="ss-reaction-btn" data-emoji="🤯" title="Send 🤯" aria-label="Send mind-blown reaction">🤯</button>
        <button type="button" class="ss-reaction-btn" data-emoji="💃" title="Send 💃" aria-label="Send dancer reaction">💃</button>
        <button type="button" class="ss-reaction-btn" data-emoji="🎶" title="Send 🎶" aria-label="Send music notes reaction">🎶</button>
        <button type="button" class="ss-reaction-btn ss-dj-toggle" data-el="djToggle" title="Host DJ emotes" aria-label="Show host DJ emotes" style="display:none">+</button>
        <div class="ss-reaction-drawer" data-el="djDrawer" style="display:none">
          <button type="button" class="ss-reaction-btn" data-emoji="🎧" title="Send 🎧" aria-label="Send headphones reaction">🎧</button>
          <button type="button" class="ss-reaction-btn" data-emoji="💿" title="Send 💿" aria-label="Send disc reaction">💿</button>
          <button type="button" class="ss-reaction-btn" data-emoji="⚡" title="Send ⚡" aria-label="Send lightning reaction">⚡</button>
        </div>
      </div>

      <div class="ss-section ss-suggestions-card" data-el="suggestionsCard" style="display:none">
        <div class="ss-label">Listener Suggestions</div>
        <div class="ss-suggestions-list" data-el="suggestionsList"></div>
      </div>

      <div class="ss-section ss-compact-hide ss-suggest-card" data-el="suggestCard" style="display:none">
        <div class="ss-label">Suggest a Track</div>
        <div class="ss-row">
          <input type="text" data-el="suggestInput" placeholder="YouTube Music link or video ID" spellcheck="false" autocomplete="off" maxlength="300" />
          <button type="button" class="ss-button ss-small" data-el="suggestSend" title="Send this track to the host as a suggestion">Suggest</button>
        </div>
        <div class="ss-row ss-suggest-name-row">
          <input type="text" data-el="displayNameInput" placeholder="Your name (optional)" spellcheck="false" autocomplete="off" maxlength="24" title="Shown to the host next to your suggestion; leave blank to appear as Listener." />
        </div>
      </div>

      <div class="ss-section ss-queue-card" data-el="queueCard" style="display:none">
        <div class="ss-label">Up-Next Queue</div>
        <div class="ss-queue-list" data-el="queueList"></div>
        <div class="ss-queue-controls" data-el="queueControls" style="display:none">
          <button type="button" class="ss-button ss-small ss-queue-clear" data-el="clearQueueBtn" title="Remove every track from the Up-Next Queue">🗑 Clear Queue</button>
        </div>
      </div>

      <details class="ss-section ss-session-history" data-el="sessionHistoryCard" style="display:none">
        <summary class="ss-label ss-label-row">
          <span>Played this session</span>
          <span class="ss-hint" data-el="sessionHistoryCount"></span>
          <button type="button" class="ss-button ss-small ss-sh-clear" data-el="sessionHistoryClear" title="Forget the tracks played since StreamSync started">Clear</button>
        </summary>
        <div class="ss-session-history-list" data-el="sessionHistoryList"></div>
        <div class="ss-hint" data-el="sessionHistoryEmpty" style="display:none">Nothing played yet this session.</div>
      </details>

      <div class="ss-section ss-compact-hide">
        <div class="ss-label">Mode</div>
        <div class="ss-segmented" role="group" aria-label="StreamSync mode">
          <button type="button" class="ss-mode" data-mode="off" aria-pressed="false">Off</button>
          <button type="button" class="ss-mode" data-mode="host" aria-pressed="false">Host</button>
          <button type="button" class="ss-mode" data-mode="listener" aria-pressed="false">Listener</button>
        </div>
        <div class="ss-hint">Off: inactive · Host: broadcast your playback to a room · Listener: follow a host\x27s room in sync.</div>
      </div>

      <div class="ss-section ss-compact-hide">
        <label class="ss-field"><span>Relay origin</span>
          <input type="url" data-el="relayInput" placeholder="https://relay.example.com" spellcheck="false" autocomplete="off" />
          <span class="ss-hint">Shared free relay by default · <a href="https://github.com/MarijuanJii/streamsync#self-hosting-your-own-cloudflare-relay-beginner-friendly-guide" target="_blank" rel="noopener noreferrer">Self-host your own free/paid relay</a> for large streams</span>
          <span class="ss-hint ss-warn" data-el="localhostWarning" style="display:none">⚠️ Relay origin is set to localhost — only devices on this PC can join. Use a public <code>*.workers.dev</code> relay for remote listeners.</span>
        </label>
        <label class="ss-check"><input type="checkbox" data-el="saveRelay" /><span>Save custom relay across restarts</span></label>
        <div class="ss-hint">When unchecked, Relay origin and Directory relay reset back to the shared community relay whenever Pear Desktop restarts.</div>
        <label class="ss-field"><span>Directory relay <em>(optional)</em></span>
          <input type="url" data-el="directoryInput" placeholder="https://directory.example.com" spellcheck="false" autocomplete="off" />
          <span class="ss-hint">Relay used to list or browse public rooms — keep the shared community relay to stay discoverable even when hosting on your own private Relay origin, or point to a community relay to browse only its rooms.</span>
        </label>
        <label class="ss-field"><span>Room ID</span>
          <div class="ss-row">
            <input type="text" data-el="roomInput" placeholder="chill-room" maxlength="32" spellcheck="false" autocomplete="off" />
            <button type="button" class="ss-button ss-small" data-el="generateRoom">Generate</button>
          </div>
          <span class="ss-hint">Unique room name (3–32 lowercase characters: a-z, 0-9, _, -). Share this or Copy Invite Link so listeners can join.</span>
        </label>
        <div class="ss-invite-row">
          <button type="button" class="ss-button ss-small" data-el="copyInvite">Copy Invite Link</button>
          <button type="button" class="ss-button ss-small" data-el="copyDiscord" title="Copy a ready-to-paste Discord message for this room">📋 Copy for Discord</button>
          <button type="button" class="ss-button ss-small" data-el="copyOverlay" title="Copy the OBS browser-source overlay URL for this room">🎥 Copy OBS Overlay URL</button>
          <code class="ss-invite-text" data-el="inviteText"></code>
        </div>
        <label class="ss-field" data-el="secretField"><span>Master secret <em>(host only, never sent)</em></span>
          <div class="ss-row">
            <input type="password" data-el="secretInput" placeholder="local host secret" spellcheck="false" autocomplete="off" />
            <button type="button" class="ss-button ss-small" data-el="generateSecret">Generate</button>
          </div>
          <span class="ss-hint">Your private host key — click Generate once and it stays saved on this device so nobody else can claim your room. Never share it with listeners (use Copy Invite Link instead).</span>
        </label>
      </div>

      <div class="ss-section ss-compact-hide">
        <label class="ss-check">
          <input type="checkbox" data-el="streamMode" />
          <span><strong>Stream Mode</strong> (-2.5s offset)</span>
        </label>
        <label class="ss-check">
          <input type="checkbox" data-el="openPanelOnStartup" />
          <span>Open Panel on Startup</span>
        </label>
        <label class="ss-check">
          <input type="checkbox" data-el="hideOnboardOverlay" />
          <span>Don't show welcome overlay on startup</span>
        </label>
        <div class="ss-host-options" data-el="hostOptions">
          <label class="ss-check">
            <input type="checkbox" data-el="listed" />
            <span>List in Public Directory</span>
          </label>
          <label class="ss-check">
            <input type="checkbox" data-el="allowSuggestions" />
            <span>Allow Listener Suggestions</span>
          </label>
          <label class="ss-check">
            <input type="checkbox" data-el="allowQueue" />
            <span>Allow Up-Next Queue (Listener Voting)</span>
          </label>
          <label class="ss-check">
            <input type="checkbox" data-el="allowSpicyEmotes" />
            <span>Allow Spicy Emotes (Web &amp; OBS)</span>
          </label>
          <label class="ss-field ss-inline-field"><span>Max queue song length</span>
            <select data-el="maxQueueDurationSelect">
              <option value="0">No limit</option>
              <option value="300">5 min</option>
              <option value="480">8 min</option>
              <option value="720">12 min</option>
            </select>
          </label>
          <label class="ss-check">
            <input type="checkbox" data-el="autoPlayQueue" />
            <span>Auto-play Top Queued Track</span>
          </label>
          <details class="ss-playlist-wrap">
            <summary class="ss-label ss-label-row"><span>Import a YouTube playlist (up to 100 tracks)</span></summary>
            <label class="ss-field"><span>Playlist link</span>
              <input type="text" data-el="playlistImportInput" placeholder="YouTube / YT Music playlist link (…?list=PL…)" spellcheck="false" autocomplete="off" maxlength="500" />
            </label>
            <div class="ss-row">
              <button type="button" class="ss-button ss-small" data-el="playlistImportBtn" title="Fetch the playlist and add its tracks to the Up-Next Queue">Load Playlist</button>
              <label class="ss-check ss-inline-check">
                <input type="checkbox" data-el="playlistImportReplace" />
                <span>Replace existing queue</span>
              </label>
            </div>
            <div class="ss-hint" data-el="playlistImportStatus"></div>
          </details>
          <div class="ss-row">
            <button type="button" class="ss-button ss-small" data-el="bulkImportToggle" title="Paste a tracklist to add up to 25 songs to the Up-Next Queue at once">📋 Bulk Import Tracklist…</button>
          </div>
          <div class="ss-bulk-import" data-el="bulkImportPanel" style="display:none">
            <label class="ss-field"><span>Paste up to 25 lines — a YouTube / YT Music link or <code>Artist - Title</code></span>
              <textarea data-el="bulkImportInput" rows="6" spellcheck="false" placeholder="https://music.youtube.com/watch?v=...&#10;Daft Punk - Around the World"></textarea>
            </label>
            <div class="ss-row">
              <button type="button" class="ss-button ss-small" data-el="bulkImportSend">Add to Queue</button>
              <span class="ss-hint" data-el="bulkImportStatus"></span>
            </div>
            <div class="ss-hint">Have a Spotify playlist? Convert it first with TuneMyMusic or Soundiiz, then paste the YouTube results here.</div>
          </div>
          <label class="ss-check">
            <input type="checkbox" data-el="syncHostVolume" />
            <span>Sync Host Volume to Listeners</span>
          </label>
          <label class="ss-field ss-inline-field"><span>Live Stream URL — Twitch, YouTube Live, or Kick</span>
            <input type="text" data-el="streamUrlInput" placeholder="https://www.twitch.tv/yourchannel" spellcheck="false" autocomplete="off" maxlength="256" />
          </label>
          <div class="ss-hint">Listeners can watch your stream alongside the synced music. Enable Stream Mode (-2.5s offset) so the music aligns with broadcast latency.</div>
          <label class="ss-field ss-inline-field"><span>Discord invite link (optional)</span>
            <input type="text" data-el="discordUrlInput" placeholder="https://discord.gg/..." spellcheck="false" autocomplete="off" maxlength="120" />
          </label>
          <div class="ss-hint">Listeners get a "Join Discord" button in the web app. Must be a discord.gg or discord.com/invite link.</div>
          <label class="ss-field ss-inline-field"><span>Room accent color (optional)</span>
            <div class="ss-row">
              <input type="color" data-el="accentColorSwatch" value="#6366f1" aria-label="Room accent color picker" />
              <input type="text" data-el="accentColorInput" placeholder="#6366f1" spellcheck="false" autocomplete="off" maxlength="7" />
            </div>
          </label>
          <div class="ss-hint">Hex color like #6366f1 applied to the room UI and OBS overlay. Leave empty for the default theme.</div>
          <label class="ss-field ss-inline-field"><span>Discord Webhook URL (optional)</span>
            <input type="password" data-el="discordWebhookInput" placeholder="https://discord.com/api/webhooks/..." spellcheck="false" autocomplete="off" maxlength="256" />
          </label>
          <div class="ss-hint">Posts a "Now Playing" embed to your Discord channel whenever the host starts a new track. The webhook URL is sent only to the relay and never shown to listeners.</div>
          <label class="ss-field ss-inline-field"><span>Duck level</span>
            <select data-el="duckLevelSelect">
              <option value="0.1">10%</option>
              <option value="0.2">20%</option>
              <option value="0.3">30%</option>
            </select>
          </label>
          <label class="ss-field ss-inline-field"><span>Duck shortcut</span>
            <input type="text" data-el="duckShortcutInput" placeholder="CommandOrControl+Shift+D" spellcheck="false" autocomplete="off" title="Electron accelerator, e.g. CommandOrControl+Shift+D" />
          </label>
          <label class="ss-check">
            <input type="checkbox" data-el="globalDuckShortcut" />
            <span>Use Duck Shortcut Globally (works in background)</span>
          </label>
          <div class="ss-row ss-duck-row">
            <button type="button" class="ss-button ss-small" data-el="duckToggle" title="Fade local audio so you can talk over the stream">🎙 Duck Audio</button>
            <span class="ss-hint" data-el="duckStatus"></span>
          </div>
          <label class="ss-field ss-inline-field"><span>Genre tag</span>
            <select data-el="tagSelect">${tagOptions}</select>
          </label>
        </div>
      </div>

      <div class="ss-section ss-compact-hide ss-listener-options" data-el="listenerOptions" style="display:none">
        <label class="ss-check">
          <input type="checkbox" data-el="followHostVolume" />
          <span>Follow Host Volume / Ducking</span>
        </label>
        <div class="ss-hint ss-duck-badge" data-el="duckBadge" style="display:none">🎙 Host speaking (ducked)</div>
      </div>

      <div class="ss-section ss-compact-hide" data-el="vodSection" style="display:none">
        <div class="ss-label">VOD Setlist Recorder</div>
        <div class="ss-row">
          <button type="button" class="ss-button ss-small" data-el="vodToggle" title="Record every host track change with VOD timestamps so the soundtrack can be replayed later">● Record VOD Setlist</button>
          <button type="button" class="ss-button ss-small" data-el="vodExport" style="display:none" title="Download the recorded setlist as JSON">Export VOD Setlist</button>
          <button type="button" class="ss-button ss-small" data-el="vodChapters" style="display:none" title="Copy YouTube chapter timestamps for the recorded tracks">Copy YT Chapters</button>
        </div>
        <div class="ss-hint" data-el="vodStatus"></div>
        <div class="ss-hint">Start recording when your stream begins to log exact track timestamps. Afterward, click <strong>Copy YT Chapters</strong> and paste the tracklist into your YouTube VOD description, or click <strong>Export VOD Setlist</strong> so viewers can replay muted Twitch/YouTube VODs in sync at <code>streamsync-web.streamsync-app.workers.dev/vod.html</code>.</div>
      </div>

      <div class="ss-section ss-compact-hide">
        <div class="ss-section-head">
          <div class="ss-label" data-el="publicDirLabel">Public Directory</div>
          <div class="ss-row">
            <button type="button" class="ss-button ss-small" data-el="joinRandom" title="Join a random live room matching the current genre filter">Join Random Room</button>
            <button type="button" class="ss-button ss-small" data-el="refreshDirectory">Refresh</button>
          </div>
        </div>
        <div class="ss-hint" data-hint-for="publicDirLabel">Discover and join live public rooms listed on the active Directory relay — click any room card to connect as a listener, or filter by genre.</div>
        <div class="ss-directory-origin" data-el="directoryOriginText"></div>
        <div class="ss-pills-row">
          <div class="ss-pills" role="group" aria-label="Directory sort">
            <button type="button" class="ss-pill ss-active" data-sort="popular" aria-pressed="true">Popular</button>
            <button type="button" class="ss-pill" data-sort="new" aria-pressed="false">New</button>
          </div>
        </div>
        <div class="ss-pills ss-pills-wrap" role="group" aria-label="Genre filter">${pills}</div>
        <div class="ss-directory-list" data-el="directoryList"></div>
      </div>

      <div class="ss-section ss-compact-hide">
        <div class="ss-label">Status</div>
        <div class="ss-details" data-el="statusDetails"></div>
        <div class="ss-error" data-el="errorLine" style="display:none"></div>
      </div>

      <div class="ss-footer ss-compact-hide">
        <button type="button" class="ss-button ss-small" data-el="copyDebug">Copy Debug Info</button>
        <span class="ss-feedback" data-el="feedback"></span>
      </div>
    </div>
  `;

  document.body.appendChild(panel);
  const root = panel;
  // v2.3: when openPanelOnStartup is disabled, start collapsed so the panel
  // does not pop open at launch — menu clicks still expand it via openPanel().
  if (!config.openPanelOnStartup) {
    panel.classList.add('ss-collapsed');
    const collapseBtn = panel.querySelector<HTMLElement>('[data-el="collapse"]');
    if (collapseBtn) {
      collapseBtn.textContent = '+';
      collapseBtn.setAttribute('aria-label', 'Expand StreamSync panel');
      collapseBtn.title = 'Expand panel';
    }
  }
  const modeButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>('.ss-mode'),
  );
  const sortButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>('[data-sort]'),
  );
  const tagPills = Array.from(
    root.querySelectorAll<HTMLButtonElement>('.ss-pill[data-tag]'),
  );
  ui = {
    root,
    body: requireEl<HTMLElement>(root, '[data-el="body"]'),
    collapse: requireEl<HTMLButtonElement>(root, '[data-el="collapse"]'),
    compactToggle: requireEl<HTMLButtonElement>(root, '[data-el="compactToggle"]'),
    hintsToggle: requireEl<HTMLButtonElement>(root, '[data-el="hintsToggle"]'),
    dot: requireEl<HTMLElement>(root, '[data-el="dot"]'),
    modeButtons,
    nowCard: requireEl<HTMLElement>(root, '[data-el="nowCard"]'),
    npThumb: requireEl<HTMLImageElement>(root, '[data-el="npThumb"]'),
    npTitle: requireEl<HTMLElement>(root, '[data-el="npTitle"]'),
    npArtist: requireEl<HTMLElement>(root, '[data-el="npArtist"]'),
    npBadge: requireEl<HTMLElement>(root, '[data-el="npBadge"]'),
    npPlaylist: requireEl<HTMLAnchorElement>(root, '[data-el="npPlaylist"]'),
    npProgressBar: requireEl<HTMLElement>(root, '[data-el="npProgressBar"]'),
    npProgressFill: requireEl<HTMLElement>(root, '[data-el="npProgressFill"]'),
    npSeekTip: (() => { const tip = document.createElement('div'); tip.className = 'ss-seek-tip'; document.body.appendChild(tip); return tip; })(),
    npTime: requireEl<HTMLElement>(root, '[data-el="npTime"]'),
    npPlayPause: requireEl<HTMLButtonElement>(root, '[data-el="npPlayPause"]'),
    npMute: requireEl<HTMLButtonElement>(root, '[data-el="npMute"]'),
    npInvite: requireEl<HTMLButtonElement>(root, '[data-el="npInvite"]'),
    npSnap: requireEl<HTMLButtonElement>(root, '[data-el="npSnap"]'),
    statusSummary: requireEl<HTMLElement>(root, '[data-el="statusSummary"]'),
    statusDetails: requireEl<HTMLElement>(root, '[data-el="statusDetails"]'),
    errorLine: requireEl<HTMLElement>(root, '[data-el="errorLine"]'),
    relayInput: requireEl<HTMLInputElement>(root, '[data-el="relayInput"]'),
    saveRelay: requireEl<HTMLInputElement>(root, '[data-el="saveRelay"]'),
    localhostWarning: requireEl<HTMLElement>(root, '[data-el="localhostWarning"]'),
    directoryInput: requireEl<HTMLInputElement>(
      root,
      '[data-el="directoryInput"]',
    ),
    roomInput: requireEl<HTMLInputElement>(root, '[data-el="roomInput"]'),
    generateRoom: requireEl<HTMLButtonElement>(
      root,
      '[data-el="generateRoom"]',
    ),
    secretField: requireEl<HTMLElement>(root, '[data-el="secretField"]'),
    secretInput: requireEl<HTMLInputElement>(root, '[data-el="secretInput"]'),
    generateSecret: requireEl<HTMLButtonElement>(
      root,
      '[data-el="generateSecret"]',
    ),
    copyInvite: requireEl<HTMLButtonElement>(root, '[data-el="copyInvite"]'),
    copyDiscord: requireEl<HTMLButtonElement>(root, '[data-el="copyDiscord"]'),
    copyOverlay: requireEl<HTMLButtonElement>(root, '[data-el="copyOverlay"]'),
    inviteText: requireEl<HTMLElement>(root, '[data-el="inviteText"]'),
    hostOptions: requireEl<HTMLElement>(root, '[data-el="hostOptions"]'),
    streamMode: requireEl<HTMLInputElement>(root, '[data-el="streamMode"]'),
    openPanelOnStartup: requireEl<HTMLInputElement>(
      root,
      '[data-el="openPanelOnStartup"]',
    ),
    listed: requireEl<HTMLInputElement>(root, '[data-el="listed"]'),
    allowSuggestions: requireEl<HTMLInputElement>(
      root,
      '[data-el="allowSuggestions"]',
    ),
    allowQueue: requireEl<HTMLInputElement>(root, '[data-el="allowQueue"]'),
    allowSpicyEmotes: requireEl<HTMLInputElement>(
      root,
      '[data-el="allowSpicyEmotes"]',
    ),
    maxQueueDurationSelect: requireEl<HTMLSelectElement>(
      root,
      '[data-el="maxQueueDurationSelect"]',
    ),
    autoPlayQueue: requireEl<HTMLInputElement>(
      root,
      '[data-el="autoPlayQueue"]',
    ),
    syncHostVolume: requireEl<HTMLInputElement>(
      root,
      '[data-el="syncHostVolume"]',
    ),
    streamUrlInput: requireEl<HTMLInputElement>(
      root,
      '[data-el="streamUrlInput"]',
    ),
    discordUrlInput: requireEl<HTMLInputElement>(
      root,
      '[data-el="discordUrlInput"]',
    ),
    accentColorSwatch: requireEl<HTMLInputElement>(
      root,
      '[data-el="accentColorSwatch"]',
    ),
    accentColorInput: requireEl<HTMLInputElement>(
      root,
      '[data-el="accentColorInput"]',
    ),
    discordWebhookInput: requireEl<HTMLInputElement>(
      root,
      '[data-el="discordWebhookInput"]',
    ),
    bulkImportToggle: requireEl<HTMLButtonElement>(
      root,
      '[data-el="bulkImportToggle"]',
    ),
    bulkImportPanel: requireEl<HTMLElement>(root, '[data-el="bulkImportPanel"]'),
    bulkImportInput: requireEl<HTMLTextAreaElement>(
      root,
      '[data-el="bulkImportInput"]',
    ),
    bulkImportSend: requireEl<HTMLButtonElement>(
      root,
      '[data-el="bulkImportSend"]',
    ),
    bulkImportStatus: requireEl<HTMLElement>(root, '[data-el="bulkImportStatus"]'),
    duckLevelSelect: requireEl<HTMLSelectElement>(
      root,
      '[data-el="duckLevelSelect"]',
    ),
    duckShortcutInput: requireEl<HTMLInputElement>(
      root,
      '[data-el="duckShortcutInput"]',
    ),
    globalDuckShortcut: requireEl<HTMLInputElement>(
      root,
      '[data-el="globalDuckShortcut"]',
    ),
    duckToggle: requireEl<HTMLButtonElement>(root, '[data-el="duckToggle"]'),
    duckStatus: requireEl<HTMLElement>(root, '[data-el="duckStatus"]'),
    listenerOptions: requireEl<HTMLElement>(root, '[data-el="listenerOptions"]'),
    followHostVolume: requireEl<HTMLInputElement>(
      root,
      '[data-el="followHostVolume"]',
    ),
    duckBadge: requireEl<HTMLElement>(root, '[data-el="duckBadge"]'),
    tagSelect: requireEl<HTMLSelectElement>(root, '[data-el="tagSelect"]'),
    directoryOriginText: requireEl<HTMLElement>(
      root,
      '[data-el="directoryOriginText"]',
    ),
    refreshDirectory: requireEl<HTMLButtonElement>(
      root,
      '[data-el="refreshDirectory"]',
    ),
    joinRandom: requireEl<HTMLButtonElement>(root, '[data-el="joinRandom"]'),
    sortButtons,
    tagPills,
    directoryList: requireEl<HTMLElement>(root, '[data-el="directoryList"]'),
    suggestionsCard: requireEl<HTMLElement>(
      root,
      '[data-el="suggestionsCard"]',
    ),
    suggestionsList: requireEl<HTMLElement>(
      root,
      '[data-el="suggestionsList"]',
    ),
    suggestCard: requireEl<HTMLElement>(root, '[data-el="suggestCard"]'),
    reactionBar: requireEl<HTMLElement>(root, '[data-el="reactionBar"]'),
    djToggle: requireEl<HTMLButtonElement>(root, '[data-el="djToggle"]'),
    djDrawer: requireEl<HTMLElement>(root, '[data-el="djDrawer"]'),
    reactionOverlay: requireEl<HTMLElement>(
      root,
      '[data-el="reactionOverlay"]',
    ),
    suggestInput: requireEl<HTMLInputElement>(root, '[data-el="suggestInput"]'),
    displayNameInput: requireEl<HTMLInputElement>(
      root,
      '[data-el="displayNameInput"]',
    ),
    suggestSend: requireEl<HTMLButtonElement>(root, '[data-el="suggestSend"]'),
    queueCard: requireEl<HTMLElement>(root, '[data-el="queueCard"]'),
    queueList: requireEl<HTMLElement>(root, '[data-el="queueList"]'),
    queueControls: requireEl<HTMLElement>(root, '[data-el="queueControls"]'),
    clearQueueBtn: requireEl<HTMLButtonElement>(root, '[data-el="clearQueueBtn"]'),
    playlistImportInput: requireEl<HTMLInputElement>(
      root,
      '[data-el="playlistImportInput"]',
    ),
    playlistImportBtn: requireEl<HTMLButtonElement>(root, '[data-el="playlistImportBtn"]'),
    playlistImportReplace: requireEl<HTMLInputElement>(
      root,
      '[data-el="playlistImportReplace"]',
    ),
    playlistImportStatus: requireEl<HTMLElement>(root, '[data-el="playlistImportStatus"]'),
    sessionHistoryCard: requireEl<HTMLElement>(root, '[data-el="sessionHistoryCard"]'),
    sessionHistoryList: requireEl<HTMLElement>(root, '[data-el="sessionHistoryList"]'),
    sessionHistoryEmpty: requireEl<HTMLElement>(root, '[data-el="sessionHistoryEmpty"]'),
    sessionHistoryCount: requireEl<HTMLElement>(root, '[data-el="sessionHistoryCount"]'),
    sessionHistoryClear: requireEl<HTMLButtonElement>(root, '[data-el="sessionHistoryClear"]'),
    copyDebug: requireEl<HTMLButtonElement>(root, '[data-el="copyDebug"]'),
    vodSection: requireEl<HTMLElement>(root, '[data-el="vodSection"]'),
    vodToggle: requireEl<HTMLButtonElement>(root, '[data-el="vodToggle"]'),
    vodExport: requireEl<HTMLButtonElement>(root, '[data-el="vodExport"]'),
    vodChapters: requireEl<HTMLButtonElement>(root, '[data-el="vodChapters"]'),
    vodStatus: requireEl<HTMLElement>(root, '[data-el="vodStatus"]'),
    feedback: requireEl<HTMLElement>(root, '[data-el="feedback"]'),
  };

  for (const button of modeButtons) {
    button.addEventListener('click', () => {
      const mode = button.dataset.mode;
      if (mode === 'off' || mode === 'host' || mode === 'listener') {
        updateConfig({ mode });
      }
    });
  }
  ui.npThumb.addEventListener('error', () => {
    if (ui) ui.npThumb.style.visibility = 'hidden';
  });
  const calcSeekTarget = (clientX: number): { ratio: number; target: number; duration: number } | null => {
    if (!ui) return null;
    const np = status?.nowPlaying;
    const duration = np && np.duration !== null && np.duration > 0 ? np.duration : getDuration();
    if (!duration || duration <= 0) return null;
    const rect = ui.npProgressBar.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return { ratio, target: ratio * duration, duration };
  };
  ui.npProgressBar.addEventListener('mouseenter', () => {
    hoveringProgress = true;
  });
  ui.npProgressBar.addEventListener('mousemove', (e) => {
    hoveringProgress = true;
    const res = calcSeekTarget(e.clientX);
    if (!res || !ui) return;
    const rect = ui.npProgressBar.getBoundingClientRect();
    ui.npSeekTip.textContent = formatClock(res.target);
    ui.npSeekTip.style.left = `${Math.round(e.clientX)}px`;
    ui.npSeekTip.style.top = `${Math.round(rect.top - 26)}px`;
    ui.npSeekTip.style.opacity = '1';
    const np = status?.nowPlaying;
    ui.npTime.textContent = `${formatClock(np ? nowPlayingPos(np) : 0)} / ${formatClock(res.duration)}  →  ${formatClock(res.target)}`;
  });
  ui.npProgressBar.addEventListener('mouseleave', () => {
    hoveringProgress = false;
    if (!ui) return;
    ui.npSeekTip.style.opacity = '0';
    updateNowProgress();
  });
  ui.npProgressBar.addEventListener('click', (e) => {
    const res = calcSeekTarget(e.clientX);
    if (!res || !ui) return;
    if (!setCurrentTime(res.target)) {
      playerApi?.seekTo?.(res.target);
    }
    ui.npProgressFill.style.width = `${(res.ratio * 100).toFixed(2)}%`;
    ui.npTime.textContent = `${formatClock(res.target)} / ${formatClock(res.duration)}`;
  });
  ui.npPlayPause.addEventListener('click', () => {
    if (isPaused()) {
      playVideo()
        .then(() => {
          if (ui) ui.npPlayPause.textContent = '⏸ Pause';
        })
        .catch(() => {});
    } else {
      pauseVideo();
      if (ui) ui.npPlayPause.textContent = '▶ Play';
    }
  });
  ui.npMute.addEventListener('click', () => {
    const muted = toggleMuted();
    if (ui) ui.npMute.textContent = muted ? '🔇 Unmute' : '🔊 Mute';
  });
  ui.npInvite.addEventListener('click', () => {
    ui?.copyInvite.click();
  });
  ui.npSnap.addEventListener('click', () => {
    if (!ctx) return;
    showFeedback('Snapping back to host…');
    Promise.resolve(ctx.ipc.invoke(IPC.snapToHost)).catch((err: unknown) => {
      showFeedback(
        `Snap failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  });
  for (const button of Array.from(
    ui.reactionBar.querySelectorAll<HTMLButtonElement>('button[data-emoji]'),
  )) {
    button.addEventListener('click', () => {
      const emoji = button.dataset.emoji;
      if (emoji) sendReaction(emoji);
    });
  }
  ui.djToggle.addEventListener('click', () => {
    if (!ui) return;
    const open = ui.djDrawer.style.display !== 'none';
    ui.djDrawer.style.display = open ? 'none' : '';
  });
  let relayEmptyTimer: number | null = null;
  const commitRelayInput = (): void => {
    if (relayEmptyTimer) { window.clearTimeout(relayEmptyTimer); relayEmptyTimer = null; }
    if (!ui) return;
    const raw = ui.relayInput.value.trim();
    const next = raw.length === 0 ? defaultConfig.relay : raw;
    ui.relayInput.value = next;
    if (config?.relay !== next) updateConfig({ relay: next });
  };
  ui.relayInput.addEventListener('input', () => {
    if (relayEmptyTimer) { window.clearTimeout(relayEmptyTimer); relayEmptyTimer = null; }
    if (ui && ui.relayInput.value.trim().length === 0) {
      relayEmptyTimer = window.setTimeout(commitRelayInput, 400);
    }
  });
  ui.relayInput.addEventListener('change', commitRelayInput);
  ui.relayInput.addEventListener('blur', commitRelayInput);
  ui.saveRelay.addEventListener('change', () => {
    updateConfig({ saveRelay: Boolean(ui?.saveRelay.checked) });
  });
  ui.openPanelOnStartup.addEventListener('change', () => {
    updateConfig({ openPanelOnStartup: Boolean(ui?.openPanelOnStartup.checked) });
  });
  let dirEmptyTimer: number | null = null;
  const commitDirectoryInput = (): void => {
    if (dirEmptyTimer) { window.clearTimeout(dirEmptyTimer); dirEmptyTimer = null; }
    if (!ui) return;
    const raw = ui.directoryInput.value.trim();
    const next = raw.length === 0 ? defaultConfig.relay : raw;
    ui.directoryInput.value = next;
    if (config?.directoryRelay !== next) updateConfig({ directoryRelay: next });
  };
  ui.directoryInput.addEventListener('input', () => {
    if (dirEmptyTimer) { window.clearTimeout(dirEmptyTimer); dirEmptyTimer = null; }
    if (ui && ui.directoryInput.value.trim().length === 0) {
      dirEmptyTimer = window.setTimeout(commitDirectoryInput, 400);
    }
  });
  ui.directoryInput.addEventListener('change', commitDirectoryInput);
  ui.directoryInput.addEventListener('blur', commitDirectoryInput);
  ui.roomInput.addEventListener('change', () => {
    updateConfig({ room: (ui?.roomInput.value ?? '').trim().toLowerCase() });
  });
  ui.generateRoom.addEventListener('click', () => {
    updateConfig({ room: randomRoomId() });
  });
  ui.secretInput.addEventListener('change', () => {
    updateConfig({ masterSecret: ui?.secretInput.value.trim() ?? '' });
  });
  ui.generateSecret.addEventListener('click', () => {
    updateConfig({ masterSecret: randomHex(24) });
  });
  ui.copyInvite.addEventListener('click', () => {
    const link = buildInviteLink(config.room, config.relay);
    if (!link) {
      showFeedback('Set a valid room and relay first.');
      return;
    }
    copyText(link)
      .then((ok) =>
        showFeedback(
          ok ? 'Invite link copied.' : 'Could not copy invite link.',
        ),
      )
      .catch(() => {});
  });
  ui.copyDiscord.addEventListener('click', () => {
    const message = buildDiscordMessage(config.room, config.relay);
    if (!message) {
      showFeedback('Set a valid room first.');
      return;
    }
    copyText(message)
      .then((ok) =>
        showFeedback(
          ok ? 'Discord message copied.' : 'Could not copy Discord message.',
        ),
      )
      .catch(() => {});
  });
  ui.copyOverlay.addEventListener('click', () => {
    const url = buildOverlayUrl(config.room, config.relay);
    if (!url) {
      showFeedback('Set a valid room first.');
      return;
    }
    copyText(url)
      .then((ok) =>
        showFeedback(
          ok ? 'OBS overlay URL copied.' : 'Could not copy OBS overlay URL.',
        ),
      )
      .catch(() => {});
  });
  ui.streamMode.addEventListener('change', () => {
    updateConfig({ streamMode: ui?.streamMode.checked ?? false });
  });
  ui.streamUrlInput.addEventListener('change', () => {
    updateConfig({ streamUrl: ui?.streamUrlInput.value ?? '' });
  });
  ui.discordUrlInput.addEventListener('change', () => {
    updateConfig({ discordUrl: ui?.discordUrlInput.value ?? '' });
  });
  ui.accentColorSwatch.addEventListener('change', () => {
    if (!ui) return;
    ui.accentColorInput.value = ui.accentColorSwatch.value;
    updateConfig({ accentColor: ui.accentColorSwatch.value });
  });
  ui.accentColorInput.addEventListener('change', () => {
    if (!ui) return;
    const raw = ui.accentColorInput.value.trim();
    if (raw.length === 0) {
      updateConfig({ accentColor: '' });
      return;
    }
    if (!ACCENT_COLOR_RE.test(raw)) {
      showFeedback('Accent color must be a hex value like #6366f1.');
      ui.accentColorInput.value = config.accentColor;
      return;
    }
    updateConfig({ accentColor: raw });
  });
  ui.discordWebhookInput.addEventListener('change', () => {
    if (!ui) return;
    const raw = ui.discordWebhookInput.value.trim();
    if (raw.length === 0) {
      updateConfig({ discordWebhookUrl: '' });
      return;
    }
    if (!isValidDiscordWebhookUrl(raw)) {
      showFeedback('Discord webhook must be a https://discord.com/api/webhooks/... URL.');
      ui.discordWebhookInput.value = config.discordWebhookUrl;
      return;
    }
    updateConfig({ discordWebhookUrl: raw });
  });
  ui.listed.addEventListener('change', () => {
    updateConfig({ listed: ui?.listed.checked ?? false });
  });
  ui.allowSuggestions.addEventListener('change', () => {
    updateConfig({ allowSuggestions: ui?.allowSuggestions.checked ?? false });
  });
  ui.allowQueue.addEventListener('change', () => {
    updateConfig({ allowQueue: ui?.allowQueue.checked ?? false });
  });
  ui.allowSpicyEmotes.addEventListener('change', () => {
    updateConfig({ allowSpicyEmotes: ui?.allowSpicyEmotes.checked ?? false });
  });
  ui.maxQueueDurationSelect.addEventListener('change', () => {
    const cap = Number(ui?.maxQueueDurationSelect.value ?? '0');
    updateConfig({ maxQueueDurationS: Number.isFinite(cap) ? cap : 0 });
  });
  ui.autoPlayQueue.addEventListener('change', () => {
    updateConfig({ autoPlayQueue: ui?.autoPlayQueue.checked ?? false });
  });
  ui.bulkImportToggle.addEventListener('click', () => {
    if (!ui) return;
    const open = ui.bulkImportPanel.style.display !== 'none';
    ui.bulkImportPanel.style.display = open ? 'none' : '';
    if (!open) ui.bulkImportInput.focus();
  });
  ui.bulkImportSend.addEventListener('click', () => {
    bulkImportQueue();
  });
  ui.playlistImportBtn.addEventListener('click', () => {
    importPlaylistFromUrl();
  });
  ui.playlistImportInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      importPlaylistFromUrl();
    }
  });
  ui.clearQueueBtn.addEventListener('click', () => {
    clearQueueRemote();
  });
  ui.sessionHistoryClear.addEventListener('click', () => {
    clearSessionHistory();
  });
  ui.syncHostVolume.addEventListener('change', () => {
    updateConfig({ syncHostVolume: ui?.syncHostVolume.checked ?? false });
  });
  ui.duckLevelSelect.addEventListener('change', () => {
    const level = Number.parseFloat(ui?.duckLevelSelect.value ?? '');
    if (Number.isFinite(level)) updateConfig({ duckLevel: level });
  });
  ui.duckShortcutInput.addEventListener('change', () => {
    updateConfig({ duckShortcut: (ui?.duckShortcutInput.value ?? '').trim() });
  });
  ui.globalDuckShortcut.addEventListener('change', () => {
    updateConfig({ globalDuckShortcut: ui?.globalDuckShortcut.checked ?? false });
  });
  ui.duckToggle.addEventListener('click', () => {
    invokeToggleDuck();
  });
  ui.followHostVolume.addEventListener('change', () => {
    const enabled = ui?.followHostVolume.checked ?? false;
    updateConfig({ followHostVolume: enabled });
    if (enabled) {
      const video = getVideoElement();
      if (video && followBaseVolume === null) {
        followBaseVolume = clamp01(video.volume);
      }
      lastFollowTarget = null;
      applyFollowVolume();
    } else {
      clearFollowVolume();
    }
  });
  ui.suggestSend.addEventListener('click', () => {
    sendTrackSuggestion();
  });
  ui.displayNameInput.addEventListener('change', () => {
    updateConfig({ displayName: ui?.displayNameInput.value.trim() ?? '' });
  });
  ui.suggestInput.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      sendTrackSuggestion();
    }
  });
  ui.tagSelect.addEventListener('change', () => {
    const value = ui?.tagSelect.value ?? '';
    if (DIRECTORY_TAGS.includes(value as DirectoryTag)) {
      updateConfig({ tag: value as DirectoryTag });
    }
  });
  ui.refreshDirectory.addEventListener('click', () => {
    loadDirectory().catch(() => {});
  });
  ui.joinRandom.addEventListener('click', () => {
    joinRandomRoom().catch(() => {});
  });
  for (const button of sortButtons) {
    button.addEventListener('click', () => {
      const sort = button.dataset.sort;
      if (sort === 'popular' || sort === 'new') {
        directorySort = sort;
        renderDirectory();
      }
    });
  }
  for (const pill of tagPills) {
    pill.addEventListener('click', () => {
      const tag = pill.dataset.tag ?? 'all';
      directoryTag =
        tag === 'all'
          ? 'all'
          : DIRECTORY_TAGS.includes(tag as DirectoryTag)
            ? (tag as DirectoryTag)
            : 'all';
      renderDirectory();
    });
  }
  ui.copyDebug.addEventListener('click', () => {
    (async () => {
      if (!ctx) return;
      let info: string;
      try {
        info = String(await ctx.ipc.invoke(IPC.getDebugInfo));
      } catch {
        info = status ? JSON.stringify(status, null, 2) : 'No status available';
      }
      const ok = await copyText(info);
      showFeedback(ok ? 'Debug info copied.' : 'Could not copy debug info.');
    })().catch(() => {});
  });
  ui.vodToggle.addEventListener('click', () => {
    if (vodRecording) {
      stopVodRecording();
      showFeedback(
        vodEvents.length > 0
          ? `Stopped recording (${vodEvents.length} events).`
          : 'Stopped recording (no events captured).',
      );
    } else {
      startVodRecording();
      showFeedback('Recording VOD setlist…');
    }
  });
  ui.vodExport.addEventListener('click', () => {
    exportVodSetlist();
  });
  ui.vodChapters.addEventListener('click', () => {
    const chapters = buildVodChapters();
    if (!chapters) {
      showFeedback('No playable tracks recorded.');
      return;
    }
    copyText(chapters).then((ok) => {
      showFeedback(ok ? 'YouTube chapters copied.' : 'Could not copy chapters.');
    });
  });
  const dismissOnboard = (): void => {
    root.classList.remove('ss-onboarding-active');
    root.querySelector<HTMLElement>('[data-el="onboardOverlay"]')?.remove();
  };
  const onboardNeverEl = root.querySelector<HTMLInputElement>('[data-el="onboardNeverShow"]');
  const hideOnboardSettingEl = root.querySelector<HTMLInputElement>('[data-el="hideOnboardOverlay"]');
  let onboardHidden = false;
  try {
    onboardHidden = localStorage.getItem('streamsync_onboard_dismissed') === '1';
  } catch {
    /* ignore */
  }
  const setOnboardHidden = (hide: boolean): void => {
    try {
      if (hide) localStorage.setItem('streamsync_onboard_dismissed', '1');
      else localStorage.removeItem('streamsync_onboard_dismissed');
    } catch {
      /* ignore */
    }
    if (onboardNeverEl) onboardNeverEl.checked = hide;
    if (hideOnboardSettingEl) hideOnboardSettingEl.checked = hide;
  };
  setOnboardHidden(onboardHidden);
  if (onboardHidden) {
    dismissOnboard();
  }
  onboardNeverEl?.addEventListener('change', () => {
    setOnboardHidden(Boolean(onboardNeverEl.checked));
  });
  hideOnboardSettingEl?.addEventListener('change', () => {
    setOnboardHidden(Boolean(hideOnboardSettingEl.checked));
  });
  root.querySelector('[data-el="onboardDismiss"]')?.addEventListener('click', () => {
    if (onboardNeverEl?.checked) setOnboardHidden(true);
    dismissOnboard();
  });
  ui.collapse.addEventListener('click', () => {
    const collapsed = root.classList.toggle('ss-collapsed');
    ui!.collapse.textContent = collapsed ? '+' : '−';
    ui!.collapse.setAttribute(
      'aria-label',
      collapsed ? 'Expand StreamSync panel' : 'Collapse StreamSync panel',
    );
  });

  // v1.9: Mini/Compact gaming view — hides secondary config/directory/VOD/
  // debug sections while keeping Now Playing, reactions, queue and incoming
  // suggestions visible. Persisted in localStorage (best-effort).
  const applyCompact = (on: boolean): void => {
    root.classList.toggle('ss-compact', on);
    ui!.compactToggle.setAttribute('aria-pressed', on ? 'true' : 'false');
    ui!.compactToggle.textContent = on ? '◾ Full' : '▫ Compact';
    ui!.compactToggle.classList.toggle('ss-primary', on);
    try {
      localStorage.setItem(COMPACT_STORAGE_KEY, on ? '1' : '0');
    } catch { /* storage blocked — compact mode is session-only */ }
  };
  let compactStored = false;
  try {
    compactStored = localStorage.getItem(COMPACT_STORAGE_KEY) === '1';
  } catch { /* storage blocked — default to expanded view */ }
  applyCompact(compactStored);
  ui.compactToggle.addEventListener('click', () => {
    applyCompact(!root.classList.contains('ss-compact'));
  });

  const hintHosts: Array<{ el: HTMLElement; text: string }> = [];
  const addHint = (el: HTMLElement | null, text: string): void => {
    const t = text.trim();
    if (el && t && !hintHosts.some((h) => h.el === el)) hintHosts.push({ el, text: t });
  };
  root.querySelectorAll<HTMLElement>('.ss-hint').forEach((hintEl) => {
    if (hintEl.dataset.el) return;
    if (hintEl.dataset.hintFor) {
      addHint(root.querySelector<HTMLElement>(`[data-el="${hintEl.dataset.hintFor}"]`), hintEl.textContent || '');
      return;
    }
    const text = (hintEl.textContent || '').trim();
    const prev = hintEl.previousElementSibling as HTMLElement | null;
    const directField = hintEl.closest<HTMLElement>('.ss-field, .ss-check, .ss-bulk-import');
    const sec = hintEl.closest<HTMLElement>('.ss-section');
    const target = directField || (prev && prev.matches('.ss-field, .ss-check') ? prev : null) || (sec && !sec.querySelector('.ss-field, .ss-check') ? sec : null);
    addHint(target, text);
  });
  root.querySelectorAll<HTMLElement>('[title]').forEach((el) => {
    const text = (el.getAttribute('title') || '').trim();
    el.removeAttribute('title');
    const host = el.matches('input, select, textarea') ? (el.closest<HTMLElement>('.ss-field, .ss-check') || el) : el;
    addHint(host, text);
  });
  const extraHints: Array<[string, string]> = [
    ['[data-mode="off"]', 'Off: disconnect and leave StreamSync idle.'],
    ['[data-mode="host"]', 'Host: broadcast your playback to a room.'],
    ['[data-mode="listener"]', 'Listener: follow a host\x27s room in sync.'],
    ['[data-el="copyInvite"]', 'Copy the shareable invite link for friends and mobile listeners.'],
    ['[data-el="streamMode"]', 'Delay synced audio by 2.5 seconds so music aligns with Twitch/YouTube stream latency.'],
    ['[data-el="openPanelOnStartup"]', 'Open the StreamSync panel automatically at launch. Turn off to start collapsed — open it anytime from the menu.'],
    ['[data-el="listed"]', 'Show this room in the public directory so others can discover and join it.'],
    ['[data-el="allowSuggestions"]', 'Let listeners pitch tracks one-by-one for you to accept into the queue.'],
    ['[data-el="allowQueue"]', 'Enable the collaborative Up-Next Queue where listeners add and upvote songs.'],
    ['[data-el="allowSpicyEmotes"]', 'Lets Web and OBS overlay viewers send 🍆🍑💦 reactions. Keep off for family-friendly or sponsor-safe streams — the plugin itself never shows them.'],
    ['[data-el="djToggle"]', 'Host-only DJ emotes (🎧💿⚡). The relay rejects these from anyone but the host.'],
    ['[data-el="maxQueueDurationSelect"]', 'Cap the maximum track length listeners can add to the Up-Next Queue.'],
    ['[data-el="autoPlayQueue"]', 'Automatically play the highest-voted track from the Up-Next Queue when a song ends.'],
    ['[data-el="syncHostVolume"]', 'Broadcast your volume level and voice-ducking fades to listeners.'],
    ['[data-el="duckLevelSelect"]', 'Target volume percentage when Duck Audio is active.'],
    ['[data-el="globalDuckShortcut"]', 'Trigger the Duck shortcut even while gaming in another window.'],
    ['[data-el="tagSelect"]', 'Genre badge shown next to your room in the Public Directory.'],
    ['[data-el="followHostVolume"]', 'Automatically mirror the host\x27s volume adjustments and voice ducking.'],
    ['[data-el="refreshDirectory"]', 'Fetch the latest live public rooms from the directory relay.'],
    ['[data-el="queueList"]', 'Democratic Up-Next Queue — listeners add songs and upvote what plays next.'],
  ];
  extraHints.forEach(([sel, text]) => {
    const el = root.querySelector<HTMLElement>(sel);
    addHint(el ? (el.closest<HTMLElement>('.ss-field, .ss-check') || el) : null, text);
  });
  type HintMode = 'on' | 'hover' | 'off';
  let hintMode: HintMode = 'on';
  const applyHintMode = (mode: HintMode): void => {
    hintMode = mode;
    root.classList.toggle('ss-hide-hints', mode !== 'on');
    root.classList.toggle('ss-hover-hints', mode !== 'off');
    hintHosts.forEach(({ el, text }) => {
      const isNowOrReactBtn = el.tagName === 'BUTTON' && Boolean(el.dataset.emoji || el.closest('.ss-now-card'));
      if (mode === 'hover' || (mode === 'on' && isNowOrReactBtn)) el.dataset.hint = text;
      else delete el.dataset.hint;
    });
    ui!.hintsToggle.textContent = mode === 'on' ? '? Hints: On' : mode === 'hover' ? '? Hints: Hover' : '? Hints: Off';
    ui!.hintsToggle.setAttribute('aria-pressed', mode !== 'off' ? 'true' : 'false');
    ui!.hintsToggle.classList.toggle('ss-primary', mode !== 'off');
    try { localStorage.setItem(HINTS_STORAGE_KEY, mode); } catch {}
  };
  let storedHintMode: HintMode = 'on';
  try {
    const raw = localStorage.getItem(HINTS_STORAGE_KEY);
    if (raw === 'hover' || raw === 'off' || raw === '0') storedHintMode = raw === '0' ? 'hover' : raw;
  } catch {}
  applyHintMode(storedHintMode);
  ui.hintsToggle.addEventListener('click', () => {
    applyHintMode(hintMode === 'on' ? 'hover' : hintMode === 'hover' ? 'off' : 'on');
  });
  root.addEventListener('mouseover', (e) => {
    if (hintMode === 'off') return;
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-hint]');
    if (!target) return;
    const panelRect = root.getBoundingClientRect();
    const elRect = target.getBoundingClientRect();
    const centerRatio = (elRect.left + elRect.width / 2 - panelRect.left) / Math.max(1, panelRect.width);
    target.dataset.hintAlign = centerRatio > 0.65 ? 'right' : centerRatio > 0.32 ? 'center' : 'left';
  });

  syncConfigUI();
  renderStatus();
  renderDirectory();
}

function openPanel(): void {
  if (!ui) return;
  ui.root.classList.remove('ss-collapsed');
  ui.root.style.display = '';
  ui.collapse.textContent = '−';
  ui.collapse.setAttribute('aria-label', 'Collapse StreamSync panel');
}

// ---------------------------------------------------------------------------
// Renderer lifecycle
// ---------------------------------------------------------------------------

async function startRenderer(
  context: RendererContext<StreamSyncConfig>,
): Promise<void> {
  ctx = context;
  config = normalizeConfig(await context.getConfig());
  status = null;
  applyingRemote = false;
  remoteGuardUntil = 0;
  rateAdjusted = false;
  pendingLoad = null;
  hasTrackIdentity = false;
  lastVideoId = null;
  lastTitle = null;
  directory = null;
  directoryOrigin = '';
  directoryLoading = false;
  directoryError = null;
  // v1.5: reset duck/follow volume state for the new session.
  duckBaseVolume = null;
  followBaseVolume = null;
  lastFollowTarget = null;
  if (volumeRampTimer) {
    clearInterval(volumeRampTimer);
    volumeRampTimer = null;
  }

  attachDomListeners();
  createPanel();

  context.ipc.on(IPC.status, (raw: unknown) => {
    if (!isRecord(raw)) return;
    status = raw as unknown as EngineStatus;
    renderStatus();
  });
  context.ipc.on(IPC.requestSnapshot, (requestId: unknown) => {
    handleSnapshotRequest(requestId);
  });
  context.ipc.on(IPC.applyRemote, (raw: unknown) => {
    handleApplyRemote(raw).catch(() => {});
  });
  context.ipc.on(IPC.openPanel, (section: unknown) => {
    openPanel();
    if (section === 'directory') {
      ui?.directoryList.scrollIntoView?.({ block: 'nearest' });
    } else if (section === 'random') {
      // Menu action: join a random live room from the directory filter.
      joinRandomRoom().catch(() => {});
    } else if (section === 'duck') {
      // Menu action: toggle audio ducking through the backend engine.
      invokeToggleDuck();
    }
  });
  context.ipc.on(IPC.reaction, (raw: unknown) => {
    handleReaction(raw);
  });
  context.ipc.on(IPC.duckApplied, (raw: unknown) => {
    if (!isRecord(raw)) return;
    const ducking = raw.ducking === true;
    const level =
      typeof raw.duckLevel === 'number' && Number.isFinite(raw.duckLevel)
        ? raw.duckLevel
        : config.duckLevel;
    applyDuckState(ducking, level);
  });

  try {
    const initial = (await context.ipc.invoke(IPC.getStatus)) as unknown;
    if (isRecord(initial)) status = initial as unknown as EngineStatus;
  } catch {
    // Backend not ready yet; status events will populate the panel.
  }

  syncConfigUI();
  renderStatus();
  renderDirectory();
  emitPlayerEvent('state');
  // Skip the directory fetch when sync is off (and there is no origin to
  // load anyway); switching modes re-triggers it via updateConfig.
  if (config.mode !== 'off' && activeDirectoryOrigin())
    loadDirectory().catch(() => {});
}

function stopRenderer(context: RendererContext<StreamSyncConfig>): void {
  if (remoteReleaseTimer) {
    clearTimeout(remoteReleaseTimer);
    remoteReleaseTimer = null;
  }
  if (feedbackTimer) {
    clearTimeout(feedbackTimer);
    feedbackTimer = null;
  }
  if (nowPlayingTimer) {
    clearInterval(nowPlayingTimer);
    nowPlayingTimer = null;
  }
  detachDomListeners();
  for (const channel of [
    IPC.status,
    IPC.requestSnapshot,
    IPC.applyRemote,
    IPC.openPanel,
    IPC.reaction,
    IPC.duckApplied,
  ]) {
    context.ipc.removeAllListeners(channel);
  }
  if (volumeRampTimer) {
    clearInterval(volumeRampTimer);
    volumeRampTimer = null;
  }
  duckBaseVolume = null;
  followBaseVolume = null;
  lastFollowTarget = null;
  if (rateAdjusted) {
    setPlaybackRate(1);
    rateAdjusted = false;
  }
  if (videoDataListener && playerApi) {
    try {
      playerApi.removeEventListener('videodatachange', videoDataListener);
    } catch {
      // Player API may already be torn down.
    }
  }
  videoDataListener = null;
  if (panel) {
    panel.remove();
    panel = null;
  }
  ui = null;
  playerApi = null;
  apiListenersAttached = false;
  pendingLoad = null;
  applyingRemote = false;
  // Invalidate any in-flight remote dispatch so its remaining actions are
  // skipped instead of running against a torn-down renderer.
  remoteDispatchId += 1;
  remoteGuardUntil = 0;
  activeEchoTypes.clear();
  pendingManualToggle = null;
  manualFlushAttempts = 0;
  if (manualFlushTimer) {
    clearTimeout(manualFlushTimer);
    manualFlushTimer = null;
  }
  status = null;
  // Invalidate in-flight directory responses so a reply from an earlier
  // session cannot populate state after a restart.
  directoryRequestId += 1;
  directory = null;
  directoryOrigin = '';
  directoryLoading = false;
  directoryError = null;
  hasTrackIdentity = false;
  lastVideoId = null;
  lastTitle = null;
  endedFlag = false;
  endedVideoId = null;
  loadTargetVideoId = null;
  loadAttemptAt = 0;
  lastSampleVideoId = null;
  lastSampleNearEnd = false;
  ctx = null;
}

function onConfigChange(newConfig: StreamSyncConfig): void {
  const previousOrigin = activeDirectoryOrigin();
  const wasOff = config.mode === 'off';
  config = normalizeConfig(newConfig);
  // Leaving listener mode or disabling follow must not leave the volume
  // stuck at a ducked/scaled value.
  if (
    (!config.followHostVolume || config.mode !== 'listener') &&
    followBaseVolume !== null
  ) {
    clearFollowVolume();
  }
  syncConfigUI();
  renderStatus();
  const nextOrigin = activeDirectoryOrigin();
  if (
    (nextOrigin && nextOrigin !== previousOrigin) ||
    (config.mode !== 'off' && (wasOff || directory === null) && nextOrigin)
  ) {
    loadDirectory().catch(() => {});
  } else if (!nextOrigin && directory !== null) {
    directory = null;
    directoryOrigin = '';
    directoryError = null;
    renderDirectory();
  }
}

function onPlayerApiReady(api: MusicPlayer): void {
  playerApi = api;
  if (!apiListenersAttached && typeof api.addEventListener === 'function') {
    apiListenersAttached = true;
    videoDataListener = () => {
      window.setTimeout(() => emitPlayerEvent('state'), 0);
    };
    api.addEventListener('videodatachange', videoDataListener);
  }
  if (pendingLoad && typeof api.loadVideoById === 'function') {
    const load = pendingLoad;
    pendingLoad = null;
    try {
      api.loadVideoById(load.videoId, load.startSeconds, 'default');
    } catch {
      // Ignore player API load errors; the backend will correct on next tick.
    }
  }
  window.setTimeout(() => emitPlayerEvent('state'), 0);
}

export const renderer = createRenderer<object, StreamSyncConfig>({
  start: startRenderer,
  stop: stopRenderer,
  onConfigChange,
  onPlayerApiReady,
});
