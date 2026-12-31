// ---------------------------------------------------------------------------
// Signed primary-directory registration (v2.3): `POST /directory/primary`.
//
// Peer relays register up to 25 rooms at a time with an Ed25519 token signed
// by the project's mint key (`ss_fed_…`, see shared/federation.ts). The
// signature proves the registration comes from an authorized StreamSync
// deployment, so a rogue relay cannot inject fake rooms into the listings
// served to every client. Entries live 90s (PRIMARY_REGISTRATION_TTL_MS) and
// each federated (relay_url, room) pair also gets a sentinel row in
// directory_locks: later legacy bearer check-ins for that pair are rejected
// with 403 directory_key_mismatch (poisoning guard — only the signed path can
// refresh a federated entry).
//
// `GET /directory/primary` returns the current unexpired registrations so
// operators (and the static discovery anchor) can introspect federation state.
// ---------------------------------------------------------------------------

import {
  b64urlToBytes,
  parseFederationToken,
  parsePinnedFederationOrigins,
  PRIMARY_REGISTRATION_TTL_MS,
  validateFederationPayload,
  type FederationError,
} from "../../shared/federation.ts";
import { ed25519Verify, SUPPORTER_PASS_PUBLIC_KEY } from "../../shared/supporter-pass.js";
import { jsonResponse, readJsonRecord } from "./util.ts";
import type { DurableObjectStateLike, Env } from "./types.ts";

/** Lock sentinel: never equals sha256OfKey(any bearer), so checkins 403. */
const FEDERATION_LOCK_SENTINEL = "federation-signed-registration";

const ERROR_STATUS: Record<FederationError, number> = {
  invalid_payload: 400,
  token_expired: 401,
  origin_not_allowlisted: 403,
  too_many_rooms: 400,
  invalid_room: 400,
  invalid_tag: 400,
};

/** Lazy idempotent schema (same pattern as relay/src/paid-queue.ts). */
function ensureFederationSchema(ctx: DurableObjectStateLike): void {
  ctx.storage.sql.exec(
    `CREATE TABLE IF NOT EXISTS federation_registrations (
       relay_url TEXT PRIMARY KEY,
       rooms_json TEXT NOT NULL,
       registered_at INTEGER NOT NULL,
       expires_at INTEGER NOT NULL
     )`,
  );
}

/** Env override for the verification key; falls back to the embedded mint key. */
function federationPublicKey(env: Env): Uint8Array {
  const override = typeof env?.FEDERATION_PUBLIC_KEY === "string" ? env.FEDERATION_PUBLIC_KEY.trim() : "";
  return b64urlToBytes(override.length > 0 ? override : SUPPORTER_PASS_PUBLIC_KEY);
}

interface RegistrationRow {
  relay_url: string;
  rooms_json: string;
  registered_at: number;
  expires_at: number;
}

function listRegistrations(ctx: DurableObjectStateLike, now: number): Response {
  const sql = ctx.storage.sql;
  sql.exec("DELETE FROM federation_registrations WHERE expires_at <= ?1", now);
  const rows = sql
    .exec<RegistrationRow>(
      `SELECT relay_url, rooms_json, registered_at, expires_at
         FROM federation_registrations
        WHERE expires_at > ?1
        ORDER BY relay_url ASC`,
      now,
    )
    .toArray();
  const registrations = rows.map((row) => {
    let rooms: unknown = [];
    try {
      rooms = JSON.parse(row.rooms_json);
    } catch {
      rooms = [];
    }
    return { relay_url: row.relay_url, rooms, registered_at: row.registered_at, expires_at: row.expires_at };
  });
  return jsonResponse({ v: 1, updated_at: now, registrations }, 200);
}

/**
 * Handle `/directory/primary` inside the directory DO. `schedule` is the DO's
 * alarm scheduler so expired federated entries are reaped like check-in ones.
 */
export async function handleDirectoryPrimary(
  ctx: DurableObjectStateLike,
  env: Env,
  request: Request,
  schedule: (nextTs: number) => Promise<void>,
): Promise<Response> {
  ensureFederationSchema(ctx);
  const now = Date.now();
  if (request.method === "GET") return listRegistrations(ctx, now);
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);

  const body = await readJsonRecord(request);
  if (!body) return jsonResponse({ error: "invalid_json" }, 400);
  const parsed = parseFederationToken(body.token);
  if (!parsed) return jsonResponse({ error: "invalid_token" }, 401);

  const sigOk = await ed25519Verify(
    federationPublicKey(env),
    parsed.sigBytes,
    new TextEncoder().encode(parsed.signingInput),
  );
  if (!sigOk) return jsonResponse({ error: "invalid_token" }, 401);

  const result = validateFederationPayload(parsed.payload, {
    nowMs: now,
    pinnedOrigins: parsePinnedFederationOrigins(env?.FEDERATION_PINNED_ORIGINS),
  });
  if (!result.ok) return jsonResponse({ error: result.error }, ERROR_STATUS[result.error]);

  const { relayUrl, rooms } = result;
  const expiresAt = now + PRIMARY_REGISTRATION_TTL_MS;
  const sql = ctx.storage.sql;
  for (const entry of rooms) {
    // verified:false — the signature authenticates the peer deployment, not
    // the room host (same listing semantics as external check-ins).
    sql.exec(
      `INSERT OR REPLACE INTO directory_entries
         (relay_url, room, tag, verified, listeners, started_at, status, now_playing, updated_at, expires_at)
       VALUES (?1, ?2, ?3, 0, NULL, ?4, 'live', ?5, ?4, ?6)`,
      relayUrl,
      entry.room,
      entry.tag,
      now,
      entry.title,
      expiresAt,
    );
    sql.exec(
      "INSERT OR REPLACE INTO directory_locks (relay_url, room, key_sha256) VALUES (?1, ?2, ?3)",
      relayUrl,
      entry.room,
      FEDERATION_LOCK_SENTINEL,
    );
  }
  sql.exec("DELETE FROM federation_registrations WHERE expires_at <= ?1", now);
  sql.exec(
    "INSERT OR REPLACE INTO federation_registrations (relay_url, rooms_json, registered_at, expires_at) VALUES (?1, ?2, ?3, ?4)",
    relayUrl,
    JSON.stringify(rooms),
    now,
    expiresAt,
  );
  await schedule(expiresAt);
  return jsonResponse({ ok: true, relay_url: relayUrl, rooms: rooms.length, expires_at: expiresAt });
}
