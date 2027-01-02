/**
 * StreamSync shared protocol (SPEC.md §4A).
 * Shared verbatim between the relay Worker, the Phase 1 bridge, and
 * (later) the native Pear Desktop plugin.
 *
 * Pass 4: the implementation was split into cohesive submodules (core types,
 * directory, packets, suggestions, reactions, queue, room ids, derived keys,
 * origin/URL validators, room-field validators, relay error classification).
 * This file is the barrel that preserves the historical single-module import
 * surface — consumers keep importing from "shared/protocol.ts" unchanged.
 */

export * from "./core.ts";
export * from "./errors.ts";
export * from "./directory.ts";
export * from "./packets.ts";
export * from "./suggestions.ts";
export * from "./reactions.ts";
export * from "./queue.ts";
export * from "./room-id.ts";
export * from "./keys.ts";
export * from "./origins.ts";
export * from "./room-fields.ts";
export * from "./chat-fields.ts";
export * from "./federation.ts";
