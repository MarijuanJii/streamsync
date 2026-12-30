import type { RoomStatus } from './proto-core';

// ---------------------------------------------------------------------------
// Public directory (SPEC.md Phase 2A)
// ---------------------------------------------------------------------------

export const DIRECTORY_TAGS = [
  'chill',
  'lofi',
  'synthwave',
  'hiphop',
  'pop',
  'rock',
  'metal',
  'electronic',
  'indie',
  'jazz',
  'classical',
  'gaming',
  'phonk',
  'variety',
] as const;

export type DirectoryTag = (typeof DIRECTORY_TAGS)[number];

const DIRECTORY_TAG_SET: ReadonlySet<string> = new Set(DIRECTORY_TAGS);

/** True when `tag` is one of the allowed public-directory tags. */
export function isValidDirectoryTag(tag: unknown): tag is DirectoryTag {
  return typeof tag === 'string' && DIRECTORY_TAG_SET.has(tag);
}

/** Normalized allowed tag, or null when invalid. */
export function validDirectoryTag(tag: unknown): DirectoryTag | null {
  return isValidDirectoryTag(tag) ? tag : null;
}

export interface DirectoryEntry {
  room: string;
  tag: DirectoryTag;
  verified: boolean;
  listeners?: number;
  started_at: number;
  status: RoomStatus;
  now_playing: string;
  relay_url: string;
}

export interface DirectoryPayload {
  v: 1;
  updated_at: number;
  rooms: DirectoryEntry[];
}
