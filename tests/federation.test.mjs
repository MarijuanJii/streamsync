/**
 * v2.3 federated-directory tests (node:test, zero npm deps).
 * Drives the real DirectoryDurableObject over an in-memory node:sqlite shim:
 * Ed25519-signed `POST /directory/primary` accept/reject paths, the peer-origin
 * allowlist (trycloudflare + pinned env), the 25-room cap, URL-stripped titles,
 * sentinel-lock poisoning guard against legacy bearer check-ins, TTL expiry and
 * GET introspection — plus unit coverage of shared/federation.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { DirectoryDurableObject } from "../relay/src/directory.ts";
import {
  isFederationOriginAllowed,
  normalizeFederationMode,
  parseFederationToken,
  stripUrlsFromText,
  validateFederationPayload,
  FEDERATION_MAX_ROOMS_PER_PEER,
} from "../shared/federation.ts";

const TUNNEL = "https://abc123.trycloudflare.com";
const PINNED = "https://peer.example.org";

/* ---------------- test key material (own seed; env-overrides the mint key) -- */

const { publicKey: pubA, privateKey: privA } = crypto.generateKeyPairSync("ed25519");
const { privateKey: privB } = crypto.generateKeyPairSync("ed25519");
const PUB_A_B64URL = pubA.export({ format: "jwk" }).x; // raw 32 bytes, base64url

const b64url = (buf) =>
  buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Sign a federation token exactly like the handler verifies it. */
function signFedToken(payload, privateKey = privA) {
  const payloadB64 = b64url(Buffer.from(JSON.stringify(payload), "utf8"));
  const signingInput = `ss_fed_${payloadB64}`;
  const sig = crypto.sign(null, Buffer.from(signingInput, "utf8"), privateKey);
  return `${signingInput}.${b64url(sig)}`;
}

function fedPayload(overrides = {}) {
  const now = Date.now();
  return {
    v: 1,
    iat: now,
    exp: now + 60_000,
    relay_url: TUNNEL,
    rooms: [{ room: "alpha-room", title: "Chill beats https://spam.example/buy", tag: "lofi" }],
    ...overrides,
  };
}

/** DirectoryDurableObject over node:sqlite with a federation-capable env. */
function makeFedDirectory(envOverrides = {}) {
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
  const env = { FEDERATION_PUBLIC_KEY: PUB_A_B64URL, ...envOverrides };
  const dobj = new DirectoryDurableObject(ctx, env);
  const req = (path, init) => dobj.fetch(new Request(`https://primary.test${path}`, init));
  const postPrimary = (body) =>
    req("/directory/primary", { method: "POST", body: JSON.stringify(body) });
  const checkin = (body, key) =>
    req("/directory/checkin", {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    });
  return { db, dobj, req, postPrimary, checkin, alarm: () => alarm };
}

/* ---------------- signed registration: happy path ---------------- */

test("signed primary registration lists rooms and schedules cleanup", async () => {
  const { req, postPrimary, alarm } = makeFedDirectory();
  const res = await postPrimary({ token: signFedToken(fedPayload()) });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.ok, true);
  assert.equal(out.rooms, 1);
  assert.ok(alarm() > Date.now(), "registration must schedule the expiry alarm");

  const listing = await (await req("/directory.json")).json();
  assert.equal(listing.rooms.length, 1);
  const entry = listing.rooms[0];
  assert.equal(entry.room, "alpha-room");
  assert.equal(entry.tag, "lofi");
  assert.equal(entry.verified, false, "federation authenticates the peer, not the room host");
  assert.equal(entry.relay_url, TUNNEL);
  assert.equal(entry.now_playing, "Chill beats", "URL substrings must be stripped from titles");
});

test("GET /directory/primary introspects live registrations only", async () => {
  const { db, req, postPrimary } = makeFedDirectory();
  await postPrimary({ token: signFedToken(fedPayload()) });
  const live = await (await req("/directory/primary")).json();
  assert.equal(live.registrations.length, 1);
  assert.equal(live.registrations[0].relay_url, TUNNEL);

  // Expire the row out-of-band; GET must prune it from the introspection view.
  db.prepare("UPDATE federation_registrations SET expires_at = ?1").run(Date.now() - 1);
  const after = await (await req("/directory/primary")).json();
  assert.equal(after.registrations.length, 0);
});

/* ---------------- signature / expiry / allowlist gates ---------------- */

test("token signed by a different key is rejected", async () => {
  const { postPrimary } = makeFedDirectory();
  const res = await postPrimary({ token: signFedToken(fedPayload(), privB) });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, "invalid_token");
});

test("tampered payload with a valid signature is rejected", async () => {
  const { postPrimary } = makeFedDirectory();
  const good = signFedToken(fedPayload());
  const [, sig] = good.split(".");
  const swappedB64 = b64url(Buffer.from(JSON.stringify(fedPayload({ relay_url: PINNED })), "utf8"));
  const res = await postPrimary({ token: `ss_fed_${swappedB64}.${sig}` });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, "invalid_token");
});

test("expired registration token is rejected with 401", async () => {
  const { postPrimary } = makeFedDirectory();
  const now = Date.now();
  const res = await postPrimary({
    token: signFedToken(fedPayload({ iat: now - 120_000, exp: now - 1 })),
  });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, "token_expired");
});

test("non-allowlisted peer origin is rejected unless pinned via env", async () => {
  const strict = makeFedDirectory();
  const res = await strict.postPrimary({
    token: signFedToken(fedPayload({ relay_url: PINNED })),
  });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, "origin_not_allowlisted");

  const pinned = makeFedDirectory({ FEDERATION_PINNED_ORIGINS: ` ${PINNED} ,` });
  const ok = await pinned.postPrimary({ token: signFedToken(fedPayload({ relay_url: PINNED })) });
  assert.equal(ok.status, 200, "pinned origins from env must be accepted");
});

test("malformed tokens and bodies are rejected", async () => {
  const { postPrimary } = makeFedDirectory();
  for (const token of ["", "ss_sup_abc.def", "ss_fed_onlyonepart", "ss_fed_!!!.###"]) {
    const res = await postPrimary({ token });
    assert.equal(res.status, 401, `token ${JSON.stringify(token)} must be rejected`);
  }
  const noBody = await postPrimary({});
  assert.equal(noBody.status, 401);
  const badMethod = await makeFedDirectory().req("/directory/primary", { method: "DELETE" });
  assert.equal(badMethod.status, 405);
});

/* ---------------- room-count cap + per-room validation ---------------- */

test("more than 25 rooms in one registration is rejected", async () => {
  const { postPrimary } = makeFedDirectory();
  const rooms = Array.from({ length: FEDERATION_MAX_ROOMS_PER_PEER + 1 }, (_, i) => ({
    room: `room-${i}`,
    tag: "chill",
  }));
  const res = await postPrimary({ token: signFedToken(fedPayload({ rooms })) });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "too_many_rooms");

  const atCap = rooms.slice(0, FEDERATION_MAX_ROOMS_PER_PEER);
  const ok = await postPrimary({ token: signFedToken(fedPayload({ rooms: atCap })) });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).rooms, FEDERATION_MAX_ROOMS_PER_PEER);
});

test("invalid room ids and tags inside a registration are rejected", async () => {
  const { postPrimary } = makeFedDirectory();
  const badRoom = await postPrimary({
    token: signFedToken(fedPayload({ rooms: [{ room: "NO PE spaces!", tag: "chill" }] })),
  });
  assert.equal(badRoom.status, 400);
  assert.equal((await badRoom.json()).error, "invalid_room");

  const badTag = await postPrimary({
    token: signFedToken(fedPayload({ rooms: [{ room: "ok-room", tag: "not-a-tag" }] })),
  });
  assert.equal(badTag.status, 400);
  assert.equal((await badTag.json()).error, "invalid_tag");
});

/* ---------------- poisoning guard vs legacy bearer check-ins ---------------- */

test("legacy check-in cannot overwrite a federated entry (sentinel lock)", async () => {
  const { req, postPrimary, checkin } = makeFedDirectory();
  await postPrimary({ token: signFedToken(fedPayload()) });
  for (const key of ["attacker-key", "host-key"]) {
    const res = await checkin(
      { room: "alpha-room", tag: "metal", relay_url: TUNNEL, now_playing: "pwned" },
      key,
    );
    assert.equal(res.status, 403, `bearer ${key} must not touch the federated pair`);
    assert.equal((await res.json()).error, "directory_key_mismatch");
  }
  const listing = await (await req("/directory.json")).json();
  assert.equal(listing.rooms[0].tag, "lofi", "federated entry must survive unchanged");
});

test("legacy check-in still works for non-federated pairs", async () => {
  const { postPrimary, checkin } = makeFedDirectory();
  await postPrimary({ token: signFedToken(fedPayload()) });
  const res = await checkin(
    { room: "other-room", tag: "chill", relay_url: TUNNEL },
    "legacy-key",
  );
  assert.equal(res.status, 200, "unrelated pairs keep the legacy bearer flow");
});

/* ---------------- shared/federation.ts unit coverage ---------------- */

test("normalizeFederationMode defaults unknown values to none", () => {
  assert.equal(normalizeFederationMode("paid"), "paid");
  assert.equal(normalizeFederationMode("all"), "all");
  assert.equal(normalizeFederationMode("none"), "none");
  for (const bad of [undefined, null, "", "PAID", 42, {}]) {
    assert.equal(normalizeFederationMode(bad), "none");
  }
});

test("parseFederationToken rejects malformed envelopes", () => {
  assert.equal(parseFederationToken(null), null);
  assert.equal(parseFederationToken(123), null);
  assert.equal(parseFederationToken("ss_fed_notbase64!xyz"), null);
  const parsed = parseFederationToken(signFedToken(fedPayload()));
  assert.ok(parsed, "well-formed token must parse");
  assert.equal(parsed.payload.v, 1);
  assert.ok(parsed.signingInput.startsWith("ss_fed_"));
  assert.equal(parsed.sigBytes.length, 64);
});

test("stripUrlsFromText drops http(s)/www substrings and caps length", () => {
  assert.equal(stripUrlsFromText("Lo-fi https://open.spotify.com/track/x + more"), "Lo-fi + more");
  assert.equal(stripUrlsFromText("visit www.evil.example now"), "visit now");
  assert.equal(stripUrlsFromText(42), "");
  assert.equal(stripUrlsFromText("x".repeat(300)).length, 100);
});

test("isFederationOriginAllowed: tunnel subdomains yes, apex/other no", () => {
  assert.equal(isFederationOriginAllowed(TUNNEL), true);
  assert.equal(isFederationOriginAllowed("https://trycloudflare.com"), false, "apex is not a tenant");
  assert.equal(isFederationOriginAllowed(PINNED), false);
  assert.equal(isFederationOriginAllowed(PINNED, [PINNED]), true);
  assert.equal(isFederationOriginAllowed("http://localhost:8787"), false);
  assert.equal(isFederationOriginAllowed("https://127.0.0.1"), false);
});

test("validateFederationPayload enforces shape, expiry and room rules", () => {
  const now = Date.now();
  const base = { nowMs: now };
  assert.equal(validateFederationPayload(null, base).error, "invalid_payload");
  assert.equal(validateFederationPayload({ ...fedPayload(), v: 2 }, base).error, "invalid_payload");
  assert.equal(
    validateFederationPayload(fedPayload({ exp: now - 1 }), base).error,
    "token_expired",
  );
  assert.equal(
    validateFederationPayload(fedPayload({ relay_url: PINNED }), base).error,
    "origin_not_allowlisted",
  );
  assert.equal(validateFederationPayload(fedPayload({ rooms: [] }), base).error, "invalid_payload");
  assert.equal(validateFederationPayload(fedPayload(), base).ok, true, "tunnel origin is allowlisted by default");
});