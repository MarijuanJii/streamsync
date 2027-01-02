/* StreamSync v2.4.3 — vod-theme.js: VOD theme sync.
 * Reads the listener's saved theme accent (localStorage key "ss_theme_v2",
 * same shape written by app-theme.js) and applies it to the VOD page so a
 * themed lobby carries its accent through to replays. Strict #RRGGBB parse;
 * anything invalid falls back to the default accent. DOM-node based only —
 * HTML sinks unused. Loaded on vod.html after i18n.js. */
"use strict";

const VOD_THEME_STORE_KEY = "ss_theme_v2";
const VOD_THEME_DEFAULT_ACCENT = "#8b5cf6";
const VOD_THEME_HEX_RE = /^#[0-9a-fA-F]{6}$/;

/** Strict #RRGGBB parse -> lowercase hex, or null for anything else. */
function vodParseThemeHex(v) {
  return typeof v === "string" && VOD_THEME_HEX_RE.test(v.trim()) ? v.trim().toLowerCase() : null;
}

/** Read the saved accent from localStorage (never throws). */
function vodLoadAccent() {
  try {
    const raw = localStorage.getItem(VOD_THEME_STORE_KEY);
    if (!raw) return VOD_THEME_DEFAULT_ACCENT;
    const parsed = JSON.parse(raw);
    return vodParseThemeHex(parsed && parsed.accent) || VOD_THEME_DEFAULT_ACCENT;
  } catch {
    return VOD_THEME_DEFAULT_ACCENT;
  }
}

/** Apply the accent to CSS custom properties used across style.css. */
function vodApplyTheme(accent) {
  try {
    document.documentElement.style.setProperty("--accent", accent);
    document.documentElement.style.setProperty("--accent-strong", accent);
  } catch { /* non-browser sandbox */ }
}

(function vodThemeInit() {
  vodApplyTheme(vodLoadAccent());
})();
