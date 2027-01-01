/* StreamSync v2.3.0 — P7 Theme Studio regression tests: strict hex parsing,
 * WCAG contrast guard, ?theme= share-link round trip, the "Use My Own Theme"
 * override contract with applyAccentColor, and markup/CSS/sw wiring. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
// Objects returned from the vm sandbox have a different-realm prototype; compare by JSON.
const eqJson = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));

/** Run app-theme.js verbatim against a minimal fake DOM. */
function loadTheme(search = "") {
  const store = {};
  const rootProps = {};
  const sandbox = {
    app: {},
    location: { origin: "https://x.test", pathname: "/index.html", search },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    document: {
      documentElement: { style: {
        setProperty: (p, v) => { rootProps[p] = v; },
        removeProperty: (p) => { delete rootProps[p]; },
      } },
      body: { style: {} },
      getElementById: () => null, // markup absent -> initThemeStudio no-ops
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read("web/app-theme.js"), sandbox);
  return { sandbox, rootProps, store };
}

test("parseThemeHex: strict #RRGGBB only, lowercase-normalized", () => {
  const { sandbox } = loadTheme();
  assert.equal(sandbox.parseThemeHex("#8B5CF6"), "#8b5cf6");
  assert.equal(sandbox.parseThemeHex("#abc12"), null); // wrong length
  assert.equal(sandbox.parseThemeHex("red"), null);
  assert.equal(sandbox.parseThemeHex("#gggggg"), null);
  assert.equal(sandbox.parseThemeHex(""), null);
  assert.equal(sandbox.parseThemeHex(null), null);
  assert.equal(sandbox.parseThemeHex(42), null);
});

test("WCAG helpers: black/white is 21:1; guard blocks near-invisible pairs", () => {
  const { sandbox } = loadTheme();
  const r = sandbox.wcagContrast("#000000", "#ffffff");
  assert.ok(r > 20.9 && r < 21.1, "black/white contrast ~21:1, got " + r);
  assert.equal(sandbox.themeContrastGuard("#000000", "#ffffff"), "ok");
  assert.equal(sandbox.themeContrastGuard("#0b0d12", "#0b0d12"), "block"); // identical -> invisible
  const warnPair = sandbox.themeContrastGuard("#39ff14", "#0a0f0a");
  assert.ok(warnPair === "ok" || warnPair === "warn", "verdict is one of ok/warn/block");
});

test("parseThemeParam: exactly three parts, '-' or strict hex; else rejected", () => {
  const { sandbox } = loadTheme();
  eqJson(sandbox.parseThemeParam("#8b5cf6,-,#141824"),
    { accent: "#8b5cf6", bg: null, card: "#141824" });
  assert.equal(sandbox.parseThemeParam("#8b5cf6,#0b0d12"), null); // only two parts
  assert.equal(sandbox.parseThemeParam("#8b5cf6,#0b0d12,#141824,extra"), null);
  assert.equal(sandbox.parseThemeParam("red,-,-"), null);
  assert.equal(sandbox.parseThemeParam("#8b5cf6;junk,-,-"), null);
  assert.equal(sandbox.parseThemeParam(""), null);
  assert.equal(sandbox.parseThemeParam(null), null);
});

test("buildThemeLink: hex-only payload, no room data", () => {
  const { sandbox } = loadTheme();
  const link = sandbox.buildThemeLink({ accent: "#8B5CF6", bg: null, card: "#141824" });
  assert.equal(link, "https://x.test/index.html?theme=%238b5cf6,-,%23141824".replace(/%23/g, "#"));
  const round = sandbox.parseThemeParam(link.split("?theme=")[1]);
  eqJson(round, { accent: "#8b5cf6", bg: null, card: "#141824" });
});

test("applyHexToSurfaces: claims ownership, persists, honors the contrast guard", () => {
  const { sandbox, store } = loadTheme();
  assert.equal(sandbox.themeOwnActive(), false, "no personal theme claimed on a fresh load");
  // Default surfaces only touch accent; guard compares against the fallback bg.
  assert.equal(sandbox.applyHexToSurfaces("#0b0d12"), false, "accent == fallback bg is blocked (<1.5:1)");
  assert.equal(sandbox.app.theme.accent, null, "blocked color never lands in state");
  assert.equal(sandbox.applyHexToSurfaces("#8b5cf6"), true);
  assert.equal(sandbox.app.theme.own, true, "applying a hex claims the personal theme");
  assert.equal(sandbox.app.theme.accent, "#8b5cf6");
  assert.ok(store.ss_theme_v2.includes('"own":true'), "state persisted to localStorage");
  // Reload with stored state -> own survives, override is active.
  const reloaded = loadTheme();
  reloaded.sandbox.localStorage.setItem("ss_theme_v2", store.ss_theme_v2);
  assert.equal(loadThemeWith(store).sandbox.themeOwnActive(), true);
});

function loadThemeWith(store) {
  // Re-run with the persisted payload pre-seeded.
  const sandbox = {
    app: {},
    location: { origin: "https://x.test", pathname: "/", search: "" },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: () => {} },
    document: {
      documentElement: { style: { setProperty: () => {}, removeProperty: () => {} } },
      body: { style: {} },
      getElementById: () => null,
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read("web/app-theme.js"), sandbox);
  return { sandbox };
}

test("themeOwnActive override contract with applyAccentColor", () => {
  const lyrics = read("web/app-lyrics.js");
  assert.match(lyrics, /if \(typeof themeOwnActive === "function" && themeOwnActive\(\)\) return;/,
    "host accent is skipped while the listener's own theme is active");
  // The guard must precede any variable writes inside applyAccentColor.
  const body = lyrics.slice(lyrics.indexOf("function applyAccentColor"));
  assert.ok(body.indexOf("themeOwnActive()") < body.indexOf("setProperty"), "guard runs first");
});

test("P7 markup: Theme Studio card, controls and script order in index.html", () => {
  const html = read("web/index.html");
  assert.match(html, /<section id="theme-card" class="card theme-card">\s*<h3>🎨 Theme Studio<\/h3>/,
    "v2.3.8: flat section with an h3 heading (no details/summary collapse)");
  for (const id of ["theme-picker", "theme-hex", "theme-apply", "theme-contrast-hint",
    "theme-tgl-accent", "theme-tgl-bg", "theme-tgl-card", "theme-platform", "theme-reset",
    "theme-presets", "theme-image", "theme-image-btn", "theme-image-clear",
    "theme-share", "theme-use-mine"]) {
    assert.ok(html.includes('id="' + id + '"'), "markup includes #" + id);
  }
  assert.match(html, /id="theme-picker" value="#8b5cf6"/, "default electric purple");
  assert.ok(
    html.indexOf('id="theme-card"') < html.indexOf('id="mobile-tabs"'),
    "Theme Studio card sits before the mobile tab bar inside room-view",
  );
  assert.ok(html.includes('<script src="/app-theme.js" defer></script>'));
  assert.ok(
    html.indexOf("/app-lyrics.js") < html.indexOf("/app-theme.js"),
    "theme wiring loads after app-lyrics.js (override hook is defined later)",
  );
  const sw = read("web/sw.js");
  assert.match(sw, /"\/app-theme\.js"/, "service worker precaches app-theme.js");
  assert.match(sw, /CACHE_NAME = "streamsync-v2\.\d+\.\d+"/, "cache name is a semver streamsync cache"); // exact bump pinned by v233.test.mjs
});

test("P7 styles: Theme Studio rules present in style.css", () => {
  const css = read("web/style.css");
  assert.match(css, /\.theme-card > h3 \{/);
  assert.match(css, /\.theme-warn \{ color: #ffb454; \}/);
  assert.match(css, /\.theme-err \{ color: #ff5c7a; \}/);
  assert.match(css, /\.theme-presets \.swatch \{/);
  assert.match(css, /#theme-picker \{/);
});
