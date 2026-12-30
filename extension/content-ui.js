/* StreamSync content — ui (Modularization Pass 4): autoplay pill UI, YouTube autoplay toggles, emoji reaction bar. Extracted from
 * content.js; loaded via manifest content_scripts in order. Top-level declarations
 * use var so re-injection after an extension reload cannot throw redeclaration errors. */
'use strict';

  /* ---------- autoplay-block pill (music.youtube.com) ---------- */

  // Floating, dismissible reminder shown while the browser's autoplay policy
  // blocks unattended playback. Inline styles only (no page CSS injection),
  // pinned top-left so it never covers YTM's own controls. Removed for good
  // once playback starts, or when the user dismisses it.
  var autoplayPill = null;
  var autoplayPillDismissed = false;

  function removeAutoplayPill() {
    if (autoplayPill && autoplayPill.parentNode) {
      autoplayPill.parentNode.removeChild(autoplayPill);
    }
    autoplayPill = null;
  }

  function showAutoplayPill() {
    if (autoplayPillDismissed || autoplayPill) return;
    if (window.location.hostname !== 'music.youtube.com') return;
    if (!document.body) return;
    const pill = document.createElement('div');
    pill.style.cssText = [
      'position:fixed', 'top:12px', 'left:12px', 'z-index:99999',
      'display:flex', 'align-items:center', 'gap:8px',
      'max-width:min(430px, calc(100vw - 24px))',
      'padding:8px 10px', 'border-radius:10px',
      'background:#202124', 'color:#f1f3f4',
      'font:13px/1.45 Roboto, Arial, sans-serif',
      'border:1px solid #5f6368', 'box-shadow:0 2px 10px rgba(0,0,0,.5)',
    ].join(';');
    const text = document.createElement('span');
    text.textContent = "🔊 StreamSync: Click the Autoplay icon in the address bar above → choose 'Allow Audio and Video' so every song plays automatically (or press Play once).";
    const close = document.createElement('button');
    close.type = 'button';
    close.title = 'Dismiss';
    close.textContent = '✕';
    close.style.cssText = [
      'flex:0 0 auto', 'border:0', 'background:transparent',
      'color:#9aa0a6', 'font-size:14px', 'line-height:1',
      'cursor:pointer', 'padding:2px 4px',
    ].join(';');
    close.addEventListener('click', () => {
      autoplayPillDismissed = true;
      removeAutoplayPill();
    });
    pill.appendChild(text);
    pill.appendChild(close);
    document.body.appendChild(pill);
    autoplayPill = pill;
  }

  /** Shows the pill while autoplay is blocked, removes it otherwise. */
  function updateAutoplayPill() {
    if (autoplayBlocked) showAutoplayPill();
    else removeAutoplayPill();
  }

  /* ---------- YouTube's own Up-Next autoplay toggle (v2.3) ---------- */

  // Unrelated to the browser autoplay BLOCK above: this is YouTube Music's
  // "Autoplay" switch in the Up-Next queue drawer (and, on www.youtube.com,
  // the watch-page autonav toggle). While StreamSync auto-plays its own queue
  // those must stay OFF, or the player advances to unmanaged tracks. Background
  // polls ytAutoplayOn via snapshots and sends streamsync:disableAutoplay when
  // it sees the toggle on; clicking is a no-op when it is already off.
  var YTM_AUTOPLAY_SEL = [
    'ytmusic-player-queue automix tp-yt-paper-toggle-button[aria-pressed="true"]',
    'ytmusic-player-queue automix tp-yt-paper-toggle-button[checked]',
  ].join(',');
  var YT_AUTOPLAY_SEL = '.ytp-autonav-toggle-button[aria-checked="true"]';

  function ytAutoplayOn() {
    try {
      if (document.querySelector(YTM_AUTOPLAY_SEL)) return true;
      if (document.querySelector(YT_AUTOPLAY_SEL)) return true;
    } catch { /* ignore */ }
    return false;
  }

  /** Clicks every "on" autoplay toggle so it flips off. Returns true if any
   *  toggle was actually clicked. */
  function disableYtAutoplayToggles() {
    let clicked = false;
    try {
      for (const el of document.querySelectorAll(YTM_AUTOPLAY_SEL)) {
        try { el.click(); clicked = true; } catch { /* ignore */ }
      }
      const yt = document.querySelector(YT_AUTOPLAY_SEL);
      if (yt) {
        try { yt.click(); clicked = true; } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
    return clicked;
  }


  /* ---------- floating emoji reactions ---------- */

  var reactBar = null;
  var reactStyleInjected = false;

  function injectReactStyles() {
    if (reactStyleInjected) return;
    reactStyleInjected = true;
    const style = document.createElement('style');
    style.textContent = [
      '.ss-react-bar{position:fixed;right:18px;bottom:110px;display:flex;flex-direction:column;',
      'align-items:center;gap:2px;pointer-events:none;z-index:99999;}',
      '.ss-react-emoji{font-size:34px;line-height:1;animation:ss-react-float 2.6s ease-out forwards;',
      'text-shadow:0 2px 8px rgba(0,0,0,.6);}',
      '@keyframes ss-react-float{0%{opacity:0;transform:translateY(12px) scale(.6);}',
      '15%{opacity:1;transform:translateY(0) scale(1.15);}30%{transform:translateY(-8px) scale(1);}',
      '100%{opacity:0;transform:translateY(-140px) scale(.9);}}',
    ].join('');
    (document.head || document.documentElement).appendChild(style);
  }

  function floatReaction(emoji) {
    if (!emoji || typeof emoji !== 'string') return;
    if (!reactBar) {
      reactBar = document.createElement('div');
      reactBar.className = 'ss-react-bar';
      document.body.appendChild(reactBar);
    }
    injectReactStyles();
    // Cap concurrent emojis so spam never floods the page.
    while (reactBar.childElementCount >= 12) {
      reactBar.removeChild(reactBar.firstChild);
    }
    const span = document.createElement('span');
    span.className = 'ss-react-emoji';
    span.textContent = emoji.slice(0, 8); // textContent only — never innerHTML
    span.addEventListener('animationend', () => {
      if (span.parentNode) span.parentNode.removeChild(span);
    });
    reactBar.appendChild(span);
  }

