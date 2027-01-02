/**
 * v2.3.5 regression tests: Host Studio sub-tabs (⚡ Live / 🛡️ Queue & Listeners /
 * ⚙️ Room · OBS · Keys) with every legacy id preserved, clickable brand home
 * button (#btn-home-brand), header brand icons in the web PWA + extension panel,
 * explicit raster favicons on all HTML pages, tri-color dual-ribbon hero SVG,
 * and the SW cache bump to streamsync-v2.3.7. Static markup checks plus a vm
 * sandbox for app-tabs.js sub-tab/home behavior (v232 harness style).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ROOT = new URL("..", import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), "utf8");

const indexHtml = read("web/index.html");
const vodHtml = read("web/vod.html");
const overlayHtml = read("web/overlay.html");
const panelHtml = read("extension/panel.html");
const heroSvg = read("web/hero-waveform.svg");
const swJs = read("web/sw.js");

/* ---------------- Host Studio sub-tab markup ---------------- */

test("Host Studio has a 3-pill sub-tab bar wired to aria-controls panes", () => {
  assert.match(indexHtml, /id="host-subtabs"/, "sub-tab nav exists");
  const pills = [
    ["hs-subtab-live", "hs-pane-live", "true"],
    ["hs-subtab-queue", "hs-pane-queue", "false"],
    ["hs-subtab-room", "hs-pane-room", "false"],
  ];
  for (const [btn, pane, selected] of pills) {
    const re = new RegExp(`id="${btn}"[^>]*aria-selected="${selected}"[^>]*aria-controls="${pane}"`);
    assert.match(indexHtml, re, `${btn} pill selects ${pane} (${selected})`);
  }
  // Live Controls is the default pane; the other two start hidden.
  assert.match(indexHtml, /id="hs-pane-live" class="hs-pane" role="tabpanel"/);
  assert.match(indexHtml, /id="hs-pane-queue"[^>]*hidden/);
  assert.match(indexHtml, /id="hs-pane-room"[^>]*hidden/);
});

test("every v2.3.4 Host Studio control id survives exactly once", () => {
  const ids = ["hs-stream-youtube", "hs-stream-twitch", "hs-stream-kick", "hs-save-streams",
    "hs-room-title", "hs-listed", "hs-directory-tag", "hs-queue-policy", "host-paid-toggle",
    "host-min-tip", "host-copy-bot-btn", "hs-skip-btn", "hs-clear-queue-btn", "hs-duck-toggle",
    "hs-duck-level", "hs-duck-level-label", "hs-copy-overlay-btn", "hs-copy-preview-btn",
    "hs-key-out", "hs-key-gen", "hs-key-reveal", "hs-key-copy", "hs-relay-origin", "hs-relay-save",
    "hs-accent", "hs-discord-url", "hs-discord-webhook", "hs-discord-save", "hs-allow-suggestions",
    "hs-allow-queue", "hs-spicy-emotes", "hs-max-queue-dur", "hs-sync-volume", "hs-playlist-url",
    "hs-playlist-import", "hs-playlist-msg", "hs-vod-record", "hs-vod-count", "hs-vod-export",
    "hs-vod-chapters-copy", "hs-vod-clear", "host-status-msg", "hs-status-msg"];
  for (const id of ids) {
    const count = indexHtml.split(`id="${id}"`).length - 1;
    assert.equal(count, 1, `#${id} appears exactly once in index.html`);
  }
});

test("sub-tab panes group the right controls together", () => {
  // Determine a control's pane by scanning backwards for the nearest pane opener.
  const paneOf = (id) => {
    const pos = indexHtml.indexOf(`id="${id}"`);
    assert.ok(pos > 0, `${id} exists`);
    let best = null, bestPos = -1;
    for (const pane of ["hs-pane-live", "hs-pane-queue", "hs-pane-room"]) {
      const p = indexHtml.lastIndexOf(`id="${pane}"`, pos);
      if (p > bestPos) { bestPos = p; best = pane; }
    }
    return best;
  };
  assert.equal(paneOf("hs-skip-btn"), "hs-pane-live");
  assert.equal(paneOf("hs-playlist-import"), "hs-pane-live");
  assert.equal(paneOf("hs-vod-export"), "hs-pane-live");
  assert.equal(paneOf("hs-queue-policy"), "hs-pane-queue");
  assert.equal(paneOf("host-paid-toggle"), "hs-pane-queue");
  assert.equal(paneOf("hs-sync-volume"), "hs-pane-queue");
  assert.equal(paneOf("hs-stream-youtube"), "hs-pane-room");
  assert.equal(paneOf("hs-room-title"), "hs-pane-room");
  assert.equal(paneOf("hs-copy-overlay-btn"), "hs-pane-room");
  assert.equal(paneOf("hs-key-gen"), "hs-pane-room");
  assert.equal(paneOf("hs-relay-save"), "hs-pane-room");
  assert.equal(paneOf("hs-discord-save"), "hs-pane-room");
});

/* ---------------- brand icons + home button ---------------- */

test("web header carries #btn-home-brand with the brand icon and title", () => {
  assert.match(indexHtml, /id="btn-home-brand"[^>]*>\s*<img class="brand-icon" src="icon-32\.png"/);
  assert.match(indexHtml, /class="brand-title"[^>]*>StreamSync</); // tolerate extra attrs (v2.3.5 added style="margin:0")
});

test("extension panel header shows the brand icon beside the title", () => {
  assert.match(panelHtml, /class="brand-icon" src="icons\/icon-32\.png"/);
  const iconPos = panelHtml.indexOf('class="brand-icon"');
  const h1Pos = panelHtml.indexOf("<h1>StreamSync</h1>");
  assert.ok(iconPos > 0 && h1Pos > iconPos, "icon sits beside (before) the title");
});

/* ---------------- favicons on every HTML page ---------------- */

test("all web pages declare explicit 32/128/apple-touch favicons", () => {
  for (const [name, html] of [["index.html", indexHtml], ["vod.html", vodHtml], ["overlay.html", overlayHtml]]) {
    assert.match(html, /rel="icon" type="image\/png" sizes="32x32" href="icon-32\.png"/, `${name} 32px favicon`);
    assert.match(html, /rel="icon" type="image\/png" sizes="128x128" href="icon-128\.png"/, `${name} 128px favicon`);
    assert.match(html, /rel="apple-touch-icon" href="icon-128\.png"/, `${name} apple-touch-icon`);
  }
});

/* ---------------- hero SVG + service worker ---------------- */

test("hero SVG is a transparent tri-color dual-ribbon knot with play triangle", () => {
  assert.match(heroSvg, /viewBox="0 0 640 200"/);
  for (const color of ["#ff1e38", "#8b5cf6", "#39ff14"]) {
    assert.ok(heroSvg.includes(color), `ribbon uses ${color}`);
  }
  assert.ok(!/fill="#fff|fill="white|<rect[^>]*fill="(?!none)/.test(heroSvg), "no opaque background box");
  assert.match(heroSvg, /M306 82 L340 100 L306 118 Z/, "center play triangle");
  assert.match(heroSvg, /feGaussianBlur stdDeviation="3\.5"/, "glow filter");
});

test("service worker cache matches the manifest version", () => {
  const ver = JSON.parse(read("extension/manifest.json")).version; // single source of truth
  assert.ok(swJs.includes(`CACHE_NAME = "streamsync-v${ver}"`), "sw cache matches the manifest version");
});

/* ---------------- app-tabs.js behavior (vm sandbox) ---------------- */

function elStub(id) {
  return {
    id, value: "", checked: false, hidden: false, textContent: "", dataset: {}, listeners: {}, attrs: {},
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    fire(type) { for (const fn of this.listeners[type] || []) fn({ type }); },
    setAttribute(k, v) { this[k === "aria-selected" ? "ariaSelected" : k] = v; },
  };
}

function loadTabs({ withSubtabs = true, roomHidden = true } = {}) {
  const ids = ["main-tab-listen", "main-tab-host", "main-tab-theme", "main-tab-vod",
    "tab-listen", "tab-host", "tab-theme", "tab-vod", "vod-frame", "room-input", "join-form",
    "btn-host-room", "btn-home-brand", "room-view"];
  if (withSubtabs) ids.push("hs-subtab-live", "hs-subtab-queue", "hs-subtab-room",
    "hs-pane-live", "hs-pane-queue", "hs-pane-room");
  const els = Object.fromEntries(ids.map((id) => [id, elStub(id)]));
  els["room-view"].hidden = roomHidden;
  let leftCalls = 0;
  const sandbox = {
    console, leaveRoom: () => { leftCalls += 1; },
    document: { readyState: "complete", getElementById: (id) => els[id] ?? null, addEventListener: () => {} },
    StreamSyncHostKeyGuard: { readSavedKey: async () => null },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read("web/app-tabs.js"), sandbox, { filename: "app-tabs.js" });
  return { sandbox, els, leftCalls: () => leftCalls };
}

test("sub-tab switching flips aria-selected + pane visibility", () => {
  const h = loadTabs();
  // init selected Live by default.
  assert.equal(h.els["hs-subtab-live"].ariaSelected, "true");
  assert.equal(h.els["hs-pane-queue"].hidden, true);
  h.sandbox.StreamSyncTabs.subtab("queue");
  assert.equal(h.els["hs-subtab-queue"].ariaSelected, "true");
  assert.equal(h.els["hs-pane-queue"].hidden, false);
  assert.equal(h.els["hs-pane-live"].hidden, true);
  h.els["hs-subtab-room"].fire("click"); // click path, not just the export
  assert.equal(h.els["hs-subtab-room"].ariaSelected, "true");
  assert.equal(h.els["hs-pane-room"].hidden, false);
  assert.equal(h.els["hs-pane-queue"].hidden, true);
});

test("app-tabs.js stays null-safe when sub-tab elements are absent (old stubs)", () => {
  const h = loadTabs({ withSubtabs: false }); // no hs-* ids at all — must not throw
  assert.doesNotThrow(() => h.sandbox.StreamSyncTabs.subtab("live"));
  assert.equal(h.els["main-tab-listen"].ariaSelected, "true", "main tabs still initialize");
});

test("#btn-home-brand leaves the room when in one, otherwise just returns to Listen", () => {
  const inRoom = loadTabs({ roomHidden: false });
  inRoom.sandbox.StreamSyncTabs.activate("host");
  inRoom.els["btn-home-brand"].fire("click");
  assert.equal(inRoom.leftCalls(), 1, "leaveRoom() runs while the room view is visible");
  assert.equal(inRoom.els["tab-listen"].hidden, false, "lobby/Listen pane is restored");

  const inLobby = loadTabs({ roomHidden: true });
  inLobby.sandbox.StreamSyncTabs.activate("host");
  inLobby.els["btn-home-brand"].fire("click");
  assert.equal(inLobby.leftCalls(), 0, "no leaveRoom() teardown from the lobby");
  assert.equal(inLobby.els["tab-host"].hidden, true);
});