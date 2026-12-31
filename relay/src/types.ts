// Minimal structural types for the DO APIs we use (avoids a hard dependency
// on @cloudflare/workers-types for `tsc --noEmit` in a bare checkout).
export interface SqlStorage {
  exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): Iterable<T> & { toArray(): T[] };
}
export interface DurableObjectStateLike {
  storage: {
    sql: SqlStorage;
    get<T = unknown>(name: string): Promise<T | undefined>;
    put(name: string, value: unknown): Promise<void>;
    delete(name: string): Promise<boolean>;
    getAlarm(): Promise<number | null>;
    setAlarm(scheduledTime: number | number | Date): Promise<void>;
    deleteAlarm(): Promise<void>;
  };
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
  /** v2.2 runtime API: keeps background work (Discord webhook posts) alive past the response. */
  waitUntil?(promise: Promise<unknown>): void;
  acceptWebSocket(ws: unknown, sockets?: unknown[]): void;
  getWebSockets(): WebSocketLike[];
  setWebSocketAutoResponse?: (autoResponse: { request: string; response: string }) => void;
}
export interface WebSocketLike {
  send(message: string): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}
export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}
export interface Env {
  ROOMS: DurableObjectNamespaceLike;
  DIRECTORY: DurableObjectNamespaceLike;
  RELAY_TIER?: string;
  /** Comma-separated supporter-pass jti values to reject (revocation list). */
  SUPPORTER_REVOKED?: string;
  /** Optional override for the daily public-request soft cap (default 95,000). */
  RELAY_DAILY_SOFT_CAP?: string;
  /** Optional Ed25519 public key (base64url) verifying signed federation tokens. */
  FEDERATION_PUBLIC_KEY?: string;
  /** Comma-separated pinned origins allowed to federate with the primary directory. */
  FEDERATION_PINNED_ORIGINS?: string;
}
