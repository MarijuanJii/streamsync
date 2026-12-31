/* StreamSync v2.3.0 regression tests.
 * Covers: extension pending-load-sync helpers (the undefined-function bug),
 * paid-queue tipId idempotency, federated-directory origin allowlist +
 * Ed25519 primary registration, strict theme-hash parsing, the strict
 * daily-quota 429 banner predicate, and clean /r/<room> URLs. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { isDailyQuotaExceeded429 } from "../shared/errors.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");

/* ---------------- extension pending load sync ---------------- */

/** Fake media element good enough for findVideo() + tryPendingLoadSync(). */
function makeFakeVideo(overrides = {}) {
  return {
    tagName: "VIDEO",
    paused: true,
    muted: false,
    readyState: 2,
    currentTime: 0,
    playbackRate: 1,
    currentSrc: "https://x/y.mp4",
    playCalls: 0,
    pauseCalls: 0,
    play() { this.playCalls += 1; this.paused = false; return Promise.resolve(); },
    pause() { this.pauseCalls += 1; this.paused = true; },
    removeEventListener() {},
    addEventListener() {},
    ...overrides,
  };
}

/**
 * Load extension/content-core.js in a sandbox with stubbed DOM/timers so the
 * pending-load-sync helpers can be driven deterministically. Returns handles
 * to advance the fake clock and fire poll ticks.
 */
function loadContentCore({ video = null } = {}) {
  let fakeNow = 1_000_000;
  const intervals = new Map(); // id -> { fn, ms }
  let nextId = 1;
  const sandbox = {
    console,
    document: {
      querySelectorAll: (sel) => (video && sel === "video" ? [video] : []),
      querySelector: () => null,
      body: null,
    },
    window: { location: { hostname: "music.youtube.com", search: "", pathname: "/watch" } },
    navigator: {},
    URLSearchParams,
    Date: { now: () => fakeNow },
    setTimeout: (fn) => 0,
    clearTimeout: () => {},
    setInterval: (fn, ms) => { const id = nextId++; intervals.set(id, { fn, ms }); return id; },
    clearInterval: (id) => { intervals.delete(id); },
    // Globals the helpers touch that live in sibling content scripts.
    activeEchoTypes: new Set(),
    transitionMuted: false,
    userMuted: false,
    markPlaybackStarted: () => {},
    onPlayRejected: () => {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read("extension/content-core.js"), sandbox, { filename: "content-core.js" });

  return {
    sandbox,
    run(src) { return vm.runInContext(src, sandbox); },
    /** Advance the clock and fire every registered interval tick. */
    tick(ms = 500) {
      fakeNow += ms;
      for (const { fn } of [...intervals.values()]) fn();
    },
    intervalCount: () => intervals.size,
    now: () => fakeNow,
  };
}

test("pending load sync: start records target and polls until it lands", async () => {
  const video = makeFakeVideo();
  const h = loadContentCore({ video });
  h.run(`startPendingLoadSync({ videoId: "abcdefghijk", startSeconds: 42, play: true, createdAt: Date.now() })`);
  assert.equal(h.sandbox.pendingLoadSync.videoId, "abcdefghijk");
  assert.equal(h.intervalCount(), 1, "a 500ms poll timer must be running");

  // Poll tick: element matches (playerVideoId absent → id check skipped),
  // readyState ok → seek + play land immediately.
  h.tick(500);
  await Promise.resolve(); // let play() promise settle
  // +0.5s of dispatch elapsed → drift-adjusted seek lands at ~42.5s.
  assert.ok(video.currentTime >= 42 && video.currentTime <= 42.6, `must seek to startSeconds (+drift), got ${video.currentTime}`);
  assert.equal(video.playCalls, 1, "must resume playback");
  assert.equal(h.sandbox.pendingLoadSync, null, "landed target must be cleared");
  assert.equal(h.intervalCount(), 0, "poll timer must be stopped after landing");
});

test("pending load sync: transition mute is released on landing", async () => {
  const video = makeFakeVideo({ muted: true });
  const h = loadContentCore({ video });
  h.sandbox.transitionMuted = true;
  h.run(`startPendingLoadSync({ videoId: "abcdefghijk", startSeconds: 0, play: true, createdAt: Date.now() })`);
  h.tick(500);
  assert.equal(h.sandbox.transitionMuted, false, "transition mute flag must clear");
  assert.equal(video.muted, false, "element must be unmuted on landing (no explicit user mute)");
});

test("pending load sync: clearPendingLoadSync cancels target + timer", () => {
  const h = loadContentCore({ video: makeFakeVideo() });
  h.run(`startPendingLoadSync({ videoId: "abcdefghijk", startSeconds: 0, play: true, createdAt: Date.now() })`);
  assert.equal(h.intervalCount(), 1);
  h.run(`clearPendingLoadSync()`);
  assert.equal(h.sandbox.pendingLoadSync, null);
  assert.equal(h.intervalCount(), 0, "timer must be cleared");
});

test("pending load sync: deadline expires a never-landing target", () => {
  const h = loadContentCore({ video: null }); // findVideo() always null
  h.run(`startPendingLoadSync({ videoId: "abcdefghijk", startSeconds: 0, play: true, createdAt: Date.now() })`);
  for (let i = 0; i < 24; i++) h.tick(500); // 12s of ticks
  assert.equal(h.sandbox.pendingLoadSync, null, "target must be dropped after PENDING_LOAD_SYNC_MS");
  assert.equal(h.intervalCount(), 0, "poll timer must stop at the deadline");
});

test("pending load sync: play target accounts for elapsed dispatch time", async () => {
  const video = makeFakeVideo();
  const h = loadContentCore({ video });
  h.run(`startPendingLoadSync({ videoId: "abcdefghijk", startSeconds: 10, play: true, createdAt: Date.now() })`);
  h.tick(500); // +0.5s drift → seek to ~10.5s
  await Promise.resolve();
  assert.ok(video.currentTime >= 10.4 && video.currentTime <= 10.6, `drift-adjusted seek expected ~10.5, got ${video.currentTime}`);
});

/* ---------------- v2.3 overlay reaction fallback (BroadcastChannel) -------- */

/** Minimal same-origin channel mock: records names + posted messages. */
function makeChannelMock() {
  const instances = [];
  class BroadcastChannelMock {
    constructor(name) { this.name = name; this.onmessage = null; instances.push(this); }
    postMessage(msg) { (this.posted ||= []).push(msg); }
    close() { this.closed = true; }
  }
  return { BroadcastChannel: BroadcastChannelMock, instances };
}

/** Load web/overlay-reactions.js with stubbed overlay.js globals. */
function loadOverlayReactions({ wsConnected = false, lastPacket = null } = {}) {
  const spawned = [];
  const { BroadcastChannel, instances } = makeChannelMock();
  const sandbox = {
    console,
    Date,
    BroadcastChannel,
    showReactions: true,          // overlay.js config binding
    room: "room123",              // overlay.js config binding
    ov: { wsConnected, lastPacket },
    ALLOWED_REACTIONS: ["🔥", "❤️"],
    PWA_SPICY_REACTIONS: ["🍆"],
    spawnFloatingEmoji: (emoji) => spawned.push(emoji),
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read("web/overlay-reactions.js"), sandbox, { filename: "overlay-reactions.js" });
  return { instances, spawned };
}

test("overlay reaction fallback: BC message floats emoji while WS is down", () => {
  const h = loadOverlayReactions({ wsConnected: false });
  assert.equal(h.instances.length, 1);
  assert.equal(h.instances[0].name, "streamsync-reactions", "channel must be the plain shared name (v2.3.2)");
  h.instances[0].onmessage({ data: { type: "reaction", emoji: "🔥" } });
  assert.deepEqual(h.spawned, ["🔥"]);
});

test("overlay reaction fallback: live WS suppresses BC (no double spawn)", () => {
  const h = loadOverlayReactions({ wsConnected: true });
  h.instances[0].onmessage({ data: { type: "reaction", emoji: "🔥" } });
  assert.deepEqual(h.spawned, [], "WS is authoritative; BC must not duplicate");
});

test("overlay reaction fallback: spicy gate + identical-burst dedupe", () => {
  const h = loadOverlayReactions({ wsConnected: false, lastPacket: null });
  h.instances[0].onmessage({ data: { type: "reaction", emoji: "🍆" } }); // spicy, not opted in
  h.instances[0].onmessage({ data: { type: "reaction", emoji: "💣" } }); // not allowed
  assert.deepEqual(h.spawned, []);
  h.instances[0].onmessage({ data: { type: "reaction", emoji: "🔥" } });
  h.instances[0].onmessage({ data: { type: "reaction", emoji: "🔥" } }); // same burst <350ms
  assert.deepEqual(h.spawned, ["🔥"], "identical burst must spawn once");
});

test("overlay reaction fallback: PWA sender mirrors reactions on the shared channel", () => {
  const src = read("web/app-reactions.js");
  const fn = src.match(/function broadcastReactionLocally\(emoji\) \{[\s\S]*?\n\}/);
  assert.ok(fn, "app-reactions.js must define broadcastReactionLocally");
  assert.match(src, /function handleReaction\(msg\) \{[\s\S]{0,400}?broadcastReactionLocally\(emoji\);/,
    "handleReaction must mirror via broadcastReactionLocally");
  const { BroadcastChannel, instances } = makeChannelMock();
  const sandbox = { console, Date, BroadcastChannel, app: { room: "room456" } };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fn[0] + "\nbroadcastReactionLocally('🔥');", sandbox);
  assert.equal(instances.length, 1);
  assert.equal(instances[0].name, "streamsync-reactions", "v2.3.2: plain channel name, not per-room");
  assert.equal(instances[0].posted.length, 1);
  assert.equal(instances[0].posted[0].type, "reaction");
  assert.equal(instances[0].posted[0].emoji, "🔥");
  assert.ok(instances[0].closed, "sender must close the channel after posting");
});

test("overlay v2.3 wiring: preview backdrop, cover onerror, script + sw entries", () => {
  const overlayJs = read("web/overlay.js");
  assert.match(overlayJs, /params\.get\("preview"\) === "1"/, "?preview=1 must set the stage mode");
  assert.match(overlayJs, /el\.cover\.addEventListener\("error"/, "broken artwork must hide the cover");
  const overlayHtml = read("web/overlay.html");
  assert.ok(overlayHtml.includes('<script src="overlay-reactions.js"></script>'), "overlay must load the BC fallback");
  assert.match(overlayHtml, /html\[data-preview="1"\]/, "preview backdrop CSS must exist");
  assert.match(overlayHtml, /\.reaction-layer \{[\s\S]*?overflow: visible;[\s\S]*?z-index:/,
    "reaction layer must overflow visibly above the cards");
  const sw = read("web/sw.js");
  assert.ok(sw.includes('"/overlay-reactions.js"'), "service worker must precache overlay-reactions.js");
});

/* ---------------- v2.3 strict quota banner predicate + clean room URLs ---- */

test("quota banner: only an explicit daily_quota_exceeded 429 raises it", () => {
  assert.equal(isDailyQuotaExceeded429(429, '{"error":"daily_quota_exceeded","limit":95000,"resets_utc":"2026-12-31T00:00:00Z"}'), true);
  assert.equal(isDailyQuotaExceeded429(429, '{"error":"rate_limited"}'), false, "relay per-endpoint rate limit is not the quota banner");
  assert.equal(isDailyQuotaExceeded429(429, '{"error":"claim_rate_limited"}'), false);
  assert.equal(isDailyQuotaExceeded429(429, '{"error":"checkin_rate_limited"}'), false);
  assert.equal(isDailyQuotaExceeded429(429, "<html><head><title>Error 1015</title></head></html>"), false, "platform HTML page is not our signal");
  assert.equal(isDailyQuotaExceeded429(429, "not json at all"), false);
  assert.equal(isDailyQuotaExceeded429(200, '{"error":"daily_quota_exceeded"}'), false, "status must be 429");
  assert.equal(isDailyQuotaExceeded429(500, '{"error":"daily_quota_exceeded"}'), false);
});

test("web quota predicate mirrors shared/errors.ts; broad check gone from web/", () => {
  const core = read("web/app-core.js");
  assert.doesNotMatch(core, /isPlatformDailyLimit429/, "old broad predicate must be gone from the PWA");
  for (const f of ["web/sync-engine.js", "web/directory-ui.js"]) {
    const src = read(f);
    assert.doesNotMatch(src, /isPlatformDailyLimit429/, f + " must not use the old predicate");
    assert.match(src, /isDailyQuotaExceeded429\(/, f + " must call the strict predicate");
  }
  const fn = core.match(/const DAILY_QUOTA_EXCEEDED_ERROR = [\s\S]*?\n\}/);
  assert.ok(fn, "app-core.js must define the mirrored predicate");
  const sandbox = { JSON };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fn[0] + "\nglobalThis.check = isDailyQuotaExceeded429;", sandbox);
  const check = sandbox.check;
  const cases = [
    [429, '{"error":"daily_quota_exceeded","limit":95000}', true],
    [429, '{"error":"rate_limited"}', false],
    [429, "<html>1015</html>", false],
    [429, "nope", false],
    [200, '{"error":"daily_quota_exceeded"}', false],
  ];
  for (const [status, body, want] of cases) {
    assert.equal(check(status, body), want, `web mirror must answer ${want} for ${status} ${body}`);
    assert.equal(check(status, body), isDailyQuotaExceeded429(status, body), "web mirror ≡ shared implementation");
  }
});

test("clean room URLs: /r/<id> never duplicates ?room=; lobby collapse clears params", () => {
  const src = read("web/app-controls.js");
  const a = src.match(/function buildCurrentRoomUrl\(href, room, relayOrigin\) \{[\s\S]*?\n\}/);
  const b = src.match(/function buildLobbyUrl\(href\) \{[\s\S]*?\n\}/);
  assert.ok(a, "app-controls.js must define buildCurrentRoomUrl");
  assert.ok(b, "app-controls.js must define buildLobbyUrl");
  const DEFAULT_RELAY_ORIGIN = "https://streamsync-relay.streamsync-app.workers.dev";
  const sandbox = { URL, DEFAULT_RELAY_ORIGIN };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(a[0] + "\n" + b[0] + "\nglobalThis.cur = buildCurrentRoomUrl; globalThis.lobby = buildLobbyUrl;", sandbox);
  const { cur, lobby } = sandbox;
  assert.equal(cur("https://app.example/r/abc123", "abc123", DEFAULT_RELAY_ORIGIN), "https://app.example/r/abc123", "no duplicate ?room= on the short path");
  assert.equal(cur("https://app.example/r/abc123?room=abc123&relay=https%3A%2F%2Fx.test", "abc123", DEFAULT_RELAY_ORIGIN), "https://app.example/r/abc123", "legacy dupes + default relay are cleaned");
  assert.equal(cur("https://app.example/", "abc123", "https://custom.relay"), "https://app.example/?room=abc123&relay=https%3A%2F%2Fcustom.relay", "lobby keeps ?room= and non-default relay");
  assert.equal(cur("https://app.example/r/old", "new", DEFAULT_RELAY_ORIGIN), "https://app.example/r/new", "joining another room rewrites the path");
  assert.equal(lobby("https://app.example/r/abc?room=abc&stream=https%3A%2F%2Ftwitch.tv%2Fx"), "https://app.example/", "leaving collapses to the plain lobby URL");
  assert.equal(lobby("https://app.example/?room=abc&relay=x"), "https://app.example/", "legacy query links also collapse");
  assert.match(src, /history\.replaceState\(null, "", buildCurrentRoomUrl\(location\.href, room, origin\)\)/, "enterRoom must use the helper");
  assert.match(src, /history\.replaceState\(null, "", buildLobbyUrl\(location\.href\)\)/, "leaveRoom must use the helper");
});

test("?stream= deep link loads the watch-along card after room entry", () => {
  const src = read("web/app.js");
  assert.match(src, /params\.get\("stream"\)/, "boot must parse ?stream=");
  assert.match(src, /if \(streamParam\) loadStream\(streamParam, true\);/, "the deep link must load with override semantics");
  assert.ok(
    src.indexOf("enterRoom(roomParam") < src.indexOf("loadStream(streamParam"),
    "load must follow room entry (enterRoom resets the stream card synchronously)",
  );
});
