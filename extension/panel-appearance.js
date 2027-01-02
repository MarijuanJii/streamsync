/* StreamSync panel — appearance (v2.4.4): "Follow Host Accent Color" toggle +
 * Theme Preset selector, persisted via chrome.storage.local (same pattern as
 * the hints setting) and applied as CSS custom properties on the panel root.
 * Also injects every v2.4.4 style rule (jump pills, Room Chat drawer, chat
 * rows) through style.textContent — panel.css is intentionally untouched.
 * Loaded after panel.js; shares its global scope ($, ext). */
'use strict';

const SS_APPEARANCE_KEY = 'ssPanelAppearance';

/* Theme presets override the :root vars declared by panel.css (this injected
 * sheet loads later, so same-specificity rules win). */
const SS_THEMES = {
  default: {},
  dark: {
    '--bg': '#14101c', '--card': '#1d1729', '--border': '#322a45',
    '--text': '#ece8f6', '--muted': '#9c92b4',
  },
  light: {
    '--bg': '#f5f4f8', '--card': '#ffffff', '--border': '#d9d6e3',
    '--text': '#23202e', '--muted': '#6d6880',
  },
};

let ssAppearance = { followAccent: false, theme: 'default' };

function ssInjectStyles() {
  const style = document.createElement('style');
  style.textContent = [
    /* jump pills (listener mode) */
    'a.ss-jump-pill{display:inline-flex;align-items:center;gap:4px;padding:3px 9px;',
    'border-radius:999px;border:1px solid var(--border);font-size:12px;font-weight:600;',
    'text-decoration:none;color:var(--text);}',
    'a.ss-jump-pill:hover{background:var(--card);}',
    'a.ss-jump-youtube{border-color:#e05561;color:#ff7a83;}',
    'a.ss-jump-twitch{border-color:#9146ff;color:#b79aff;}',
    'a.ss-jump-kick{border-color:#3ecf8e;color:#5ce3ab;}',
    /* Room Chat drawer */
    'button.ss-chat-toggle{width:100%;display:flex;align-items:center;gap:6px;',
    'background:transparent;border:0;color:var(--text);font:inherit;font-weight:600;',
    'cursor:pointer;padding:0;text-align:left;}',
    '.ss-chat-count{color:var(--muted);font-weight:400;font-size:11px;}',
    '.ss-chat-body{margin-top:8px;display:flex;flex-direction:column;gap:6px;}',
    '.ss-chat-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;',
    'gap:6px;max-height:230px;overflow-y:auto;}',
    '.ss-chat-msg{border:1px solid var(--border);border-radius:8px;padding:5px 7px;font-size:12px;}',
    '.ss-chat-head{display:flex;align-items:center;gap:6px;}',
    '.ss-chat-sender{font-weight:600;color:var(--accent);}',
    '.ss-chat-ts{color:var(--muted);font-size:10px;margin-left:auto;flex:none;}',
    '.ss-chat-modbtns{display:flex;gap:4px;margin-top:4px;}',
    'img.ss-chat-emote{height:20px;vertical-align:middle;border-radius:3px;}',
    'a.ss-studio-link{display:inline-block;margin-top:8px;padding:4px 9px;',
    'font-size:12px;border-radius:7px;border:1px solid var(--border);',
    'background:transparent;color:var(--text);text-decoration:none;}',
    'a.ss-studio-link:hover{border-color:var(--accent);}',
  ].join('');
  (document.head || document.documentElement).appendChild(style);
}

function ssSyncControls() {
  const cb = $('ss-follow-accent');
  if (cb) cb.checked = ssAppearance.followAccent;
  const sel = $('ss-theme-select');
  if (sel && Object.hasOwn(SS_THEMES, ssAppearance.theme)) sel.value = ssAppearance.theme;
}

function ssApplyTheme() {
  const root = document.documentElement;
  for (const name of ['--bg', '--card', '--border', '--text', '--muted']) {
    root.style.removeProperty(name);
  }
  for (const [name, value] of Object.entries(SS_THEMES[ssAppearance.theme] || {})) {
    root.style.setProperty(name, value);
  }
}

/** Apply the host accent color when "Follow Host Accent Color" is on.
 *  `hostAccent` comes from lastPacket.accent_color (listener) or the host's
 *  own settings.accentColor; invalid/absent values fall back to the theme. */
function ssApplyAccent(hostAccent) {
  const root = document.documentElement;
  const hex = typeof hostAccent === 'string' && /^#[0-9a-fA-F]{6}$/.test(hostAccent)
    ? hostAccent : '';
  if (ssAppearance.followAccent && hex) {
    root.style.setProperty('--accent', hex);
    root.style.setProperty('--accent-hover', hex);
  } else {
    root.style.removeProperty('--accent');
    root.style.removeProperty('--accent-hover');
  }
}

function ssSaveAppearance() {
  try {
    ext.storage.local.set({ [SS_APPEARANCE_KEY]: { ...ssAppearance } });
  } catch { /* storage unavailable — session-only */ }
  ssApplyTheme();
}

async function ssLoadAppearance() {
  try {
    const stored = await ext.storage.local.get(SS_APPEARANCE_KEY);
    const raw = stored && stored[SS_APPEARANCE_KEY];
    if (raw && typeof raw === 'object') {
      ssAppearance.followAccent = Boolean(raw.followAccent);
      if (typeof raw.theme === 'string' && Object.hasOwn(SS_THEMES, raw.theme)) {
        ssAppearance.theme = raw.theme;
      }
    }
  } catch { /* storage unavailable — defaults */ }
  ssSyncControls();
  ssApplyTheme();
}

function ssBindAppearance() {
  const cb = $('ss-follow-accent');
  if (cb) {
    cb.addEventListener('change', () => {
      ssAppearance.followAccent = cb.checked;
      ssSaveAppearance();
    });
  }
  const sel = $('ss-theme-select');
  if (sel) {
    sel.addEventListener('change', () => {
      ssAppearance.theme = sel.value;
      ssSaveAppearance();
    });
  }
}

ssInjectStyles();
ssBindAppearance();
ssLoadAppearance();