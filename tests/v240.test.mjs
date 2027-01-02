/**
 * StreamSync v2.4.0 regression tests (node:test, zero npm deps): checkin rate
 * limits (6/IP/60s + 10s per-room floor, placed after the directory-key lock),
 * ephemeral chat (off/slow enforcement, 140-char cap, blocked words, sanitizing,
 * no SQLite writes), BTTV/7TV emote allowlist + DOM-only rendering, offline-room
 * stream lock, and 10-language locale parity across all 20 bundles. Node strips
 * TS types natively, so the .ts modules are imported directly.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { DirectoryDurableObject } from "../relay/src/directory.ts";
import {
  allowDirectoryCheckin, checkinClientIp,
  CHECKIN_IP_MAX, CHECKIN_IP_WINDOW_MS, CHECKIN_ROOM_MIN_INTERVAL_MS,
} from "../relay/src/directory-limit.ts";
import { handleChat } from "../relay/src/room-chat.ts";
import {
  CHAT_BLOCKED_WORDS_MAX, CHAT_MAX_LEN, CHAT_MODES, containsBlockedWord,
  isChatMode, sanitizeBlockedWords, sanitizeChatText, validateChatMode,
} from "../shared/room-fields.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const plain = (v) => JSON.parse(JSON.stringify(v)); // vm-realm objects → main realm for deepEqual
const T0 = Date.UTC(2026, 0, 1, 12, 0, 0); // fixed epoch: deterministic limiter math

/* ---------------- checkin rate limits (relay/src/directory-limit.ts) ---------------- */

test("checkin limit constants match the v2.4.0 spec", () => {
  assert.equal(CHECKIN_IP_WINDOW_MS, 60_000);
  assert.equal(CHECKIN_IP_MAX, 6);
  assert.equal(CHECKIN_ROOM_MIN_INTERVAL_MS, 10_000);
});

test("checkin limit: per-room 10s floor — a 30s gap is fine, <10s is rejected", () => {
  const room = "unit-room-interval";
  assert.equal(allowDirectoryCheckin("203.0.113.1", room, T0), true, "first check-in allowed");
  assert.equal(allowDirectoryCheckin("203.0.113.2", room, T0 + 9_999), false, "<10s after the last accepted one → rejected even from another IP");
  assert.equal(allowDirectoryCheckin("203.0.113.3", room, T0 + 10_000), true, "exactly 10s later is allowed again");
  assert.equal(allowDirectoryCheckin("203.0.113.4", room, T0 + 30_000), true, "a 30s gap passes easily");
});

test("checkin limit: rejected attempts record nothing (cannot stretch the room window)", () => {
  const room = "unit-room-noextend";
  assert.equal(allowDirectoryCheckin("203.0.113.5", room, T0), true);
  assert.equal(allowDirectoryCheckin("203.0.113.6", room, T0 + 5_000), false, "burst inside the window is rejected");
  // The rejection at +5s must not move roomLastAt: +10.999s is still allowed.
  assert.equal(allowDirectoryCheckin("203.0.113.7", room, T0 + 10_999), true);
});

test("checkin limit: per-IP budget of 6/60s, then the window expires and frees it", () => {
  const ip = "203.0.113.8";
  for (let i = 0; i < CHECKIN_IP_MAX; i++) {
    assert.equal(allowDirectoryCheckin(ip, `unit-ip-room-${i}`, T0 + i * 1_000), true, `check-in #${i + 1} is within budget`);
  }
  assert.equal(allowDirectoryCheckin(ip, "unit-ip-room-over", T0 + 6_500), false, "#7 inside the window → rejected");
  // The rejected #7 recorded nothing; once the oldest hit ages out the IP recovers.
  assert.equal(allowDirectoryCheckin(ip, "unit-ip-room-after", T0 + CHECKIN_IP_WINDOW_MS + 1), true);
});

test("checkinClientIp: cf-connecting-ip wins, then left-most x-forwarded-for, else unknown", () => {
  const h = (obj) => new Headers(obj);
  assert.equal(checkinClientIp(h({ "cf-connecting-ip": " 198.51.100.7 ", "x-forwarded-for": "203.0.113.9" })), "198.51.100.7");
  assert.equal(checkinClientIp(h({ "x-forwarded-for": "203.0.113.9, 198.51.100.8" })), "203.0.113.9");
  assert.equal(checkinClientIp(h({ "cf-connecting-ip": "  ", "x-forwarded-for": "203.0.113.10" })), "203.0.113.10");
  assert.equal(checkinClientIp(new Headers()), "unknown");
});

/* ---------------- checkin 429 end-to-end (DirectoryDurableObject) ---------------- */

const RELAY = "https://relay.example.com";

/** DirectoryDurableObject over node:sqlite (modular-pass4 shim) + header support. */
function makeDirectory() {
  const db = new DatabaseSync(":memory:");
  let alarm = null;
  const ctx = {
    storage: {
      sql: {
        exec(query, ...bindings) {
          const rows = db.prepare(query).all(...bindings);
          return Object.assign(rows, { toArray: () => rows });
        },
      },
      async get() { return undefined; }, async put() {}, async delete() { return false; },
      async getAlarm() { return alarm; }, async setAlarm(ts) { alarm = ts; }, async deleteAlarm() { alarm = null; },
    },
    async blockConcurrencyWhile(cb) { return cb(); },
  };
  const dobj = new DirectoryDurableObject(ctx, {});
  const checkin = (room, key, headers = {}) =>
    dobj.fetch(new Request("https://relay.test/directory/checkin", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, ...headers },
      body: JSON.stringify({ room, tag: "chill", relay_url: RELAY }),
    }));
  return { dobj, checkin };
}

test("directory checkin: a second check-in within 10s gets 429 rate_limited", async () => {
  const { checkin } = makeDirectory();
  assert.equal((await checkin("v240-e2e-room", "key-1", { "cf-connecting-ip": "203.0.113.20" })).status, 200);
  const second = await checkin("v240-e2e-room", "key-1", { "cf-connecting-ip": "203.0.113.20" });
  assert.equal(second.status, 429);
  assert.equal((await second.json()).error, "rate_limited");
});

test("directory checkin: a foreign key stays a cheap 403 inside the rate window", async () => {
  const { checkin } = makeDirectory();
  assert.equal((await checkin("v240-e2e-lock", "key-a", { "cf-connecting-ip": "203.0.113.21" })).status, 200);
  const mismatch = await checkin("v240-e2e-lock", "key-b", { "cf-connecting-ip": "203.0.113.22" });
  assert.equal(mismatch.status, 403, "limiter sits after the key lock, so mismatches are not billed");
  assert.equal((await mismatch.json()).error, "directory_key_mismatch");
});

/* ---------------- ephemeral room chat (relay/src/room-chat.ts) ---------------- */

/** handleChat only needs getRoomRow + ctx.getWebSockets — fakes suffice. */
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

test("chat open mode: sanitizes and broadcasts one ephemeral chat_msg per socket", async () => {
  const room = makeChatRoom(null); // no published row → defaults to open
  const a = makeChatSocket("r1");
  room.sockets.push(a, { send() { throw new Error("socket died mid-broadcast"); } });
  await handleChat(room, a, "  hello @bob\u2007 world\t", "  cool\u0001 viewer  ");
  assert.equal(a.sent.length, 1, "exactly one broadcast frame (dead sockets are skipped)");
  const msg = a.sent[0];
  assert.equal(msg.type, "chat_msg");
  assert.equal(msg.text, "hello bob world", "@ mentions and control/format chars are stripped");
  assert.equal(msg.sender, "cool viewer", "sender is sanitized");
  assert.match(msg.id, /^[0-9a-f]{16}$/);
  assert.equal(typeof msg.ts, "number");
});

test("chat off mode: a host-disabled room silently drops every message", async () => {
  const room = makeChatRoom({ chat_mode: "off" });
  const ws = makeChatSocket("r2");
  room.sockets.push(ws);
  await handleChat(room, ws, "anyone there?", "fan");
  assert.equal(ws.sent.length, 0);
});

test("chat cap: empty and >140-char messages drop, exactly 140 passes", async () => {
  const room = makeChatRoom({ chat_mode: "open" });
  const ws = makeChatSocket("r3");
  room.sockets.push(ws);
  await handleChat(room, ws, "   \t ", "fan");
  assert.equal(ws.sent.length, 0, "whitespace-only is dropped");
  await handleChat(room, ws, "a".repeat(CHAT_MAX_LEN + 1), "fan");
  assert.equal(ws.sent.length, 0, `${CHAT_MAX_LEN + 1} chars exceeds the cap`);
  await handleChat(room, ws, "b".repeat(CHAT_MAX_LEN), "fan");
  assert.equal(ws.sent.length, 1, `exactly ${CHAT_MAX_LEN} chars passes`);
});

test("chat blocked words: host list drops case-insensitively", async () => {
  const room = makeChatRoom({ chat_mode: "open", blocked_words: ["spoilers"] });
  const ws = makeChatSocket("r4");
  room.sockets.push(ws);
  await handleChat(room, ws, "the ending is SPOILERS everywhere", "fan");
  assert.equal(ws.sent.length, 0);
  await handleChat(room, ws, "great stream today", "fan");
  assert.equal(ws.sent.length, 1);
});

test("chat slow mode: one message per 10s per socket", async () => {
  const room = makeChatRoom({ chat_mode: "slow" });
  const ws = makeChatSocket("r5");
  room.sockets.push(ws);
  await handleChat(room, ws, "first", "fan");
  assert.equal(ws.sent.length, 1);
  await handleChat(room, ws, "second too soon", "fan");
  assert.equal(ws.sent.length, 1, "within 10s of this socket's last accepted message → dropped");
  ws.att.last_chat_at -= 10_001; // simulate the cooldown elapsing
  await handleChat(room, ws, "after the cooldown", "fan");
  assert.equal(ws.sent.length, 2);
});

/* ---------------- chat sanitizers (shared/room-fields.ts) ---------------- */

test("sanitizeChatText strips @ mentions and control/format chars, collapses whitespace", () => {
  assert.equal(sanitizeChatText("@here\u200b loud\t\n text "), "here loud text");
  assert.equal(sanitizeChatText(42), "");
  assert.equal(sanitizeChatText(null), "");
});

test("sanitizeBlockedWords: lowercased, deduped, bounded list", () => {
  assert.deepEqual(sanitizeBlockedWords(" Spam ,spam,, Spoilers\t@\u200b "), ["spam", "spoilers"]);
  const many = Array.from({ length: CHAT_BLOCKED_WORDS_MAX + 8 }, (_, i) => `word${i}`).join(",");
  assert.equal(sanitizeBlockedWords(many).length, CHAT_BLOCKED_WORDS_MAX);
  assert.ok(sanitizeBlockedWords("x".repeat(50))[0].length <= 32, "each word is capped at 32 chars");
  assert.deepEqual(sanitizeBlockedWords(undefined), []);
});

test("containsBlockedWord + chat-mode allowlist", () => {
  assert.equal(containsBlockedWord("No SPAM here", ["spam"]), true);
  assert.equal(containsBlockedWord("all good", ["spam"]), false);
  assert.deepEqual([...CHAT_MODES], ["open", "slow", "off"]);
  assert.equal(validateChatMode("slow"), "slow");
  assert.equal(validateChatMode("shout"), null);
  assert.equal(isChatMode("off"), true);
});

/* ---------------- BTTV/7TV emote allowlist (web/emote-catalog.js) ---------------- */

function loadEmotes() {
  const document = {
    createDocumentFragment: () => ({ children: [], appendChild(child) { this.children.push(child); } }),
    createElement: () => ({ className: "", src: "", alt: "", loading: "" }),
    createTextNode: (text) => ({ textNode: true, text }),
  };
  const sandbox = { document };
  vm.createContext(sandbox);
  vm.runInContext(read("web/emote-catalog.js") + "\nglobalThis.api = { resolveEmote, splitEmoteTokens, renderChatText };", sandbox);
  return sandbox.api;
}

test("emote catalog resolves only allowlisted codes to the two CDNs", () => {
  const { resolveEmote } = loadEmotes();
  assert.equal(resolveEmote("monkaS"), "https://cdn.betterttv.net/emote/56e9f494fff3cc5c35e5287e/3x");
  assert.equal(resolveEmote("AYAYA"), "https://cdn.7tv.app/emote/01FA841T9R000F2KCFA5ASYWAG/2x.webp");
  for (const code of ["NotAnEmote", "constructor", "__proto__", "toString", ""]) {
    assert.equal(resolveEmote(code), null, `"${code}" must not resolve to a remote image`);
  }
});

test("emote catalog tokenizes on word boundaries and renders DOM nodes only", () => {
  const { splitEmoteTokens, renderChatText } = loadEmotes();
  assert.deepEqual(plain(splitEmoteTokens("nice monkaS clip")), [{ text: "nice " }, { emote: true, code: "monkaS" }, { text: " clip" }]);
  assert.deepEqual(plain(splitEmoteTokens("KKonaX")), [{ text: "KKonaX" }], "no partial-word matches");
  const frag = renderChatText("hi monkaS");
  assert.equal(frag.children.length, 2);
  assert.deepEqual(frag.children[0], { textNode: true, text: "hi " });
  const img = frag.children[1];
  assert.equal(img.className, "chat-emote");
  assert.equal(img.src, "https://cdn.betterttv.net/emote/56e9f494fff3cc5c35e5287e/3x");
  assert.equal(img.alt, "monkaS");
  assert.equal(img.loading, "lazy");
  assert.doesNotMatch(read("web/emote-catalog.js").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*/g, ""),
    /\.innerHTML|\.outerHTML|insertAdjacentHTML|new Function|\beval\(/);
});

/* ---------------- offline-room stream lock (web/stream-lock.js) ---------------- */

function loadStreamLock(app, el, t) {
  const sandbox = { app, el };
  if (t) sandbox.t = t;
  vm.createContext(sandbox);
  vm.runInContext(read("web/stream-lock.js") + "\nglobalThis.api = { roomStreamLocked, streamLockMessage, applyStreamLock };", sandbox);
  return sandbox.api;
}

const lockEls = () => ({
  streamUrlInput: { disabled: false }, streamForm: { querySelector: () => ({ disabled: false }) }, streamMsg: { textContent: "" },
});

test("stream lock engages only when the room's last known status is idle", () => {
  assert.equal(loadStreamLock({ room: "r", prevRoomStatus: "idle" }, lockEls()).roomStreamLocked(), true);
  assert.equal(loadStreamLock({ room: "r", prevRoomStatus: "live" }, lockEls()).roomStreamLocked(), false);
  assert.equal(loadStreamLock({ room: "r", prevRoomStatus: null }, lockEls()).roomStreamLocked(), false, "unknown status is not locked");
  assert.equal(loadStreamLock({ room: null, prevRoomStatus: "idle" }, lockEls()).roomStreamLocked(), false);
});

test("stream lock prompt: i18n key when t() exists, English fallback otherwise", () => {
  const idle = { room: "r", prevRoomStatus: "idle" };
  assert.equal(loadStreamLock(idle, lockEls()).streamLockMessage(), "Host this room to load a synced multi-stream");
  assert.equal(loadStreamLock(idle, lockEls(), (k) => `L(${k})`).streamLockMessage(), "L(streamLockPrompt)");
});

test("applyStreamLock disables the loader when locked; clears only its own prompt", () => {
  const els = lockEls();
  const btn = { disabled: false };
  els.streamForm.querySelector = () => btn;
  loadStreamLock({ room: "r", prevRoomStatus: "idle" }, els).applyStreamLock();
  assert.equal(els.streamUrlInput.disabled, true);
  assert.equal(btn.disabled, true);
  assert.equal(els.streamMsg.textContent, "Host this room to load a synced multi-stream");

  loadStreamLock({ room: "r", prevRoomStatus: "live" }, els).applyStreamLock(); // host returns
  assert.equal(els.streamUrlInput.disabled, false);
  assert.equal(btn.disabled, false);
  assert.equal(els.streamMsg.textContent, "", "our own prompt is cleared");

  els.streamMsg.textContent = "Some other hint";
  loadStreamLock({ room: "r", prevRoomStatus: "live" }, els).applyStreamLock();
  assert.equal(els.streamMsg.textContent, "Some other hint", "other hints are never touched");
});

/* ---------------- 10-language locale parity + PWA i18n wiring ---------------- */

const LOCALES = ["en", "zh-CN", "pt-BR", "es", "ja", "de", "ru", "fr", "ko", "tr"];

test("all 20 locale bundles share one identical key set", () => {
  const keysOf = (obj) => Object.keys(obj).sort();
  const expected = keysOf(JSON.parse(read("extension/_locales/en/messages.json")));
  assert.ok(expected.length >= 128, `expected ≥128 keys in the en baseline, got ${expected.length}`);
  for (const loc of LOCALES) {
    assert.deepEqual(keysOf(JSON.parse(read(`extension/_locales/${loc}/messages.json`))), expected, `extension/${loc} diverges`);
    assert.deepEqual(keysOf(JSON.parse(read(`web/locales/${loc}.json`))), expected, `web/${loc} diverges`);
  }
});

test("every data-i18n key used by the PWA exists in all 10 locales", () => {
  const used = new Set();
  for (const page of ["web/index.html", "web/vod.html"]) {
    const html = read(page);
    assert.match(html, /<script src="\/?i18n\.js" defer><\/script>/, `${page} loads the i18n runtime`);
    for (const m of html.matchAll(/data-i18n(?:-title|-placeholder|-aria)?="([^"]+)"/g)) used.add(m[1]);
  }
  assert.ok(used.size >= 80, `expected ≥80 wired keys across the PWA, got ${used.size}`);
  for (const loc of LOCALES) {
    const dict = JSON.parse(read(`web/locales/${loc}.json`));
    for (const key of used) assert.ok(key in dict, `${loc} is missing "${key}"`);
  }
});

test("v2.4.0 shell wiring: SW cache bump + precached icons, emote CSP allowlist", () => {
  const sw = read("web/sw.js");
  const ver = JSON.parse(read("extension/manifest.json")).version; // single source of truth
  assert.ok(sw.includes(`CACHE_NAME = "streamsync-v${ver}"`), "sw cache matches the manifest version");
  for (const asset of ["/icon-32.png", "/icon-128.png", "/hero-waveform.svg"]) {
    assert.ok(sw.includes(`"${asset}"`), `service worker pre-caches ${asset}`);
  }
  const csp = JSON.parse(read("extension/manifest.json")).content_security_policy.extension_pages;
  assert.match(csp, /img-src[^;]*cdn\.betterttv\.net/, "BTTV CDN allowed for chat emotes");
  assert.match(csp, /img-src[^;]*cdn\.7tv\.app/, "7TV CDN allowed for chat emotes");
});
