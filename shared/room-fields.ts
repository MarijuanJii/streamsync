import type { StreamUrlSet } from "./packets.ts";

/** Hosts allowed in a room's `stream_url` (live stream embed). */
export const STREAM_URL_HOSTS = ["twitch.tv","www.twitch.tv","m.twitch.tv","youtube.com","www.youtube.com","m.youtube.com","youtu.be","kick.com","www.kick.com","m.kick.com"] as const;

/** The three platform keys accepted in a room's v2.3 `streams` set. */
export const STREAM_PLATFORM_KEYS = ["youtube", "twitch", "kick"] as const;

/**
 * Validate an optional host-published `streams` object: must be a plain
 * object (not an array) carrying only the youtube/twitch/kick keys, each with
 * a string value. An empty object is valid — it clears the set.
 */
export function isValidStreamSet(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const rec = value as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (!(STREAM_PLATFORM_KEYS as readonly string[]).includes(key)) return false;
    if (typeof rec[key] !== "string") return false;
  }
  return true;
}

/**
 * Sanitize the host's per-platform `streams` set for a state packet. An
 * omitted (`undefined`) field preserves the previous packet's set; any
 * provided set REPLACES it wholesale — each value passes validateStreamUrl,
 * invalid entries drop, and an empty result collapses to null so listeners
 * hide the switcher pills.
 */
export function buildStreamSet(
  next: unknown,
  prev: StreamUrlSet | null | undefined,
): StreamUrlSet | null {
  if (next === undefined) return prev ?? null;
  const out: StreamUrlSet = {};
  for (const key of STREAM_PLATFORM_KEYS) {
    const url = validateStreamUrl((next as Record<string, unknown>)[key]);
    if (url !== null) out[key] = url;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** Max length of a `stream_url` value. */
export const STREAM_URL_MAX_LEN = 256;

/**
 * Validate an optional room `stream_url`: must be a plain https:// URL (no
 * credentials) whose host is on the allowlist above, at most 256 chars.
 * Returns the trimmed URL or null when invalid/empty.
 */
export function validateStreamUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > STREAM_URL_MAX_LEN) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  const host = url.hostname.toLowerCase();
  if (!(STREAM_URL_HOSTS as readonly string[]).includes(host)) return null;
  return trimmed;
}

export function isValidStreamUrl(value: unknown): boolean {
  return validateStreamUrl(value) !== null;
}

/** Hosts allowed in a room's `discord_url` (community invite link, v1.8). */
export const DISCORD_URL_HOSTS = [
  "discord.gg",
  "discord.com",
] as const;

/** Max length of a `discord_url` value. */
export const DISCORD_URL_MAX_LEN = 120;

/**
 * Validate an optional room `discord_url`: must be a plain https:// URL (no
 * credentials) whose host is discord.gg or discord.com with a path starting
 * `/invite/`, at most 120 chars. Returns the trimmed URL or null when
 * invalid/empty.
 */
export function validateDiscordUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > DISCORD_URL_MAX_LEN) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  const host = url.hostname.toLowerCase();
  if (!(DISCORD_URL_HOSTS as readonly string[]).includes(host)) return null;
  if (!url.pathname.startsWith("/invite/")) return null;
  return trimmed;
}

export function isValidDiscordUrl(value: unknown): boolean {
  return validateDiscordUrl(value) !== null;
}

/** Max length of a `playlist_title` value. */
export const PLAYLIST_TITLE_MAX_LEN = 120;

/**
 * Validate an optional room `playlist_title`: plain text, at most 120 chars.
 * Returns the trimmed title or null when invalid/empty.
 */
export function validatePlaylistTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > PLAYLIST_TITLE_MAX_LEN) return null;
  return trimmed;
}

export function isValidPlaylistTitle(value: unknown): boolean {
  return validatePlaylistTitle(value) !== null;
}

/** Max length of a `playlist_url` value. */
export const PLAYLIST_URL_MAX_LEN = 256;

/** Hosts allowed in a room's `playlist_url` (YouTube playlist links only). */
export const PLAYLIST_URL_HOSTS = ["music.youtube.com", "www.youtube.com"] as const;

/**
 * Validate an optional room `playlist_url`: must be a plain https:// YouTube
 * playlist link — host music.youtube.com or www.youtube.com, path `/playlist`
 * with a non-empty `list=` parameter (i.e. it starts with
 * `https://music.youtube.com/playlist?list=` or
 * `https://www.youtube.com/playlist?list=`) — at most 256 chars. Returns the
 * trimmed URL or null when invalid/empty.
 */
export function validatePlaylistUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > PLAYLIST_URL_MAX_LEN) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  const host = url.hostname.toLowerCase();
  if (!(PLAYLIST_URL_HOSTS as readonly string[]).includes(host)) return null;
  if (!url.pathname.startsWith("/playlist")) return null;
  if (!url.searchParams.get("list")) return null;
  return trimmed;
}

export function isValidPlaylistUrl(value: unknown): boolean {
  return validatePlaylistUrl(value) !== null;
}

/** Shape of a valid room accent color: `#` followed by six hex digits. */
export const ACCENT_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Validate an optional room `accent_color`: must be a 7-char `#rrggbb` hex
 * string. Returns the trimmed value or null when invalid/empty.
 */
export function validateAccentColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!ACCENT_COLOR_RE.test(trimmed)) return null;
  return trimmed;
}

export function isValidAccentColor(value: unknown): boolean {
  return validateAccentColor(value) !== null;
}

/**
 * v2.3.9: host room backdrop presets — a closed allowlist of gradient names the
 * listener renders locally (no image uploads, no CSS injection surface).
 */
export const BACKDROP_PRESETS = [
  "none",
  "obsidian-studio",
  "synthwave-grid",
  "matrix-pulse",
  "midnight-glass",
] as const;

/** Sanitize a backdrop preset for storage/broadcast: null unless allowlisted. */
export function validateBackdropPreset(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!(BACKDROP_PRESETS as readonly string[]).includes(trimmed)) return null;
  return trimmed;
}

export function isValidBackdropPreset(value: unknown): boolean {
  return validateBackdropPreset(value) !== null;
}

/** Shape of a valid Discord webhook URL (https, discord.com host only). */
export const DISCORD_WEBHOOK_URL_RE = /^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/;

/** Max length of a `discord_webhook_url` value. */
export const DISCORD_WEBHOOK_URL_MAX_LEN = 256;

/**
 * Validate an optional room `discord_webhook_url`: must be an https:// URL on
 * discord.com or discordapp.com pointing at `/api/webhooks/<id>/<token>` —
 * nothing else, so a malicious config can never turn the relay into an SSRF
 * proxy. Returns the trimmed URL or null when invalid/empty.
 */
export function validateDiscordWebhookUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!DISCORD_WEBHOOK_URL_RE.test(trimmed)) return null;
  if (trimmed.length > DISCORD_WEBHOOK_URL_MAX_LEN) return null;
  return trimmed;
}

export function isValidDiscordWebhookUrl(value: unknown): boolean {
  return validateDiscordWebhookUrl(value) !== null;
}
