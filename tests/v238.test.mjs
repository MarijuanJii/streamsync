/**
 * v2.3.8 regression tests:
 *  1. First-time host auto-routing — opening Host Studio (or pressing
 *     "+ Host a Room") with no saved Master Key routes to the ⚙️ Room / OBS ·
 *     Keys sub-tab and reveals a one-time setup callout; generating/saving the
 *     key hides it and returns to ⚡ Live Controls.
 *  2. #theme-card flattened from <details>/<summary> to <section> + <h3>,
 *     every inner control id preserved, CSS selector updated.
 *  3. OBS overlay transparency gated on window.obsstudio ONLY — a normal
 *     browser tab keeps the dark #0b0d14 stage even with ?obs=1; the OBS
 *     Overlay block in index.html explains the split.
 *  4. SW cache bump (re-pinned to the current version each release).
 * Static markup checks plus a vm sandbox for app-tabs.js routing (v235 style).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ROOT = new URL("..", import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), "utf8");

const indexHtml = read("web/index.html");
const overlayHtml = read("web/overlay.html");
const overlayJs = read("web/overlay.js");
const styleCss = read("web/style.css");
const parityJs = read("web/app-host-parity.js");
const swJs = read("web/sw.js");

/* ---------------- feature 1: callout markup + wiring ---------------- */

test("index.html carries a hidden first-run callout with the exact copy above Host Key", () => {
  const text = "First-time setup (one time only): Click 🔑 Generate Host Key below to claim your room and unlock Live Controls. Your key is saved automatically in this browser.";
  assert.ok(indexHtml.includes(`<p id="hs-first-run-callout" data-i18n="firstRunCallout" class="hint hs-first-run-callout" role="status" hidden>${text}</p>`),
    "callout exists, starts hidden, exact text (i18n-wired since v2.4.0)");
  const calloutPos = indexHtml.indexOf('id="hs-first-run-callout"');
  const keyGenPos = indexHtml.indexOf('id="hs-key-gen"');
  assert.ok(calloutPos > 0 && calloutPos < keyGenPos, "callout sits above the Generate Host Key button");
  const panePos = indexHtml.lastIndexOf('id="hs-pane-room"', calloutPos);
  assert.ok(panePos > 0 && panePos < calloutPos, "callout lives inside the #hs-pane-room sub-tab");
});

test("style.css styles the first-run callout", () => {
  assert.match(styleCss, /\.hs-first-run-callout \{/);
});

test("the Generate Host Key handler completes the first run (callout → Live Controls)", () => {
  const genPos = parityJs.indexOf('hspKeyGenBtn.addEventListener');
  const donePos = parityJs.indexOf("firstRunDone", genPos);
  assert.ok(genPos > 0 && donePos > genPos, "hook lives inside the hs-key-gen handler");
  assert.match(parityJs, /tabs\.firstRunDone\(\)/, "handler calls StreamSyncTabs.firstRunDone()");
});

/* ---------------- feature 1: routing behavior (vm sandbox) ---------------- */

function elStub(id) {
  return {
    id, value: "", checked: false, hidden: false, textContent: "", dataset: {}, listeners: {}, attrs: {},
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    fire(type) { for (const fn of this.listeners[type] || []) fn({ type }); },
    setAttribute(k, v) { this[k === "aria-selected" ? "ariaSelected" : k] = v; },
  };
}

function loadTabs({ savedKey = null } = {}) {
  const ids = ["main-tab-listen", "main-tab-host", "main-tab-theme", "main-tab-vod",
    "tab-listen", "tab-host", "tab-theme", "tab-vod", "vod-frame", "room-input", "join-form",
    "btn-host-room", "btn-home-brand", "room-view", "hs-first-run-callout",
    "hs-subtab-live", "hs-subtab-queue", "hs-subtab-room",
    "hs-pane-live", "hs-pane-queue", "hs-pane-room"];
  const els = Object.fromEntries(ids.map((id) => [id, elStub(id)]));
  els["room-view"].hidden = true;
  els["hs-first-run-callout"].hidden = true; // markup ships with the hidden attribute
  els["join-form"].dispatchEvent = () => true;
  const store = savedKey ? { "streamsync-master-secret": savedKey } : {};
  const sandbox = {
    console,
    document: { readyState: "complete", getElementById: (id) => els[id] ?? null, addEventListener: () => {} },
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } },
    crypto: { getRandomValues: (a) => a.fill(0xab) },
    Event: class { constructor(type) { this.type = type; } },
    StreamSyncHostKeyGuard: { readSavedKey: async () => savedKey },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read("web/app-tabs.js"), sandbox, { filename: "app-tabs.js" });
  return { sandbox, els };
}

test("opening Host Studio with no saved key routes to ⚙️ Room and shows the callout", () => {
  const h = loadTabs(); // no saved key
  h.sandbox.StreamSyncTabs.activate("host");
  assert.equal(h.els["hs-subtab-room"].ariaSelected, "true", "⚙️ sub-tab is active");
  assert.equal(h.els["hs-pane-room"].hidden, false);
  assert.equal(h.els["hs-pane-live"].hidden, true);
  assert.equal(h.els["hs-first-run-callout"].hidden, false, "callout revealed");
});

test('"+ Host a Room" click follows the same first-time route', async () => {
  const h = loadTabs();
  h.els["btn-host-room"].fire("click");
  await new Promise((r) => setTimeout(r, 0)); // refreshHostTabVisibility().then(activate)
  assert.equal(h.els["hs-subtab-room"].ariaSelected, "true");
  assert.equal(h.els["hs-pane-room"].hidden, false);
  assert.equal(h.els["hs-first-run-callout"].hidden, false);
});

test("hosts with a saved key keep ⚡ Live Controls and never see the callout", () => {
  const h = loadTabs({ savedKey: "ab".repeat(32) });
  h.sandbox.StreamSyncTabs.activate("host");
  assert.equal(h.els["hs-subtab-live"].ariaSelected, "true");
  assert.equal(h.els["hs-pane-live"].hidden, false);
  assert.equal(h.els["hs-first-run-callout"].hidden, true);
});

test("firstRunDone() hides the callout and returns to ⚡ Live Controls", () => {
  const h = loadTabs();
  h.sandbox.StreamSyncTabs.activate("host"); // first-time route: room + callout
  assert.equal(h.els["hs-first-run-callout"].hidden, false);
  h.sandbox.StreamSyncTabs.firstRunDone();
  assert.equal(h.els["hs-first-run-callout"].hidden, true, "callout hidden after key save");
  assert.equal(h.els["hs-subtab-live"].ariaSelected, "true");
  assert.equal(h.els["hs-pane-room"].hidden, true);
});

/* ---------------- feature 2: flattened Theme Studio card ---------------- */

test("#theme-card is a flat <section> with an h3 — no details/summary collapse", () => {
  assert.match(indexHtml, /<section id="theme-card" class="card theme-card">\s*<h3>🎨 Theme Studio<\/h3>/);
  const start = indexHtml.indexOf('<section id="theme-card"');
  const end = indexHtml.indexOf("</section>", start);
  assert.ok(start > 0 && end > start, "section is closed");
  const slice = indexHtml.slice(start, end);
  assert.ok(!/<details|<summary/.test(slice), "no collapse markup inside the card");
  for (const id of ["theme-picker", "theme-hex", "theme-apply", "theme-presets", "theme-use-mine"]) {
    assert.ok(slice.includes(`id="${id}"`), `#${id} survives the flatten`);
  }
});

test("style.css swaps the summary rule for a flat h3 rule", () => {
  assert.match(styleCss, /\.theme-card > h3 \{/);
  assert.ok(!/\.theme-card summary/.test(styleCss), "old summary selector is gone");
});

/* ---------------- feature 3: OBS-only transparency ---------------- */

test("overlay.js sets data-obs only when window.obsstudio exists", () => {
  const m = overlayJs.match(/if \(typeof window !== "undefined" && Boolean\(window\.obsstudio\)\) \{[^}]*\}/);
  assert.ok(m, "obsstudio-only gating block exists verbatim");
  assert.ok(!/params\.get\("obs"\)/.test(overlayJs), "?obs=1 is no longer read for transparency");
  // Execute the shipped block verbatim: plain tab vs real OBS browser source.
  const run = (win) => {
    const doc = { documentElement: { dataset: {} } };
    vm.runInNewContext(m[0], { window: win, document: doc });
    return doc.documentElement.dataset.obs;
  };
  assert.equal(run({}), undefined, "normal browser tab keeps the dark stage");
  assert.equal(run({ obsstudio: {} }), "1", "real OBS browser source goes transparent");
});

test("overlay.html: dark #0b0d14 default, transparent !important only under data-obs", () => {
  assert.match(overlayHtml, /html, body \{[\s\S]{0,220}background: #0b0d14;/);
  assert.match(overlayHtml, /html\[data-obs="1"\][\s\S]{0,140}background: transparent !important;/);
});

test("index.html OBS Overlay block explains the transparency split", () => {
  assert.ok(indexHtml.includes("OBS Overlay URL is transparent inside OBS Browser Source; " +
    "Preview URL tests the card on a dark background in your browser."), "exact hint copy");
});

/* ---------------- cache bump ---------------- */

test("service worker cache matches the manifest version", () => {
  const ver = JSON.parse(read("extension/manifest.json")).version; // single source of truth
  assert.ok(swJs.includes(`CACHE_NAME = "streamsync-v${ver}"`), "sw cache matches the manifest version");
});
