/**
 * v2.3 multi-stream switcher tests (node:test, zero npm deps).
 * Part 1 exercises the shared protocol helpers (buildStreamSet /
 * isValidStreamSet); part 2 drives the real RoomDurableObject over an
 * in-memory node:sqlite shim to verify publish validation, per-key
 * sanitization, preserve-vs-replace semantics and keepalive write-skip
 * consistency; part 3 runs applyStreamPills from web/app-controls.js in a
 * vm sandbox against a minimal fake DOM (no innerHTML anywhere).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { RoomDurableObject } from "../relay/src/room.ts";
import { sha256OfKey } from "../shared/keys.ts";
import { buildStreamSet, isValidStreamSet } from "../shared/room-fields.ts";

const KEY = "test-relay-key";
const HOUR = 3_600_000;
const YT = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
const TW = "https://www.twitch.tv/somechannel";
const KC = "https://kick.com/somechannel";

/* ---------------- shared helpers: buildStreamSet / isValidStreamSet ---------------- */

test("buildStreamSet: an omitted field preserves the previous set", () => {
  const prev = { youtube: YT, twitch: TW };
  assert.deepEqual(buildStreamSet(undefined, prev), prev);
  assert.equal(buildStreamSet(undefined, null), null);
});

test("buildStreamSet: a provided set replaces wholesale and drops invalid entries", () => {
  const out = buildStreamSet({ youtube: YT, twitch: "javascript:alert(1)", kick: "  " }, { twitch: TW });
  assert.deepEqual(out, { youtube: YT }, "invalid/empty values drop; prev is NOT merged");
});

test("buildStreamSet: empty or fully-invalid sets collapse to null", () => {
  assert.equal(buildStreamSet({}, { youtube: YT }), null);
  assert.equal(buildStreamSet({ twitch: "not a url" }, null), null);
});

test("isValidStreamSet: shape gate accepts only plain objects of string platform values", () => {
  assert.equal(isValidStreamSet({}), true, "empty object clears the set");
  assert.equal(isValidStreamSet({ youtube: YT, twitch: TW, kick: KC }), true);
  assert.equal(isValidStreamSet([]), false, "arrays are rejected");
  assert.equal(isValidStreamSet(null), false);
  assert.equal(isValidStreamSet("streams"), false);
  assert.equal(isValidStreamSet({ vimeo: KC }), false, "unknown platform keys are rejected");
  assert.equal(isValidStreamSet({ youtube: 42 }), false, "non-string values are rejected");
});

/* ---------------- relay: POST /rooms/:id/state streams handling ---------------- */

/** RoomDurableObject over node:sqlite with a seeded claim + live room row. */
async function makeRoom() {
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
  const room = "streamsroom";
  db.prepare(
    "INSERT INTO claims (room, host_key_sha256, created_at, last_live_at, claim_expires_at) VALUES (?1, ?2, ?3, NULL, ?4)",
  ).run(room, await sha256OfKey(KEY), Date.now(), Date.now() + HOUR);
  db.prepare(
    "INSERT INTO rooms (room, seq, state_json, started_at, live_expires_at) VALUES (?1, ?2, ?3, ?4, ?5)",
  ).run(room, 1, JSON.stringify({ status: "live" }), Date.now(), Date.now() + HOUR);
  const publish = (body) =>
    dobj.fetch(new Request(`https://relay.test/rooms/${room}/state`, {
      method: "POST",
      headers: { authorization: `Bearer ${KEY}` },
      body: JSON.stringify(body),
    }));
  const packet = () => JSON.parse(db.prepare("SELECT state_json FROM rooms WHERE room = ?1").get(room).state_json);
  const seq = () => db.prepare("SELECT seq FROM rooms WHERE room = ?1").get(room).seq;
  return { db, dobj, sockets, room, publish, packet, seq };
}

test("publish: malformed streams payloads are rejected with 400 invalid_streams", async () => {
  const r = await makeRoom();
  for (const bad of [[], "youtube", { vimeo: KC }, { youtube: 42 }, null]) {
    const res = await r.publish({ status: "live", streams: bad });
    assert.equal(res.status, 400, `streams=${JSON.stringify(bad)} must be rejected`);
    assert.deepEqual(await res.json(), { error: "invalid_streams" });
  }
});

test("publish: valid streams land in the packet with per-key URL sanitization", async () => {
  const r = await makeRoom();
  const res = await r.publish({ status: "live", streams: { youtube: YT, twitch: "javascript:alert(1)", kick: KC } });
  assert.equal(res.status, 200);
  assert.deepEqual(r.packet().streams, { youtube: YT, kick: KC }, "invalid entries drop, valid ones survive");
});

test("publish: omitted streams preserve the previous set; {} clears it to null", async () => {
  const r = await makeRoom();
  assert.equal((await r.publish({ status: "live", streams: { twitch: TW } })).status, 200);
  await r.publish({ status: "live" }); // keepalive without streams
  assert.deepEqual(r.packet().streams, { twitch: TW }, "omitted field preserves the set");
  await r.publish({ status: "live", streams: {} });
  assert.equal(r.packet().streams, null, "empty object clears the switcher set");
});

test("publish keepalive skip: changed streams force a row write; identical ones skip it", async () => {
  const r = await makeRoom();
  const ws = { sent: [], send(msg) { this.sent.push(JSON.parse(msg)); }, close() {}, serializeAttachment() {}, deserializeAttachment() { return null; } };
  r.sockets.push(ws);
  await r.publish({ status: "live" }); // seq 1 -> 2
  assert.equal(r.seq(), 2);
  await r.publish({ status: "live", streams: { youtube: YT } }); // core changed -> write
  assert.equal(r.seq(), 3);
  await r.publish({ status: "live", streams: { youtube: YT } }); // identical -> row write skipped
  assert.equal(r.seq(), 3, "per-key streams comparison must not break the keepalive skip");
  assert.ok(ws.sent.length >= 3, "WS broadcast still fires on every publish");
});

/* ---------------- web: applyStreamPills in a vm sandbox ---------------- */

const controlsSrc = readFileSync(new URL("../web/app-controls.js", import.meta.url), "utf8");
const pillsCode = (() => {
  const start = controlsSrc.indexOf("const STREAM_PILL_PLATFORMS");
  const fnStart = controlsSrc.indexOf("function applyStreamPills");
  assert.ok(start > 0 && fnStart > start, "applyStreamPills block must exist in app-controls.js");
  return controlsSrc.slice(start, controlsSrc.indexOf("\n}", fnStart) + 2);
})();

function fakeEl(tag) {
  return {
    tag, hidden: false, firstChild: null, children: [], attrs: {}, listeners: {},
    className: "", title: "", type: "", textContent: "",
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      contains(c) { return this._set.has(c); },
    },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    appendChild(child) { this.children.push(child); if (!this.firstChild) this.firstChild = child; return child; },
    removeChild(child) {
      this.children = this.children.filter((c) => c !== child);
      this.firstChild = this.children[0] ?? null;
    },
    addEventListener(type, fn) { this.listeners[type] = fn; },
  };
}

function makePillSandbox() {
  const row = fakeEl("div");
  const card = fakeEl("div");
  const loaded = [];
  const sandbox = {
    el: { streamPills: row, streamCard: card },
    app: { streamParsed: null, appliedStreamPills: null, lastPacket: null },
    document: {
      createElement: (tag) => fakeEl(tag),
      createTextNode: (text) => ({ text }),
    },
    loadStream: (url, override) => { loaded.push([url, override]); return true; },
  };
  vm.createContext(sandbox);
  vm.runInContext(pillsCode, sandbox);
  return { sandbox, row, card, loaded };
}

test("applyStreamPills: renders one pill per platform in fixed order, revealing the card", () => {
  const { sandbox, row, card } = makePillSandbox();
  sandbox.app.lastPacket = { streams: { kick: KC, youtube: YT, twitch: TW } };
  sandbox.applyStreamPills(sandbox.app.lastPacket);
  assert.equal(row.hidden, false);
  assert.equal(card.hidden, false, "switcher visible ⇒ stream card must be reachable");
  assert.deepEqual(row.children.map((p) => p.className), [
    "stream-pill stream-pill-youtube", "stream-pill stream-pill-twitch", "stream-pill stream-pill-kick",
  ], "pill order is fixed (youtube, twitch, kick) regardless of packet key order");
  assert.equal(row.children[0].attrs["aria-pressed"], "false");
});

test("applyStreamPills: clicking a pill loads that URL as an override; active tracks the embed", () => {
  const { sandbox, row, loaded } = makePillSandbox();
  const packet = { streams: { youtube: YT, twitch: TW } };
  sandbox.app.lastPacket = packet;
  sandbox.applyStreamPills(packet);
  row.children[1].listeners.click(); // Twitch pill
  assert.deepEqual(loaded, [[TW, true]]);
  sandbox.app.streamParsed = { kind: "twitch", value: "somechannel" };
  sandbox.applyStreamPills(packet); // rebuild with twitch active
  assert.equal(row.children.length, 2, "rebuild replaces rather than duplicates");
  assert.equal(row.children[1].classList.contains("active"), true);
  assert.equal(row.children[0].classList.contains("active"), false);
  assert.equal(row.children[1].attrs["aria-pressed"], "true");
  assert.equal(row.children[0].attrs["aria-pressed"], "false");
});

test("applyStreamPills: empty/missing sets hide the row and identical signatures do not churn", () => {
  const { sandbox, row } = makePillSandbox();
  const packet = { streams: { kick: KC } };
  sandbox.app.lastPacket = packet;
  sandbox.applyStreamPills(packet);
  assert.equal(row.children.length, 1);
  sandbox.applyStreamPills(packet); // same signature → no rebuild
  assert.equal(row.children.length, 1);
  sandbox.applyStreamPills({ streams: {} });
  assert.equal(row.hidden, true);
  assert.equal(row.children.length, 0, "hidden row is also emptied");
  sandbox.applyStreamPills(undefined); // missing packet field stays hidden
  assert.equal(row.hidden, true);
});
