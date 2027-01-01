/**
 * Adversarial break-it suite (node:test, zero npm deps).
 * Red-team vectors run 100% in-memory against the real Room/Directory
 * Durable Objects over a node:sqlite shim — no network, no production hosts.
 * Vectors: (1) cross-room IDOR, (2) webhook forgery/replay on paid !sr,
 * (3) secret leakage (packets/state.json/next/embeds/dist bundles),
 * (4) input fuzzing (SQLi/XSS/SSRF/oversized bodies), (5) rate-limit floods.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { RoomDurableObject } from "../relay/src/room.ts";
import { DirectoryDurableObject } from "../relay/src/directory.ts";
import { claimAllowed } from "../relay/src/claim-limit.ts";
import { sha256OfKey } from "../shared/keys.ts";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const KEY_A = "breakit-key-a";
const KEY_B = "breakit-key-b";
const HOUR = 3_600_000;
const VID = (n) => `vid${String(n).padStart(8, "0")}`;
const RELAY = "https://relay.example.com";

/** Fake socket: attachment map + JSON send capture. */
function makeWs(attachment) {
  let att = attachment;
  const sent = [];
  return {
    sent,
    send(msg) { sent.push(JSON.parse(msg)); },
    close() {},
    serializeAttachment(v) { att = v; },
    deserializeAttachment() { return att; },
  };
}

/** RoomDurableObject over node:sqlite with a seeded claim + live room row. */
async function makeRoom(room, key, stateOverrides = {}, env = {}) {
  const db = new DatabaseSync(":memory:");
  const sockets = [];
  const kv = new Map(); // aux storage (webhook_url etc.) must persist across calls
  const ctx = {
    storage: {
      sql: {
        exec(query, ...bindings) {
          const rows = db.prepare(query).all(...bindings);
          return Object.assign(rows, { toArray: () => rows });
        },
      },
      async get(k) { return kv.get(k); },
      async put(k, v) { kv.set(k, v); },
      async delete(k) { return kv.delete(k); },
      async getAlarm() { return null; },
      async setAlarm() {},
      async deleteAlarm() {},
    },
    async blockConcurrencyWhile(cb) { return cb(); },
    getWebSockets: () => sockets,
  };
  const dobj = new RoomDurableObject(ctx, env);
  db.prepare(
    "INSERT INTO claims (room, host_key_sha256, created_at, last_live_at, claim_expires_at) VALUES (?1, ?2, ?3, NULL, ?4)",
  ).run(room, await sha256OfKey(key), Date.now(), Date.now() + HOUR);
  const state = { status: "live", allow_queue: true, queue_mode: "queue", ...stateOverrides };
  db.prepare(
    "INSERT INTO rooms (room, seq, state_json, started_at, live_expires_at) VALUES (?1, ?2, ?3, ?4, ?5)",
  ).run(room, 1, JSON.stringify(state), Date.now(), Date.now() + HOUR);
  const req = (path, init) => dobj.fetch(new Request(`https://relay.test${path}`, init));
  const post = (path, body, bearer) =>
    req(path, {
      method: "POST",
      headers: bearer ? { authorization: `Bearer ${bearer}` } : undefined,
      body: JSON.stringify(body),
    });
  return { db, dobj, sockets, room, kv, req, post };
}

/** DirectoryDurableObject over node:sqlite. */
function makeDirectory() {
  const db = new DatabaseSync(":memory:");
  const ctx = {
    storage: {
      sql: {
        exec(query, ...bindings) {
          const rows = db.prepare(query).all(...bindings);
          return Object.assign(rows, { toArray: () => rows });
        },
      },
      async get() { return undefined; },
      async put() {},
      async delete() { return false; },
      async getAlarm() { return null; },
      async setAlarm() {},
      async deleteAlarm() {},
    },
    async blockConcurrencyWhile(cb) { return cb(); },
  };
  const dobj = new DirectoryDurableObject(ctx, {});
  const post = (path, body, key) =>
    dobj.fetch(new Request(`https://relay.test${path}`, {
      method: "POST",
      headers: key ? { authorization: `Bearer ${key}` } : undefined,
      body: JSON.stringify(body),
    }));
  return { db, dobj, post };
}

/* ---------------- Vector 1: cross-room IDOR / auth bypass ---------------- */

test("IDOR: another room's relay key cannot mutate state, queue or host actions", async () => {
  const a = await makeRoom("rooma", KEY_A);
  const b = await makeRoom("roomb", KEY_B);
  const attacks = [
    ["/rooms/roomb/state", { status: "idle" }],
    ["/rooms/roomb/skip", {}],
    ["/rooms/roomb/clear-queue", {}],
    ["/rooms/roomb/queue-remove", { video_id: VID(1) }],
  ];
  for (const [path, body] of attacks) {
    const res = await b.post(path, body, KEY_A); // attacker holds only room A's key
    assert.equal(res.status, 403, `${path} must reject a foreign key with 403`);
    assert.equal((await res.json()).error, "invalid_relay_key");
  }
  const q = await b.post("/room/roomb/queue", { video_id: VID(1) }, KEY_A);
  assert.equal(q.status, 403, "paid-queue HTTP route must reject a foreign key");
  const anon = await b.post("/rooms/roomb/state", { status: "idle" }, undefined);
  assert.equal(anon.status, 401, "unauthenticated publish must be 401");
  // Sanity: the legitimate key is NOT rejected on its own room.
  const own = await a.post("/rooms/rooma/skip", {}, KEY_A);
  assert.ok(own.status !== 401 && own.status !== 403 && own.status !== 404, `own key must pass auth (got ${own.status})`);
  // Target room untouched.
  const row = b.db.prepare("SELECT state_json FROM rooms WHERE room = ?1").get("roomb");
  assert.equal(JSON.parse(row.state_json).status, "live", "victim room state must be unchanged");
  assert.equal(b.dobj.readQueue().length, 0);
});

/* ---------------- Vector 2: webhook forgery & replay on paid !sr ---------------- */

test("forgery: unsigned and cross-key queue adds never reach the paid queue", async () => {
  const r = await makeRoom("paidroom", KEY_A, { paid_queue: true, min_tip: 500 });
  const anon = await r.post("/room/paidroom/queue", { video_id: VID(1), tip_id: "x", tip_cents: 9_900 }, undefined);
  assert.equal(anon.status, 401);
  assert.equal((await anon.json()).error, "missing_relay_key");
  const forged = await r.post("/room/paidroom/queue", { video_id: VID(1), tip_id: "x", tip_cents: 9_900 }, KEY_B);
  assert.equal(forged.status, 403);
  assert.equal((await forged.json()).error, "invalid_relay_key");
  assert.equal(r.dobj.readQueue().length, 0, "no queued item may exist after forgery attempts");
});

test("forgery: zero/negative tips rejected and a replayed tipId 409s", async () => {
  const r = await makeRoom("paidroom2", KEY_A, { paid_queue: true, min_tip: 500 });
  const zero = await r.post("/room/paidroom2/queue", { video_id: VID(2), tip_id: "t-zero", tip_cents: 0 }, KEY_A);
  assert.equal(zero.status, 400);
  assert.equal((await zero.json()).error, "tip_below_minimum");
  const neg = await r.post("/room/paidroom2/queue", { video_id: VID(2), tip_id: "t-neg", tip_cents: -5 }, KEY_A);
  assert.equal(neg.status, 400);
  assert.equal((await neg.json()).error, "tip_required");
  const ok = await r.post("/room/paidroom2/queue", { video_id: VID(3), tip_id: "t-replay", tip_cents: 500 }, KEY_A);
  assert.equal(ok.status, 200);
  const replay = await r.post("/room/paidroom2/queue", { video_id: VID(3), tip_id: "t-replay", tip_cents: 500 }, KEY_A);
  assert.equal(replay.status, 409);
  assert.equal((await replay.json()).error, "DUPLICATE_TIP");
  assert.equal(r.dobj.readQueue().length, 1, "replay must not double-queue a paid tip");
});

/* ---------------- Vector 3: secret leakage ---------------- */

test("secrets: webhook URL and env secrets never leak into packets, state.json, /next or embeds", async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, init) => { calls.push({ url: String(url), body: init?.body }); return Promise.resolve({ ok: true }); };
  try {
    const SECRET = "fake-master-secret-xyz";
    const r = await makeRoom("leakroom", KEY_A, {}, { MASTER_SECRET: SECRET });
    const hook = "https://discord.com/api/webhooks/123456/fakeTOKENfakeTOKENfakeTOKEN";
    const res = await r.post("/rooms/leakroom/state", { status: "live", video_id: VID(1), discord_webhook_url: hook }, KEY_A);
    assert.equal(res.status, 200);
    const packet = await res.json();
    await new Promise((done) => setImmediate(done)); // flush deferred embed post
    assert.ok(calls.length >= 1, "webhook embed must have been attempted");
    for (const c of calls) {
      assert.equal(c.url, hook);
      assert.ok(!c.body.includes(KEY_A) && !c.body.includes(SECRET), "embed body must not carry relay key or env secret");
      assert.ok(c.body.includes("Now Playing"), "embed is the expected Now Playing post");
    }
    const dump = JSON.stringify(packet);
    assert.ok(!dump.includes(hook) && !dump.includes(KEY_A) && !dump.includes(SECRET), "publish packet must not echo secrets");
    assert.equal(packet.discord_webhook_url, undefined);
    const stateJson = await (await r.req("/rooms/leakroom/state.json")).text();
    assert.ok(!stateJson.includes("webhook") && !stateJson.includes(KEY_A) && !stateJson.includes(SECRET), "state.json must be secret-free");
    const next = JSON.stringify(await (await r.req("/room/leakroom/next")).json());
    assert.ok(!next.includes("webhook") && !next.includes(KEY_A) && !next.includes(SECRET), "/next must be secret-free");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("secrets: dist bundles contain no XSS sinks, eval or hardcoded credentials", () => {
  const walk = (dir, out = []) => {
    for (const entry of readdirSync(dir)) {
      const p = join(dir, entry);
      if (statSync(p).isDirectory()) walk(p, out);
      else out.push(p);
    }
    return out;
  };
  for (const dist of ["dist-chromium", "dist-firefox"]) {
    for (const file of walk(join(ROOT, dist))) {
      const src = readFileSync(file, "utf8");
      assert.ok(!/\.innerHTML\s*=/.test(src), `${file}: no innerHTML assignment`);
      assert.ok(!/\.outerHTML\s*=/.test(src), `${file}: no outerHTML assignment`);
      assert.ok(!/(^|[^.\w])eval\s*\(/.test(src), `${file}: no eval()`);
      assert.ok(!/new Function\s*\(/.test(src), `${file}: no new Function()`);
      assert.ok(!src.includes("breakit-key") && !src.includes("test-relay-key"), `${file}: no test credentials`);
    }
  }
});

/* ---------------- Vector 4: input fuzzing (SQLi / XSS / SSRF / size) ---------------- */

test("fuzz: oversized JSON bodies are rejected before parsing (unauthenticated checkin)", async () => {
  const d = makeDirectory();
  const huge = JSON.stringify({ room: "big-room", tag: "chill", relay_url: RELAY, pad: "x".repeat(300_000) });
  const res = await d.dobj.fetch(new Request("https://relay.test/directory/checkin", {
    method: "POST", headers: { authorization: "Bearer k" }, body: huge,
  }));
  assert.equal(res.status, 400, "oversized body must be rejected, not buffered+parsed");
  assert.equal((await res.json()).error, "invalid_json");
  const ok = await d.post("/directory/checkin", { room: "small-room", tag: "lofi", relay_url: RELAY }, "k");
  assert.equal(ok.status, 200, "normal-size checkins still work after the cap");
});

test("fuzz: SQLi and XSS payloads round-trip as inert data; bad enums rejected", async () => {
  const r = await makeRoom("fuzzroom", KEY_A);
  const sqli = "'; DROP TABLE rooms; --";
  const res = await r.post("/rooms/fuzzroom/state", { status: "live", video_id: VID(4), room_title: sqli }, KEY_A);
  assert.equal(res.status, 200);
  const count = r.db.prepare("SELECT COUNT(*) AS n FROM rooms").get().n;
  assert.equal(count, 1, "prepared statements must keep the table intact");
  const stateJson = await (await r.req("/rooms/fuzzroom/state.json")).text();
  assert.ok(JSON.parse(stateJson).room_title.includes("DROP TABLE"), "payload stored as inert string data");
  for (const [patch, code] of [
    [{ accent_color: "not-a-color" }, "invalid_accent_color"],
    [{ backdrop_preset: "hacked" }, "invalid_backdrop_preset"],
    [{ discord_webhook_url: "http://169.254.169.254/latest/meta-data/" }, "invalid_discord_webhook_url"],
    [{ discord_webhook_url: "javascript:alert(1)" }, "invalid_discord_webhook_url"],
  ]) {
    const bad = await r.post("/rooms/fuzzroom/state", { status: "live", video_id: VID(5), ...patch }, KEY_A);
    assert.equal(bad.status, 400, `${JSON.stringify(patch)} must be rejected`);
    assert.equal((await bad.json()).error, code);
  }
});

test("fuzz: non-allowlisted stream URLs are dropped from packets; XSS sender stays inert", async () => {
  const r = await makeRoom("streamroom", KEY_A);
  for (const url of ["javascript:alert(1)", "https://evil.example.com/x", "http://youtube.com/watch?v=1"]) {
    const res = await r.post("/rooms/streamroom/state", { status: "live", video_id: VID(6), stream_url: url }, KEY_A);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).stream_url, null, `${url} must never appear in a packet`);
  }
  const listener = makeWs({ room: "streamroom", role: "listener" });
  r.sockets.push(listener);
  await r.dobj.webSocketMessage(listener, JSON.stringify({ type: "react", emoji: "🔥", sender: "<script>alert(1)</script>" }));
  const frame = listener.sent.find((m) => m.type === "reaction");
  assert.ok(frame, "valid core reaction broadcasts");
  assert.equal(typeof frame.sender, "string", "sender round-trips as an inert JSON string, never markup");
});

/* ---------------- Vector 5: rate limiting & floods ---------------- */

test("flood: claim attempts from one IP cap at 3/hour; fresh IPs unaffected", async () => {
  const ip = `203.0.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`;
  const reqWith = (addr) => new Request("https://relay.test/rooms/x/claim", { method: "POST", headers: { "CF-Connecting-IP": addr } });
  const results = [];
  for (let i = 0; i < 4; i++) results.push(await claimAllowed(reqWith(ip)));
  assert.deepEqual(results, [true, true, true, false], "4th claim from one IP must be blocked");
  assert.equal(await claimAllowed(reqWith(`198.51.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`)), true);
});

test("flood: WS react, queue_add and suggest bursts are throttled per socket", async () => {
  const r = await makeRoom("floodroom", KEY_A, { allow_suggestions: true });
  const host = makeWs({ room: "floodroom", role: "host" });
  r.sockets.push(host);
  const listener = makeWs({ room: "floodroom", role: "listener" });
  r.sockets.push(listener);
  for (let i = 0; i < 5; i++) {
    await r.dobj.webSocketMessage(listener, JSON.stringify({ type: "react", emoji: "🔥" }));
  }
  // Each surviving broadcast lands on every socket; count the sender's copies.
  const reactions = listener.sent.filter((m) => m.type === "reaction");
  assert.equal(reactions.length, 1, "react burst must collapse to one broadcast (1.5s/socket)");
  for (let i = 0; i < 3; i++) {
    await r.dobj.webSocketMessage(listener, JSON.stringify({ type: "queue_add", video_id: VID(10 + i) }));
  }
  assert.equal(r.dobj.readQueue().length, 1, "listener queue_add burst must be capped (5s/socket)");
  for (let i = 0; i < 3; i++) {
    await r.dobj.webSocketMessage(listener, JSON.stringify({ type: "suggest", video_id: VID(20 + i) }));
  }
  assert.equal(host.sent.filter((m) => m.type === "suggestion").length, 1, "suggest burst must be capped (15s/socket)");
});