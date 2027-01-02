/**
 * v2.3.9 regression tests — Theme Studio Customization Suite:
 *  1. backdrop_preset validator (closed allowlist) + relay/web wiring pins.
 *  2. Listener FX module (vm sandbox): 100% default brightness, Brightness /
 *     Blur / Glass Opacity sliders -> CSS custom properties, localStorage
 *     persistence + range clamping.
 *  3. The four studio presets apply accent/bg/card + blur/opacity in one tap.
 *  4. "Follow Host Room Theme" (default ON): host gradients render locally;
 *     toggling OFF immediately restores personal colors + IndexedDB wallpaper.
 *  5. Markup / CSS / service-worker wiring, cache bump to streamsync-v2.3.9.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { BACKDROP_PRESETS, validateBackdropPreset, isValidBackdropPreset } from "../shared/room-fields.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const flush = () => new Promise((r) => setImmediate(r));

/* ---------------- backdrop_preset validator (shared/room-fields.ts) ---------------- */

test("backdrop validator: closed allowlist, trimmed; null for anything else", () => {
  // v2.4.4: the five original presets keep their names; nine textured ones appended.
  assert.deepEqual([...BACKDROP_PRESETS],
    ["none", "obsidian-studio", "synthwave-grid", "matrix-pulse", "midnight-glass",
      "crimson-ember", "cyber-aurora", "tokyo-rain", "solarized-amber", "deep-ocean",
      "velvet-noir", "retro-crt", "frost-minimal"]);
  assert.equal(validateBackdropPreset(" matrix-pulse "), "matrix-pulse");
  assert.equal(validateBackdropPreset("none"), "none");
  for (const bad of ["", "   ", "matrix", "MATRIX-PULSE", "obsidian studio",
    "url(javascript:alert(1))", null, undefined, 42, {}, []]) {
    assert.equal(validateBackdropPreset(bad), null, "rejects " + JSON.stringify(bad));
    assert.equal(isValidBackdropPreset(bad), false);
  }
  for (const ok of BACKDROP_PRESETS) assert.equal(isValidBackdropPreset(ok), true, "accepts " + ok);
});

test("relay wiring: publish rejects invalid presets, packets sanitize, idle clears", () => {
  const pub = read("relay/src/room-publish.ts");
  assert.match(pub, /isValidBackdropPreset/, "publish route imports the validator");
  assert.match(pub, /invalid_backdrop_preset/, "400-reject code path exists");
  const rs = read("relay/src/room-state.ts");
  assert.match(rs, /validateBackdropPreset/, "buildPacket sanitizes backdrop_preset");
  assert.match(rs, /backdrop_preset: null/, "idle packet never carries a backdrop");
});

/* ---------------- listener FX module (vm sandbox) ---------------- */

function elStub(id) {
  const classes = new Set();
  return {
    id, value: "", checked: false, hidden: false, textContent: "", dataset: {},
    listeners: {}, style: {}, children: [],
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
    appendChild(child) { this.children.push(child); },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    fire(type) { for (const fn of this.listeners[type] || []) fn({ type }); },
  };
}

const FX_IDS = ["theme-fx-brightness", "theme-fx-blur", "theme-fx-opacity",
  "theme-fx-brightness-val", "theme-fx-blur-val", "theme-fx-opacity-val",
  "theme-follow-host", "theme-studio-presets", "room-view", "theme-picker",
  "tfx-scale", "tfx-border", "tfx-beatsync"]; // v2.4.4 Theme Studio controls

/** Run app-theme-custom.js verbatim against a minimal fake DOM. */
function loadFx({ store = {} } = {}) {
  const els = Object.fromEntries(FX_IDS.map((id) => [id, elStub(id)]));
  const rootProps = {};
  // v2.4.4: real browsers always give <html> a classList, a window global and
  // setInterval (beat-sync poller); mirror that so the module loads verbatim.
  const rootClasses = new Set();
  const sandbox = {
    console,
    app: { theme: { own: false, accent: null, bg: null, card: null, surfaces: { accent: true }, img: false } },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    setInterval: () => 0, clearInterval: () => {},
    document: {
      documentElement: { style: {
        setProperty: (p, v) => { rootProps[p] = v; },
        removeProperty: (p) => { delete rootProps[p]; },
      }, classList: {
        add: (c) => rootClasses.add(c),
        remove: (c) => rootClasses.delete(c),
        contains: (c) => rootClasses.has(c),
        toggle: (c, on) => { if (on === undefined) on = !rootClasses.has(c); if (on) rootClasses.add(c); else rootClasses.delete(c); },
      } },
      getElementById: (id) => els[id] ?? null,
      createElement: () => elStub("created"),
      createTextNode: (t) => ({ text: t }),
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read("web/app-theme-custom.js"), sandbox, { filename: "app-theme-custom.js" });
  return { sandbox, els, rootProps, store };
}

test("defaults: full brightness (1.0), zero blur, 85% glass — no dark wash", () => {
  const h = loadFx();
  assert.equal(h.sandbox.app.themeFx.brightness, 100);
  assert.equal(h.rootProps["--bg-brightness"], "1", "uploads render at 100% by default");
  assert.equal(h.rootProps["--bg-blur"], "0px");
  assert.equal(h.rootProps["--card-glass-opacity"], "85");
  assert.equal(h.els["theme-fx-brightness"].value, "100");
  assert.equal(h.els["theme-follow-host"].checked, true, "follow toggle defaults ON");
  // the upload path itself must not darken: applyThemeImage only sets --bg-image
  const fn = read("web/app-theme.js").match(/function applyThemeImage[\s\S]*?\n}/)[0];
  assert.match(fn, /--bg-image/);
  assert.ok(!/rgba\(0, ?0, ?0/.test(fn), "no darkening wash over uploaded backgrounds");
});

test("sliders clamp to spec ranges, update CSS vars and persist to localStorage", () => {
  const h = loadFx();
  const bright = h.els["theme-fx-brightness"];
  bright.value = "500"; bright.fire("input");
  assert.equal(h.sandbox.app.themeFx.brightness, 120);
  assert.equal(h.rootProps["--bg-brightness"], "1.2");
  assert.equal(h.els["theme-fx-brightness-val"].textContent, "120%");
  const blur = h.els["theme-fx-blur"];
  blur.value = "-4"; blur.fire("input");
  assert.equal(h.sandbox.app.themeFx.blur, 0, "clamped to the 0–20px range");
  const opacity = h.els["theme-fx-opacity"];
  opacity.value = "10"; opacity.fire("input");
  assert.equal(h.sandbox.app.themeFx.opacity, 35, "clamped to the 35–95% range");
  assert.equal(h.rootProps["--card-glass-opacity"], "35");
  const saved = JSON.parse(h.store["ss_theme_fx_v1"]);
  assert.deepEqual([saved.brightness, saved.blur, saved.opacity], [120, 0, 35]);
  // a corrupted store falls back to defaults instead of throwing
  const broken = loadFx({ store: { ss_theme_fx_v1: "{not json" } });
  assert.equal(broken.sandbox.app.themeFx.brightness, 100);
});

test("four studio presets render and apply accent/bg/card + blur/opacity in one tap", () => {
  const h = loadFx();
  const wrap = h.els["theme-studio-presets"];
  assert.equal(wrap.children.length, 4);
  const names = wrap.children.map((b) => b.dataset.preset);
  assert.deepEqual(names, ["Obsidian Neon", "Synthwave Sunset", "Matrix Terminal", "Clean Frosted"]);
  wrap.children[1].fire("click"); // Synthwave Sunset
  const t = h.sandbox.app.theme;
  assert.equal(t.accent, "#ff6ec4"); assert.equal(t.bg, "#1a0b2e");
  assert.equal(t.card, "#2e0b3f"); assert.equal(t.own, true, "preset claims personal ownership");
  assert.equal(h.sandbox.app.themeFx.blur, 10);
  assert.equal(h.sandbox.app.themeFx.opacity, 65);
  assert.equal(h.rootProps["--bg-blur"], "10px");
  assert.equal(h.rootProps["--card-glass-opacity"], "65");
  assert.equal(h.els["theme-picker"].value, "#ff6ec4");
  assert.equal(JSON.parse(h.store["ss_theme_fx_v1"]).blur, 10);
});

test("host backdrop: allowlisted gradients render; unknown names are ignored", () => {
  const h = loadFx();
  for (const name of ["obsidian-studio", "synthwave-grid", "matrix-pulse", "midnight-glass"]) {
    assert.match(h.sandbox.hostBackdropGradient(name), /gradient/, name + " has a gradient");
  }
  assert.equal(h.sandbox.hostBackdropGradient("none"), null);
  assert.equal(h.sandbox.hostBackdropGradient("evil-injection"), null);
  h.sandbox.applyHostRoomTheme({ backdrop_preset: "matrix-pulse" });
  assert.ok(h.rootProps["--host-backdrop"], "gradient published as --host-backdrop");
  assert.ok(h.els["room-view"].classList.contains("host-backdrop"));
  h.sandbox.applyHostRoomTheme({ backdrop_preset: "nope" });
  assert.ok(!h.rootProps["--host-backdrop"], "unknown preset paints nothing");
  assert.ok(!h.els["room-view"].classList.contains("host-backdrop"));
});

test("follow toggle OFF instantly restores personal theme + wallpaper; ON re-applies", async () => {
  const h = loadFx();
  let varCalls = 0, imageCalls = 0, idbCalls = 0;
  h.sandbox.applyThemeVars = () => { varCalls += 1; };
  h.sandbox.applyThemeImage = () => { imageCalls += 1; };
  h.sandbox.idbGet = () => { idbCalls += 1; return Promise.resolve("data:image/png;base64,AA"); };
  h.sandbox.app.theme.img = true;
  h.sandbox.app.lastPacket = { backdrop_preset: "synthwave-grid" };
  h.sandbox.applyHostRoomTheme(h.sandbox.app.lastPacket);
  assert.ok(h.rootProps["--host-backdrop"], "backdrop painted while following");

  const follow = h.els["theme-follow-host"];
  follow.checked = false; follow.fire("change");
  assert.equal(h.sandbox.app.themeFx.followHost, false);
  assert.ok(!h.rootProps["--host-backdrop"], "host backdrop cleared immediately");
  assert.ok(!h.els["room-view"].classList.contains("host-backdrop"));
  assert.equal(varCalls, 1, "personal Theme Studio colors re-applied");
  await flush();
  assert.equal(idbCalls, 1); assert.equal(imageCalls, 1, "IndexedDB wallpaper restored");
  assert.ok(h.rootProps["--bg-brightness"], "slider FX stay applied");

  // packets arriving while follow is OFF never paint the host backdrop
  h.sandbox.applyHostRoomTheme({ backdrop_preset: "matrix-pulse" });
  assert.ok(!h.rootProps["--host-backdrop"]);

  follow.checked = true; follow.fire("change");
  assert.ok(h.rootProps["--host-backdrop"], "toggling ON re-renders the last packet's preset");
  assert.equal(JSON.parse(h.store["ss_theme_fx_v1"]).followHost, true);
});

/* ---------------- markup / CSS / sw wiring ---------------- */

test("index.html: slider ranges, follow default, backdrop select, script order", () => {
  const html = read("web/index.html");
  assert.match(html, /id="theme-fx-brightness" min="20" max="120"/);
  assert.match(html, /id="theme-fx-blur" min="0" max="20"/);
  assert.match(html, /id="theme-fx-opacity" min="35" max="95"/);
  assert.match(html, /id="theme-follow-host" checked/, "follow toggle ships checked");
  const sel = html.match(/<select id="hs-backdrop"[\s\S]*?<\/select>/)[0];
  const opts = [...sel.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(opts, [...BACKDROP_PRESETS], "host select mirrors the allowlist exactly");
  assert.ok(html.indexOf('src="/app-theme.js"') < html.indexOf('src="/app-theme-custom.js"'));
  assert.ok(html.indexOf('src="/app-theme-custom.js"') < html.indexOf('src="/app.js"'));
});

test("style.css: body::before image layer, glass-opacity card, host backdrop rule", () => {
  const css = read("web/style.css");
  assert.match(css, /body::before \{[\s\S]*?background-image: var\(--bg-image, none\);[\s\S]*?filter: brightness\(var\(--bg-brightness, 1\)\) blur\(var\(--bg-blur, 0px\)\);/);
  assert.match(css, /\.card \{[\s\S]*?--card-glass-opacity/, "glass opacity drives the card tint");
  assert.match(css, /#room-view\.host-backdrop \{[\s\S]*?var\(--host-backdrop/);
});

test("wiring: packet hook, host publish/restore, sw cache bump + precache", () => {
  const pk = read("web/app-packet.js");
  assert.ok(pk.indexOf("applyAccentColor(p)") < pk.indexOf("applyHostRoomTheme(p)"));
  assert.match(pk, /typeof applyHostRoomTheme === "function"/, "hook is guarded for old caches");
  const hp = read("web/app-host-parity.js");
  for (const name of BACKDROP_PRESETS) assert.ok(hp.includes('"' + name + '"'), "parity allowlist has " + name);
  assert.match(hp, /hsPublish\(\{ backdrop_preset: preset \}/);
  assert.match(hp, /saved\.backdrop/, "host select restores the saved preset");
  const sw = read("web/sw.js");
  const ver = JSON.parse(read("extension/manifest.json")).version; // single source of truth
  assert.ok(sw.includes(`CACHE_NAME = "streamsync-v${ver}"`), "sw cache matches the manifest version");
  assert.ok(sw.includes('"/app-theme-custom.js"'), "service worker precaches the new module");
});
