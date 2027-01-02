/**
 * v2.3.3 regression tests: Host Studio extension parity (master key, relay
 * origin, accent, Discord, listener toggles, duck level + Ctrl+Shift+D), VOD
 * Setlist Recorder formats, Saved Rooms quick list, Focus Mode #stream-pills
 * hiding, wireframe tabs / CTA / VOD-embed chrome. Real app-core.js + the new
 * classic scripts run in a vm sandbox with DOM stubs (v232 harness style).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { webcrypto } from "node:crypto";

const ROOT = new URL("..", import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), "utf8");
if (typeof URL.createObjectURL !== "function") {
  URL.createObjectURL = () => "blob:test";
  URL.revokeObjectURL = () => {};
}

/* ---------------- DOM-stub vm harness ---------------- */

function elStub(id) {
  return {
    id, value: "", checked: false, hidden: false, type: "", textContent: "", className: "", title: "",
    dataset: {}, children: [], listeners: {}, clicks: 0, submits: 0, attrs: {},
    addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); },
    fire(t, ev) { for (const fn of this.listeners[t] || []) fn(ev || { type: t }); },
    dispatchEvent(ev) { this.fire(ev.type, ev); return true; },
    setAttribute(k, v) { this.attrs[k] = v; }, appendChild(c) { this.children.push(c); return c; },
    removeChild(c) { this.children.splice(this.children.indexOf(c), 1); },
    get firstChild() { return this.children[0] ?? null; }, closest() { return null; },
    requestSubmit() { this.submits += 1; }, click() { this.clicks += 1; }, remove() {},
  };
}

const flush = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

const IDS = [
  "hs-key-out", "hs-key-gen", "hs-key-reveal", "hs-key-copy", "key-guard-slot",
  "hs-relay-origin", "hs-relay-save", "relay-input", "hs-accent",
  "hs-discord-url", "hs-discord-webhook", "hs-discord-save",
  "hs-allow-suggestions", "hs-allow-queue", "hs-spicy-emotes",
  "hs-max-queue-dur", "hs-sync-volume", "hs-duck-level", "hs-duck-level-label", "hs-duck-toggle",
  "hs-vod-record", "hs-vod-count", "hs-vod-export", "hs-vod-chapters-copy", "hs-vod-clear",
  "room-input", "join-form", "saved-rooms-list", "saved-rooms-card",
];

function loadV233({ confirmResult = true, seed = {} } = {}) {
  const els = Object.fromEntries(IDS.map((id) => [id, elStub(id)]));
  els["hs-duck-level"].value = "20"; // the HTML default shipped in index.html
  const store = new Map(), published = [], copied = [], statuses = [];
  const timers = { set: 0, clear: 0 }, docListeners = {};
  const sandbox = {
    console, crypto: webcrypto, TextEncoder, URL, Blob,
    Event: class FakeEvent { constructor(type) { this.type = type; } },
    setInterval: () => (timers.set += 1, 1), clearInterval: () => { timers.clear += 1; }, setTimeout: () => 0,
    document: {
      readyState: "complete",
      getElementById: (id) => els[id] ?? null,
      createElement: (tag) => elStub("<" + tag + ">"),
      addEventListener: (t, fn) => { (docListeners[t] ||= []).push(fn); },
      body: { appendChild() {} },
    },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    window: { confirm: () => confirmResult },
    StreamSyncHostKeyGuard: { readSavedKey: async () => "saved-master-secret", mount: (slot) => { sandbox.mountedSlot = slot; return Promise.resolve(); } },
    hsStatus: (msg, isErr) => statuses.push({ msg: String(msg), isErr: Boolean(isErr) }),
    hsPublish: async (body) => { published.push(JSON.parse(JSON.stringify(body))); return true; },
    hsLoadState: () => { try { return JSON.parse(store.get("streamsync-host-studio-v1")) || {}; } catch { return {}; } },
    hsSaveState: (patch) => store.set("streamsync-host-studio-v1", JSON.stringify(Object.assign(sandbox.hsLoadState(), patch))),
    copyWithFeedback: (btn, label, text) => copied.push({ btn: btn.id, text }),
  };
  sandbox.globalThis = sandbox;
  for (const [k, v] of Object.entries(seed)) store.set(k, String(v));
  vm.createContext(sandbox);
  vm.runInContext(read("web/app-core.js"), sandbox, { filename: "app-core.js" });
  const app = vm.runInContext("app", sandbox); // lexical binding — grab the live object
  app.room = "room77"; app.relayOrigin = "https://relay.test";
  app.player = { getVolume: () => 80, getCurrentTime: () => 65 };
  for (const f of ["app-host-parity.js", "app-vod-recorder.js", "app-saved-rooms.js"]) {
    vm.runInContext(read("web/" + f), sandbox, { filename: f });
  }
  return { sandbox, app, els, store, published, copied, statuses, timers, docListeners };
}

/* ---------------- master key ---------------- */

test("parity: Generate Host Key writes a 64-hex secret and re-mounts the guard", async () => {
  const h = loadV233();
  assert.equal(h.els["hs-key-out"].value, "", "fresh browser has no key yet");
  h.els["hs-key-gen"].fire("click");
  await flush();
  const key = h.store.get("streamsync-master-secret");
  assert.match(key, /^[0-9a-f]{64}$/, "32 random bytes rendered as hex");
  assert.equal(h.els["hs-key-out"].value, key);
  assert.equal(h.els["hs-key-out"].type, "text", "fresh key auto-revealed once for backup");
  assert.match(h.statuses.at(-1).msg, /Master key generated/);
  assert.equal(h.sandbox.mountedSlot, h.els["key-guard-slot"], "guard slot re-mounted after generating");
});

test("parity: overwrite confirm gate, reveal mask toggle, copy key", async () => {
  const denied = loadV233({ confirmResult: false, seed: { "streamsync-master-secret": "keep-me" } });
  denied.els["hs-key-gen"].fire("click");
  await flush();
  assert.equal(denied.store.get("streamsync-master-secret"), "keep-me", "confirm(false) keeps the old key");

  const h = loadV233({ seed: { "streamsync-master-secret": "abc123" } });
  assert.equal(h.els["hs-key-out"].value, "abc123");
  assert.equal(h.els["hs-key-out"].type, "password", "saved key renders masked at load");
  h.els["hs-key-reveal"].fire("click");
  assert.equal(h.els["hs-key-out"].type, "text");
  assert.equal(h.els["hs-key-reveal"].attrs["aria-pressed"], "true");
  h.els["hs-key-reveal"].fire("click");
  assert.equal(h.els["hs-key-out"].type, "password");
  assert.equal(h.els["hs-key-reveal"].attrs["aria-pressed"], "false");
  h.els["hs-key-copy"].fire("click");
  assert.deepEqual(h.copied.at(-1), { btn: "hs-key-copy", text: "abc123" });
});

/* ---------------- relay origin (real validateRelayOrigin from app-core) ---------------- */

test("parity: relay origin save runs the real validator and prefills the lobby input", () => {
  const h = loadV233();
  h.els["hs-relay-origin"].value = "http://127.0.0.1:8787";
  h.els["hs-relay-save"].fire("click");
  assert.equal(h.store.get("streamsync-relay-preferred"), "http://127.0.0.1:8787", "http allowed for loopback");
  assert.equal(h.els["relay-input"].value, "http://127.0.0.1:8787", "prefills the next join");
  for (const bad of ["https://1.2.3.4", "https://relay.example.com/deploy", "ftp://relay.example.com"]) {
    h.els["hs-relay-origin"].value = bad;
    h.els["hs-relay-save"].fire("click");
    assert.equal(h.store.get("streamsync-relay-preferred"), "http://127.0.0.1:8787", "rejected: " + bad);
    assert.ok(h.statuses.at(-1).isErr, "rejection surfaces an error status");
  }
  h.els["hs-relay-origin"].value = "https://relay.example.com";
  h.els["hs-relay-save"].fire("click");
  assert.equal(h.store.get("streamsync-relay-preferred"), "https://relay.example.com");
});

/* ---------------- accent + Discord ---------------- */

test("parity: accent picker publishes with #8b5cf6 fallback and persists state", async () => {
  const h = loadV233();
  h.els["hs-accent"].value = "#FF00AA"; h.els["hs-accent"].fire("change"); await flush();
  assert.deepEqual(h.published.at(-1), { accent_color: "#FF00AA" });
  assert.equal(JSON.parse(h.store.get("streamsync-host-studio-v1")).accent, "#FF00AA");
  h.els["hs-accent"].value = "not-a-color"; h.els["hs-accent"].fire("change"); await flush();
  assert.deepEqual(h.published.at(-1), { accent_color: "#8b5cf6" }, "bad color falls back to default violet");
});

test("parity: Discord invite + webhook validate, publish partial bodies, persist locally", async () => {
  const h = loadV233();
  const hook = "https://discord.com/api/webhooks/123456/" + "A".repeat(300);
  h.els["hs-discord-url"].value = "https://discord.gg/lofi";
  h.els["hs-discord-webhook"].value = hook;
  h.els["hs-discord-save"].fire("click"); await flush();
  assert.deepEqual(h.published.at(-1), { discord_url: "https://discord.gg/lofi", discord_webhook_url: hook.slice(0, 256) });
  assert.equal(h.store.get("streamsync-discord-webhook"), hook, "webhook kept in localStorage only");
  const before = h.published.length;
  h.els["hs-discord-webhook"].value = "https://evil.example.com/api/webhooks/1/x";
  h.els["hs-discord-save"].fire("click"); await flush();
  assert.equal(h.published.length, before, "non-discord webhook rejected");
  h.els["hs-discord-url"].value = "javascript:alert(1)";
  h.els["hs-discord-webhook"].value = "";
  h.els["hs-discord-save"].fire("click"); await flush();
  assert.equal(h.published.length, before, "non-http(s) invite rejected");
  const restored = loadV233({ seed: { "streamsync-discord-webhook": hook } });
  assert.equal(restored.els["hs-discord-webhook"].value, hook, "webhook restored into the masked input");
});

/* ---------------- listener controls ---------------- */

test("parity: listener toggles, max-queue clamp (0 = no cap) and volume sync publish", async () => {
  const h = loadV233();
  h.els["hs-allow-suggestions"].checked = true; h.els["hs-allow-suggestions"].fire("change"); await flush();
  assert.deepEqual(h.published.at(-1), { allow_suggestions: true });
  h.els["hs-spicy-emotes"].checked = false; h.els["hs-spicy-emotes"].fire("change"); await flush();
  assert.deepEqual(h.published.at(-1), { allow_spicy_emotes: false });
  h.els["hs-max-queue-dur"].value = "999999"; h.els["hs-max-queue-dur"].fire("change"); await flush();
  assert.deepEqual(h.published.at(-1), { max_queue_duration_s: 86400 }, "clamped to the 24h ceiling");
  assert.equal(h.els["hs-max-queue-dur"].value, "86400", "input snaps to the clamped value");
  h.els["hs-max-queue-dur"].value = "-3"; h.els["hs-max-queue-dur"].fire("change"); await flush();
  assert.deepEqual(h.published.at(-1), { max_queue_duration_s: 0 }, "non-positive means no cap");
  h.els["hs-sync-volume"].checked = true; h.els["hs-sync-volume"].fire("change"); await flush();
  assert.deepEqual(h.published.at(-1), { host_volume: 0.8 }, "publishes host volume / 100");
  h.els["hs-sync-volume"].checked = false; h.els["hs-sync-volume"].fire("change"); await flush();
  assert.deepEqual(h.published.at(-1), { host_volume: 1 });
});

test("parity: duck level is host-local and Ctrl+Shift+D flips the duck toggle", async () => {
  const h = loadV233();
  assert.equal(h.els["hs-duck-level-label"].textContent, "20%", "HTML default survives a fresh restore");
  h.els["hs-duck-level"].value = "35"; h.els["hs-duck-level"].fire("input");
  assert.equal(h.store.get("streamsync-duck-level"), "35");
  assert.equal(h.els["hs-duck-level-label"].textContent, "35%");
  assert.equal(h.published.length, 0, "duck level never publishes — host-local only");
  const restored = loadV233({ seed: { "streamsync-duck-level": "55" } });
  assert.equal(restored.els["hs-duck-level"].value, "55", "saved duck level restores");

  const keydown = h.docListeners.keydown[0];
  const duck = h.els["hs-duck-toggle"];
  let prevented = 0;
  const ev = { ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, key: "D",
    target: { tagName: "BODY" }, preventDefault: () => { prevented += 1; } };
  keydown(ev);
  assert.equal(duck.checked, true, "Ctrl+Shift+D flips Auto-Duck");
  assert.equal(prevented, 1);
  keydown({ ...ev, target: { tagName: "INPUT" } });
  assert.equal(duck.checked, true, "typing in a field must not toggle duck");
  keydown({ ...ev, ctrlKey: false });
  assert.equal(duck.checked, true, "plain D does nothing");
});

/* ---------------- VOD Setlist Recorder ---------------- */

test("VOD recorder: chapter timestamps, dedupe, export shape, copy + clear", () => {
  const h = loadV233();
  const fmt = h.sandbox.hvrFormatChapterTimestamp;
  assert.equal(fmt(0), "00:00");
  assert.equal(fmt(65), "01:05");
  assert.equal(fmt(3661), "01:01:01");
  assert.equal(fmt(-4), "00:00");
  h.app.lastPacket = { video_id: "vidA", artist: "Artist A", title: "Track One", status: "live" };
  h.sandbox.hvrRecordTransition();
  h.sandbox.hvrRecordTransition(); // deduped by videoId|status
  assert.equal(h.els["hs-vod-count"].textContent, "1 transition recorded");
  h.app.lastPacket = { video_id: "vidA", artist: "Artist A", title: "Track One", status: "paused" };
  h.sandbox.hvrRecordTransition(); // paused → never captured as a live event
  h.app.lastPacket = { video_id: "vidB", artist: null, title: "Sole Title", status: "live" };
  h.sandbox.hvrRecordTransition();
  h.sandbox.hvrRecordTransition(); // consecutive duplicate chapter line dropped
  assert.equal(h.sandbox.hvrBuildChapters(), "01:05 Artist A - Track One\n01:05 Sole Title");
  const payload = JSON.parse(h.sandbox.hvrExportSetlist());
  assert.equal(payload.v, 1);
  assert.equal(payload.room, "room77");
  assert.ok(Number.isSafeInteger(Date.parse(payload.recorded_at)));
  assert.deepEqual(payload.events.map((e) => e.video_id), ["vidA", "vidB"]);
  assert.equal(payload.events[0].at_ms, 65000, "player position in ms");
  assert.equal(typeof payload.events[0].recorded_at, "number");
  h.els["hs-vod-chapters-copy"].fire("click");
  assert.deepEqual(h.copied.at(-1), { btn: "hs-vod-chapters-copy", text: payload.chapters });
  h.els["hs-vod-record"].checked = true; h.els["hs-vod-record"].fire("change");
  assert.equal(h.timers.set, 1, "recording starts the 1s poll");
  h.els["hs-vod-record"].checked = false; h.els["hs-vod-record"].fire("change");
  assert.equal(h.timers.clear, 1);
  h.els["hs-vod-clear"].fire("click");
  assert.equal(h.sandbox.hvrBuildChapters(), "");
  assert.equal(h.els["hs-vod-count"].textContent, "0 transitions recorded");
});

test("VOD recorder: export button downloads setlist.json via Blob", () => {
  const h = loadV233();
  h.app.lastPacket = { video_id: "vidX", artist: "X", title: "Y", status: "live" };
  h.sandbox.hvrRecordTransition();
  let anchor = null;
  h.sandbox.document.createElement = (tag) => (anchor = elStub(tag));
  h.els["hs-vod-export"].fire("click");
  assert.ok(anchor, "export creates an <a> download anchor");
  assert.equal(anchor.download, "setlist.json");
  assert.match(anchor.href, /^blob:/);
  assert.equal(anchor.clicks, 1);
  assert.match(h.statuses.at(-1).msg, /Exported setlist\.json \(1 events\)/);
});

/* ---------------- Saved Rooms / Friends quick list ---------------- */

test("saved rooms: LS persistence, 12-cap, default-relay omission, pill join/remove", () => {
  const h = loadV233();
  const DEF = vm.runInContext("DEFAULT_RELAY_ORIGIN", h.sandbox);
  const save = h.sandbox.StreamSyncSavedRooms.save;
  assert.equal(h.els["saved-rooms-card"].hidden, true, "empty list hides the card at load");
  save("room77", DEF); // default relay → stored without a relay field value
  save("lofi-beats", "https://relay.test");
  let entries = JSON.parse(h.store.get("streamsync-saved-rooms"));
  assert.deepEqual(entries, [{ room: "lofi-beats", relay: "https://relay.test" }, { room: "room77", relay: "" }],
    "newest first; default relay stored empty");
  save("Bad Room!", "https://relay.test"); // fails ROOM_ID_RE
  assert.equal(JSON.parse(h.store.get("streamsync-saved-rooms")).length, 2);
  for (let i = 0; i < 14; i++) save("room" + String(i).padStart(2, "0"), DEF);
  save("party-night", "https://relay.test");
  entries = JSON.parse(h.store.get("streamsync-saved-rooms"));
  assert.equal(entries.length, 12, "capped at 12 entries");
  assert.equal(entries[0].room, "party-night", "most recent join wins the top slot");

  h.sandbox.StreamSyncSavedRooms.render();
  const list = h.els["saved-rooms-list"];
  assert.equal(h.els["saved-rooms-card"].hidden, false);
  assert.equal(list.children.length, 12);
  const pill = list.children[0];
  assert.equal(pill.className, "saved-room-pill");
  assert.equal(pill.children[0].className, "saved-room-join");
  assert.equal(pill.children[0].textContent, "🏠 party-night @relay.test", "custom relay shown as @host");
  assert.equal(pill.children[1].className, "saved-room-remove");
  assert.equal(pill.children[1].textContent, "×");
  assert.equal(pill.children[1].attrs["aria-label"], "Forget party-night");
  pill.children[0].fire("click"); // 1-click Join
  assert.equal(h.els["room-input"].value, "party-night");
  assert.equal(h.els["relay-input"].value, "https://relay.test");
  assert.equal(h.els["join-form"].submits, 1, "join submits the lobby form");
  list.children[0].children[1].fire("click"); // Remove
  entries = JSON.parse(h.store.get("streamsync-saved-rooms"));
  assert.ok(!entries.some((e) => e.room === "party-night"));
  assert.equal(list.children.length, 11);
});

test("saved rooms: corrupt localStorage never throws and hides the card", () => {
  const h = loadV233({ seed: { "streamsync-saved-rooms": "{not json" } });
  assert.equal(h.els["saved-rooms-card"].hidden, true);
  assert.equal(h.els["saved-rooms-list"].children.length, 0);
});

/* ---------------- Focus Mode + chrome statics ---------------- */

test("Focus Mode hides #stream-pills but keeps player + chat visible", () => {
  const css = read("web/style.css");
  const block = css.match(/#room-view\.focus-mode[\s\S]*?\{ display: none !important; \}/);
  assert.ok(block, "focus-mode hide list exists");
  assert.ok(block[0].includes("#stream-pills"), "external stream pill buttons hidden in Focus Mode");
  assert.ok(!block[0].includes("yt-player") && !block[0].includes("stream-chat-wrap"),
    "live player and open chat are never hidden");
});

test("wireframe tab pills, prominent Host CTA, single VOD entry point", () => {
  const css = read("web/style.css");
  assert.ok(css.includes("border: 1.5px solid color-mix(in srgb, var(--accent) 55%, transparent);"),
    "tab pills are wireframe theme-accent outlines");
  const active = css.match(/\.main-tab\[aria-selected="true"\]\s*\{([\s\S]*?)\}/);
  assert.ok(active && active[1].includes("background: transparent") && !/background:\s*var\(--accent\)/.test(active[1]),
    "active tab never gets a solid accent fill");
  const html = read("web/index.html");
  const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
  assert.ok(!/vod/i.test(header), "duplicate header VOD Replay link removed");
  assert.match(html, /id="btn-host-room" class="[^"]*btn-host-cta"/, "prominent Host a Room CTA kept its id");
  assert.ok(html.includes('data-src="/vod.html?embed=1"'), "VOD tab loads the embed URL");
  for (const f of ["app-host-parity.js", "app-playlist-import.js", "app-vod-recorder.js", "app-saved-rooms.js"]) {
    assert.ok(html.includes('<script src="/' + f + '" defer></script>'), "index.html loads " + f);
  }
  const vod = read("web/vod.html");
  assert.ok(vod.includes('get("embed") === "1"') && vod.includes('classList.add("vod-embed")'),
    "vod.html flags embed mode on ?embed=1");
  assert.match(css, /html\.vod-embed \.app-header,[\s\S]{0,60}display: none;/, "embed mode hides lobby chrome");
});

test("service worker cache matches the manifest version and precaches the four new scripts", () => {
  const sw = read("web/sw.js");
  assert.ok(sw.includes(`CACHE_NAME = "streamsync-v${JSON.parse(read("extension/manifest.json")).version}"`), "sw cache matches the manifest version");
  for (const f of ["app-host-parity.js", "app-playlist-import.js", "app-vod-recorder.js", "app-saved-rooms.js"]) {
    assert.ok(sw.includes('"/' + f + '"'), "sw precaches /" + f);
  }
});