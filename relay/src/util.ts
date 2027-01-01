import { DIRECTORY_DO_NAME } from "./constants.ts";
import type { Env } from "./types.ts";
import type { RelayTier, RoomStatus } from "../../shared/protocol.ts";

export const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "Authorization, Content-Type",
};

export function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...CORS_HEADERS, ...extraHeaders },
  });
}

export function tierOf(env: Env): RelayTier {
  return env.RELAY_TIER === "paid" ? "paid" : "free"; // default RELAY_TIER = "free"
}

export function isRoomStatus(value: unknown): value is RoomStatus {
  return value === "live" || value === "ad_break" || value === "idle";
}

/** v1.5: clamp a host volume to a finite float in [0, 1]; falls back to 1. */
export function clampVolume(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;
  return Math.min(1, Math.max(0, value));
}

/** v1.7: clamp the host queue cap to a non-negative whole number of seconds; 0 = no limit. */
export function clampMaxQueueDuration(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

export function nowPlayingFrom(artist: string | null | undefined, title: string | null | undefined): string {
  const a = typeof artist === "string" ? artist.trim() : "";
  const t = typeof title === "string" ? title.trim() : "";
  if (a && t) return `${a} - ${t}`;
  return t || a;
}

export function directoryStub(env: Env): { fetch(request: Request): Promise<Response> } | null {
  if (!env.DIRECTORY) return null;
  return env.DIRECTORY.get(env.DIRECTORY.idFromName(DIRECTORY_DO_NAME));
}

export function randomSuggestionId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Sanitize a listener-supplied display name for the host: strip control
 * and format characters, collapse whitespace, cap at 24 chars. Falls back
 * to "Listener" when missing or empty after sanitizing.
 */
export function sanitizeSender(sender: unknown): string {
  if (typeof sender !== "string") return "Listener";
  const cleaned = sender
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 24);
  return cleaned.length > 0 ? cleaned : "Listener";
}

/**
 * Sanitize an optional reaction sender: strip control and format characters,
 * collapse whitespace, cap at 32 chars. Returns null when missing or empty
 * after sanitizing — reactions may be anonymous.
 */
export function sanitizeReactionSender(sender: unknown): string | null {
  if (typeof sender !== "string") return null;
  const cleaned = sender
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 32);
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * v2.2: sanitize host-supplied track text for Discord webhook embeds and the
 * `?format=text` chat-bot line: strip control characters (including newlines)
 * and `@` symbols so a song title can never ping or mention anyone. Capped at
 * 200 chars; returns "" when missing.
 */
export function sanitizeForDiscordText(value: string | null | undefined): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/@/g, "")
    .trim()
    .slice(0, 200);
}

/** v2.2: collapse whitespace so chat-bot output is always a single line. */
export function toSingleLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

// DoS defense: unauthenticated callers (directory checkin/upsert/remove,
// federation register) reach readJsonRecord before any field validation, so an
// oversized JSON body would be fully buffered and parsed. Cap the body — the
// declared Content-Length first (cheap reject), then the decoded text as a
// backstop for chunked/streamed requests. Callers already map null → 400.
const MAX_JSON_BODY_BYTES = 256 * 1024;

export async function readJsonRecord(request: Request): Promise<Record<string, unknown> | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_JSON_BODY_BYTES) return null;
  try {
    const text = await request.text();
    if (text.length > MAX_JSON_BODY_BYTES) return null;
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
