/**
 * StreamSync host-key guard — shared by the extension panel and the web app.
 *
 * Responsibilities (single): protect the saved master secret.
 *   1. detect a saved key in chrome.storage.local (settings.masterSecret) or
 *      localStorage ("streamsync-master-secret"),
 *   2. render a "Master Key Saved" card with Copy / Backup actions,
 *   3. gate overwrites behind an explicit confirmation dialog + checkbox.
 *
 * Plain classic script: attaches globalThis.StreamSyncHostKeyGuard. Safe-DOM
 * only (createElement/textContent — no innerHTML/eval).
 */
(function () {
  'use strict';

  const LS_KEY = 'streamsync-master-secret';

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function injectStyles() {
    if (document.getElementById('ss-key-guard-styles')) return;
    const style = el('style');
    style.id = 'ss-key-guard-styles';
    style.textContent =
      '.ss-hkg-card{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;' +
      'margin:.5rem 0;padding:.55rem .7rem;border:1px solid rgba(124,108,255,.45);' +
      'border-radius:10px;background:rgba(124,108,255,.08)}' +
      '.ss-hkg-label{font-weight:600;margin-right:auto}' +
      '.ss-hkg-overlay{position:fixed;inset:0;z-index:9999;display:flex;' +
      'align-items:center;justify-content:center;background:rgba(0,0,0,.55)}' +
      '.ss-hkg-modal{max-width:24rem;margin:1rem;padding:1rem;border-radius:12px;' +
      'background:var(--surface,#1c1c24);color:inherit;border:1px solid var(--border,rgba(255,255,255,.14))}' +
      '.ss-hkg-modal p{margin:.4rem 0}' +
      '.ss-hkg-actions{display:flex;gap:.5rem;justify-content:flex-end;margin-top:.75rem}';
    document.head.appendChild(style);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* fall through to legacy path */ }
    try {
      const ta = el('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }

  function downloadBackup(key) {
    const blob = new Blob([`StreamSync master key (keep secret):\n${key}\n`], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = el('a');
    a.href = url;
    a.download = 'streamsync-master-key.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  /** Read the saved master key: extension storage first, then localStorage. */
  async function readSavedKey() {
    try {
      const ext = globalThis.browser ?? globalThis.chrome;
      if (ext && ext.storage && ext.storage.local) {
        const stored = await ext.storage.local.get('settings');
        const secret = stored && stored.settings && stored.settings.masterSecret;
        if (typeof secret === 'string' && secret.trim()) return secret.trim();
      }
    } catch { /* storage unavailable */ }
    try {
      const v = localStorage.getItem(LS_KEY);
      if (v && v.trim()) return v.trim();
    } catch { /* private mode */ }
    return null;
  }

  /**
   * Render the "Master Key Saved" card into `container` (hidden when no key
   * is stored). Re-callable to refresh. Returns nothing.
   */
  async function mount(container, onFeedback) {
    if (!container) return;
    injectStyles();
    container.textContent = '';
    const saved = await readSavedKey();
    if (!saved) {
      container.style.display = 'none';
      return;
    }
    container.style.display = '';
    container.appendChild(el('span', 'ss-hkg-label', '🔐 Master Key Saved'));
    const copyBtn = el('button', 'secondary', 'Copy');
    copyBtn.type = 'button';
    copyBtn.addEventListener('click', async () => {
      const ok = await copyText(saved);
      if (onFeedback) onFeedback(ok ? 'Master key copied to clipboard.' : 'Copy failed — use Backup instead.', !ok);
    });
    const backupBtn = el('button', 'secondary', 'Backup');
    backupBtn.type = 'button';
    backupBtn.title = 'Download the master key as a text file';
    backupBtn.addEventListener('click', () => {
      downloadBackup(saved);
      if (onFeedback) onFeedback('Master key backup downloaded.', false);
    });
    container.append(copyBtn, backupBtn);
  }

  /**
   * Resolve true only when overwriting the saved key is allowed: no saved
   * key, identical incoming key, or the user explicitly confirms via the
   * dialog (checkbox must be ticked). Cancel / Esc / backdrop → false.
   */
  function confirmBeforeOverwrite(incomingKey) {
    return readSavedKey().then((saved) => {
      if (!saved || saved === incomingKey) return Promise.resolve(true);
      injectStyles();
      return new Promise((resolve) => {
        const overlay = el('div', 'ss-hkg-overlay');
        const modal = el('div', 'ss-hkg-modal');
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.appendChild(el('p', null, 'A master key is already saved on this device.'));
        modal.appendChild(el('p', 'ss-hint',
          'Overwriting it changes your relay identity — listeners and queued state tied to the old key will no longer match. Make a Backup first if unsure.'));
        const checkRow = el('label', 'check');
        const checkbox = el('input');
        checkbox.type = 'checkbox';
        checkRow.append(checkbox, el('span', null, 'I understand — replace the saved master key'));
        modal.appendChild(checkRow);
        const actions = el('div', 'ss-hkg-actions');
        const cancelBtn = el('button', 'secondary', 'Cancel');
        cancelBtn.type = 'button';
        const overwriteBtn = el('button', null, 'Overwrite');
        overwriteBtn.type = 'button';
        overwriteBtn.disabled = true;
        checkbox.addEventListener('change', () => { overwriteBtn.disabled = !checkbox.checked; });
        const finish = (ok) => {
          document.removeEventListener('keydown', onKey, true);
          overlay.remove();
          resolve(ok);
        };
        const onKey = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); finish(false); } };
        cancelBtn.addEventListener('click', () => finish(false));
        overwriteBtn.addEventListener('click', () => finish(checkbox.checked));
        overlay.addEventListener('click', (ev) => { if (ev.target === overlay) finish(false); });
        actions.append(cancelBtn, overwriteBtn);
        modal.appendChild(actions);
        overlay.appendChild(modal);
        document.addEventListener('keydown', onKey, true);
        document.body.appendChild(overlay);
        cancelBtn.focus();
      });
    });
  }

  globalThis.StreamSyncHostKeyGuard = { readSavedKey, mount, confirmBeforeOverwrite };
})();
