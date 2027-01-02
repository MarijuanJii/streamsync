/* StreamSync — i18n.js (v2.4.0)
 * Tiny web PWA localization runtime. Loads /locales/<lang>.json, exposes the
 * global t(key) used across the app modules, and applies translations to any
 * element carrying data-i18n* attributes:
 *   data-i18n             → textContent
 *   data-i18n-title       → title attribute
 *   data-i18n-placeholder → placeholder attribute
 *   data-i18n-aria        → aria-label attribute
 * Language resolution order: ?lang= > localStorage > navigator.language.
 * Falls back to English, then to the key itself. Classic script, no deps.
 */
"use strict";

const I18N_LANGS = ["en", "zh-CN", "zh-TW", "pt-BR", "es", "ja", "de", "ru", "fr", "ko", "tr", "id"];
const I18N_STORE_KEY = "streamsync-lang";

let i18nDict = {}; // active language dictionary
let i18nEn = {}; // English fallback dictionary

/** Map a BCP-47 tag (e.g. "pt-BR", "zh-Hans-CN") onto a supported locale. */
function i18nMatchLang(tag) {
  if (!tag) return null;
  const lower = String(tag).toLowerCase();
  for (const loc of I18N_LANGS) {
    if (lower === loc.toLowerCase()) return loc;
  }
  const base = lower.split("-")[0];
  for (const loc of I18N_LANGS) {
    if (loc.toLowerCase().split("-")[0] === base) return loc;
  }
  return null;
}

/** Resolve the active language from URL, storage, then the browser. */
function i18nDetectLang() {
  try {
    const q = new URLSearchParams(location.search).get("lang");
    const hit = i18nMatchLang(q);
    if (hit) return hit;
  } catch { /* ignore */ }
  try {
    const stored = i18nMatchLang(localStorage.getItem(I18N_STORE_KEY));
    if (stored) return stored;
  } catch { /* storage may be unavailable */ }
  for (const tag of navigator.languages || [navigator.language]) {
    const hit = i18nMatchLang(tag);
    if (hit) return hit;
  }
  return "en";
}

/** Translate a key: active dict → English dict → the key itself. */
function t(key) {
  const v = i18nDict[key];
  if (typeof v === "string" && v) return v;
  const en = i18nEn[key];
  if (typeof en === "string" && en) return en;
  return key;
}

/** Apply translations to every data-i18n* element in the document. */
function i18nApply(root) {
  const scope = root || document;
  for (const node of scope.querySelectorAll("[data-i18n]")) {
    node.textContent = t(node.getAttribute("data-i18n"));
  }
  for (const node of scope.querySelectorAll("[data-i18n-title]")) {
    node.setAttribute("title", t(node.getAttribute("data-i18n-title")));
  }
  for (const node of scope.querySelectorAll("[data-i18n-placeholder]")) {
    node.setAttribute("placeholder", t(node.getAttribute("data-i18n-placeholder")));
  }
  for (const node of scope.querySelectorAll("[data-i18n-aria]")) {
    node.setAttribute("aria-label", t(node.getAttribute("data-i18n-aria")));
  }
}

/** Load and activate a locale dictionary, then re-translate the page. */
async function i18nSetLang(lang) {
  const loc = i18nMatchLang(lang) || "en";
  try {
    const res = await fetch(`/locales/${loc}.json`);
    if (!res.ok) throw new Error(`locale ${loc}: HTTP ${res.status}`);
    i18nDict = (await res.json()) || {};
  } catch {
    i18nDict = {};
  }
  try {
    document.documentElement.lang = loc;
  } catch { /* non-browser sandbox */ }
  // v2.4.3: persist the choice so the selector sticks across reloads.
  try { localStorage.setItem(I18N_STORE_KEY, loc); } catch { /* storage may be unavailable */ }
  try {
    const sel = document.getElementById("lang-select");
    if (sel) sel.value = loc; // keep the visible selector in sync
  } catch { /* non-browser sandbox */ }
  i18nApply();
}

/* v2.4.3: wire the visible language <select> in the header (if present) to
 * i18nSetLang, and keep its value + option labels in sync with the active
 * locale. Option labels are native language names built here — no innerHTML. */
const I18N_NATIVE_NAMES = {
  en: "English", "zh-CN": "简体中文", "zh-TW": "繁體中文", "pt-BR": "Português (BR)",
  es: "Español", ja: "日本語", de: "Deutsch", ru: "Русский", fr: "Français",
  ko: "한국어", tr: "Türkçe", id: "Bahasa Indonesia",
};

function i18nWireLangSelect() {
  let sel = null;
  try { sel = document.getElementById("lang-select"); } catch { /* non-browser sandbox */ }
  if (!sel || sel.tagName !== "SELECT") return;
  for (const loc of I18N_LANGS) {
    const opt = document.createElement("option");
    opt.value = loc;
    opt.textContent = I18N_NATIVE_NAMES[loc] || loc;
    sel.appendChild(opt);
  }
  sel.addEventListener("change", () => { void i18nSetLang(sel.value); });
}

(async function i18nInit() {
  const lang = i18nDetectLang();
  try {
    const res = await fetch("/locales/en.json");
    if (res.ok) i18nEn = (await res.json()) || {};
  } catch { /* English fallback stays empty */ }
  await i18nSetLang(lang);
  i18nWireLangSelect();
})();
