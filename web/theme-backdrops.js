/* StreamSync v2.4.4 — pure-CSS textured room backdrops + Theme Studio FX link codec.
 * Owns the 13-preset allowlist mirror, the multi-layered gradient map (rendered
 * locally via the --host-backdrop CSS var / .host-backdrop class hooks that
 * app-theme-custom.js consumes), and the optional &tfx=scale,border,beatsync
 * theme-link segment. Classic script; loaded after app-theme-custom.js so
 * app.themeFx / saveTfState / buildThemeLink are defined. No external assets:
 * every design is gradients, scanlines and spotlights only. */
"use strict";

/** Ordered backdrop allowlist — mirrors shared/room-fields.ts BACKDROP_PRESETS. */
const SS_BACKDROP_PRESETS = [
  "none", "obsidian-studio", "synthwave-grid", "matrix-pulse", "midnight-glass",
  "crimson-ember", "cyber-aurora", "tokyo-rain", "solarized-amber", "deep-ocean",
  "velvet-noir", "retro-crt", "frost-minimal",
];

/** Card border styles offered by the #tfx-border select (v2.4.4). */
const SS_TFX_BORDERS = ["neon", "crisp", "minimal", "pixel"];

/** Multi-layered CSS background stacks, one per preset except "none".
 *  Repeating layers use percentage stops so --tfx-pattern-scale (background-size)
 *  visibly scales the pattern; full-area glows stay element-sized at any scale. */
const SS_BACKDROP_GRADIENTS = {
  "obsidian-studio":
    "radial-gradient(circle at 18% 20%, rgba(168,85,247,0.28), transparent 46%)," +
    " linear-gradient(160deg, #0b0d12 0%, #171226 55%, #0b0d12 100%)",
  "synthwave-grid":
    "repeating-linear-gradient(0deg, rgba(255,110,196,0.22) 0 0.4%, transparent 0.4% 7%)," +
    " repeating-linear-gradient(90deg, rgba(88,196,220,0.22) 0 0.4%, transparent 0.4% 7%)," +
    " linear-gradient(180deg, #1a0b2e 0%, #2e0b3f 100%)",
  "matrix-pulse":
    "repeating-linear-gradient(0deg, rgba(57,255,20,0.14) 0 0.5%, transparent 0.5% 2.2%)," +
    " repeating-linear-gradient(90deg, rgba(57,255,20,0.08) 0 1%, transparent 1% 6%)," +
    " linear-gradient(180deg, #04120a 0%, #0a2413 100%)",
  "midnight-glass":
    "linear-gradient(135deg, rgba(140,200,255,0.20), transparent 42%)," +
    " linear-gradient(215deg, rgba(88,196,220,0.14) 0%, transparent 28%, rgba(88,196,220,0.10) 72%, transparent 100%)," +
    " linear-gradient(200deg, #0e1c28 0%, #0b0d12 100%)",
  "crimson-ember":
    "radial-gradient(circle at 25% 82%, rgba(255,90,40,0.30), transparent 45%)," +
    " radial-gradient(circle at 76% 64%, rgba(255,150,50,0.22), transparent 40%)," +
    " radial-gradient(circle at 55% 98%, rgba(220,40,60,0.26), transparent 50%)," +
    " linear-gradient(180deg, #160607 0%, #2a0d0a 100%)",
  "cyber-aurora":
    "linear-gradient(100deg, transparent 18%, rgba(45,212,191,0.20) 34%, transparent 50%)," +
    " linear-gradient(80deg, transparent 44%, rgba(167,139,250,0.22) 60%, transparent 78%)," +
    " repeating-linear-gradient(105deg, rgba(45,212,191,0.06) 0 1.5%, transparent 1.5% 8%)," +
    " linear-gradient(180deg, #0a1220 0%, #131033 100%)",
  "tokyo-rain":
    "repeating-linear-gradient(105deg, rgba(148,190,255,0.16) 0 0.3%, transparent 0.3% 3.2%)," +
    " repeating-linear-gradient(100deg, rgba(148,190,255,0.10) 0 0.22%, transparent 0.22% 5%)," +
    " linear-gradient(180deg, #0a1024 0%, #101a33 100%)",
  "solarized-amber":
    "radial-gradient(circle at 80% 14%, rgba(255,180,60,0.26), transparent 46%)," +
    " repeating-linear-gradient(0deg, rgba(255,190,80,0.07) 0 0.5%, transparent 0.5% 4%)," +
    " linear-gradient(160deg, #1c1206 0%, #2b1a08 100%)",
  "deep-ocean":
    "linear-gradient(178deg, rgba(120,190,255,0.14) 0%, transparent 16%)," +
    " linear-gradient(172deg, transparent 30%, rgba(90,160,230,0.10) 38%, transparent 46%)," +
    " linear-gradient(185deg, transparent 56%, rgba(70,140,220,0.08) 64%, transparent 72%)," +
    " linear-gradient(180deg, #0a1e33 0%, #06101f 60%, #03080f 100%)",
  "velvet-noir":
    "radial-gradient(ellipse 60% 45% at 50% 12%, rgba(255,255,255,0.10), transparent 70%)," +
    " radial-gradient(ellipse 85% 60% at 50% 112%, rgba(0,0,0,0.55), transparent 72%)," +
    " linear-gradient(180deg, #0a0a0c 0%, #050506 100%)",
  "retro-crt":
    "radial-gradient(ellipse 92% 82% at 50% 50%, transparent 55%, rgba(0,0,0,0.45) 100%)," +
    " repeating-linear-gradient(0deg, rgba(0,0,0,0.28) 0 0.45%, transparent 0.45% 1.6%)," +
    " linear-gradient(180deg, #0c120c 0%, #070a07 100%)",
  "frost-minimal":
    "radial-gradient(circle at 72% 18%, rgba(255,255,255,0.85), transparent 55%)," +
    " linear-gradient(180deg, #eaf2f7 0%, #d7e4ee 100%)",
};

/** Gradient CSS for an allowlisted preset name; null for "none"/unknown. */
function ssGradientFor(name) {
  if (typeof name !== "string") return null;
  const key = name.trim();
  if (key === "" || key === "none") return null;
  return Object.prototype.hasOwnProperty.call(SS_BACKDROP_GRADIENTS, key)
    ? SS_BACKDROP_GRADIENTS[key] : null;
}

/** Paint/clear the backdrop through the existing --host-backdrop hooks.
 *  Returns true when a patterned (non-"none") backdrop is now active. */
function ssApplyBackdrop(preset) {
  const grad = ssGradientFor(preset);
  const rootStyle = document.documentElement.style;
  if (grad) rootStyle.setProperty("--host-backdrop", grad);
  else rootStyle.removeProperty("--host-backdrop");
  const view = document.getElementById("room-view");
  if (view && view.classList) view.classList.toggle("host-backdrop", Boolean(grad));
  document.documentElement.classList.toggle("ss-backdrop-patterned", Boolean(grad));
  return Boolean(grad);
}

/* --------------------------------------------- &tfx= theme-link segment */

/** Encode FX state as "scale,border,beatsync" (0|1); always three parts. */
function ssBuildTfxParam(fx) {
  const f = fx || {};
  const scale = Math.min(200, Math.max(50, Math.round(Number(f.scale)) || 100));
  const border = SS_TFX_BORDERS.includes(f.border) ? f.border : "crisp";
  return scale + "," + border + "," + (f.beatsync === true ? 1 : 0);
}

/** Parse a &tfx= value strictly: three parts, valid scale/border/beat flag. */
function ssParseTfxParam(str) {
  if (typeof str !== "string") return null;
  const parts = str.split(",");
  if (parts.length !== 3) return null;
  const scale = Number(parts[0]);
  if (!Number.isFinite(scale) || scale < 50 || scale > 200) return null;
  if (!SS_TFX_BORDERS.includes(parts[1])) return null;
  if (parts[2] !== "0" && parts[2] !== "1") return null;
  return { scale: Math.round(scale), border: parts[1], beatsync: parts[2] === "1" };
}

/** Current share link plus the optional &tfx= segment; null if no theme base. */
function ssShareLinkWithFx() {
  try {
    if (typeof buildThemeLink !== "function" || typeof app === "undefined") return null;
    const base = buildThemeLink(app.theme);
    return base + (base.includes("?") ? "&" : "?") + "tfx=" + ssBuildTfxParam(
      typeof app !== "undefined" && app.themeFx ? app.themeFx : null);
  } catch { return null; }
}

/** Apply a ?tfx= link segment over the persisted FX state (link wins, like
 *  ?theme= does). Old links without &tfx= are untouched. */
function ssApplyTfxFromUrl() {
  let fx = null;
  try { fx = ssParseTfxParam(new URLSearchParams(location.search).get("tfx")); } catch { return; }
  if (!fx || typeof app === "undefined" || !app.themeFx) return;
  Object.assign(app.themeFx, fx);
  if (typeof saveTfState === "function") saveTfState();
  if (typeof window.ssRefreshTfx === "function") window.ssRefreshTfx();
}

globalThis.StreamSyncBackdrops = {
  PRESETS: SS_BACKDROP_PRESETS,
  GRADIENTS: SS_BACKDROP_GRADIENTS,
  TFX_BORDERS: SS_TFX_BORDERS,
  gradientFor: ssGradientFor,
  applyBackdrop: ssApplyBackdrop,
  buildTfxParam: ssBuildTfxParam,
  parseTfxParam: ssParseTfxParam,
  shareLinkWithFx: ssShareLinkWithFx,
};

ssApplyTfxFromUrl(); // ?tfx= overrides persisted FX before first paint settles
