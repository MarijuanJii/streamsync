// ---------------------------------------------------------------------------
// Panel toggle bindings: duck/follow-volume/suggest/directory/VOD wiring plus
// storage-backed onboarding, compact-mode and hint-mode toggles (renderer
// slice). All DOM uses addEventListener/createElement only — no innerHTML.
// ---------------------------------------------------------------------------

import { IPC, type DirectoryTag } from './types';
import { DIRECTORY_TAGS } from './protocol';
import { updateConfig } from './renderer-config';
import { joinRandomRoom, loadDirectory, renderDirectory } from './renderer-directory';
import { copyText, showFeedback } from './renderer-dom';
import { sendTrackSuggestion } from './renderer-suggestions';
import { state } from './renderer-state';
import {
  buildVodChapters,
  exportVodSetlist,
  startVodRecording,
  stopVodRecording,
  vodEvents,
  vodRecording,
} from './renderer-vod';

/** localStorage key for the compact-mode toggle (persisted across sessions). */
const COMPACT_STORAGE_KEY = 'streamsync-compact-mode';
const HINTS_STORAGE_KEY = 'streamsync-hint-mode-v2';

/** Wire duck/volume/suggest/directory/VOD controls and persistent toggles. */
export function bindPanelToggles(): void {
  const ui = state.ui;
  if (!ui) return;
  const root = ui.root;
  ui.syncHostVolume.addEventListener('change', () => {
    updateConfig({ syncHostVolume: state.ui?.syncHostVolume.checked ?? false });
  });
  ui.duckLevelSelect.addEventListener('change', () => {
    const level = Number.parseFloat(state.ui?.duckLevelSelect.value ?? '');
    if (Number.isFinite(level)) updateConfig({ duckLevel: level });
  });
  ui.duckShortcutInput.addEventListener('change', () => {
    updateConfig({ duckShortcut: (state.ui?.duckShortcutInput.value ?? '').trim() });
  });
  ui.globalDuckShortcut.addEventListener('change', () => {
    updateConfig({ globalDuckShortcut: state.ui?.globalDuckShortcut.checked ?? false });
  });
  ui.duckToggle.addEventListener('click', () => {
    state.uiControls.invokeToggleDuck();
  });
  ui.followHostVolume.addEventListener('change', () => {
    const enabled = state.ui?.followHostVolume.checked ?? false;
    updateConfig({ followHostVolume: enabled });
    if (enabled) {
      state.uiControls.enableFollowHostVolume();
    } else {
      state.uiControls.clearFollowVolume();
    }
  });
  ui.suggestSend.addEventListener('click', () => {
    sendTrackSuggestion();
  });
  ui.displayNameInput.addEventListener('change', () => {
    updateConfig({ displayName: state.ui?.displayNameInput.value.trim() ?? '' });
  });
  ui.suggestInput.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      sendTrackSuggestion();
    }
  });
  ui.tagSelect.addEventListener('change', () => {
    const value = state.ui?.tagSelect.value ?? '';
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
  for (const button of ui.sortButtons) {
    button.addEventListener('click', () => {
      const sort = button.dataset.sort;
      if (sort === 'popular' || sort === 'new') {
        state.directorySort = sort;
        renderDirectory();
      }
    });
  }
  for (const pill of ui.tagPills) {
    pill.addEventListener('click', () => {
      const tag = pill.dataset.tag ?? 'all';
      state.directoryTag =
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
      if (!state.ctx) return;
      let info: string;
      try {
        info = String(await state.ctx.ipc.invoke(IPC.getDebugInfo));
      } catch {
        info = state.status ? JSON.stringify(state.status, null, 2) : 'No status available';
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
    ui.collapse.textContent = collapsed ? '+' : '−';
    ui.collapse.setAttribute(
      'aria-label',
      collapsed ? 'Expand StreamSync panel' : 'Collapse StreamSync panel',
    );
  });

  // v1.9: Mini/Compact gaming view — hides secondary config/directory/VOD/
  // debug sections while keeping Now Playing, reactions, queue and incoming
  // suggestions visible. Persisted in localStorage (best-effort).
  const applyCompact = (on: boolean): void => {
    root.classList.toggle('ss-compact', on);
    ui.compactToggle.setAttribute('aria-pressed', on ? 'true' : 'false');
    ui.compactToggle.textContent = on ? '◾ Full' : '▫ Compact';
    ui.compactToggle.classList.toggle('ss-primary', on);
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
    ui.hintsToggle.textContent = mode === 'on' ? '? Hints: On' : mode === 'hover' ? '? Hints: Hover' : '? Hints: Off';
    ui.hintsToggle.setAttribute('aria-pressed', mode !== 'off' ? 'true' : 'false');
    ui.hintsToggle.classList.toggle('ss-primary', mode !== 'off');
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

}
