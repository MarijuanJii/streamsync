/**
 * StreamSync v2.4.3 regression tests (node:test, zero npm deps): the chat ring
 * buffer + `chat_history` join replay + public GET /room/:id/chat, instant
 * host-leave offline broadcast, uncached directory refresh, and the shell
 * wiring for the visible 12-language selector, VOD theme sync, mute pill,
 * extension thumbnail fallback and the v2.4.3 SW pin.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

/* ---------------- relay: chat ring buffer + history replay ---------------- */

function makeRingRoom(initial = []) {
  const store = new Map(Object.entries({ chat_ring: initial }));
  return {
    ctx: {
      storage: {
        get: async (k) => store.get(k),
        put: async (k, v) => { store.set(k, v); },
      },
      getWebSockets: () => [],
    },
  };
}

const flush = () => new Promise((res) => setImmediate(res));

test("ring buffer caps at CHAT_RING_MAX and replays to late joiners", async () => {
  const { CHAT_RING_MAX, readChatRing, pushChatRing, sendChatHistory } =
    await import("../relay/src/room-chat.ts");
  assert.equal(CHAT_RING_MAX, 25);
  const room = makeRingRoom();
  for (let i = 0; i < 30; i += 1) {
    pushChatRing(room, { type: "chat_msg", id: `m${i}`, sender: "u", text: `t${i}`, ts: i });
  }
  await flush(); await flush(); // fire-and-forget write settles
  const ring = await readChatRing(room);
  assert.equal(ring.length, 25, "ring keeps only the newest CHAT_RING_MAX");
  assert.equal(ring[0].text, "t5", "oldest five dropped");
  assert.equal(ring[24].text, "t29");
  const sent = [];
  await sendChatHistory(room, { send: (p) => sent.push(JSON.parse(p)) });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, "chat_history");
  assert.deepEqual(sent[0].messages.map((m) => m.text), ring.map((m) => m.text));
});

test("ring buffer never throws without a storage surface", async () => {
  const { readChatRing, pushChatRing, sendChatHistory } =
    await import("../relay/src/room-chat.ts");
  const bare = { ctx: {} };
  assert.deepEqual(await readChatRing(bare), []);
  pushChatRing(bare, { type: "chat_msg", id: "x", sender: "u", text: "t", ts: 0 });
  await flush();
  const sent = [];
  await sendChatHistory(bare, { send: (p) => sent.push(p) });
  assert.equal(sent.length, 0, "empty ring sends nothing");
});

test("GET /room/:id/chat returns the ring with no-store", async () => {
  const { handleChatHttp } = await import("../relay/src/room-chat-api.ts");
  const seed = [{ type: "chat_msg", id: "a", sender: "u", text: "hi", ts: 1 }];
  const res = await handleChatHttp(makeRingRoom(seed), "relay_room-1");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const body = await res.json();
  assert.equal(body.room_id, "relay_room-1");
  assert.deepEqual(body.messages, seed);
});

test("room.ts routes next|queue|chat|mod and delegates chat to room-chat-api", () => {
  const src = read("relay/src/room.ts");
  assert.match(src, /\(next\|queue\|chat\|mod\)/, "route regex covers the chat + mod endpoints");
  assert.match(src, /handleChatHttp/, "chat HTTP delegator present");
});

/* ---------------- relay: instant offline + uncached directory ---------------- */

test("host disconnect flips the room idle immediately (no grace wait)", () => {
  const src = read("relay/src/room-lifecycle.ts");
  assert.match(src, /transitionIdleAfterGrace\(r, Date\.now\(\)\)/);
  assert.ok(!src.includes("HOST_DISCONNECT_GRACE_MS"), "grace constant no longer imported");
});

test("directory listing is served with cache-control: no-store", () => {
  const src = read("relay/src/directory.ts");
  assert.match(src, /"cache-control": "no-store"/);
});

/* ---------------- shell wiring: languages, VOD theme, chat UX, SW ---------- */

const NATIVE_NAMES = ["English", "简体中文", "繁體中文", "Español", "Русский", "日本語",
  "한국어", "Deutsch", "Français", "Português (BR)", "Türkçe", "Bahasa Indonesia"];

test("web header exposes a 12-language selector with native names", () => {
  const html = read("web/index.html");
  assert.match(html, /<select id="lang-select"/);
  const i18n = read("web/i18n.js");
  for (const name of NATIVE_NAMES) assert.ok(i18n.includes(name), `native name: ${name}`);
});

test("VOD page syncs the saved accent theme via vod-theme.js", () => {
  const vod = read("web/vod.html");
  assert.match(vod, /src="vod-theme\.js"/);
  const src = read("web/vod-theme.js");
  assert.match(src, /ss_theme_v2/);
  assert.match(src, /--accent/);
});

test("chat card carries the mute pill; history backfill is dispatched", () => {
  const html = read("web/index.html");
  assert.match(html, /id="chat-mute-pill"/);
  const ux = read("web/chat-ux.js");
  assert.match(ux, /chatUpdateMutePill/);
  const chat = read("web/app-chat.js");
  assert.match(chat, /function handleChatHistory\(/);
  assert.match(read("web/sync-engine.js"), /chat_history/);
});

test("extension panel has a language selector and thumbnail fallback", () => {
  const i18n = read("extension/panel-i18n.js");
  for (const name of NATIVE_NAMES) assert.ok(i18n.includes(name), `native name: ${name}`);
  assert.match(read("extension/panel.html"), /panel-i18n\.js/);
  assert.match(read("extension/panel-nowplaying.js"), /onerror/);
  assert.match(JSON.parse(read("extension/manifest.json")).version, /^\d+\.\d+\.\d+$/, "manifest version is semver");
});

test("plugin header has a language selector backed by i18n.ts", () => {
  const src = read("plugin/stream-sync/i18n.ts");
  for (const name of NATIVE_NAMES) assert.ok(src.includes(name), `native name: ${name}`);
  assert.match(read("plugin/stream-sync/renderer-panel-header.ts"), /PLUGIN_LANGS/);
});

test("localized READMEs use the absolute hero banner URL", () => {
  const files = ["de", "es", "fr", "id", "ja", "ko", "pt-BR", "ru", "tr", "zh-CN", "zh-TW"]
    .map((l) => `docs/README.${l}.md`);
  for (const f of files) {
    const md = read(f);
    assert.ok(md.includes("(https://raw.githubusercontent.com/MarijuanJii/streamsync/main/web/hero-waveform.svg)"), `${f} uses the absolute hero URL`);
    assert.ok(!md.includes("](web/hero-waveform.svg)"), `${f} no longer uses the relative hero path`);
  }
});

test("service worker cache matches the manifest version and precaches vod-theme.js", () => {
  const sw = read("web/sw.js");
  const ver = JSON.parse(read("extension/manifest.json")).version; // single source of truth
  assert.ok(sw.includes(`CACHE_NAME = "streamsync-v${ver}"`), "sw cache matches the manifest version");
  assert.ok(sw.includes('"/vod-theme.js"'), "sw precaches /vod-theme.js");
});

test("v2.4.3 files stay within their LOC budgets and avoid innerHTML", () => {
  const budgets = [["extension/panel-i18n.js", 140], ["plugin/stream-sync/i18n.ts", 140],
    ["web/vod-theme.js", 120], ["tests/v243.test.mjs", 220]];
  for (const [f, max] of budgets) {
    const n = read(f).split("\n").length;
    assert.ok(n <= max, `${f} is ${n} lines (budget ${max})`);
  }
  for (const f of ["extension/panel-i18n.js", "plugin/stream-sync/i18n.ts", "web/vod-theme.js"]) {
    const src = read(f);
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function/.test(src), `${f} avoids HTML sinks`);
  }
});