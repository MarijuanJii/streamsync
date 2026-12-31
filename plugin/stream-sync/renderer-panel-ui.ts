// ---------------------------------------------------------------------------
// Panel UI mapping: query all data-el nodes into state.ui (renderer slice)
// All DOM uses querySelector/createElement only (no innerHTML).
// ---------------------------------------------------------------------------

import { requireEl } from './renderer-dom';
import { state } from './renderer-state';

/** Populate state.ui from the freshly built panel root. */
export function mapPanelUi(root: HTMLElement): void {
  const modeButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>('.ss-mode'),
  );
  const sortButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>('[data-sort]'),
  );
  const tagPills = Array.from(
    root.querySelectorAll<HTMLButtonElement>('.ss-pill[data-tag]'),
  );
  state.ui = {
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
    streamYoutubeInput: requireEl<HTMLInputElement>(
      root,
      '[data-el="streamYoutubeInput"]',
    ),
    streamTwitchInput: requireEl<HTMLInputElement>(
      root,
      '[data-el="streamTwitchInput"]',
    ),
    streamKickInput: requireEl<HTMLInputElement>(
      root,
      '[data-el="streamKickInput"]',
    ),
    saveMultiStreamBtn: requireEl<HTMLButtonElement>(
      root,
      '[data-el="saveMultiStreamBtn"]',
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
}
