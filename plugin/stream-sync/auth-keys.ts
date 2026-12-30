/**
 * StreamSync master-secret / key-derivation helpers (extracted from backend.ts).
 *
 * Single responsibility: everything about the host's master secret —
 * validating it before a host session starts, auto-generating + persisting one
 * when host mode is enabled without a secret, and deriving the relay/directory
 * keys (plus the server-stored key hash) from it.
 */

import {
  deriveDirectoryKey,
  deriveRelayKey,
  sha256OfKey,
} from './protocol';
import { randomHex, type StreamSyncConfig } from './types';

/**
 * Returns an error message when host mode cannot start (missing master
 * secret), or null when the config is acceptable.
 */
export function validateHostMasterSecret(
  config: StreamSyncConfig,
): string | null {
  if (config.mode === 'host' && config.masterSecret.trim().length === 0) {
    return 'Host mode needs a master secret.';
  }
  return null;
}

/**
 * Host mode persists a generated master secret so derived keys stay stable
 * across room restarts. Returns the (possibly updated) config; the persist
 * call is fire-and-forget — a storage failure must not block startup, and the
 * in-memory secret still works for this session.
 */
export function ensureMasterSecret(
  config: StreamSyncConfig,
  persist: (patch: { masterSecret: string }) => unknown,
): StreamSyncConfig {
  if (config.mode !== 'host' || config.masterSecret.length === 0) {
    return config;
  }
  const next: StreamSyncConfig = { ...config, masterSecret: randomHex(24) };
  Promise.resolve(persist({ masterSecret: next.masterSecret })).catch(
    () => undefined,
  );
  return next;
}

/** Keys derived from the master secret for one host session. */
export interface HostKeys {
  /** Bearer key for relay state/queue writes. */
  relayKey: string;
  /** Directory check-in key (derived lazily; may reject if unused). */
  directoryKeyPromise: Promise<string>;
  /** Hash of the relay key, as stored server-side (`host_key_sha256`). */
  hostKeyHash: string;
}

/** Derives all host keys from the master secret. */
export async function deriveHostKeys(masterSecret: string): Promise<HostKeys> {
  const relayKey = await deriveRelayKey(masterSecret);
  const directoryKeyPromise = deriveDirectoryKey(masterSecret);
  const hostKeyHash = await sha256OfKey(relayKey);
  return { relayKey, directoryKeyPromise, hostKeyHash };
}
