/* StreamSync content — boot (Modularization Pass 4): duck shortcut, message listener, URL-change watcher, injection + boot (ALL top-level side effects). Extracted from
 * content.js; loaded via manifest content_scripts in order. Top-level declarations
 * use var so re-injection after an extension reload cannot throw redeclaration errors. */
'use strict';

  /* ---------- duck keyboard shortcut (Ctrl/Cmd+Shift+D) ---------- */

  function duckShortcutMatches(ev) {
    return (ev.ctrlKey || ev.metaKey) && ev.shiftKey &&
      !ev.altKey && (ev.key === 'd' || ev.key === 'D');
  }

  document.addEventListener('keydown', (ev) => {
    if (!duckShortcutMatches(ev)) return;
    // Don't hijack the shortcut while typing in an input.
    const t = ev.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    ev.preventDefault();
    try {
      ext.runtime.sendMessage({ type: 'streamsync:toggleDuck' }).catch(() => {});
    } catch { /* extension context gone */ }
  }, true);

  ext.runtime.onMessage.addListener((msg, sender) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'streamsync:remote' || Array.isArray(msg.actions)) {
      applyRemote(msg.actions);
    } else if (msg.type === 'streamsync:snapshotRequest') {
      // Background wants a fresh snapshot right now (host tick, drift check,
      // queue-play verification). Reply outside the throttle.
      const snap = buildSnapshot();
      snap.manualPause = manualPaused;
      try {
        ext.runtime.sendMessage({ type: 'streamsync:snapshotResponse', snapshot: snap }).catch(() => {});
      } catch { /* extension context gone */ }
    } else if (msg.type === 'streamsync:react') {
      floatReaction(msg.emoji);
    } else if (msg.type === 'streamsync:disableAutoplay') {
      // v2.3: background saw the Up-Next/autonav toggle on while queue
      // auto-play is active — flip it off and report the fresh state right away.
      disableYtAutoplayToggles();
      sendSnapshot(true);
    }
  });

  /* ---------- track navigation detection ---------- */

  var lastUrl = window.location.href;
  function onLocationChange() {
    if (window.location.href === lastUrl) return;
    lastUrl = window.location.href;
    attachVideo();
    sendSnapshot(true);
  }

  /* ---------- boot ---------- */

  /** Permanently neutralise YouTube Music's beforeunload prompt on
   * music.youtube.com (Firefox shows a "Leave site?" dialog otherwise).
   * Two paths, because each covers the other's gap:
   *  1. an inline <script> appended to the page — runs in the MAIN world but
   *     is subject to the page's CSP;
   *  2. background.js streamsync:clearBeforeUnload — scripting.executeScript
   *     with world:'MAIN', CSP-exempt, but unsupported on Firefox <128.
   * Both drop future 'beforeunload' registrations and clear onbeforeunload;
   * listeners registered before injection cannot be removed (no API for it). */
  function injectBeforeUnloadNeutralizer() {
    if (window.location.hostname !== 'music.youtube.com') return;
    try {
      const script = document.createElement('script');
      script.textContent = [
        '(function(){',
        '  try { Object.defineProperty(window, "onbeforeunload", {',
        '    configurable: true,',
        '    get: function(){ return null; },',
        '    set: function(){ /* StreamSync: ignore beforeunload handlers */ },',
        '  }); } catch (e) {}',
        '  var origAdd = EventTarget.prototype.addEventListener;',
        '  if (typeof origAdd === "function") {',
        '    EventTarget.prototype.addEventListener = function(type, listener, opts) {',
        '      if (type === "beforeunload" && (this === window || this === document)) return;',
        '      return origAdd.call(this, type, listener, opts);',
        '    };',
        '  }',
        '})();',
      ].join('\n');
      (document.head || document.documentElement).appendChild(script);
      script.remove();
    } catch { /* ignore */ }
    try {
      ext.runtime.sendMessage({ type: 'streamsync:clearBeforeUnload' }).catch(() => {});
    } catch { /* ignore — inline path may suffice */ }
  }

  function start() {
    attachVideo();
    injectBeforeUnloadNeutralizer();
    const observer = new MutationObserver(() => {
      attachVideo();
      onLocationChange();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener('yt-navigate-finish', () => {
      onLocationChange();
      setTimeout(() => { attachVideo(); sendSnapshot(true); }, 500);
    });
    // Periodic snapshot keeps host publishing fresh even without events.
    setInterval(() => sendSnapshot(true), 2_000);
    // Unplayable-video watch: an unavailable page may have no <video> element,
    // so this timer runs independently of the snapshot pipeline (1s cadence —
    // two consecutive hits confirm before background is told).
    setInterval(checkUnavailable, 1_000);
    sendSnapshot(true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
