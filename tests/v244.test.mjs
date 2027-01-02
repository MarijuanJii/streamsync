/**
 * StreamSync v2.4.4 regression tests (node:test, zero npm deps): scoped
 * `:mod` key derivation + rotation revocation at POST /room/:id/mod, dual
 * identity bans (salted CF-Connecting-IP hash + silent chatter_id), shadow-ban
 * sender-only isolation, home_room_id guest exclusion + 🛡️ mod badge on chat
 * frames, and the static HTML↔JS DOM ID contract gate.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const T0 = Date.now();

/* ---------------- fakes mirroring tests/v240.test.mjs ---------------- */

function makeModRoom(room, hostKeyHash) {
  const sockets = [];
  const store = new Map();
  return {
    sockets,
    ctx: {
      getWebSockets: () => sockets,
      storage: { get: async (k) => store.get(k), put: async (k, v) => { store.set(k, v); } },
    },
    getRoomRow: () => null, // no published row → chat defaults to open
    getClaim: () => ({ room, host_key_sha256: hostKeyHash, claim_expires_at: T0 + 60_000 }),
  };
}

function makeChatSocket(room, ipHash) {
  const sent = [];
  return {
    sent,
    att: { room, connected_at: T0 - 10 * 60_000, ip_hash: ipHash },
    deserializeAttachment() { return this.att; },
    serializeAttachment(att) { this.att = att; },
    send(payload) { sent.push(JSON.parse(payload)); },
  };
}

const modRequest = (bearer, body) => new Request("http://x/room/r/mod", {
  method: "POST",
  headers: bearer === null ? {} : { authorization: `Bearer ${bearer}` },
  body: JSON.stringify(body),
});

/* ---------------- :mod scope + rotation revocation ---------------- */

test("mod key is scoped by ':mod' + salt and never equals the relay key", async () => {
  const { deriveModKey, deriveRelayKey, sha256OfKey } = await import("../shared/keys.ts");
  const master = "v244-master";
  const mod1 = await deriveModKey(master, 1);
  assert.equal(mod1, await sha256OfKey(`${master}:mod1`), "exact sha256(master + ':mod' + salt) scope");
  assert.notEqual(mod1, await deriveRelayKey(master), "no cross-scope collision with :relay");
  assert.notEqual(mod1, await deriveModKey(master, 2), "salt increment changes the key");
});

test("rotating the mod salt revokes every older link at POST /room/:id/mod", async () => {
  const { deriveModKey, sha256OfKey } = await import("../shared/keys.ts");
  const { setModKeyHash, getModState, handleModHttp } = await import("../relay/src/room-mod.ts");
  const room = "v244-rotate";
  const hostKey = "host-key-v244";
  const r = makeModRoom(room, await sha256OfKey(hostKey));
  const oldKey = await deriveModKey("m", 1);
  setModKeyHash(room, await sha256OfKey(oldKey));
  assert.equal((await handleModHttp(r, modRequest(oldKey, { action: "blur" }), room)).status, 200);
  // Host rotates: salt 2 → new hash published; the old link must die instantly.
  const newKey = await deriveModKey("m", 2);
  assert.ok(setModKeyHash(room, await sha256OfKey(newKey)));
  assert.equal(getModState(room).modKeyHash, await sha256OfKey(newKey));
  assert.equal((await handleModHttp(r, modRequest(oldKey, { action: "blur" }), room)).status, 403);
  assert.equal((await handleModHttp(r, modRequest(newKey, { action: "blur" }), room)).status, 200);
  assert.equal((await handleModHttp(r, modRequest(hostKey, { action: "blur" }), room)).status, 200, "host key always works");
  assert.equal((await handleModHttp(r, modRequest(null, { action: "blur" }), room)).status, 401);
  assert.equal((await handleModHttp(r, modRequest(newKey, { action: "play_video", video_id: "dQw4w9WgXcQ" }), room)).status, 400, "playback mutations never route through mod");
});

/* ---------------- dual-identity bans ---------------- */

test("ban identity is a per-isolate salted IP hash plus the silent chatter_id", async () => {
  const { ipIdentityHash, getModState, chatBanVerdict } = await import("../relay/src/room-mod.ts");
  const ip = "203.0.113.66";
  const h1 = await ipIdentityHash("v244-ip-a", ip);
  const h2 = await ipIdentityHash("v244-ip-b", ip);
  assert.match(h1, /^[0-9a-f]{64}$/);
  assert.notEqual(h1, h2, "ephemeral per-room salt makes hashes non-comparable across rooms");
  assert.equal(chatBanVerdict("v244-ip-a", undefined, ""), null, "no ban → no verdict");
  getModState("v244-ip-a").bans.set(`i:${h1}`, { shadow: false, until: null });
  assert.equal(chatBanVerdict("v244-ip-a", h1, "anyone"), "drop", "IP-hash half bans regardless of chatter_id");
  getModState("v244-ip-a").bans.set("c:sneaky-1", { shadow: false, until: null });
  assert.equal(chatBanVerdict("v244-ip-a", undefined, "sneaky-1"), "drop", "chatter_id half bans regardless of IP");
  assert.equal(chatBanVerdict("v244-ip-a", undefined, "other-guy"), null, "innocent chatter unaffected");
});

test("expired timeout entries self-clean and stop banning", async () => {
  const { getModState, chatBanVerdict } = await import("../relay/src/room-mod.ts");
  const st = getModState("v244-timeout");
  st.bans.set("c:t1", { shadow: false, until: Date.now() - 1 });
  assert.equal(chatBanVerdict("v244-timeout", undefined, "t1"), null);
  assert.equal(st.bans.has("c:t1"), false, "expired entry is deleted on sight");
});

test("shadow-ban echoes only to the sender; full ban silences everyone", async () => {
  const { handleChat } = await import("../relay/src/room-chat.ts");
  const { getModState } = await import("../relay/src/room-mod.ts");
  const room = "v244-shadow";
  const r = makeModRoom(room, "h");
  const banned = makeChatSocket(room, undefined);
  const bystander = makeChatSocket(room, undefined);
  r.sockets.push(banned, bystander);
  getModState(room).bans.set("c:raider", { shadow: true, until: null });
  await handleChat(r, banned, "still visible to me", "raider", undefined, undefined, undefined, "raider");
  assert.equal(banned.sent.length, 1, "shadow-banned sender still sees their own message");
  assert.equal(bystander.sent.length, 0, "nobody else does");
  getModState(room).bans.set("c:raider", { shadow: false, until: null });
  await handleChat(r, banned, "gone", "raider", undefined, undefined, undefined, "raider");
  assert.equal(banned.sent.length, 1, "full ban: no broadcast to anyone");
});

/* ---------------- home_room_id + 🛡️ mod badge ---------------- */

test("home_room_id rides only when presented; guests never leak one", async () => {
  const { handleChat } = await import("../relay/src/room-chat.ts");
  const room = "v244-home";
  const r = makeModRoom(room, "h");
  const guest = makeChatSocket(room, undefined);
  r.sockets.push(guest);
  await handleChat(r, guest, "hi", "guest", undefined, room);
  assert.equal(guest.sent[0].home_room_id, undefined, "guest frame carries no home_room_id");
  const host = makeChatSocket(room, undefined);
  r.sockets.push(host);
  await handleChat(r, host, "yo", "host", undefined, room, undefined, undefined, undefined, room);
  assert.equal(host.sent.at(-1).home_room_id, room, "key-holding host claims their own room");
});

test("🛡️ mod badge requires a key hashing to the published hash, never a client claim", async () => {
  const { deriveModKey, sha256OfKey } = await import("../shared/keys.ts");
  const { handleChat } = await import("../relay/src/room-chat.ts");
  const { setModKeyHash } = await import("../relay/src/room-mod.ts");
  const room = "v244-badge";
  const modKey = await deriveModKey("m", 7);
  const r = makeModRoom(room, await sha256OfKey("host-key"));
  setModKeyHash(room, await sha256OfKey(modKey));
  const ws = makeChatSocket(room, undefined);
  r.sockets.push(ws);
  await handleChat(r, ws, "hey", "mod", undefined, room, undefined, undefined, "not-a-real-key");
  assert.equal(ws.sent[0].mod, undefined, "unverified key earns no badge");
  await handleChat(r, ws, "hey", "mod", undefined, room, undefined, undefined, modKey);
  assert.equal(ws.sent.at(-1).mod, true, "current :mod key earns the 🛡️ badge");
});

/* ---------------- DOM ID contract gate + version pins ---------------- */

test("DOM ID contract: every static getElementById resolves in its page", async () => {
  const { domContractFailures } = await import("../scripts/audit-dom.mjs");
  assert.deepEqual(domContractFailures(), [], "no dangling DOM IDs across pages");
});

test("v2.4.4 pins: SW cache name and manifest version stay in lockstep", () => {
  const manifest = JSON.parse(read("extension/manifest.json"));
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.ok(read("web/sw.js").includes(`CACHE_NAME = "streamsync-v${manifest.version}"`), "SW cache pin tracks the manifest");
  const assets = read("web/sw.js");
  assert.ok(assets.includes("/mod-studio.js") && assets.includes("/theme-backdrops.js"), "new v2.4.4 scripts are pre-cached");
});