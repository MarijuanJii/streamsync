/**
 * v2.3 paid/tip-gated queue tests (node:test, zero npm deps).
 * Drives the real RoomDurableObject over an in-memory node:sqlite shim:
 * tipId idempotency (HTTP 409 DUPLICATE_TIP + WS duplicate_tip), the
 * tip_required / tip_below_minimum gates, host bypass, priority head-insert
 * ordering, "skip" mode hints, and record-after-successful-insert semantics.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { RoomDurableObject } from "../relay/src/room.ts";
import { sha256OfKey } from "../shared/keys.ts";

const KEY = "test-relay-key";
const HOUR = 3_600_000;
const VID = (n) => `vid${String(n).padStart(8, "0")}`; // 11-char ids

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
async function makeRoom(stateOverrides = {}) {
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
      async get() { return undefined; },
      async put() {},
      async delete() { return false; },
      async getAlarm() { return null; },
      async setAlarm() {},
      async deleteAlarm() {},
    },
    async blockConcurrencyWhile(cb) { return cb(); },
    getWebSockets: () => sockets,
  };
  const dobj = new RoomDurableObject(ctx, {});
  const room = "paidroom";
  db.prepare(
    "INSERT INTO claims (room, host_key_sha256, created_at, last_live_at, claim_expires_at) VALUES (?1, ?2, ?3, NULL, ?4)",
  ).run(room, await sha256OfKey(KEY), Date.now(), Date.now() + HOUR);
  const state = { status: "live", allow_queue: true, queue_mode: "queue", ...stateOverrides };
  db.prepare(
    "INSERT INTO rooms (room, seq, state_json, started_at, live_expires_at) VALUES (?1, ?2, ?3, ?4, ?5)",
  ).run(room, 1, JSON.stringify(state), Date.now(), Date.now() + HOUR);
  const setState = (patch) => {
    const row = db.prepare("SELECT state_json FROM rooms WHERE room = ?1").get(room);
    db.prepare("UPDATE rooms SET state_json = ?2 WHERE room = ?1")
      .run(room, JSON.stringify({ ...JSON.parse(row.state_json), ...patch }));
  };
  const httpPost = (body, bearer = KEY) =>
    dobj.fetch(new Request(`https://relay.test/room/${room}/queue`, {
      method: "POST",
      headers: { authorization: `Bearer ${bearer}` },
      body: JSON.stringify(body),
    }));
  const wsAdd = async (msg, role = "listener") => {
    const ws = makeWs({ room, role });
    sockets.push(ws);
    await dobj.webSocketMessage(ws, JSON.stringify({ type: "queue_add", ...msg }));
    return ws;
  };
  return { db, dobj, sockets, room, setState, httpPost, wsAdd };
}

/* ---------------- HTTP webhook path ---------------- */

test("HTTP: paid queue accepts a valid tip and rejects the replay with 409 DUPLICATE_TIP", async () => {
  const r = await makeRoom({ paid_queue: true, min_tip: 500 });
  const ok = await r.httpPost({ video_id: VID(1), tip_id: "tip-1", tip_cents: 500 });
  assert.equal(ok.status, 200);
  assert.equal(r.dobj.readQueue().length, 1);
  const replay = await r.httpPost({ video_id: VID(1), tip_id: "tip-1", tip_cents: 500 });
  assert.equal(replay.status, 409);
  assert.equal((await replay.json()).error, "DUPLICATE_TIP");
  assert.equal(r.dobj.readQueue().length, 1, "replay must not queue a second item");
});

test("HTTP: paid queue rejects missing tip (400 tip_required) and short tips (400 tip_below_minimum)", async () => {
  const r = await makeRoom({ paid_queue: true, min_tip: 500 });
  const noTip = await r.httpPost({ video_id: VID(2) });
  assert.equal(noTip.status, 400);
  assert.deepEqual(await noTip.json(), { error: "tip_required", min_tip: 500 });
  const short = await r.httpPost({ video_id: VID(3), tip_id: "tip-2", tip_cents: 100 });
  assert.equal(short.status, 400);
  assert.deepEqual(await short.json(), { error: "tip_below_minimum", min_tip: 500 });
  assert.equal(r.dobj.readQueue().length, 0, "rejected adds never touch the queue");
});

test("HTTP: a rejected add does not burn its tipId — retry with the same id succeeds", async () => {
  const r = await makeRoom({ paid_queue: true, min_tip: 500 });
  const short = await r.httpPost({ video_id: VID(4), tip_id: "retry-1", tip_cents: 100 });
  assert.equal(short.status, 400);
  const retry = await r.httpPost({ video_id: VID(4), tip_id: "retry-1", tip_cents: 900 });
  assert.equal(retry.status, 200, "tip is recorded only after a successful insert");
  assert.equal(r.dobj.readQueue().length, 1);
});

test("HTTP: free queue still dedupes whenever a tip_id is supplied", async () => {
  const r = await makeRoom({ paid_queue: false });
  assert.equal((await r.httpPost({ video_id: VID(5), tip_id: "free-1" })).status, 200);
  const replay = await r.httpPost({ video_id: VID(5), tip_id: "free-1" });
  assert.equal(replay.status, 409);
});

/* ---------------- WebSocket listener path ---------------- */

test("WS: paid queue rejects untipped and short-tip listener adds with typed errors", async () => {
  const r = await makeRoom({ paid_queue: true, min_tip: 500 });
  const noTip = await r.wsAdd({ video_id: VID(6) });
  assert.deepEqual(noTip.sent.at(-1), { type: "error", error: "tip_required", min_tip: 500 });
  const short = await r.wsAdd({ video_id: VID(7), tip_id: "tip-3", tip_cents: 499 });
  assert.deepEqual(short.sent.at(-1), { type: "error", error: "tip_below_minimum", min_tip: 500 });
  assert.equal(r.dobj.readQueue().length, 0);
});

test("WS: replayed tipId is rejected with duplicate_tip across sockets", async () => {
  const r = await makeRoom({ paid_queue: true, min_tip: 100 });
  const first = await r.wsAdd({ video_id: VID(8), tip_id: "tip-4", tip_cents: 200 });
  assert.equal(first.sent.some((m) => m.type === "error"), false);
  assert.equal(r.dobj.readQueue().length, 1);
  const replay = await r.wsAdd({ video_id: VID(8), tip_id: "tip-4", tip_cents: 200 });
  assert.deepEqual(replay.sent.at(-1), { type: "error", error: "duplicate_tip" });
  assert.equal(r.dobj.readQueue().length, 1);
});

test("WS: host sockets bypass the paid gate entirely", async () => {
  const r = await makeRoom({ paid_queue: true, min_tip: 500 });
  const host = await r.wsAdd({ video_id: VID(9) }, "host");
  assert.equal(host.sent.some((m) => m.type === "error"), false);
  assert.equal(r.dobj.readQueue().length, 1, "host add lands without any tip fields");
});

/* ---------------- queue modes: priority + skip hint ---------------- */

test("queue_mode next head-inserts ahead of previously appended items", async () => {
  const r = await makeRoom({ queue_mode: "queue" });
  assert.equal((await r.httpPost({ video_id: VID(10) })).status, 200); // appended
  r.setState({ queue_mode: "next" });
  assert.equal((await r.httpPost({ video_id: VID(11) })).status, 200); // head lane
  const queue = r.dobj.readQueue();
  assert.deepEqual(queue.map((q) => q.video_id), [VID(11), VID(10)]);
});

test("queue_mode skip head-inserts and nudges the attached host socket", async () => {
  const r = await makeRoom({ queue_mode: "skip" });
  const host = makeWs({ room: r.room, role: "host" });
  r.sockets.push(host);
  assert.equal((await r.httpPost({ video_id: VID(12) })).status, 200);
  const hint = host.sent.find((m) => m.type === "queue_skip_hint");
  assert.ok(hint, "host socket must receive a queue_skip_hint frame");
  assert.equal(hint.video_id, VID(12));
  assert.equal(r.dobj.readQueue()[0].video_id, VID(12));
});