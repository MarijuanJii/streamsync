/**
 * StreamSync protocol — plugin-local mirror of `shared/protocol.ts`.
 *
 * Pear Desktop plugins are copied into `src/plugins/stream-sync/` on their
 * own, so the plugin cannot reach the repository-level `shared/` directory.
 * Keep this file byte-for-byte equivalent (apart from this header) with
 * `shared/protocol.ts`; the relay, bridge, and plugin must agree on the wire
 * format.
 *
 * Pass 4: the implementation was split into cohesive submodules (proto-core
 * types, directory, packets, suggestions, reactions, queue, room ids, derived
 * keys, origin/URL validators, room-field validators, relay error
 * classification). This file is the barrel that preserves the historical
 * single-module import surface — consumers keep importing from "./protocol"
 * unchanged.
 */

export * from './proto-core';
export * from './proto-errors';
export * from './proto-directory';
export * from './proto-packets';
export * from './proto-suggestions';
export * from './proto-reactions';
export * from './proto-queue';
export * from './proto-room-id';
export * from './proto-keys';
export * from './proto-origins';
export * from './proto-room-fields';
