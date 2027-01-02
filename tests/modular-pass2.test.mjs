/**
 * Pass-2 modularization & branding tests (node:test, zero npm deps).
 * Covers: shared/host-key-guard.js, shared/supporter-pass.js (mint / expiry /
 * revocation / tampered signature / relay probing), the extracted panel +
 * background modules (wiring + hygiene), and the icon/hero SVG assets.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import crypto from "node:crypto";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const b64url = (buf) => Buffer.from(buf).toString("base64url");

/* ---------------- shared/supporter-pass.js ---------------- */

// Ephemeral test keypair — never touches the production signing key.
const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const testPubB64 = publicKey.export({ format: "jwk" }).x; // raw 32 bytes, base64url

function mintPass(payload, tamperSig = false) {
  const signingInput = `ss_sup_${b64url(JSON.stringify(payload))}`;
  let sig = crypto.sign(null, Buffer.from(signingInput), privateKey);
  if (tamperSig) sig = Buffer.from(sig); // copy before mutating
  if (tamperSig) sig[10] ^= 0xff;
  return `${signingInput}.${b64url(sig)}`;
}

const basePayload = () => ({ v: 1, jti: "test-jti-1", label: "T", iat: Date.now(), exp: Date.now() + 86_400_000 });

test("supporter-pass: valid mint verifies", async () => {
  const { verifySupporterPass } = await import("../shared/supporter-pass.js");
  const res = await verifySupporterPass(mintPass(basePayload()), { publicKey: testPubB64 });
  assert.equal(res.ok, true);
  assert.equal(res.payload.jti, "test-jti-1");
});

test("supporter-pass: expired exp is rejected", async () => {
  const { verifySupporterPass } = await import("../shared/supporter-pass.js");
  const p = basePayload();
  p.exp = Date.now() - 1000;
  const res = await verifySupporterPass(mintPass(p), { publicKey: testPubB64 });
  assert.deepEqual(res, { ok: false, reason: "expired" });
});

test("supporter-pass: revoked jti is rejected", async () => {
  const { verifySupporterPass } = await import("../shared/supporter-pass.js");
  const res = await verifySupporterPass(mintPass(basePayload()), { publicKey: testPubB64, revokedIds: ["test-jti-1"] });
  assert.deepEqual(res, { ok: false, reason: "revoked" });
});

test("supporter-pass: tampered signature is rejected", async () => {
  const { verifySupporterPass } = await import("../shared/supporter-pass.js");
  const res = await verifySupporterPass(mintPass(basePayload(), true), { publicKey: testPubB64 });
  assert.deepEqual(res, { ok: false, reason: "bad_signature" });
});

test("supporter-pass: malformed token is rejected", async () => {
  const { verifySupporterPass, parseSupporterPass } = await import("../shared/supporter-pass.js");
  assert.equal(parseSupporterPass("not-a-token"), null);
  assert.deepEqual(await verifySupporterPass("garbage"), { ok: false, reason: "malformed" });
});

test("supporter-pass: probePrimaryWithFallback failover + cache", async () => {
  const mod = await import("../shared/supporter-pass.js");
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new Error("offline"); };
    assert.equal(await mod.probePrimaryWithFallback("https://a.example", "https://b.example"), "https://b.example");
    mod.resetRelayProbeCache(); // failed probes are cached too — clear to re-probe
    let calls = 0;
    globalThis.fetch = async () => { calls++; return { ok: true }; };
    assert.equal(await mod.probePrimaryWithFallback("https://a.example/", "https://b.example"), "https://a.example");
    // Cached for 5 min: a failing primary must not evict the cached good origin.
    globalThis.fetch = async () => { throw new Error("offline again"); };
    assert.equal(await mod.probePrimaryWithFallback("https://a.example", "https://b.example"), "https://a.example");
    assert.equal(calls, 1); // exactly one real probe happened
    mod.resetRelayProbeCache();
    assert.equal(await mod.probePrimaryWithFallback("https://a.example", "https://b.example"), "https://b.example");
    // Empty primary short-circuits to the fallback without fetching.
    globalThis.fetch = async () => { throw new Error("must not be called"); };
    assert.equal(await mod.probePrimaryWithFallback("", "https://b.example"), "https://b.example");
  } finally {
    globalThis.fetch = realFetch;
    mod.resetRelayProbeCache();
  }
});

/* ---------------- shared/host-key-guard.js (classic IIFE, vm-isolated) ---------------- */

function loadHostKeyGuard(storageLocal = null) {
  const sandbox = {
    localStorage: { getItem: () => null },
    console,
  };
  if (storageLocal) sandbox.browser = { storage: { local: { get: async () => storageLocal } } };
  vm.createContext(sandbox);
  vm.runInContext(read("shared/host-key-guard.js"), sandbox);
  return sandbox.StreamSyncHostKeyGuard;
}

test("host-key-guard: attaches API and reads saved key", async () => {
  const guard = loadHostKeyGuard();
  assert.deepEqual(Object.keys(guard).sort(), ["confirmBeforeOverwrite", "mount", "readSavedKey"]);
  assert.equal(await guard.readSavedKey(), null); // nothing stored anywhere
  const withExt = loadHostKeyGuard({ settings: { masterSecret: "  abc123  " } });
  assert.equal(await withExt.readSavedKey(), "abc123"); // trimmed
});

test("host-key-guard: overwrite allowed when no key saved or identical", async () => {
  const guard = loadHostKeyGuard();
  assert.equal(await guard.confirmBeforeOverwrite("new-key"), true);
  const same = loadHostKeyGuard({ settings: { masterSecret: "k" } });
  assert.equal(await same.confirmBeforeOverwrite("k"), true); // identical → no dialog
});

/* ---------------- extracted modules: wiring + hygiene ---------------- */

const FORBIDDEN = [/innerHTML/, /outerHTML/, /insertAdjacentHTML/, /\beval\s*\(/, /new Function/];

function moduleHygiene(relPath) {
  const src = read(relPath);
  const loc = src.split("\n").length;
  assert.ok(loc <= 350, `${relPath} is ${loc} LOC (cap 350)`);
  for (const re of FORBIDDEN) assert.ok(!re.test(src), `${relPath} uses forbidden dynamic-HTML/eval pattern ${re}`);
  assert.doesNotThrow(() => new vm.Script(src, { filename: relPath }), `${relPath} must parse`);
  return src;
}

test("panel modules exist, are small, safe and wired into panel.html", () => {
  const expected = {
    "extension/panel-settings.js": ["renderModeUI", "applyConnection", "refreshKeyGuard"],
    "extension/panel-room.js": ["joinRoom", "renderFriends"],
    "extension/panel-directory.js": ["refreshDirectory", "renderDirectory", "joinRandomRoom"],
    "extension/panel-queue.js": ["renderQueue", "addQueueTrack", "clearQueue"],
  };
  for (const [rel, names] of Object.entries(expected)) {
    const src = moduleHygiene(rel);
    for (const n of names) assert.match(src, new RegExp(`function ${n}\\b`), `${rel} missing ${n}`);
  }
  const html = read("extension/panel.html");
  const order = ["panel-settings.js", "panel-room.js", "panel-directory.js", "panel-queue.js", "panel.js"]
    .map((f) => html.indexOf(`src="${f}"`));
  assert.ok(order.every((i) => i > -1), "panel.html must load all modules");
  assert.deepEqual(order, [...order].sort((a, b) => a - b), "modules must load before panel.js");
});

test("background modules exist, are small, safe and pulled in via importScripts", () => {
  const expected = {
    "extension/bg-relay.js": ["connectWs", "connectHostWs", "sendHostWs"],
    "extension/bg-playback.js": ["correctDrift", "computeDriftActions"],
    "extension/bg-tabs.js": ["dispatchRemote", "ensureContentScript"],
  };
  for (const [rel, names] of Object.entries(expected)) {
    const src = moduleHygiene(rel);
    for (const n of names) assert.match(src, new RegExp(`function ${n}\\b`), `${rel} missing ${n}`);
  }
  const bg = read("extension/background.js");
  assert.match(bg, /importScripts\('bg-relay\.js', 'bg-playback\.js', 'bg-tabs\.js', 'bg-storage\.js', 'bg-playlist\.js', 'bg-directory\.js', 'bg-vod\.js', 'bg-suggestions\.js', 'bg-commands\.js'\)/);
  assert.doesNotMatch(read("extension/manifest.json"), /"type":\s*"module"/, "background must be a classic script");
});

/* ---------------- branding assets ---------------- */

test("icon + hero SVG assets meet size caps and PNG dimensions are correct", () => {
  const icon = read("extension/icons/icon.svg");
  assert.ok(icon.split("\n").length <= 45, "icon.svg exceeds 45 LOC");
  assert.match(icon, /<svg/);
  const hero = read("web/hero-waveform.svg");
  assert.ok(hero.split("\n").length <= 55, "hero-waveform.svg exceeds 55 LOC");
  assert.match(hero, /<svg/);
  const gen = read("scripts/generate-icons.mjs");
  assert.ok(gen.split("\n").length <= 120, "generate-icons.mjs exceeds 120 LOC");

  for (const dir of ["extension/icons", "web"]) {
    for (const size of [16, 32, 48, 128]) {
      const buf = readFileSync(join(ROOT, dir, `icon-${size}.png`));
      assert.equal(buf.readUInt32BE(0), 0x89504e47, `${dir}/icon-${size}.png signature`);
      assert.equal(buf.readUInt32BE(16), size, `${dir}/icon-${size}.png width`);
      assert.equal(buf.readUInt32BE(20), size, `${dir}/icon-${size}.png height`);
    }
  }
});

test("manifest icons match generated PNGs on disk", () => {
  const manifest = JSON.parse(read("extension/manifest.json"));
  for (const [size, rel] of Object.entries(manifest.icons)) {
    assert.ok(existsSync(join(ROOT, "extension", rel)), `manifest icon missing: ${rel}`);
  }
  assert.deepEqual(Object.keys(manifest.icons).sort((a, b) => a - b), ["16", "32", "48", "128"]);
});

test("web landing page and README embed the Phase-Locked Waveform hero", () => {
  assert.match(read("web/index.html"), /hero-waveform\.svg/);
  const readme = read("README.md");
  assert.match(readme, /hero-waveform\.svg/);
  assert.ok(
    readme.includes("StreamSync is an independent open-source project and is not affiliated with, endorsed by, or sponsored by YouTube, Google, YouTube Music, Twitch, Kick, Discord, BetterTTV, or 7TV."),
    "exact trademark disclaimer kept",
  );
});