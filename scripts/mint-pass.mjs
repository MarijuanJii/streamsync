#!/usr/bin/env node
/**
 * Mint a StreamSync supporter pass: ss_sup_<base64urlPayload>.<ed25519Sig>
 *
 * Usage:
 *   node scripts/mint-pass.mjs --days 180 --label "Early Adopter" [--jti custom-id]
 *
 * The signing key is read from SUPPORTER_PASS_PRIVATE_KEY (base64 of the raw
 * 32-byte seed) or, by default, from scripts/.supporter-pass-private.key.
 * Keep that file secret; only the public key ships in shared/supporter-pass.js.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import crypto from "node:crypto";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const KEY_FILE = join(ROOT, "scripts", ".supporter-pass-private.key");

function parseArgs(argv) {
  const args = { days: 365, label: "", jti: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--days") args.days = Number(argv[++i]);
    else if (a === "--label") args.label = argv[++i] || "";
    else if (a === "--jti") args.jti = argv[++i] || "";
  }
  return args;
}

function loadSeed() {
  const raw = process.env.SUPPORTER_PASS_PRIVATE_KEY || readFileSync(KEY_FILE, "utf8").trim();
  const seed = Buffer.from(raw, "base64");
  if (seed.length !== 32) throw new Error("private key must be base64 of 32 bytes");
  return seed;
}

/** Wrap a raw ed25519 seed into the PKCS#8 DER prefix Node crypto expects. */
function pkcs8FromSeed(seed) {
  const prefix = Buffer.from("302e020100300506032b657004220420", "hex");
  return Buffer.concat([prefix, seed]);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!Number.isFinite(args.days) || args.days <= 0) throw new Error("--days must be a positive number");
  if (!args.label) throw new Error('--label is required, e.g. --label "Early Adopter"');

  const key = crypto.createPrivateKey({ key: pkcs8FromSeed(loadSeed()), format: "der", type: "pkcs8" });
  const iat = Date.now();
  const exp = iat + args.days * 24 * 60 * 60 * 1000;
  const payload = { v: 1, jti: args.jti || crypto.randomUUID(), label: args.label, iat, exp };

  const b64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const payloadB64 = b64url(Buffer.from(JSON.stringify(payload), "utf8"));
  const signingInput = `ss_sup_${payloadB64}`;
  const sig = crypto.sign(null, Buffer.from(signingInput, "utf8"), key);
  console.log(`${signingInput}.${b64url(sig)}`);
}

main().catch((err) => { console.error(err.message || err); process.exit(1); });
