/**
 * v2.3.2 regression tests (node:test, zero npm deps): 3-slot multi-stream
 * serialization (extension/plugin/web), Host Studio tab gating + full control
 * surface (relay skip/clear-queue routes, room_title validation), and the OBS
 * overlay background / floating-reaction handling.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createHash, webcrypto } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { RoomDurableObject } from "../relay/src/room.ts";
import { sha256OfKey } from "../shared/keys.ts";

const ROOT = new URL("..", import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), "utf8");
const KEY = "test-relay-key";
const HOUR = 3_600_000;
const sha256Hex = (s) => createHash("sha256").update(s).digest("hex");

/* ---------------- extension: 3-slot serialization ---------------- */

test("extension bg-claim publishes all three stream keys, trimmed + capped", () => {
  const src = read("extension/bg-claim.js");
  const block = src.match(/body\.streams = \{[\s\S]*?\};/);
  assert.ok(block, "bg-claim.js must assign body.streams");
  const sandbox = {
    settings: { streamYoutube: "  https://www.youtube.com/watch?v=abc  ", streamTwitch: "", streamKick: "https://kick.com/c" },
    body: {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(block[0], sandbox);
  assert.deepEqual({ ...sandbox.body.streams }, { youtube: "https://www.youtube.com/watch?v=abc", twitch: "", kick: "https://kick.com/c" },
    "all three keys always published; empty stays empty string");
});

test("extension panel + storage wire the three slots end to end", () => {
  const html = read("extension/panel.html");
  for (const id of ["set-stream-youtube", "set-stream-twitch", "set-stream-kick", "save-multi-stream"]) {
    assert.ok(html.includes('id="' + id + '"'), "panel.html must include #" + id);
  }
  const fields = read("extension/panel-fields.js");
  for (const pair of [["set-stream-youtube", "streamYoutube"], ["set-stream-twitch", "streamTwitch"], ["set-stream-kick", "streamKick"]]) {
    assert.ok(fields.includes("'" + pair[0] + "'") && fields.includes("'" + pair[1] + "'"), "panel-fields maps " + pair.join(" -> "));
  }
  const storage = read("extension/bg-storage.js");
  for (const k of ["streamYoutube", "streamTwitch", "streamKick"]) {
    assert.match(storage, new RegExp(k + ": ''"), "bg-storage defaults include " + k);
  }
});

/* ---------------- plugin: 3-slot serialization ---------------- */

test("plugin host-publish filters the three slots through validateStreamUrl", () => {
  const src = read("plugin/stream-sync/host-publish.ts");
  assert.match(src, /\['youtube', host\.config\.streamYoutube\]/);
  assert.match(src, /\['twitch', host\.config\.streamTwitch\]/);
  assert.match(src, /\['kick', host\.config\.streamKick\]/);
  // Run the real block (type annotations stripped) against a URL validator stub.
  const start = src.indexOf("const streams");
  const end = src.indexOf("body.streams = streams;") + "body.streams = streams;".length;
  assert.ok(start > 0 && end > start, "streams block must exist in host-publish.ts");
  const code = src.slice(start, end)
    .replace(": StreamUrlSet", "").replace(": Array<[keyof StreamUrlSet, string]>", "");
  const sandbox = {
    host: { config: { streamYoutube: "https://youtu.be/x", streamTwitch: "javascript:alert(1)", streamKick: "  " } },
    body: {},
    validateStreamUrl: (u) => (/^https?:\/\//i.test(String(u).trim()) ? String(u).trim() : null),
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  assert.deepEqual({ ...sandbox.body.streams }, { youtube: "https://youtu.be/x" },
    "invalid/empty entries drop; valid ones survive");
});

test("plugin config defaults + sanitization cover the three slots", () => {
  const cfg = read("plugin/stream-sync/plugin-config.ts");
  for (const k of ["streamYoutube", "streamTwitch", "streamKick"]) {
    assert.match(cfg, new RegExp(k + ": '',"), "defaultConfig includes " + k);
    assert.match(cfg, new RegExp("raw\\." + k + "[\\s\\S]{0,80}slice\\(0, 256\\)"), "normalizeConfig trims+caps " + k);
  }
  const bindings = read("plugin/stream-sync/renderer-panel-bindings.ts");
  for (const k of ["streamYoutube", "streamTwitch", "streamKick"]) {
    assert.ok(bindings.includes("'" + k + "'"), "renderer bindings persist " + k);
  }
});

/* ---------------- web Host Studio: full control surface ---------------- */

function elStub(id) {
  return {
    id, value: "", checked: false, hidden: false, textContent: "", className: "", dataset: {}, listeners: {},
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    fire(type) { for (const fn of this.listeners[type] || []) fn({ type }); },
    setAttribute(k, v) { this[k === "aria-selected" ? "ariaSelected" : k] = v; },
  };
}

/* Wait until n fetches land (hsRelayKey uses real crypto.subtle.digest — not microtask-deterministic under load). */
const settle = async (h, n = 1) => { for (let i = 0; i < 5000 && h.calls.length < n; i++) await new Promise((r) => setImmediate(r)); };

function loadHostStudio({ secret = "master-secret", confirmResult = true } = {}) {
  const ids = ["hs-status-msg", "hs-stream-youtube", "hs-stream-twitch", "hs-stream-kick",
    "hs-save-streams", "hs-room-title", "hs-listed", "hs-directory-tag", "hs-queue-policy",
    "host-paid-toggle", "host-min-tip", "hs-skip-btn", "hs-clear-queue-btn", "hs-duck-toggle",
    "hs-copy-overlay-btn", "hs-copy-preview-btn"];
  const els = Object.fromEntries(ids.map((id) => [id, elStub(id)]));
  const store = new Map(), calls = [], copied = [];
  const sandbox = {
    console, crypto: webcrypto, TextEncoder,
    document: { getElementById: (id) => els[id] ?? null },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    window: { confirm: () => confirmResult },
    app: { room: "room77", relayOrigin: "https://relay.test" },
    fetch: async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 200, text: async () => "" }; },
    globalThis: null,
    StreamSyncHostKeyGuard: { readSavedKey: async () => secret },
    dollarsToCents: (d) => Math.round((parseFloat(d) || 0) * 100),
    hostMinTip: els["host-min-tip"], hostPaidToggle: els["host-paid-toggle"],
    currentHostState: () => ({}), renderHostStatus: () => {},
    buildOverlayUrl: (room, origin) => origin + "/overlay.html?room=" + room + "&v=2",
    copyWithFeedback: (btn, label, url) => copied.push({ btn: btn.id, url }),
  };
  sandbox.globalThis = sandbox;
  els["host-min-tip"].value = "2.50";
  vm.createContext(sandbox);
  vm.runInContext(read("web/app-host-studio.js"), sandbox, { filename: "app-host-studio.js" });
  return { sandbox, els, calls, copied };
}

test("Host Studio: Save Multi-Stream publishes all three keys with the Bearer relay key", async () => {
  const h = loadHostStudio();
  h.els["hs-stream-youtube"].value = "  https://youtu.be/abc ";
  h.els["hs-stream-twitch"].value = "https://twitch.tv/x";
  h.els["hs-save-streams"].fire("click");
  await settle(h);
  assert.equal(h.calls.length, 1);
  const { url, opts } = h.calls[0];
  assert.ok(url.endsWith("/rooms/room77/state"), "publishes to /rooms/:id/state");
  assert.equal(opts.headers.authorization, "Bearer " + sha256Hex("master-secret:relay"));
  assert.deepEqual(JSON.parse(opts.body).streams, {
    youtube: "https://youtu.be/abc", twitch: "https://twitch.tv/x", kick: "",
  });
});

test("Host Studio: queue policy selector maps onto relay publish fields", async () => {
  const h = loadHostStudio();
  h.els["hs-queue-policy"].value = "paid";
  h.els["hs-queue-policy"].fire("change");
  await settle(h);
  assert.deepEqual(JSON.parse(h.calls[0].opts.body), {
    allow_queue: false, allow_suggestions: false, paid_queue: true, min_tip: 250,
  });
  assert.equal(h.els["host-paid-toggle"].checked, true, "legacy v2.3.1 checkbox stays in sync");
});

test("Host Studio: skip + clear-queue hit the host action routes; confirm gates clear", async () => {
  const ok = loadHostStudio();
  ok.els["hs-skip-btn"].fire("click");
  await settle(ok); // skip first, deterministically
  ok.els["hs-clear-queue-btn"].fire("click");
  await settle(ok, 2);
  assert.deepEqual(ok.calls.map((c) => c.url.split("/rooms/room77/")[1]), ["skip", "clear-queue"]);
  for (const c of ok.calls) assert.equal(c.opts.headers.authorization, "Bearer " + sha256Hex("master-secret:relay"));
  const denied = loadHostStudio({ confirmResult: false });
  denied.els["hs-clear-queue-btn"].fire("click");
  await settle(denied); // bounded wait proves no fetch ever lands
  assert.equal(denied.calls.length, 0, "confirm(false) must not clear the queue");
});

test("Host Studio: duck toggle, room title/listed and overlay copy URLs", async () => {
  const h = loadHostStudio();
  h.els["hs-duck-toggle"].checked = true; h.els["hs-duck-toggle"].fire("change");
  h.els["hs-room-title"].value = "Late Night LoFi"; h.els["hs-listed"].checked = true;
  h.els["hs-room-title"].fire("change");
  await settle(h, 2);
  assert.deepEqual(JSON.parse(h.calls[0].opts.body), { ducking: true });
  assert.deepEqual(JSON.parse(h.calls[1].opts.body), { room_title: "Late Night LoFi", listed: true, tag: "variety" });
  h.els["hs-copy-overlay-btn"].fire("click"); h.els["hs-copy-preview-btn"].fire("click");
  assert.ok(h.copied[0].url.endsWith("&obs=1"), "OBS copy URL carries ?obs=1");
  assert.ok(h.copied[1].url.endsWith("&preview=1"), "preview copy URL carries ?preview=1");
});

/* ---------------- tab visibility gating ---------------- */

function loadTabs({ savedKey = null } = {}) {
  const ids = ["main-tab-listen", "main-tab-host", "main-tab-theme", "main-tab-vod",
    "tab-listen", "tab-host", "tab-theme", "tab-vod", "vod-frame", "room-input", "join-form", "btn-host-room"];
  const els = Object.fromEntries(ids.map((id) => [id, elStub(id)]));
  els["vod-frame"].dataset.src = "/vod.html";
  const submitted = []; els["join-form"].dispatchEvent = (e) => { submitted.push(e); return true; };
  const sandbox = {
    console, crypto: webcrypto, Event: class FakeEvent { constructor(type) { this.type = type; } },
    document: { readyState: "complete", getElementById: (id) => els[id] ?? null, addEventListener: () => {} },
    StreamSyncHostKeyGuard: { readSavedKey: async () => savedKey },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read("web/app-tabs.js"), sandbox, { filename: "app-tabs.js" });
  return { sandbox, els, submitted };
}

test("Host Studio tab is hidden for non-host listeners and shown with a saved key", async () => {
  const anon = loadTabs({ savedKey: null }); await anon.sandbox.StreamSyncTabs.refreshHost();
  assert.equal(anon.els["main-tab-host"].hidden, true, "listener without a master key never sees the tab");
  const host = loadTabs({ savedKey: "some-master-key" }); await host.sandbox.StreamSyncTabs.refreshHost();
  assert.equal(host.els["main-tab-host"].hidden, false);
});

test("tab switching flips aria-selected + pane visibility; VOD iframe is lazy", () => {
  const h = loadTabs();
  h.sandbox.StreamSyncTabs.activate("host");
  assert.equal(h.els["main-tab-host"].ariaSelected, "true"); assert.equal(h.els["tab-host"].hidden, false);
  assert.equal(h.els["tab-listen"].hidden, true);
  assert.ok(!h.els["vod-frame"].src, "VOD src must stay unassigned until first activation");
  h.sandbox.StreamSyncTabs.activate("vod");
  assert.equal(h.els["vod-frame"].src, "/vod.html", "first VOD activation assigns the lazy src");
});

test("+ Host a Room generates an id, submits the join form and reveals Host Studio", async () => {
  const h = loadTabs({ savedKey: null }); // no saved key at all
  await new Promise((r) => setImmediate(r)); // let the init-time visibility refresh settle
  h.els["btn-host-room"].fire("click");
  await new Promise((r) => setImmediate(r));
  assert.match(h.els["room-input"].value, /^room-[0-9a-f]{8}$/, "fresh room id lands in the input");
  assert.equal(h.submitted.length, 1, "join form is submitted once");
  assert.equal(h.els["main-tab-host"].hidden, false, "hosting flag reveals the tab without a saved key");
  assert.equal(h.els["tab-host"].hidden, false, "Host Studio becomes the active pane");
});

/* ---------------- relay: skip / clear-queue / room_title ---------------- */

async function makeRoom(room = "v232room") {
  const db = new DatabaseSync(":memory:");
  const sockets = [];
  const ctx = {
    storage: {
      sql: {
        exec(query, ...bindings) {
          const rows = db.prepare(query).all(...bindings);
          return Object.assign(rows, { toArray: () => rows });
        },
      },
      async get() { return undefined; }, async put() {}, async delete() { return false; },
      async getAlarm() { return null; }, async setAlarm() {}, async deleteAlarm() {},
    },
    async blockConcurrencyWhile(cb) { return cb(); },
    getWebSockets: () => sockets,
  };
  const dobj = new RoomDurableObject(ctx, {});
  db.prepare("INSERT INTO claims (room, host_key_sha256, created_at, last_live_at, claim_expires_at) VALUES (?1, ?2, ?3, NULL, ?4)").run(room, await sha256OfKey(KEY), Date.now(), Date.now() + HOUR);
  db.prepare("INSERT INTO rooms (room, seq, state_json, started_at, live_expires_at) VALUES (?1, ?2, ?3, ?4, ?5)").run(room, 1, JSON.stringify({ status: "live" }), Date.now(), Date.now() + HOUR);
  const call = (route, headers = {}, method = "POST") =>
    dobj.fetch(new Request(`https://relay.test/rooms/${room}/${route}`, { method, headers }));
  const packet = () => JSON.parse(db.prepare("SELECT state_json FROM rooms WHERE room = ?1").get(room).state_json);
  return { db, dobj, sockets, room, call, packet };
}

test("relay skip/clear-queue enforce Bearer host auth (401/403/404)", async () => {
  const r = await makeRoom();
  let res = await r.call("skip", {});
  assert.equal(res.status, 401); assert.deepEqual(await res.json(), { error: "missing_relay_key" });
  res = await r.call("clear-queue", { authorization: "Bearer wrong-key" });
  assert.equal(res.status, 403); assert.deepEqual(await res.json(), { error: "invalid_relay_key" });
  r.db.prepare("UPDATE claims SET claim_expires_at = 1 WHERE room = ?1").run(r.room);
  res = await r.call("skip", { authorization: `Bearer ${KEY}` });
  assert.equal(res.status, 404); assert.deepEqual(await res.json(), { error: "room_not_claimed" });
  res = await r.call("skip", { authorization: `Bearer ${KEY}` }, "GET");
  assert.equal(res.status, 405, "GET must not skip");
});

test("relay skip hints the host socket; clear-queue wipes room_queue", async () => {
  const r = await makeRoom();
  const ws = { sent: [], send(m) { this.sent.push(JSON.parse(m)); }, close() {}, serializeAttachment() { return "{}"; }, deserializeAttachment() { return { role: "host", room: r.room }; } };
  r.sockets.push(ws);
  const res = await r.call("skip", { authorization: `Bearer ${KEY}` });
  assert.equal(res.status, 200);
  const hint = ws.sent.find((m) => m.type === "queue_skip_hint");
  assert.ok(hint, "host socket must receive a queue_skip_hint");
  r.db.prepare("INSERT INTO room_queue (id, video_id, title, artist, added_by, votes, added_at) VALUES (?1,'v1','t','a','x',0,1)").run("q1");
  r.db.prepare("INSERT INTO room_queue (id, video_id, title, artist, added_by, votes, added_at) VALUES (?1,'v2','t','a','x',0,1)").run("q2");
  const cleared = await r.call("clear-queue", { authorization: `Bearer ${KEY}` });
  assert.equal(cleared.status, 200);
  assert.equal(r.db.prepare("SELECT COUNT(*) AS n FROM room_queue").get().n, 0, "queue rows must be wiped");
});

test("relay room_title validation + ducking land in the packet", async () => {
  const r = await makeRoom();
  const pub = (body) => r.dobj.fetch(new Request(`https://relay.test/rooms/${r.room}/state`, {
    method: "POST", headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" }, body: JSON.stringify(body),
  }));
  let res = await pub({ status: "live", room_title: "x".repeat(121) });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "invalid_room_title" });
  res = await pub({ status: "live", room_title: 42 });
  assert.equal(res.status, 400);
  res = await pub({ status: "live", room_title: "Late Night LoFi", ducking: true });
  assert.equal(res.status, 200);
  assert.equal(r.packet().room_title, "Late Night LoFi");
  assert.equal(r.packet().ducking, true);
});

/* ---------------- OBS overlay: background + reactions ---------------- */

test("overlay.html: dark stage by default, transparent only under data-obs", () => {
  const html = read("web/overlay.html");
  assert.match(html, /background:\s*#0b0d14/, "normal browsers get the dark stage");
  assert.match(html, /html\[data-obs="1"\][\s\S]{0,120}background:\s*transparent/, "OBS flag goes transparent");
  assert.match(html, /\.now-playing\s*\{[^}]*min-width:\s*340px/s, "now-playing card is ~1.25x (min 340px)");
  assert.match(html, /\.reaction-layer\s*\{[^}]*z-index:\s*9999/s, "reactions float above everything");
  assert.ok(html.includes("Waiting for track…"), "idle state text present");
});

test("overlay.js: reactions default on; OBS detection + polled-reaction hook wired", () => {
  const js = read("web/overlay.js");
  assert.match(js, /params\.get\("reactions"\) !== "0"/, "floating emojis are guaranteed unless explicitly disabled");
  assert.match(js, /Boolean\(window\.obsstudio\)/, "v2.3.8: transparency gated on the real OBS bridge only");
  assert.ok(!/params\.get\("obs"\) === "1"/.test(js), "?obs=1 no longer forces transparency in a normal tab");
  assert.match(js, /document\.documentElement\.dataset\.obs = "1"/);
  assert.match(js, /typeof ovOnPolledReactions === "function"\) ovOnPolledReactions\(p\.reactions\)/,
    "applyStatePacket forwards the reactions ring to the fallback handler");
});

test("overlay polled reactions: silent first seed, then diff-spawn; WS-connected stays quiet", () => {
  const spawned = [];
  const sandbox = {
    console, Date,
    showReactions: true, room: "r1",
    ov: { wsConnected: false, lastPacket: { allow_spicy_emotes: false } },
    ALLOWED_REACTIONS: ["🔥", "❤️", "🍆"], PWA_SPICY_REACTIONS: ["🍆"],
    spawnFloatingEmoji: (e) => spawned.push(e),
    BroadcastChannel: class { constructor() {} postMessage() {} close() {} set onmessage(f) {} },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read("web/overlay-reactions.js"), sandbox, { filename: "overlay-reactions.js" });
  const poll = (list) => vm.runInContext(`ovOnPolledReactions(${JSON.stringify(list)})`, sandbox);
  poll([{ emoji: "🔥", at: 1 }]);
  assert.deepEqual(spawned, [], "first packet seeds the seen-set silently");
  poll([{ emoji: "🔥", at: 1 }, { emoji: "❤️", at: 2 }]);
  assert.deepEqual(spawned, ["❤️"], "only the unseen entry spawns");
  poll([{ emoji: "🍆", at: 3 }]);
  assert.deepEqual(spawned, ["❤️"], "spicy reactions stay gated without host opt-in");
  sandbox.ov.wsConnected = true;
  poll([{ emoji: "🔥", at: 9 }]);
  assert.deepEqual(spawned, ["❤️"], "WS-connected overlay defers to live events");
});