/**
 * StreamSync plugin-local types and small pure helpers.
 * No sync decisions live here; the engine is in backend.ts.
 *
 * Pass 4: split into cohesive submodules — plugin-config (config shape,
 * defaults, normalization), plugin-contracts (player/engine IPC data
 * contracts) and plugin-helpers (ids, invite/share builders, tag labels).
 * This file is the barrel that preserves the historical single-module import
 * surface — consumers keep importing from "./types" unchanged.
 */

export * from './plugin-config';
export * from './plugin-contracts';
export * from './plugin-helpers';

// Re-exported for consumers that only imported types.ts (historical surface).
export type { DirectoryTag, PublishReason } from './protocol';
