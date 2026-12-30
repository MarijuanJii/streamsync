// ---------------------------------------------------------------------------
// Floating emoji reactions (renderer slice)
// ---------------------------------------------------------------------------

import { isValidReaction } from './protocol';
import { IPC } from './types';
import { isRecord, state } from './renderer-state';
import { showFeedback } from './renderer-dom';

/** Cap on simultaneously floating emojis over the Now Playing card. */
const MAX_FLOATING_EMOJI = 24;

/** Send a reaction to the room via the backend (host or listener mode). */
export function sendReaction(emoji: string): void {
  if (!state.ctx) return;
  Promise.resolve(state.ctx.ipc.invoke(IPC.sendReaction, { emoji }))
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
export function handleReaction(raw: unknown): void {
  if (!isRecord(raw)) return;
  if (!isValidReaction(raw.emoji)) return;
  spawnFloatingEmoji(raw.emoji);
}

/** Spawn one float-up emoji over the Now Playing card (capped, self-removing). */
function spawnFloatingEmoji(emoji: string): void {
  if (!state.ui) return;
  const overlay = state.ui.reactionOverlay;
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
