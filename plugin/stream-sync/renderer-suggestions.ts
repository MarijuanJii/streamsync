// ---------------------------------------------------------------------------
// Track suggestions: listener input + host suggestion rows (renderer slice)
// All DOM uses createElement/textContent (no innerHTML).
// ---------------------------------------------------------------------------

import { IPC, type EngineStatus } from './types';
import { showFeedback } from './renderer-dom';
import { updateConfig } from './renderer-config';
import { isRecord, state } from './renderer-state';

/** Listener: send the typed track (URL or video id) to the host via the backend. */
export function sendTrackSuggestion(): void {

  if (!state.ctx || !state.ui) return;
  const value = state.ui.suggestInput.value.trim();
  if (!value) return;
  const sender = state.ui.displayNameInput.value.trim();
  if (sender !== state.config.displayName) {
    updateConfig({ displayName: sender });
  }
  Promise.resolve(state.ctx.ipc.invoke(IPC.suggestTrack, { input: value, sender }))
    .then((raw: unknown) => {
      if (!state.ui) return;
      const result = isRecord(raw) ? raw : null;
      if (result && result.ok === true) {
        state.ui.suggestInput.value = '';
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
export function resolveSuggestionRemote(id: string, action: 'play' | 'dismiss'): void {
  if (!state.ctx) return;
  if (action === 'play') showFeedback('Loading suggested track…');
  Promise.resolve(state.ctx.ipc.invoke(IPC.resolveSuggestion, { id, action }))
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
export function queueVoteRemote(id: string): void {
  if (!state.ctx) return;
  Promise.resolve(state.ctx.ipc.invoke(IPC.queueVote, { id }))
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
export function queueRemoveRemote(id: string): void {
  if (!state.ctx) return;
  Promise.resolve(state.ctx.ipc.invoke(IPC.queueRemove, { id }))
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
export function queuePlayRemote(id: string): void {
  if (!state.ctx) return;
  showFeedback('Loading queued track…');
  Promise.resolve(state.ctx.ipc.invoke(IPC.queuePlay, { id }))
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

/** Host suggestions card + listener suggest input; both driven purely by status. */
export function renderSuggestions(s: EngineStatus | null): void {
  if (!state.ui) return;

  const suggestions = s !== null && s.mode === 'host' ? s.suggestions : [];
  state.ui.suggestionsCard.style.display = suggestions.length > 0 ? '' : 'none';
  state.ui.suggestionsList.replaceChildren();
  for (const item of suggestions) {
    const label =
      item.title && item.title.length > 0 ? item.title : item.videoId;

    const row = document.createElement('div');
    row.className = 'ss-suggestion-row';

    const thumb = document.createElement('img');
    thumb.className = 'ss-suggestion-thumb';
    thumb.src = `https://i.ytimg.com/vi/${encodeURIComponent(item.videoId)}/default.jpg`;
    thumb.alt = '';
    thumb.referrerPolicy = 'no-referrer';
    // Original markup used onerror="this.style.display='none'".
    thumb.addEventListener('error', () => {
      thumb.style.display = 'none';
    });
    row.appendChild(thumb);

    const body = document.createElement('div');
    body.className = 'ss-suggestion-body';

    const titleEl = document.createElement('div');
    titleEl.className = 'ss-suggestion-title';
    titleEl.title = label;
    titleEl.textContent = label;
    body.appendChild(titleEl);

    const foot = document.createElement('div');
    foot.className = 'ss-suggestion-foot';
    if (item.sender && item.sender.length > 0 && item.sender !== 'Listener') {
      const sender = document.createElement('span');
      sender.className = 'ss-suggestion-sender';
      sender.title = `Suggested by ${item.sender}`;
      sender.textContent = `from ${item.sender}`;
      foot.appendChild(sender);
    }

    const btns = document.createElement('div');
    btns.className = 'ss-suggestion-btns';
    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'ss-button ss-small ss-suggestion-play';
    playBtn.dataset.id = item.id;
    playBtn.title = 'Load and play this track now';
    playBtn.textContent = '▶ Play Now';
    playBtn.addEventListener('click', () => {
      if (!item.id) return;
      resolveSuggestionRemote(item.id, 'play');
    });
    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'ss-button ss-small ss-suggestion-dismiss';
    dismissBtn.dataset.id = item.id;
    dismissBtn.title = 'Dismiss this suggestion';
    dismissBtn.setAttribute('aria-label', 'Dismiss suggestion');
    dismissBtn.textContent = '✕';
    dismissBtn.addEventListener('click', () => {
      if (!item.id) return;
      resolveSuggestionRemote(item.id, 'dismiss');
    });
    btns.appendChild(playBtn);
    btns.appendChild(dismissBtn);
    foot.appendChild(btns);
    body.appendChild(foot);
    row.appendChild(body);
    state.ui.suggestionsList.appendChild(row);
  }

  const showSuggestInput =
    s !== null && s.mode === 'listener' && s.allowSuggestions === true;
  state.ui.suggestCard.style.display = showSuggestInput ? '' : 'none';
}
