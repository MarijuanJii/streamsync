/**
 * StreamSync v2.4.1 regression tests (node:test, zero npm deps): rich chat
 * frame fields — closed platform enum with "music" fallback, reply_to
 * sanitizing (32/50-char caps, empty replies dropped), optional room_id via
 * validateRoomId — plus the max-5-per-message emote render cap and 12-language
 * (24 bundle) locale key parity. Node strips TS types natively, so the .ts
 * modules are imported directly.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { handleChat } from "../relay/src/room-chat.ts";
import {
  CHAT_PLATFORMS, CHAT_REPLY_SENDER_MAX, CHAT_REPLY_SNIPPET_MAX,
  isChatPlatform, normalizeChatPlatform, sanitizeReplyTo,
} from "../shared/chat-fields.ts";
import { validateRoomId } from "../shared/room-id.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const T0 = Date.UTC(2026, 0, 1, 12, 0, 0); // fixed epoch for deterministic fakes

/* ---------------- platform enum (shared/chat-fields.ts) ---------------- */

test("platform enum is exactly the four allowlisted tags", () => {
  assert.deepEqual([...CHAT_PLATFORMS], ["twitch", "youtube", "kick", "music"]);
  for (const p of CHAT_PLATFORMS) assert.equal(isChatPlatform(p), true, `"${p}" is a valid platform`);
  for (const bad of ["discord", "Twitch", "MUSIC", "", " ", 42, null, undefined, {}, []]) {
    assert.equal(isChatPlatform(bad), false, `${JSON.stringify(bad)} must not validate`);
  }
});

test("normalizeChatPlatform passes the enum through and falls back to music", () => {
  for (const p of CHAT_PLATFORMS) assert.equal(normalizeChatPlatform(p), p);
  // Pre-v2.4.1 clients never send the field: missing/invalid → "music".
  for (const bad of [undefined, null, "", "Twitch", "tiktok", 7, {}, []]) {
    assert.equal(normalizeChatPlatform(bad), "music", `${JSON.stringify(bad)} falls back to "music"`);
  }
});

/* ---------------- reply_to sanitizing (shared/chat-fields.ts) ---------------- */

test("sanitizeReplyTo drops non-objects and contentless replies", () => {
  for (const bad of [null, undefined, "reply", 42, true, [], [{ sender: "a" }]]) {
    assert.equal(sanitizeReplyTo(bad), null, `${JSON.stringify(bad)} is not a reply object`);
  }
  assert.equal(sanitizeReplyTo({}), null, "empty object → no visible content → dropped");
  assert.equal(sanitizeReplyTo({ sender: "  ", snippet: "\t\u2007 " }), null, "whitespace-only fields collapse to empty → dropped");
});

test("sanitizeReplyTo caps sender at 32 and snippet at 50 chars", () => {
  const reply = sanitizeReplyTo({ sender: "s".repeat(CHAT_REPLY_SENDER_MAX + 40), snippet: "x".repeat(CHAT_REPLY_SNIPPET_MAX + 40) });
  assert.equal(reply.sender.length, CHAT_REPLY_SENDER_MAX);
  assert.equal(reply.snippet.length, CHAT_REPLY_SNIPPET_MAX);
  assert.equal(reply.sender, "s".repeat(CHAT_REPLY_SENDER_MAX));
  assert.equal(reply.snippet, "x".repeat(CHAT_REPLY_SNIPPET_MAX));
});

test("sanitizeReplyTo strips @ mentions and control chars like chat text", () => {
  const reply = sanitizeReplyTo({ sender: "  cool\u0001 viewer  ", snippet: "@here loud\t\n quote " });
  assert.deepEqual(reply, { sender: "cool viewer", snippet: "here loud quote" });
});

/* ---------------- optional room_id (shared/room-id.ts) ---------------- */

test("validateRoomId accepts the SPEC shape and rejects everything else", () => {
  assert.equal(validateRoomId("abc-123_XY".toLowerCase()), "abc-123_xy");
  assert.equal(validateRoomId("MixedCase"), "mixedcase", "ids are lowercased, not rejected");
  for (const bad of [null, undefined, "", "ab", "a".repeat(33), "bad id!", "emoji🎉", 42, {}]) {
    assert.equal(validateRoomId(bad), null, `${JSON.stringify(bad)} is not a valid room id`);
  }
});

/* ---------------- chat frame passthrough (relay/src/room-chat.ts) ---------------- */

function makeChatRoom(packet) {
  const sockets = [];
  return {
    sockets, // no SQL surface exists here at all: chat is ephemeral by construction
    ctx: { getWebSockets: () => sockets },
    getRoomRow: (room) => (packet === null ? null : { room, seq: 1, state_json: JSON.stringify(packet), started_at: T0, live_expires_at: T0 }),
  };
}

function makeChatSocket(room) {
  const sent = [];
  return {
    sent,
    att: { room, connected_at: T0 },
    deserializeAttachment() { return this.att; },
    serializeAttachment(att) { this.att = att; },
    send(payload) { sent.push(JSON.parse(payload)); },
  };
}

test("chat frame: valid platform + room_id + reply_to ride along on chat_msg", async () => {
  const room = makeChatRoom(null); // no published row → defaults to open
  const ws = makeChatSocket("r1");
  room.sockets.push(ws);
  await handleChat(room, ws, "gm chat", "viewer", "twitch", "Relay_Room-9", { sender: "host", snippet: "welcome" });
  assert.equal(ws.sent.length, 1);
  const msg = ws.sent[0];
  assert.equal(msg.type, "chat_msg");
  assert.equal(msg.platform, "twitch");
  assert.equal(msg.room_id, "relay_room-9", "room_id is lowercased through validateRoomId");
  assert.deepEqual(msg.reply_to, { sender: "host", snippet: "welcome" });
});

test("chat frame: invalid optional fields are dropped silently, never rejected", async () => {
  const room = makeChatRoom(null);
  const ws = makeChatSocket("r2");
  room.sockets.push(ws);
  await handleChat(room, ws, "hello", "fan", "not-a-platform", "bad id!", { sender: "", snippet: "" });
  assert.equal(ws.sent.length, 1, "invalid optional fields must not block the message");
  const msg = ws.sent[0];
  assert.equal(msg.platform, "music", "unknown platform falls back to music");
  assert.ok(!("room_id" in msg), "invalid room_id is omitted entirely");
  assert.ok(!("reply_to" in msg), "contentless reply_to is omitted entirely");
});

test("chat frame: pre-v2.4.1 callers (no extra args) still broadcast", async () => {
  const room = makeChatRoom(null);
  const ws = makeChatSocket("r3");
  room.sockets.push(ws);
  await handleChat(room, ws, "old client message", "legacy");
  assert.equal(ws.sent.length, 1);
  assert.equal(ws.sent[0].platform, "music");
  assert.ok(!("room_id" in ws.sent[0]) && !("reply_to" in ws.sent[0]));
});

/* ---------------- max-5 emote cap (web/emote-catalog.js) ---------------- */

function loadEmotes() {
  const document = {
    createDocumentFragment: () => ({ children: [], appendChild(child) { this.children.push(child); } }),
    createElement: () => ({ className: "", src: "", alt: "", loading: "" }),
    createTextNode: (text) => ({ textNode: true, text }),
  };
  const sandbox = { document };
  vm.createContext(sandbox);
  vm.runInContext(read("web/emote-catalog.js") + "\nglobalThis.api = { resolveEmote, renderChatText };", sandbox);
  return sandbox.api;
}

test("emote cap: at most 5 emotes render per message, the rest stay text", () => {
  const { renderChatText } = loadEmotes();
  const spam = Array.from({ length: 9 }, () => "monkaS").join(" "); // 9 allowlisted tokens
  const frag = renderChatText(spam);
  const imgs = frag.children.filter((c) => c.className === "chat-emote");
  const texts = frag.children.filter((c) => c.textNode);
  assert.equal(imgs.length, 5, "exactly CHAT_EMOTE_MAX images render");
  for (const img of imgs) assert.match(img.src, /^https:\/\/cdn\.(betterttv\.net|7tv\.app)\//);
  const textBlob = texts.map((t) => t.text).join("");
  assert.equal(textBlob.split("monkaS").length - 1, 4, "the 4 overflow tokens remain plain text");
});

test("emote cap: messages at or below the cap render every emote", () => {
  const { renderChatText } = loadEmotes();
  const frag = renderChatText(["monkaS", "RarePepe", "AYAYA", "KaRappa"].join(" ")); // 4 distinct codes
  assert.equal(frag.children.filter((c) => c.className === "chat-emote").length, 4);
});

/* ---------------- 12-language locale parity (24 bundles) ---------------- */

const LOCALES = ["en", "zh-CN", "zh-TW", "pt-BR", "es", "ja", "de", "ru", "fr", "ko", "tr", "id"];
const EXT_DIR = { "zh-TW": "zh_TW" }; // extension dirs use underscores for zh-TW

test("all 24 locale bundles share one identical 137-key set", () => {
  const keysOf = (obj) => Object.keys(obj).sort();
  const expected = keysOf(JSON.parse(read("extension/_locales/en/messages.json")));
  assert.equal(expected.length, 137, `en baseline has exactly 137 keys, got ${expected.length}`);
  for (const loc of LOCALES) {
    const dir = EXT_DIR[loc] || loc;
    assert.deepEqual(keysOf(JSON.parse(read(`extension/_locales/${dir}/messages.json`))), expected, `extension/${dir} diverges`);
    assert.deepEqual(keysOf(JSON.parse(read(`web/locales/${loc}.json`))), expected, `web/${loc} diverges`);
  }
});

test("the 9 v2.4.1 chat keys exist in every web bundle with real translations", () => {
  const newKeys = ["chatMute", "chatUnmute", "chatBlur", "chatUnblur", "chatBlurHint", "chatSaveRoom", "chatReply", "chatUserMenu", "chatCancelReply"];
  for (const loc of LOCALES) {
    const dict = JSON.parse(read(`web/locales/${loc}.json`));
    for (const key of newKeys) {
      assert.ok(key in dict, `${loc} is missing "${key}"`);
      if (loc !== "en") assert.notEqual(dict[key], "", `${loc}.${key} must not be an empty string`);
    }
  }
});

test("i18n runtime registers all 12 languages", () => {
  const i18n = read("web/i18n.js");
  for (const loc of LOCALES) assert.ok(i18n.includes(`"${loc}"`), `I18N_LANGS must include "${loc}"`);
});

/* ---------------- v2.4.1 shell wiring ---------------- */

test("service worker: cache matches the manifest version with the chat UX assets pre-cached", () => {
  const sw = read("web/sw.js");
  const ver = JSON.parse(read("extension/manifest.json")).version; // single source of truth
  assert.ok(sw.includes(`CACHE_NAME = "streamsync-v${ver}"`), "sw cache matches the manifest version");
  for (const asset of ["/app-chat.js", "/chat-ux.js", "/chat-popover.js"]) {
    assert.ok(sw.includes(`"${asset}"`), `service worker pre-caches ${asset}`);
  }
});

test("new chat modules stay lean and sink-free", () => {
  for (const file of ["web/chat-ux.js", "web/chat-popover.js", "shared/chat-fields.ts"]) {
    const src = read(file);
    assert.ok(src.split("\n").length <= 350, `${file} respects the LOC audit cap`);
    assert.doesNotMatch(src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*/g, ""),
      /\.innerHTML|\.outerHTML|insertAdjacentHTML|new Function|\beval\(/, `${file} renders DOM nodes only`);
  }
});