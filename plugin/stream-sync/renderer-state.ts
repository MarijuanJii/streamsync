// ---------------------------------------------------------------------------
// Shared renderer state (single plugin instance)
// ---------------------------------------------------------------------------
// One mutable holder for every piece of module state that more than one
// renderer-*.ts module touches, so the extracted slices can read and write
// live values without import cycles or TDZ hazards. Fields are mutated in
// place by their owning module; `uiControls`/`uiQueue` are assigned once by
// renderer.ts glue at wiring time (both factories keep their deps lazy, so
// closures reading state.* behave exactly like the original module-level
// wiring over `let`s).

import { defaultConfig, normalizeConfig } from './types';
import type { DirectoryPayload } from './protocol';
import type {
  DirectorySort,
  DirectoryTag,
  EngineStatus,
  PlayerEventType,
  StreamSyncConfig,
} from './types';
import type { RendererContext } from '@/types/contexts';
import type { MusicPlayer } from '@/types/music-player';
import type { UiControls } from './ui-controls';
import type { UiQueue } from './ui-queue';

export interface PanelUI {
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
  streamYoutubeInput: HTMLInputElement;
  streamTwitchInput: HTMLInputElement;
  streamKickInput: HTMLInputElement;
  saveMultiStreamBtn: HTMLButtonElement;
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

export interface RendererState {
  ctx: RendererContext<StreamSyncConfig> | null;
  playerApi: MusicPlayer | null;
  config: StreamSyncConfig;
  status: EngineStatus | null;
  applyingRemote: boolean;
  // Monotonic dispatch id. Incremented by teardown and by a genuine local
  // pause so an in-flight remote dispatch can cancel its remaining actions.
  remoteDispatchId: number;
  remoteGuardUntil: number;
  remoteReleaseTimer: ReturnType<typeof setTimeout> | null;
  // Number of handleApplyRemote dispatches currently running. Only the last
  // dispatch to finish may schedule the suppression release, so an older
  // timed-out dispatch cannot clear applyingRemote while a newer dispatch is
  // still running.
  remoteDispatchInFlight: number;
  activeEchoTypes: Set<PlayerEventType>;
  // Explicitly queued manual toggle type (latest wins). Deriving the type from
  // snapshot.paused at flush time could mislabel a remote play echo as a manual
  // pause (or vice versa) when state changed during the suppression window.
  pendingManualToggle: 'pause' | 'play' | null;
  manualFlushTimer: ReturnType<typeof setTimeout> | null;
  manualFlushAttempts: number;
  rateAdjusted: boolean;
  pendingLoad: { videoId: string; startSeconds: number } | null;

  hasTrackIdentity: boolean;
  lastVideoId: string | null;
  lastTitle: string | null;

  // Track-end tracking for queue auto-play (v2.3). `endedFlag` is set when the
  // current track ends (or when a radio-advance swap is detected) and rides
  // along in every snapshot until cleared — the backend consumes it to advance
  // the queue even when YTM's radio already swapped to a new video before our
  // 'ended' pause landed. `loadTargetVideoId` suppresses the radio-advance
  // heuristic while one of OUR loads is swapping the track, so an auto-played
  // next track is never mistaken for another ended track.
  endedFlag: boolean;
  endedVideoId: string | null;
  loadTargetVideoId: string | null;
  loadAttemptAt: number;
  lastSampleVideoId: string | null;
  lastSampleNearEnd: boolean;

  domListeners: Array<{ type: string; listener: EventListener }>;
  apiListenersAttached: boolean;
  videoDataListener: (() => void) | null;

  panel: HTMLElement | null;
  ui: PanelUI | null;
  directory: DirectoryPayload | null;
  directoryRequestId: number;
  directoryOrigin: string;
  directoryLoading: boolean;
  directoryError: string | null;
  directorySort: DirectorySort;
  directoryTag: DirectoryTag | 'all';
  feedbackTimer: ReturnType<typeof setTimeout> | null;
  nowPlayingTimer: number | null;

  /** True while the pointer hovers the Now Playing progress bar (pauses ticking). */
  hoveringProgress: boolean;

  // Assigned by renderer.ts glue at module init. Typed non-null because no
  // call site runs before wiring completes; both factories only touch deps
  // lazily inside function bodies.
  uiControls: UiControls;
  uiQueue: UiQueue;
}

export const state: RendererState = {
  ctx: null,
  playerApi: null,
  config: normalizeConfig(defaultConfig),
  status: null,
  applyingRemote: false,
  remoteDispatchId: 0,
  remoteGuardUntil: 0,
  remoteReleaseTimer: null,
  remoteDispatchInFlight: 0,
  activeEchoTypes: new Set(),
  pendingManualToggle: null,
  manualFlushTimer: null,
  manualFlushAttempts: 0,
  rateAdjusted: false,
  pendingLoad: null,

  hasTrackIdentity: false,
  lastVideoId: null,
  lastTitle: null,

  endedFlag: false,
  endedVideoId: null,
  loadTargetVideoId: null,
  loadAttemptAt: 0,
  lastSampleVideoId: null,
  lastSampleNearEnd: false,

  domListeners: [],
  apiListenersAttached: false,
  videoDataListener: null,

  panel: null,
  ui: null,
  directory: null,
  directoryRequestId: 0,
  directoryOrigin: '',
  directoryLoading: false,
  directoryError: null,
  directorySort: 'popular',
  directoryTag: 'all',
  feedbackTimer: null,
  nowPlayingTimer: null,

  hoveringProgress: false,

  uiControls: null as unknown as UiControls,
  uiQueue: null as unknown as UiQueue,
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isApplyingRemote(): boolean {
  return state.applyingRemote || Date.now() < state.remoteGuardUntil;
}
