/* StreamSync v2.3.9 — Theme Studio Customization Suite (listener side).
 * Sits on top of app-theme.js: live Brightness / Blur / Glass Opacity sliders
 * (persisted in localStorage), four studio presets, and the "Follow Host Room
 * Theme" toggle that renders the host's allowlisted backdrop_preset gradient.
 * Toggling follow OFF immediately restores the personal Theme Studio colors,
 * the IndexedDB wallpaper and the slider values. Plain classic script; loaded
 * after app-theme.js so saveThemeState/applyThemeVars/idbGet are defined. */
"use strict";

const TFX_STORE_KEY = "ss_theme_fx_v1";
const TFX_DEFAULTS = { brightness: 100, blur: 0, opacity: 85, followHost: true,
  scale: 100, border: "crisp", beatsync: false };
const TFX_RANGES = { brightness: [20, 120], blur: [0, 20], opacity: [35, 95], scale: [50, 200] };
const TFX_BORDERS = ["neon", "crisp", "minimal", "pixel"];

/** Legacy fallback for the four v2.3.9 gradients in case theme-backdrops.js
 *  (v2.4.4, the full 13-preset map) is not loaded; it takes precedence when present. */
const HOST_BACKDROP_GRADIENTS = {
  "obsidian-studio":
    "radial-gradient(circle at 18% 20%, rgba(168,85,247,0.28), transparent 46%)," +
    " linear-gradient(160deg, #0b0d12 0%, #171226 55%, #0b0d12 100%)",
  "synthwave-grid":
    "linear-gradient(rgba(255,110,196,0.22) 1px, transparent 1px)," +
    " linear-gradient(90deg, rgba(88,196,220,0.22) 1px, transparent 1px)," +
    " linear-gradient(180deg, #1a0b2e 0%, #2e0b3f 100%)",
  "matrix-pulse":
    "repeating-linear-gradient(0deg, rgba(57,255,20,0.12) 0 2px, transparent 2px 6px)," +
    " linear-gradient(180deg, #04120a 0%, #0a2413 100%)",
  "midnight-glass":
    "linear-gradient(135deg, rgba(88,196,220,0.18), transparent 42%)," +
    " linear-gradient(200deg, #0e1c28 0%, #0b0d12 100%)",
};

/** One-tap studio looks: accent + card tint + blur + glass opacity together. */
const STUDIO_PRESETS = [
  { name: "Obsidian Neon", i18n: "presetObsidianNeon", accent: "#a855f7", bg: "#0b0d12", card: "#171226", blur: 6, opacity: 72 },
  { name: "Synthwave Sunset", i18n: "presetSynthwaveSunset", accent: "#ff6ec4", bg: "#1a0b2e", card: "#2e0b3f", blur: 10, opacity: 65 },
  { name: "Matrix Terminal", i18n: "presetMatrixTerminal", accent: "#39ff14", bg: "#04120a", card: "#0a2413", blur: 2, opacity: 80 },
  { name: "Clean Frosted", i18n: "presetCleanFrosted", accent: "#58c4dc", bg: "#0e1c28", card: "#16283a", blur: 14, opacity: 55 },
];

/** v2.4 i18n: translated preset label with English fallback (t may be absent). */
function studioPresetLabel(preset) {
  if (preset.i18n && typeof t === "function") return t(preset.i18n);
  return preset.name;
}

function tfxClamp(value, lo, hi) {
  const n = Number(value);
  if (!Number.isFinite(n)) return lo;
  return Math.min(hi, Math.max(lo, Math.round(n)));
}

function defaultTfState() {
  return { ...TFX_DEFAULTS };
}

function loadTfState() {
  const base = defaultTfState();
  try {
    const raw = JSON.parse(localStorage.getItem(TFX_STORE_KEY) || "null");
    if (raw && typeof raw === "object") {
      for (const key of ["brightness", "blur", "opacity", "scale"]) {
        const [lo, hi] = TFX_RANGES[key];
        if (Number.isFinite(raw[key])) base[key] = tfxClamp(raw[key], lo, hi);
      }
      if (typeof raw.followHost === "boolean") base.followHost = raw.followHost;
      if (typeof raw.beatsync === "boolean") base.beatsync = raw.beatsync;
      if (TFX_BORDERS.includes(raw.border)) base.border = raw.border;
    }
  } catch { /* corrupted state -> defaults */ }
  return base;
}

function saveTfState() {
  try { localStorage.setItem(TFX_STORE_KEY, JSON.stringify(app.themeFx)); } catch { /* ignore */ }
}

/** Push the slider values onto :root as CSS custom properties. */
function applyTfVars() {
  const fx = app.themeFx;
  const st = document.documentElement.style;
  st.setProperty("--bg-brightness", String(fx.brightness / 100)); // 1 = full brightness
  st.setProperty("--bg-blur", fx.blur + "px");
  st.setProperty("--card-glass-opacity", String(fx.opacity));
  // v2.4.4: one "Pattern Scale & Glow" slider drives both pattern tiling and glow strength.
  st.setProperty("--tfx-pattern-scale", String(fx.scale));
  st.setProperty("--tfx-glow", String(fx.scale));
}

/** v2.4.4: card border style class (ss-border-neon/crisp/minimal/pixel). */
function applyBorderClass() {
  const el = document.documentElement;
  for (const b of TFX_BORDERS) el.classList.remove("ss-border-" + b);
  el.classList.add("ss-border-" + (TFX_BORDERS.includes(app.themeFx.border) ? app.themeFx.border : "crisp"));
}

/** v2.4.4: beat-sync glow toggle class; CSS guards prefers-reduced-motion. */
function applyBeatSyncClass() {
  document.documentElement.classList.toggle("ss-beat-sync", app.themeFx.beatsync === true);
}

/** Re-apply everything FX-related after external state changes (e.g. a ?tfx= link). */
function ssRefreshTfx() {
  applyTfVars(); applyBorderClass(); applyBeatSyncClass(); tfxSyncControls();
}

/** Gradient CSS for an allowlisted preset name; null for "none"/unknown.
 *  v2.4.4: theme-backdrops.js owns the full 13-preset map when loaded. */
function hostBackdropGradient(preset) {
  if (typeof preset !== "string") return null;
  const name = preset.trim();
  if (name === "" || name === "none") return null;
  const sb = globalThis.StreamSyncBackdrops;
  if (sb && typeof sb.gradientFor === "function") return sb.gradientFor(name);
  return HOST_BACKDROP_GRADIENTS[name] || null;
}

/** Paint or clear the host backdrop layer on the room view. */
function applyHostBackdrop(preset) {
  const grad = app.themeFx.followHost ? hostBackdropGradient(preset) : null;
  const root = document.documentElement.style;
  if (grad) root.setProperty("--host-backdrop", grad);
  else root.removeProperty("--host-backdrop");
  const view = document.getElementById("room-view");
  if (view && view.classList) {
    if (grad) view.classList.add("host-backdrop");
    else view.classList.remove("host-backdrop");
  }
  // Patterned backdrops auto-tune card glass to 72% via the style.css override.
  document.documentElement.classList.toggle("ss-backdrop-patterned", Boolean(grad));
}

/** Global hook (app-packet.js): keep the last preset and re-render it. */
function applyHostRoomTheme(p) {
  app.lastBackdropPreset = p && typeof p.backdrop_preset === "string" ? p.backdrop_preset : null;
  applyHostBackdrop(app.lastBackdropPreset);
}

/** Follow OFF (or no host preset): personal colors + wallpaper + slider FX. */
function restorePersonalTheme() {
  applyHostBackdrop(null);
  if (typeof applyThemeVars === "function") applyThemeVars();
  applyTfVars();
  if (app.theme && app.theme.img && typeof idbGet === "function") {
    idbGet("bg").then((d) => { if (d) applyThemeImage(d); }).catch(() => {});
  }
}

/** Apply one studio preset: colors claim ownership, sliders + FX follow. */
function applyStudioPreset(preset) {
  Object.assign(app.theme, { accent: preset.accent, bg: preset.bg, card: preset.card, own: true });
  if (typeof saveThemeState === "function") saveThemeState();
  if (typeof applyThemeVars === "function") applyThemeVars();
  app.themeFx.blur = tfxClamp(preset.blur, ...TFX_RANGES.blur);
  app.themeFx.opacity = tfxClamp(preset.opacity, ...TFX_RANGES.opacity);
  saveTfState();
  applyTfVars();
  tfxSyncControls();
  const picker = document.getElementById("theme-picker");
  if (picker) picker.value = preset.accent;
}

function tfxEl(id) { return document.getElementById(id); }

function tfxRenderLabels() {
  const fx = app.themeFx;
  const pairs = [["theme-fx-brightness-val", fx.brightness + "%"],
    ["theme-fx-blur-val", fx.blur + "px"], ["theme-fx-opacity-val", fx.opacity + "%"]];
  for (const [id, text] of pairs) {
    const node = tfxEl(id);
    if (node) node.textContent = text;
  }
}

function tfxSyncControls() {
  const fx = app.themeFx;
  const bright = tfxEl("theme-fx-brightness");
  if (bright) bright.value = String(fx.brightness);
  const blur = tfxEl("theme-fx-blur");
  if (blur) blur.value = String(fx.blur);
  const opacity = tfxEl("theme-fx-opacity");
  if (opacity) opacity.value = String(fx.opacity);
  const follow = tfxEl("theme-follow-host");
  if (follow) follow.checked = fx.followHost;
  const scale = tfxEl("tfx-scale");
  if (scale) scale.value = String(fx.scale);
  const border = tfxEl("tfx-border");
  if (border) border.value = TFX_BORDERS.includes(fx.border) ? fx.border : "crisp";
  const beats = tfxEl("tfx-beatsync");
  if (beats) beats.checked = fx.beatsync === true;
  tfxRenderLabels();
}

function renderStudioPresets() {
  const wrap = tfxEl("theme-studio-presets");
  if (!wrap) return;
  wrap.textContent = "";
  for (const preset of STUDIO_PRESETS) {
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "theme-preset theme-studio-preset";
    btn.dataset.preset = preset.name;
    const dot = document.createElement("span");
    dot.className = "swatch"; dot.style.background = preset.accent;
    btn.appendChild(dot);
    btn.appendChild(document.createTextNode(studioPresetLabel(preset)));
    btn.addEventListener("click", () => applyStudioPreset(preset));
    wrap.appendChild(btn);
  }
}

function initThemeFx() {
  const sliders = [
    ["theme-fx-brightness", "brightness"],
    ["theme-fx-blur", "blur"],
    ["theme-fx-opacity", "opacity"],
    ["tfx-scale", "scale"],
  ];
  let any = false;
  for (const [id, key] of sliders) {
    const input = tfxEl(id);
    if (!input) continue;
    any = true;
    input.addEventListener("input", () => {
      const [lo, hi] = TFX_RANGES[key];
      app.themeFx[key] = tfxClamp(input.value, lo, hi);
      saveTfState(); applyTfVars(); tfxRenderLabels();
    });
  }
  const follow = tfxEl("theme-follow-host");
  if (follow) {
    any = true;
    follow.checked = app.themeFx.followHost;
    follow.addEventListener("change", () => {
      app.themeFx.followHost = follow.checked === true;
      saveTfState();
      if (follow.checked) {
        // Re-render from the most recent packet (or clear when none arrived).
        applyHostRoomTheme(app.lastPacket || null);
      } else {
        restorePersonalTheme();
      }
    });
  }
  const border = tfxEl("tfx-border");
  if (border) {
    any = true;
    border.addEventListener("change", () => {
      app.themeFx.border = TFX_BORDERS.includes(border.value) ? border.value : "crisp";
      saveTfState(); applyBorderClass();
    });
  }
  const beats = tfxEl("tfx-beatsync");
  if (beats) {
    any = true;
    beats.addEventListener("change", () => {
      app.themeFx.beatsync = beats.checked === true;
      saveTfState(); applyBeatSyncClass();
    });
  }
  renderStudioPresets();
  tfxSyncControls();
  return any;
}

/** v2.4.4: pause the beat-sync pulse while playback is paused (best effort —
 *  polls the YouTube-style player state when one exists, never throws). */
function initBeatPoller() {
  setInterval(() => {
    let playing = true;
    try {
      const p = typeof app !== "undefined" ? app.player : null;
      playing = !p || typeof p.getPlayerState !== "function" || p.getPlayerState() === 1;
    } catch { /* keep pulsing */ }
    document.documentElement.classList.toggle("ss-beat-paused", !playing);
  }, 900);
}

app.themeFx = loadTfState();
applyTfVars(); // slider FX apply even when the card markup is absent
applyBorderClass();
applyBeatSyncClass();
window.ssRefreshTfx = ssRefreshTfx; // hook for theme-backdrops.js ?tfx= links
initThemeFx();
initBeatPoller();
