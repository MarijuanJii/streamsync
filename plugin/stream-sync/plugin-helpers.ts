import {
  DIRECTORY_TAGS,
  validRoomId,
  validateRelayOrigin,
  type DirectoryTag,
} from './protocol';

import {
  DEFAULT_RELAY_ORIGIN,
  normalizeDirectoryTag,
} from './plugin-config';

export type DirectorySort = 'popular' | 'new';

export function randomHex(bytes: number): string {
  const buf = new Uint8Array(Math.max(1, Math.floor(bytes)));
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Random lowercase room id (8 hex chars, always valid under ^[a-z0-9_-]{3,32}$). */
export function randomRoomId(): string {
  return randomHex(4);
}

/**
 * Invite link for the StreamSync join page (`docs/index.html`, served from
 * streamsync.app / GitHub Pages). The page reads `?room=` and `?relay=` and
 * falls back to the community relay when no relay is given.
 */
export function buildInviteLink(room: string, relay: string): string {
  const normalizedRoom = validRoomId(room);
  if (!normalizedRoom) return '';
  const params = new URLSearchParams();
  params.set('room', normalizedRoom);
  if (relay.trim().length > 0) {
    // Only embed a well-formed relay; an invalid one would make every invite
    // dead, so refuse to build the link instead. Omitted relay keeps the
    // join page's community-relay fallback.
    const normalizedRelay = validateRelayOrigin(relay.trim());
    if (!normalizedRelay) return '';
    if (normalizedRelay !== DEFAULT_RELAY_ORIGIN) {
      params.set('relay', normalizedRelay);
    }
  }
  return `https://marijuanjii.github.io/streamsync/?${params.toString()}`;
}

/** v1.7: public PWA origin used for share links (Discord message, OBS overlay). */
const PWA_ORIGIN = 'https://marijuanjii.github.io/streamsync';

/**
 * v1.7: PWA room URL with the community-relay rule applied — `&relay=` is only
 * appended when the configured relay differs from the default origin (the page
 * falls back to the community relay on its own otherwise). Empty when the room
 * id is invalid; an invalid relay is ignored like a missing one.
 */
function buildPwaRoomUrl(room: string, relay: string, path = ''): string {
  const normalizedRoom = validRoomId(room);
  if (!normalizedRoom) return '';
  let url = `${PWA_ORIGIN}${path}?room=${encodeURIComponent(normalizedRoom)}`;
  const trimmedRelay = relay.trim();
  if (trimmedRelay.length > 0) {
    const normalizedRelay = validateRelayOrigin(trimmedRelay);
    if (normalizedRelay && normalizedRelay !== DEFAULT_RELAY_ORIGIN) {
      url += `&relay=${encodeURIComponent(normalizedRelay)}`;
    }
  }
  return url;
}

/** v1.7: exact "Copy for Discord" message for a room (empty when room invalid). */
export function buildDiscordMessage(room: string, relay: string): string {
  const url = buildPwaRoomUrl(room, relay);
  if (!url) return '';
  return `🎧 **StreamSync — Room: ${validRoomId(room)}** — Listen in sync (iOS / Android / Web / Desktop): ${url}`;
}

/** v1.7: OBS transparent browser-source overlay URL for a room. */
export function buildOverlayUrl(room: string, relay: string): string {
  return buildPwaRoomUrl(room, relay, '/overlay.html');
}

/** Display labels for directory tags: clean text with a subtle icon. */
const TAG_LABELS = new Map<string, string>([
  ['chill', '🎧 Chill'],
  ['lofi', '📚 Lo-fi / Study'],
  ['synthwave', '🌆 Synthwave'],
  ['hiphop', '🎤 Hip-Hop'],
  ['pop', '✨ Pop'],
  ['rock', '🎸 Rock'],
  ['metal', '🤘 Metal'],
  ['electronic', '🎛️ Electronic'],
  ['indie', '🌿 Indie'],
  ['jazz', '🎷 Jazz / Soul'],
  ['classical', '🎻 Classical'],
  ['gaming', '🎮 Gaming / OST'],
  ['phonk', '🔊 Phonk / Bass'],
  ['variety', '🎲 Variety'],
]);

export function tagLabel(tag: string): string {
  if (tag === 'all') return 'All';
  const normalized = normalizeDirectoryTag(tag);
  const label = TAG_LABELS.get(normalized);
  if (label) return label;
  const spaced = normalized.replace(/-/g, ' ');
  return spaced.length > 0
    ? spaced.charAt(0).toUpperCase() + spaced.slice(1)
    : spaced;
}

export const ALL_DIRECTORY_TAGS: readonly DirectoryTag[] = DIRECTORY_TAGS;
