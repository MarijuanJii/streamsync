/* StreamSync v2.3.0 — P7 Theme Studio: local-only listener theming on top of
 * the host accent_color field. Strict #RRGGBB parsing, WCAG contrast guard,
 * platform auto-accent, CSS/SVG presets, IndexedDB background (<=300 KB),
 * strict ?theme= hex sharing + "Use My Own Theme" override beating host accent. */
"use strict";

const THEME_HEX_RE = /^#[0-9a-fA-F]{6}$/;
const THEME_STORE_KEY = "ss_theme_v2";
const THEME_DEFAULT_ACCENT = "#8b5cf6";
const THEME_FALLBACK_BG = "#0b0d12";
const THEME_IMAGE_MAX_BYTES = 300 * 1024;
const PLATFORM_ACCENTS = { youtube: "#ff1e38", twitch: "#8b5cf6", kick: "#39ff14" };
const THEME_SVG_PRESET = "data:image/svg+xml;utf8," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26"><circle cx="3" cy="3" r="1.4" fill="#8b5cf6" opacity="0.4"/></svg>');
const THEME_PRESETS = [
  { name: "Electric Purple", accent: "#8b5cf6", bg: "#0b0d12", card: "#141824" },
  { name: "Midnight Ocean", accent: "#58c4dc", bg: "#081018", card: "#0e1c28" },
  { name: "Sunset Ember", accent: "#ffb454", bg: "#160d0b", card: "#241713" },
  { name: "Neon Lime", accent: "#39ff14", bg: "#0a0f0a", card: "#122012" },
  { name: "Dot Grid (SVG)", accent: "#8b5cf6", bg: "#0b0d12", card: "#141824", svg: THEME_SVG_PRESET },
];

/** Strict #RRGGBB parse -> lowercase hex, or null for anything else. */
function parseThemeHex(v) {
  return typeof v === "string" && THEME_HEX_RE.test(v.trim()) ? v.trim().toLowerCase() : null;
}

/** WCAG 2.x relative luminance of a #rrggbb color (0..1). */
function wcagLuminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/** WCAG contrast ratio between two #rrggbb colors (1..21). */
function wcagContrast(a, b) {
  const la = wcagLuminance(a), lb = wcagLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Luminance guard: "block" when nearly invisible (<1.5:1), "warn" under 3:1. */
function themeContrastGuard(accent, bg) {
  const r = wcagContrast(accent, bg);
  if (r < 1.5) return "block";
  return r < 3 ? "warn" : "ok";
}

/** Parse a shared "?theme=accent,bg,card" param. Strict: exactly three parts,
 * each "-" or valid #RRGGBB; anything else is rejected outright. */
function parseThemeParam(str) {
  if (typeof str !== "string") return null;
  const parts = str.split(",");
  if (parts.length !== 3) return null;
  const out = [];
  for (const p of parts) {
    if (p === "-") { out.push(null); continue; }
    const h = parseThemeHex(p);
    if (!h) return null;
    out.push(h);
  }
  return { accent: out[0], bg: out[1], card: out[2] };
}

/** Build a hex-only share link for the current theme (no room data). */
function buildThemeLink(t) {
  const part = (v) => parseThemeHex(v) || "-";
  const loc = typeof location !== "undefined" ? location : { origin: "", pathname: "/" };
  return loc.origin + loc.pathname + "?theme=" +
    [part(t && t.accent), part(t && t.bg), part(t && t.card)].join(",");
}

/** True once the listener has claimed a personal theme (override wins). */
function themeOwnActive() { return Boolean(app.theme && app.theme.own); }

function defaultThemeState() {
  return { own: false, accent: null, bg: null, card: null,
    surfaces: { accent: true, bg: false, card: false }, img: false };
}

function loadThemeState() {
  const base = defaultThemeState();
  try {
    const raw = JSON.parse(localStorage.getItem(THEME_STORE_KEY) || "null");
    if (raw && typeof raw === "object") {
      base.own = raw.own === true; base.img = raw.img === true;
      base.accent = parseThemeHex(raw.accent); base.bg = parseThemeHex(raw.bg); base.card = parseThemeHex(raw.card);
      const sf = raw.surfaces && typeof raw.surfaces === "object" ? raw.surfaces : {};
      for (const k of ["accent", "bg", "card"]) if (typeof sf[k] === "boolean") base.surfaces[k] = sf[k];
    }
  } catch { /* corrupted state -> defaults */ }
  return base;
}

function saveThemeState() {
  try { localStorage.setItem(THEME_STORE_KEY, JSON.stringify(app.theme)); } catch { /* ignore */ }
}

/** Set (or clear) a CSS custom property on :root. */
function setRootVar(prop, val) {
  const st = document.documentElement.style;
  if (val) st.setProperty(prop, val); else st.removeProperty(prop);
}

/** Push the listener's enabled surfaces onto :root as CSS custom properties. */
function applyThemeVars() {
  const t = app.theme;
  const s = t.surfaces || {};
  const accent = s.accent === false ? null : parseThemeHex(t.accent);
  setRootVar("--accent", accent);
  setRootVar("--accent-strong", accent);
  setRootVar("--bg", s.bg === false ? null : parseThemeHex(t.bg));
  const card = s.card === false ? null : parseThemeHex(t.card);
  setRootVar("--surface", card);
  setRootVar("--surface-2", card);
}

/** Preview a shared theme without claiming ownership (host accent still wins). */
function applySharedTheme(sh) {
  if (sh.accent) { setRootVar("--accent", sh.accent); setRootVar("--accent-strong", sh.accent); }
  if (sh.bg) setRootVar("--bg", sh.bg);
  if (sh.card) { setRootVar("--surface", sh.card); setRootVar("--surface-2", sh.card); }
}

/* ---- IndexedDB background image (local-only, never uploaded) ---- */

function openThemeDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("streamsync-theme", 1);
    req.onupgradeneeded = () => { req.result.createObjectStore("images"); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Generic IDB op: `op` receives the store, returns a request (read) or null. */
async function themeIdb(mode, op) {
  const db = await openThemeDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("images", mode);
    const req = op(tx.objectStore("images"));
    if (req) { req.onsuccess = () => resolve(req.result || null); req.onerror = () => reject(req.error); }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

const idbGet = (key) => themeIdb("readonly", (s) => s.get(key));
const idbPut = (key, val) => themeIdb("readwrite", (s) => { s.put(val, key); return null; });
const idbDel = (key) => themeIdb("readwrite", (s) => { s.delete(key); return null; });

function loadImageEl(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("decode failed"));
    img.src = src;
  });
}

/** Downscale a data-URL image (canvas JPEG re-encode) until <=300 KB. */
async function downscaleImage(dataUrl) {
  if (typeof Image === "undefined" || !dataUrl.startsWith("data:image/")) return dataUrl;
  let img;
  try { img = await loadImageEl(dataUrl); } catch { return dataUrl; }
  let w = img.naturalWidth || img.width || 1, h = img.naturalHeight || img.height || 1;
  let best = dataUrl;
  for (let attempt = 0; attempt < 8; attempt++) {
    const scale = Math.min(1, 1280 / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const q of [0.85, 0.7, 0.55, 0.4]) {
      const out = canvas.toDataURL("image/jpeg", q);
      if (out.length < best.length) best = out;
      if (out.length <= THEME_IMAGE_MAX_BYTES) return out;
    }
    w = Math.round(w * 0.7); h = Math.round(h * 0.7);
    if (w < 320 || h < 180) break;
  }
  return best;
}

/** Paint (or clear) the page background from a local data-URL image. */
function applyThemeImage(dataUrl) {
  const on = typeof dataUrl === "string" && dataUrl.length > 0;
  document.body.style.backgroundImage = on
    ? 'linear-gradient(rgba(11,13,18,0.9), rgba(11,13,18,0.94)), url("' + dataUrl + '")' : "";
  document.body.style.backgroundSize = on ? "cover" : ""; document.body.style.backgroundAttachment = on ? "fixed" : "";
}

/* ---- UI wiring ---- */

function themeEl(id) { return document.getElementById(id); }

function setThemeHint(msg, kind) {
  const hint = themeEl("theme-contrast-hint");
  if (!hint) return;
  hint.textContent = msg || ""; hint.hidden = !msg;
  hint.className = "hint" + (kind === "warn" ? " theme-warn" : kind === "err" ? " theme-err" : "");
}

/** Apply one hex to every enabled surface, with the WCAG guard. */
function applyHexToSurfaces(rawHex) {
  const h = parseThemeHex(rawHex);
  if (!h) { setThemeHint("Enter a valid hex color like #8b5cf6.", "err"); return false; }
  const t = app.theme;
  const s = t.surfaces || {};
  const next = { accent: t.accent, bg: t.bg, card: t.card };
  if (s.accent !== false) next.accent = h;
  if (s.bg !== false) next.bg = h;
  if (s.card !== false) next.card = h;
  const gAccent = parseThemeHex(next.accent) || THEME_DEFAULT_ACCENT;
  const gBg = parseThemeHex(next.bg) || THEME_FALLBACK_BG;
  const verdict = themeContrastGuard(gAccent, gBg);
  if (verdict === "block") {
    setThemeHint("Blocked: that color is nearly invisible against the background (<1.5:1 contrast).", "err");
    return false;
  }
  Object.assign(t, next, { own: true });
  saveThemeState();
  applyThemeVars();
  const picker = themeEl("theme-picker"), hexInput = themeEl("theme-hex");
  if (picker) picker.value = h; if (hexInput) hexInput.value = h;
  setThemeHint(verdict === "warn"
    ? "Applied, but contrast with the background is low (" + wcagContrast(gAccent, gBg).toFixed(1) + ":1 — under WCAG 3:1)."
    : "", verdict === "warn" ? "warn" : "");
  return true;
}

function renderThemePresets() {
  const wrap = themeEl("theme-presets");
  if (!wrap) return;
  wrap.textContent = "";
  for (const preset of THEME_PRESETS) {
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "theme-preset";
    const dot = document.createElement("span");
    dot.className = "swatch"; dot.style.background = preset.accent;
    btn.appendChild(dot);
    btn.appendChild(document.createTextNode(preset.name));
    btn.addEventListener("click", () => {
      Object.assign(app.theme, { accent: preset.accent, bg: preset.bg, card: preset.card, own: true });
      saveThemeState(); applyThemeVars(); applyThemeImage(preset.svg || null);
      const picker = themeEl("theme-picker");
      if (picker) picker.value = preset.accent;
      setThemeHint("");
    });
    wrap.appendChild(btn);
  }
}

function initThemeStudio() {
  const picker = themeEl("theme-picker"), hexInput = themeEl("theme-hex");
  if (!picker || !hexInput) return; // markup absent — nothing to wire

  // Restore a claimed personal theme, or preview a strict ?theme= share link.
  let shared = null;
  try { shared = parseThemeParam(new URLSearchParams(location.search).get("theme")); } catch { /* ignore */ }
  if (themeOwnActive()) {
    applyThemeVars();
    if (app.theme.img) idbGet("bg").then((d) => { if (d) applyThemeImage(d); }).catch(() => {});
  } else if (shared) {
    applySharedTheme(shared);
    const useMine = themeEl("theme-use-mine");
    if (useMine) useMine.hidden = false;
    setThemeHint("Viewing a shared theme — customize below or keep yours with “Use My Own Theme”.");
  }

  picker.addEventListener("input", () => { hexInput.value = picker.value; });
  const applyBtn = themeEl("theme-apply");
  if (applyBtn) applyBtn.addEventListener("click", () => applyHexToSurfaces(hexInput.value));
  hexInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); applyHexToSurfaces(hexInput.value); }
  });

  for (const key of ["accent", "bg", "card"]) {
    const tgl = themeEl("theme-tgl-" + key);
    if (tgl) {
      tgl.checked = app.theme.surfaces[key] !== false;
      tgl.addEventListener("change", () => { app.theme.surfaces[key] = tgl.checked; saveThemeState(); });
    }
  }

  const platformBtn = themeEl("theme-platform");
  if (platformBtn) platformBtn.addEventListener("click", () => {
    const h = PLATFORM_ACCENTS[app.streamParsed && app.streamParsed.kind];
    if (!h) { setThemeHint("No active stream platform to match yet.", "err"); return; }
    applyHexToSurfaces(h);
  });

  const resetBtn = themeEl("theme-reset");
  if (resetBtn) resetBtn.addEventListener("click", () => {
    app.theme = defaultThemeState(); saveThemeState(); applyThemeVars();
    applyThemeImage(null); idbDel("bg").catch(() => {});
    const clearBtn = themeEl("theme-image-clear");
    if (clearBtn) clearBtn.hidden = true;
    picker.value = THEME_DEFAULT_ACCENT; hexInput.value = "";
    setThemeHint("Theme reset to defaults.");
  });

  renderThemePresets();

  const imageBtn = themeEl("theme-image-btn");
  const imageInput = themeEl("theme-image");
  const clearBtn = themeEl("theme-image-clear");
  if (imageBtn && imageInput) {
    imageBtn.addEventListener("click", () => imageInput.click());
    imageInput.addEventListener("change", () => {
      const file = imageInput.files && imageInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const small = await downscaleImage(String(reader.result));
          await idbPut("bg", small);
          applyThemeImage(small);
          app.theme.img = true; saveThemeState();
          if (clearBtn) clearBtn.hidden = false;
          setThemeHint("Background saved locally on this device only.");
        } catch { setThemeHint("Could not process that image.", "err"); }
      };
      reader.readAsDataURL(file);
      imageInput.value = "";
    });
  }
  if (clearBtn) clearBtn.addEventListener("click", () => {
    applyThemeImage(null); idbDel("bg").catch(() => {});
    app.theme.img = false; saveThemeState(); clearBtn.hidden = true;
  });

  const shareBtn = themeEl("theme-share");
  if (shareBtn) shareBtn.addEventListener("click", async () => {
    const link = buildThemeLink(app.theme);
    try { await navigator.clipboard.writeText(link); setThemeHint("Theme link copied — hex colors only, no room data."); }
    catch { setThemeHint("Copy failed: " + link, "err"); }
  });

  const useMine = themeEl("theme-use-mine");
  if (useMine) useMine.addEventListener("click", () => {
    app.theme.own = true; saveThemeState(); applyThemeVars(); useMine.hidden = true;
    setThemeHint("Using your own theme — the room accent will not override it.");
  });
}

app.theme = loadThemeState();
initThemeStudio();
