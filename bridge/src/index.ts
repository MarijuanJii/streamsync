#!/usr/bin/env node
/**
 * StreamSync Phase 1 bridge CLI.
 *
 * Talks to Pear Desktop's built-in API Server on 127.0.0.1:26538
 * (`/api/v1/ws` + REST controls) on the local machine and bridges playback
 * state to/from a StreamSync relay. No native plugin UI and no external
 * MediaSession helper (those are later phases).
 *
 *   --mode host|listener --room <id> [--relay <origin>] [--key <master_secret>] [--offset 0]
 *   [--pear-token <jwt>]
 *
 * `--relay` defaults to the community relay (DEFAULT_RELAY_ORIGIN).
 *
 * Host:     event-driven publishing (track_change/play/pause immediate,
 *           seek debounced 250ms, 45s keepalive).
 * Listener: RTT clock-offset sync, `applyingRemote` echo-loop guard, and
 *           three-tier drift correction with hysteresis (<1.5s ignore,
 *           1.5s-4.0s rate 0.95x/1.05x until <=0.3s, 10s cap, >4.0s hard seek).
 *
 * Pass 4: split into cli.ts (arg parsing), pear-client.ts (Pear API Server
 * client), relay-session.ts (room claim/publish + host mode) and
 * listener-sync.ts (RTT sync + drift correction + listener mode); this file
 * is the thin entry point. Behavior unchanged.
 */
import { parseArgs } from "./cli.ts";
import { setPearAccessToken } from "./pear-client.ts";
import { randomMasterSecret, RelaySession, runHost } from "./relay-session.ts";
import { runListener } from "./listener-sync.ts";

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exit(code?: number): never;
  on(event: string, listener: () => void): void;
};

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  setPearAccessToken(args.pearToken);
  let masterSecret = args.key;
  if (!masterSecret) {
    masterSecret = randomMasterSecret();
    console.log("[bridge] no --key given; generated a one-session master_secret (not persisted):");
    console.log(`[bridge]   master_secret=${masterSecret}`);
  }
  const session = new RelaySession(args, masterSecret);
  if (args.mode === "host") {
    await runHost(session);
  } else {
    await runListener(args, session);
  }
}

main().catch((err) => {
  console.error("[bridge] fatal:", err instanceof Error ? err.message : err);
  process.exit(1);
});