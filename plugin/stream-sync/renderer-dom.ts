// ---------------------------------------------------------------------------
// Shared DOM + clipboard helpers (renderer slices)
// ---------------------------------------------------------------------------

import { state } from './renderer-state';

export function requireEl<T extends Element>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`StreamSync panel element missing: ${selector}`);
  return el;
}

export function showFeedback(message: string): void {
  if (!state.ui) return;
  state.ui.feedback.textContent = message;
  if (state.feedbackTimer) clearTimeout(state.feedbackTimer);
  state.feedbackTimer = setTimeout(() => {
    state.feedbackTimer = null;
    if (state.ui) state.ui.feedback.textContent = '';
  }, 2_600);
}

export async function copyText(text: string): Promise<boolean> {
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

export function formatClock(seconds: number): string {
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
