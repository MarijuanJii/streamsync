/**
 * Pass-3 modularization tests (node:test, zero npm deps).
 * Covers the extracted web modules (sync-engine / player-embed / queue-ui /
 * directory-ui), the pass-3 extension modules (panel + background clusters),
 * host-file size targets, dynamic-HTML/eval hygiene, and unit tests for the
 * pure functions of the new modules via vm-isolated classic-script realms.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
// wc -l semantics: a trailing newline does not add a phantom line.
const lineCount = (src) => src.trimEnd().split("\n").length;

/* ---------------- hygiene scan ---------------- */

const FORBIDDEN = [/innerHTML/, /outerHTML/, /insertAdjacentHTML/, /\beval\s*\(/, /new Function/];

// Strip string literals first (protects URLs like https://…), then comments,
// so a comment mentioning e.g. "no innerHTML" is not mistaken for code usage.
const codeOnly = (s) => s
  .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""')
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\/\/[^\n]*/g, "");

function moduleHygiene(rel) {
  const src = read(rel);
  const loc = lineCount(src);
  assert.ok(loc <= 350, `${rel} is ${loc} LOC (cap 350)`);
  const code = codeOnly(src);
  for (const re of FORBIDDEN) assert.ok(!re.test(code), `${rel} uses forbidden pattern ${re}`);
  assert.doesNotThrow(() => new vm.Script(src, { filename: rel }), `${rel} must parse`);
  return src;
}

function assertTagOrder(html, files, prefix = "") {
  const idx = files.map((f) => html.indexOf(`src="${prefix}${f}"`));
  assert.ok(idx.every((i) => i > -1), `missing script tag for ${files.filter((_, k) => idx[k] < 0)}`);
  assert.deepEqual(idx, [...idx].sort((a, b) => a - b), "script tags out of order");
}

/* ---------------- web modules: wiring + hygiene ---------------- */

const WEB_MODULES = {
  "web/sync-engine.js": ["serverNow", "connectWs", "pollOnce", "targetPosFor", "syncToPacket"],
  "web/player-embed.js": ["jumpUrlFor", "parseStreamUrl", "loadStream", "clamp01", "followTargetVolume"],
  "web/queue-ui.js": ["renderQueue", "recordSessionTrack", "renderSessionHistory"],
  "web/directory-ui.js": ["normalizeDirectoryTag", "tagLabelFor", "loadDirectory", "renderTagChips", "joinRandomRoom"],
};

test("web pass-3 modules are small, safe and load before app.js", () => {
  for (const [rel, names] of Object.entries(WEB_MODULES)) {
    const src = moduleHygiene(rel);
    for (const n of names) assert.match(src, new RegExp(`function ${n}\\b`), `${rel} missing ${n}`);
  }
  assertTagOrder(read("web/index.html"),
    ["sync-engine.js", "player-embed.js", "queue-ui.js", "directory-ui.js", "app.js"], "/");
  // Moved functions must not linger in app.js (single definition per realm).
  assert.doesNotMatch(codeOnly(read("web/app.js")), /^function (targetPosFor|parseStreamUrl|renderQueue|loadDirectory)\b/m);
});

/* ---------------- extension modules: wiring + hygiene ---------------- */

const EXT_MODULES = {
  "extension/panel-friends.js": ["bindFriendsControls"],
  "extension/panel-history.js": ["renderSessionHistory", "updateAutoplayHint", "bindSessionHistoryControls"],
  "extension/panel-nowplaying.js": ["renderNowPlaying", "tickNowPlaying", "npBarSeek", "bindNowPlaying"],
  "extension/panel-lyrics.js": ["parseLrc", "fetchLyricsFromLrclib", "renderLyrics", "updateLyricHighlight"],
  "extension/panel-reactions.js": ["renderReactions", "liveHostAllow", "renderSuggestions", "sendSuggestion"],
  "extension/panel-status.js": ["buildTagSelect", "renderSettings", "exportVod", "copyChapters", "renderConnPill", "renderStatusLine"],
  "extension/bg-playlist.js": ["extractPlaylistId", "fetchPlaylistTracks", "importPlaylistUrl"],
  "extension/bg-directory.js": ["directoryCheckin", "startDirectoryTimer", "fetchDirectory"],
  "extension/bg-vod.js": ["recordVodTransition", "buildVodChapters", "exportVodSetlist"],
  "extension/bg-suggestions.js": ["resolveSuggestion", "suggestTrack", "sendReaction"],
  "extension/bg-storage.js": ["getSettings", "saveSettings", "hostQueueSig", "restoreHostQueue"],
};

test("extension pass-3 modules are small, safe and wired in", () => {
  for (const [rel, names] of Object.entries(EXT_MODULES)) {
    const src = moduleHygiene(rel);
    for (const n of names) assert.match(src, new RegExp(`function ${n}\\b`), `${rel} missing ${n}`);
  }
  // bg-commands.js is the message router: no top-level functions, one listener.
  const cmds = moduleHygiene("extension/bg-commands.js");
  assert.match(cmds, /runtime\.onMessage\.addListener/);

  assertTagOrder(read("extension/panel.html"),
    ["panel-friends.js", "panel-history.js", "panel-lyrics.js", "panel-nowplaying.js",
      "panel-reactions.js", "panel-status.js", "panel.js"]);

  const bg = read("extension/background.js");
  const args = bg.match(/importScripts\(([^)]*)\)/)[1].split(",").map((s) => s.trim().replace(/'/g, ""));
  assert.equal(args.at(-1), "bg-commands.js", "router must load last");
  for (const m of ["bg-relay.js", "bg-playback.js", "bg-tabs.js", "bg-storage.js", "bg-playlist.js",
    "bg-directory.js", "bg-vod.js", "bg-suggestions.js"]) assert.ok(args.includes(m), `importScripts missing ${m}`);
});

test("host files slimmed to pass-3 targets", () => {
  const loc = (p) => lineCount(read(p));
  assert.ok(loc("extension/panel.js") <= 799, `panel.js ${loc("extension/panel.js")} > 799`);
  assert.ok(loc("extension/background.js") <= 999, `background.js ${loc("extension/background.js")} > 999`);
  assert.ok(loc("web/app.js") <= 1700, `app.js ${loc("web/app.js")} > 1700 (was 2545)`);
});

/* ---------------- unit tests: web pure functions (vm realm) ---------------- */

function loadWebRealm() {
  const sb = {
    app: { clockOffsetMs: 0, maxVolumePct: 100, followHostVolume: false },
    console,
    navigator: { userAgent: "Linux x86_64", platform: "Linux" }, // non-iOS
    VIDEO_ID_RE: /^[A-Za-z0-9_-]{11}$/, // lives in app.js/vod.js on the real page
    URL, // vm contexts lack Node's global URL; parseStreamUrl needs it
  };
  vm.createContext(sb);
  for (const f of ["sync-engine.js", "player-embed.js", "queue-ui.js", "directory-ui.js"]) {
    vm.runInContext(read(`web/${f}`), sb, { filename: f });
  }
  return sb;
}

test("sync-engine: targetPosFor drift tiers and fallbacks", () => {
  const sb = loadWebRealm();
  assert.equal(sb.targetPosFor(null), null);
  assert.equal(sb.targetPosFor({ pos: "12" }), null); // non-numeric pos
  assert.equal(sb.targetPosFor({ pos: 5, is_playing: false }), 5); // paused → raw pos
  assert.equal(sb.targetPosFor({ pos: -3, status: "paused" }), 0); // clamped at 0
  assert.equal(sb.targetPosFor({ pos: 7, is_playing: true, status: "live" }), 7); // no stamp → raw fallback
  const live = sb.targetPosFor({ pos: 10, is_playing: true, status: "live", server_stamp: Date.now() });
  assert.ok(live >= 10 && live < 12, `live target drifted out of window: ${live}`);
});

test("player-embed: clamp01 + followTargetVolume ceiling math", () => {
  const sb = loadWebRealm();
  assert.equal(sb.clamp01(-0.5), 0);
  assert.equal(sb.clamp01(1.7), 1);
  assert.equal(sb.clamp01(0.42), 0.42);
  sb.app.maxVolumePct = 80;
  assert.equal(sb.followTargetVolume({ host_volume: 0.5 }), 0.8); // follow off → ceiling
  sb.app.followHostVolume = true;
  assert.equal(sb.followTargetVolume({ host_volume: 0.5 }), 0.4); // ceiling × host volume
  assert.equal(sb.followTargetVolume(null), 0.8); // no packet → ceiling
});

test("directory-ui: legacy tag normalization + labels", () => {
  const sb = loadWebRealm();
  assert.equal(sb.normalizeDirectoryTag("study"), "lofi");
  assert.equal(sb.normalizeDirectoryTag("hip-hop"), "hiphop");
  assert.equal(sb.normalizeDirectoryTag(7), 7); // non-strings pass through
  assert.equal(sb.tagLabelFor("chill"), "🎧 Chill");
  assert.equal(sb.tagLabelFor("new-tag"), "New tag");
  assert.equal(sb.tagLabelFor(""), "");
});

test("player-embed: jumpUrlFor + parseStreamUrl accept/reject rules", () => {
  const sb = loadWebRealm();
  assert.equal(sb.jumpUrlFor({ kind: "twitch", value: "chan" }), "https://twitch.tv/chan");
  assert.equal(sb.jumpUrlFor({ kind: "youtube", value: "abcdefghijk" }), "https://www.youtube.com/watch?v=abcdefghijk");
  assert.equal(sb.jumpUrlFor(null), null);
  // Field-level asserts: strict deepEqual compares prototypes, and objects
  // built inside the vm realm have a different Object.prototype than this one.
  const tw = sb.parseStreamUrl("https://www.twitch.tv/xqcow");
  assert.equal(tw?.kind, "twitch");
  assert.equal(tw?.value, "xqcow");
  const yt = sb.parseStreamUrl("watch https://youtu.be/abcdefghijk now");
  assert.equal(yt?.kind, "youtube");
  assert.equal(yt?.value, "abcdefghijk");
  const kk = sb.parseStreamUrl("https://kick.com/someone_one");
  assert.equal(kk?.kind, "kick");
  assert.equal(kk?.value, "someone_one");
  assert.equal(sb.parseStreamUrl("http://www.youtube.com/watch?v=abcdefghijk"), null); // https only
  assert.equal(sb.parseStreamUrl("https://vimeo.com/123"), null); // unsupported host
});

/* ---------------- unit test: bg-storage with stubbed chrome + queue ---------------- */

test("bg-storage: settings defaults, patch merge and queue signature", async () => {
  const store = {};
  const sb = {
    DEFAULT_RELAY_ORIGIN: "https://relay.example", // host global, declared above importScripts
    console,
    queue: [], // background.js live queue mirror
    ext: { storage: { local: {
      get: async (k) => (k in store ? { [k]: store[k] } : {}),
      set: async (obj) => Object.assign(store, obj),
    } } },
  };
  vm.createContext(sb);
  vm.runInContext(read("extension/bg-storage.js"), sb, { filename: "bg-storage.js" });

  const defs = await sb.getSettings();
  assert.equal(defs.relayOrigin, "https://relay.example");
  assert.equal(defs.mode, "off");
  const next = await sb.saveSettings({ mode: "host", nickname: "Ty" });
  assert.equal(next.mode, "host");
  assert.equal(next.nickname, "Ty");
  assert.equal((await sb.getSettings()).nickname, "Ty"); // patch persisted
  sb.queue = [{ video_id: "abc", title: "T" }];
  assert.equal(sb.hostQueueSig(), '[["abc","T",""]]');
});
