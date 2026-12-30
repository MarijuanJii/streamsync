/**
 * Bridge CLI argument parsing: `--mode host|listener --room <id> [--relay] ...`
 * Split out of index.ts in Pass 4 (verbatim move; behavior unchanged).
 */
import {
  DEFAULT_RELAY_ORIGIN,
  validRoomId,
  validateRelayOrigin,
} from "../../shared/protocol.ts";

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exit(code?: number): never;
  on(event: string, listener: () => void): void;
};

// ---------------------------------------------------------------------------
// CLI args
// ---------------------------------------------------------------------------

export interface CliArgs {
  mode: "host" | "listener";
  room: string;
  relay: string;
  key: string | null;
  offset: number; // seconds, default 0 (Stream Mode would pass -2.5)
  pearToken: string | null;
}

export function parseArgs(argv: string[]): CliArgs {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq > 2) values.set(arg.slice(2, eq), arg.slice(eq + 1));
      else values.set(arg.slice(2), argv[i + 1] && !argv[i + 1]!.startsWith("--") ? argv[++i]! : "true");
    }
  }
  const mode = values.get("mode");
  if (mode !== "host" && mode !== "listener") {
    throw new Error("usage: --mode host|listener --room <id> [--relay <origin>] [--key <master_secret>] [--offset 0]");
  }
  const room = validRoomId(values.get("room") ?? "");
  if (!room) throw new Error("invalid --room (lowercase ^[a-z0-9_-]{3,32}$)");
  // Defaults to the community relay; http loopback only for local dev.
  const relayRaw = values.get("relay") ?? DEFAULT_RELAY_ORIGIN;
  // Bare https origin in production; http loopback only for local dev.
  const isDevRelay = /^http:\/\/(127\.0\.0\.1|localhost)([:/]|$)/.test(relayRaw);
  const relay = validateRelayOrigin(relayRaw, isDevRelay);
  if (!relay) throw new Error("invalid --relay (bare https:// origin; http loopback allowed only for local dev)");
  const offsetRaw = values.get("offset");
  const offset = offsetRaw === undefined ? 0 : Number(offsetRaw);
  if (!Number.isFinite(offset)) throw new Error("invalid --offset (seconds)");
  const pearToken =
    values.get("pear-token") ?? process.env.PEAR_API_TOKEN ?? process.env.PEAR_TOKEN ?? null;
  return { mode, room, relay, key: values.get("key") ?? null, offset, pearToken };
}
