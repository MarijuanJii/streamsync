// ---------------------------------------------------------------------------
// Directory federation (v2.3): room-level opt-in mode + the signed primary
// registration envelope (`POST /directory/primary`).
//
// Token format (mirrors the supporter-pass envelope, distinct prefix):
//   ss_fed_<base64urlPayload>.<base64urlEd25519Signature>
//   payload = {"v":1,"iat":<ms>,"exp":<ms>,"relay_url":"https://…",
//              "rooms":[{"room":"…","title":"…","tag":"lofi"}, …]}
//   signature is over the exact ASCII bytes of "ss_fed_<payload>".
//
// Only format/parsing + pure validation live here; Ed25519 verification needs
// the relay's key material and lives in relay/src/directory-federation.ts.
// ---------------------------------------------------------------------------

import { validDirectoryTag, type DirectoryTag } from "./directory.ts";
import { validRoomId } from "./room-id.ts";
import { validateDirectoryRelayUrl } from "./origins.ts";

/** Host opt-in: expose this room to the federated directory (default "none"). */
export type FederationMode = "none" | "paid" | "all";

export function isValidFederationMode(v: unknown): v is FederationMode {
  return v === "none" || v === "paid" || v === "all";
}

/** Valid mode as-is, anything else falls back to "none" (opt-in default). */
export function normalizeFederationMode(v: unknown): FederationMode {
  return isValidFederationMode(v) ? v : "none";
}

/** Hard cap on rooms carried by one peer's signed registration. */
export const FEDERATION_MAX_ROOMS_PER_PEER = 25;

/** Directory entries + registration rows live for 90s; peers re-sign often. */
export const PRIMARY_REGISTRATION_TTL_MS = 90_000;

/* ---------------- base64url (private in supporter-pass.js; own copy) ------- */

export function b64urlToBytes(b64: string): Uint8Array {
  const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
  const bin = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const FED_TOKEN_RE = /^ss_fed_([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/;

/**
 * Parse the federation token envelope without checking the signature. Null if
 * malformed or the payload is not valid JSON. `signingInput` is the exact
 * ASCII string the Ed25519 signature must cover.
 */
export function parseFederationToken(token: unknown): {
  payload: unknown;
  signingInput: string;
  sigBytes: Uint8Array;
} | null {
  if (typeof token !== "string") return null;
  const m = FED_TOKEN_RE.exec(token.trim());
  if (!m) return null;
  try {
    const json = new TextDecoder().decode(b64urlToBytes(m[1]!));
    return { payload: JSON.parse(json), signingInput: `ss_fed_${m[1]}`, sigBytes: b64urlToBytes(m[2]!) };
  } catch {
    return null;
  }
}

/* ---------------- peer-origin allowlist ------------------------------------ */

/**
 * True when the origin is a bare https URL on a Cloudflare Tunnel
 * (`https://<sub>.trycloudflare.com`) or on one of the operator's pinned
 * domains. Applies to the signed federation path only — legacy
 * `/directory/checkin` keeps its own (unallowlisted) validation.
 */
export function isFederationOriginAllowed(origin: unknown, pinnedOrigins: readonly string[] = []): boolean {
  const normalized = validateDirectoryRelayUrl(origin, false);
  if (!normalized) return false;
  let host: string;
  try {
    host = new URL(normalized).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host.endsWith(".trycloudflare.com") && host !== "trycloudflare.com") return true;
  return pinnedOrigins.some((pinned) => validateDirectoryRelayUrl(pinned, false) === normalized);
}

/** Comma-separated `FEDERATION_PINNED_ORIGINS` env value -> trimmed list. */
export function parsePinnedFederationOrigins(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  return raw.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
}

/* ---------------- payload validation --------------------------------------- */

export interface FederationRoom {
  room: string;
  /** URL-free display title ("" when absent or fully stripped). */
  title: string;
  tag: DirectoryTag;
}

export type FederationError =
  | "invalid_payload"
  | "token_expired"
  | "origin_not_allowlisted"
  | "too_many_rooms"
  | "invalid_room"
  | "invalid_tag";

const URL_IN_TEXT_RE = /\b(?:https?:\/\/|www\.)\S+/gi;

/** Drop any http(s)/www URL substrings, collapse whitespace, cap at 100 chars. */
export function stripUrlsFromText(text: unknown): string {
  if (typeof text !== "string") return "";
  return text.replace(URL_IN_TEXT_RE, "").replace(/\s+/g, " ").trim().slice(0, 100);
}

/**
 * Validate a decoded registration payload: shape, expiry, allowlisted peer
 * origin and ≤25 rooms with valid ids/tags. Titles are URL-stripped here so
 * no caller can store link-spam in the public directory.
 */
export function validateFederationPayload(
  payload: unknown,
  opts: { nowMs: number; pinnedOrigins?: readonly string[] },
): { ok: true; relayUrl: string; rooms: FederationRoom[] } | { ok: false; error: FederationError } {
  if (typeof payload !== "object" || payload === null) return { ok: false, error: "invalid_payload" };
  const p = payload as Record<string, unknown>;
  if (p.v !== 1) return { ok: false, error: "invalid_payload" };
  if (typeof p.iat !== "number" || !Number.isFinite(p.iat)) return { ok: false, error: "invalid_payload" };
  if (typeof p.exp !== "number" || !Number.isFinite(p.exp)) return { ok: false, error: "invalid_payload" };
  if (p.exp <= opts.nowMs) return { ok: false, error: "token_expired" };
  const relayUrl = validateDirectoryRelayUrl(p.relay_url, false);
  if (!relayUrl) return { ok: false, error: "invalid_payload" };
  if (!isFederationOriginAllowed(relayUrl, opts.pinnedOrigins ?? [])) {
    return { ok: false, error: "origin_not_allowlisted" };
  }
  if (!Array.isArray(p.rooms) || p.rooms.length === 0) return { ok: false, error: "invalid_payload" };
  if (p.rooms.length > FEDERATION_MAX_ROOMS_PER_PEER) return { ok: false, error: "too_many_rooms" };
  const rooms: FederationRoom[] = [];
  for (const raw of p.rooms) {
    if (typeof raw !== "object" || raw === null) return { ok: false, error: "invalid_payload" };
    const r = raw as Record<string, unknown>;
    const room = validRoomId(r.room);
    if (!room) return { ok: false, error: "invalid_room" };
    let tag: DirectoryTag = "variety";
    if (r.tag !== undefined) {
      const valid = validDirectoryTag(r.tag);
      if (!valid) return { ok: false, error: "invalid_tag" };
      tag = valid;
    }
    rooms.push({ room, title: stripUrlsFromText(r.title), tag });
  }
  return { ok: true, relayUrl, rooms };
}
