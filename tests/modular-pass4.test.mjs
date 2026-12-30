/**
 * Pass-4 modularization tests (node:test, zero npm deps).
 * Covers relay/src/quota-guard.ts (the 75,000/day shared-account reserve),
 * relay/src/directory.ts (DirectoryDurableObject over an in-memory SQL shim),
 * and the scripts/audit.mjs gate itself. Node strips TS types natively, so the
 * .ts modules are imported directly — no build step needed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createQuotaGuard, DAILY_SOFT_CAP } from "../relay/src/quota-guard.ts";
import { DirectoryDurableObject } from "../relay/src/directory.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const NOON = Date.UTC(2026, 0, 5, 12, 0, 0); // fixed UTC noon: deterministic rollover math

/* ---------------- quota guard (75k/day reserve) ---------------- */

test("quota guard allows traffic under the cap and rejects past it", () => {
  const g = createQuotaGuard({ softCap: 3, now: () => NOON });
  assert.equal(g.remaining(), 3);
  for (let i = 0; i < 3; i++) {
    const d = g.tryConsume(false);
    assert.equal(d.ok, true, `public request #${i + 1} under cap must pass`);
    assert.equal(d.retryAfterSec, 0);
  }
  assert.equal(g.remaining(), 0);
  const over = g.tryConsume(false);
  assert.equal(over.ok, false, "request past the soft cap must be rejected (429 reserved)");
  assert.ok(over.retryAfterSec > 0 && over.retryAfterSec <= 86_400, "retryAfterSec is seconds to UTC midnight");
  assert.equal(g.count(), 3, "a rejected request must not consume budget");
});

test("quota guard: Supporter Pass bypasses the cap without consuming", () => {
  const g = createQuotaGuard({ softCap: 1, now: () => NOON });
  assert.equal(g.tryConsume(false).ok, true);
  assert.equal(g.tryConsume(false).ok, false);
  for (let i = 0; i < 5; i++) assert.equal(g.tryConsume(true).ok, true, "supporter always allowed");
  assert.equal(g.count(), 1, "supporter traffic never increments the counter");
});

test("quota guard rolls over at UTC midnight", () => {
  let t = NOON;
  const g = createQuotaGuard({ softCap: 2, now: () => t });
  g.tryConsume(false);
  g.tryConsume(false);
  assert.equal(g.tryConsume(false).ok, false, "cap must hold before rollover");
  t += 86_400_000; // next UTC day
  assert.equal(g.count(), 0, "new UTC day starts empty");
  assert.equal(g.tryConsume(false).ok, true);
});

test("quota guard shares an isolate-level store across instances", () => {
  const store = new Map();
  const a = createQuotaGuard({ softCap: 2, now: () => NOON, store });
  const b = createQuotaGuard({ softCap: 2, now: () => NOON, store });
  a.tryConsume(false);
  a.tryConsume(false);
  assert.equal(b.count(), 2, "guards over one store see the same day count");
  assert.equal(b.tryConsume(false).ok, false);
});

test("default cap is exactly 75,000/day with supporter bypass at the boundary", () => {
  const g = createQuotaGuard({ now: () => NOON });
  assert.equal(DAILY_SOFT_CAP, 75_000);
  for (let i = 0; i < DAILY_SOFT_CAP; i++) {
    if (!g.tryConsume(false).ok) { assert.fail(`public request #${i + 1} unexpectedly rejected`); }
  }
  assert.equal(g.tryConsume(false).ok, false, `request #${DAILY_SOFT_CAP + 1} must be rejected`);
  assert.equal(g.tryConsume(true).ok, true, "Supporter Pass allowed at the cap");
  assert.equal(g.count(), DAILY_SOFT_CAP);
});

/* ---------------- directory durable object ---------------- */

const RELAY = "https://relay.example.com";

/** DirectoryDurableObject over node:sqlite (real SQL engine, zero fakes). */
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
      async get() { return undefined; },
      async put() {},
      async delete() { return false; },
      async getAlarm() { return alarm; },
      async setAlarm(ts) { alarm = ts; },
      async deleteAlarm() { alarm = null; },
    },
    async blockConcurrencyWhile(cb) { return cb(); },
  };
  const dobj = new DirectoryDurableObject(ctx, {});
  const req = (path, init) => dobj.fetch(new Request(`https://relay.test${path}`, init));
  const post = (path, body, key) =>
    req(path, {
      method: "POST",
      headers: key ? { authorization: `Bearer ${key}` } : undefined,
      body: JSON.stringify(body),
    });
  return { db, dobj, req, post, alarm: () => alarm };
}

test("directory checkin lists a room as unverified and schedules cleanup", async () => {
  const { req, post, alarm } = makeDirectory();
  const res = await post("/directory/checkin", { room: "alpha-room", tag: "chill", relay_url: RELAY }, "key-1");
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.ok, true);
  assert.equal(out.verified, false, "external check-ins are never trusted as verified");
  assert.ok(alarm() > Date.now(), "checkin must schedule the expiry alarm");
  const listing = await (await req("/directory.json")).json();
  assert.equal(listing.rooms.length, 1);
  assert.equal(listing.rooms[0].room, "alpha-room");
  assert.equal(listing.rooms[0].verified, false);
});

test("directory checkin locks the room to its first directory key", async () => {
  const { req, post } = makeDirectory();
  const body = { room: "beta-room", tag: "lofi", relay_url: RELAY };
  assert.equal((await post("/directory/checkin", body, "key-a")).status, 200);
  const mismatch = await post("/directory/checkin", body, "key-b");
  assert.equal(mismatch.status, 403);
  assert.equal((await mismatch.json()).error, "directory_key_mismatch");
  assert.equal((await req("/directory/checkin", { method: "POST", body: JSON.stringify(body) })).status, 401);
});

test("directory internal upsert/remove manages verified listings", async () => {
  const { req, post } = makeDirectory();
  const up = await post("/directory/upsert", { room: "gamma-room", tag: "pop", relay_url: RELAY, status: "live", listeners: 7 });
  assert.equal((await up.json()).verified, true);
  let listing = await (await req("/directory.json")).json();
  assert.equal(listing.rooms[0].verified, true);
  assert.equal(listing.rooms[0].listeners, 7);
  const idle = await post("/directory/upsert", { room: "gamma-room", tag: "pop", relay_url: RELAY, status: "idle" });
  assert.equal((await idle.json()).listed, false, "idle status removes the listing");
  listing = await (await req("/directory.json")).json();
  assert.equal(listing.rooms.length, 0);
});

test("directory alarm purges expired rows; unknown routes 404", async () => {
  const { db, dobj, req, post } = makeDirectory();
  await post("/directory/upsert", { room: "delta-room", tag: "rock", relay_url: RELAY, status: "live" });
  db.exec("UPDATE directory_entries SET expires_at = 1"); // force expiry
  await dobj.alarm();
  assert.equal((await (await req("/directory.json")).json()).rooms.length, 0);
  assert.equal((await req("/nope")).status, 404);
});

/* ---------------- audit gate ---------------- */

test("scripts/audit.mjs passes all four gates", () => {
  const run = spawnSync(process.execPath, [join(ROOT, "scripts", "audit.mjs")], { encoding: "utf8" });
  assert.equal(run.status, 0, `audit failed:\n${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /audit PASS/);
});