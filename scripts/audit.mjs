#!/usr/bin/env node
/**
 * StreamSync Pass-4 modularization audit (zero npm deps, run: node scripts/audit.mjs).
 * Gates: (a) every source module ≤350 LOC, (b) zero dynamic HTML/eval sinks,
 * (c) Infinity Twin-Link icon + hero SVG assets resolve, (d) 95,000/day quota
 * reserve behavior in relay/src/quota-guard.ts. Exits non-zero on any failure.
 */
import { readFileSync, existsSync } from "node:fs";
import { join, dirname, extname, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readdirSync, statSync } from "node:fs";
import { domContractFailures } from "./audit-dom.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];
const sections = [];
const ok = (cond, msg) => { if (!cond) failures.push(msg); };
const section = (name, fn) => { const before = failures.length; fn(); sections.push(`${failures.length === before ? "PASS" : "FAIL"}  ${name}`); };

/* ---------- (a)+(b): LOC cap + hygiene scan over all source modules ---------- */

const SRC_DIRS = ["relay/src", "plugin", "web", "extension", "bridge/src", "shared", "scripts", "tests"];
const SKIP_DIRS = new Set(["node_modules", "dist-chromium", "dist-firefox", "dist-releases", ".git"]);
const CODE_EXT = new Set([".ts", ".js", ".mjs"]);

function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    const abs = join(dir, entry);
    if (statSync(abs).isDirectory()) { if (!SKIP_DIRS.has(entry)) yield* walk(abs); }
    else if (CODE_EXT.has(extname(entry))) yield abs;
  }
}

// Strip string literals first (protects URLs), then comments — a comment or a
// regex literal mentioning "innerHTML" must not be mistaken for a sink.
const codeOnly = (s) => s
  .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""')
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\/\/[^\n]*/g, "");

const FORBIDDEN = [
  [/\.innerHTML\s*[+-]?=/, "dynamic innerHTML assignment"],
  [/\.outerHTML\s*[+-]?=/, "dynamic outerHTML assignment"],
  [/\.insertAdjacentHTML\s*\(/, "insertAdjacentHTML call"],
  [/\beval\s*\(/, "eval() call"],
  [/new\s+Function\s*\(/, "new Function() call"],
];

const sourceFiles = [];
for (const dir of SRC_DIRS) for (const f of walk(join(ROOT, dir))) sourceFiles.push(f);
const rel = (f) => relative(ROOT, f);

section("LOC cap ≤350", () => {
  ok(sourceFiles.length > 40, `suspiciously few source files scanned (${sourceFiles.length})`);
  for (const f of sourceFiles) {
    const loc = readFileSync(f, "utf8").trimEnd().split("\n").length;
    ok(loc <= 350, `${rel(f)} is ${loc} LOC (cap 350)`);
  }
});

section("no dynamic HTML/eval sinks", () => {
  for (const f of sourceFiles) {
    // audit.mjs is the scanner itself: its pattern table legitimately contains
    // the sink names as regex sources; everything else must be clean.
    if (rel(f) === join("scripts", "audit.mjs")) continue;
    const code = codeOnly(readFileSync(f, "utf8"));
    for (const [re, label] of FORBIDDEN) ok(!re.test(code), `${rel(f)} uses ${label}`);
  }
});

/* ---------- (c): brand assets resolve ---------- */

section("Infinity Twin-Link assets", () => {
  const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let pngCount = 0;
  for (const dir of ["web", "extension/icons"]) {
    for (const size of [16, 32, 48, 128]) {
      const p = join(ROOT, dir, `icon-${size}.png`);
      if (!existsSync(p)) { failures.push(`missing ${dir}/icon-${size}.png`); continue; }
      const buf = readFileSync(p);
      ok(buf.length > 0 && buf.subarray(0, 8).equals(PNG_MAGIC), `${dir}/icon-${size}.png is not a valid PNG`);
      pngCount++;
    }
  }
  ok(pngCount === 8, `expected 8 PNG icons, found ${pngCount}`);
  const svg = readFileSync(join(ROOT, "extension/icons/icon.svg"), "utf8");
  ok(/<svg[\s>]/.test(svg), "extension/icons/icon.svg is not an SVG document");
  ok(readFileSync(join(ROOT, "web/hero-waveform.svg"), "utf8").includes("<svg"), "web/hero-waveform.svg is not an SVG document");
  const indexHtml = readFileSync(join(ROOT, "web/index.html"), "utf8");
  ok(indexHtml.includes('src="hero-waveform.svg"'), "web/index.html does not reference hero-waveform.svg");
  const manifest = JSON.parse(readFileSync(join(ROOT, "extension/manifest.json"), "utf8"));
  for (const size of [16, 32, 48, 128]) {
    ok(manifest.icons?.[String(size)] === `icons/icon-${size}.png`, `manifest.json missing icons.${size}`);
  }
});

/* ---------- (d): 95,000/day shared-account quota reserve ---------- */

const quotaBefore = failures.length;
let createQuotaGuard, DAILY_SOFT_CAP;
try {
  ({ createQuotaGuard, DAILY_SOFT_CAP } = await import(pathToFileURL(join(ROOT, "relay/src/quota-guard.ts")).href));
} catch (err) {
  failures.push(`relay/src/quota-guard.ts failed to import: ${err.message}`);
}
if (createQuotaGuard) {
ok(DAILY_SOFT_CAP === 95_000, `DAILY_SOFT_CAP is ${DAILY_SOFT_CAP}, expected 95000`);

const dayStart = Date.UTC(2026, 0, 5, 12, 0, 0); // fixed UTC noon for deterministic rollover
{
  const g = createQuotaGuard({ softCap: 3, now: () => dayStart });
  ok(g.tryConsume(false).ok && g.tryConsume(false).ok && g.tryConsume(false).ok, "requests under cap must be allowed");
  const over = g.tryConsume(false);
  ok(!over.ok, `request #${4} past softCap=3 must be rejected (429 reserved)`);
  ok(over.retryAfterSec > 0 && over.retryAfterSec <= 86_400, "retryAfterSec must be seconds until UTC midnight");
  ok(g.remaining() === 0 && g.count() === 3, "rejected request must not consume budget");
  const sup = g.tryConsume(true);
  ok(sup.ok && g.count() === 3, "Supporter Pass must bypass the cap without consuming budget");
}
{
  let t = dayStart;
  const g = createQuotaGuard({ softCap: 2, now: () => t });
  g.tryConsume(false); g.tryConsume(false);
  ok(!g.tryConsume(false).ok, "cap must hold before rollover");
  t += 86_400_000; // next UTC day
  ok(g.count() === 0 && g.tryConsume(false).ok, "UTC-day rollover must reset the counter");
}
{
  const g = createQuotaGuard({ now: () => dayStart }); // default cap
  for (let i = 0; i < DAILY_SOFT_CAP; i++) if (!g.tryConsume(false).ok) { failures.push(`default-cap request #${i + 1} unexpectedly rejected`); break; }
  ok(!g.tryConsume(false).ok, `request #${DAILY_SOFT_CAP + 1} past default cap must be rejected`);
  ok(g.tryConsume(true).ok, "Supporter Pass must be allowed at the default cap");
}
}
{
  const indexSrc = readFileSync(join(ROOT, "relay/src/index.ts"), "utf8");
  ok(indexSrc.includes("daily_quota_exceeded"), "relay index.ts must serve the daily_quota_exceeded 429 body");
  ok(/RoomDurableObject/.test(indexSrc) && /DirectoryDurableObject/.test(indexSrc), "index.ts must still export both DO classes for wrangler");
}
sections.push(`${failures.length === quotaBefore ? "PASS" : "FAIL"}  quota guard (95k/day soft cap)`);

/* ---------- (e): 10-language locale parity (extension + web bundles) ---------- */

const localeBefore = failures.length;
const LOCALES = ["en", "zh-CN", "zh-TW", "pt-BR", "es", "ja", "de", "ru", "fr", "ko", "tr", "id"];
// Chrome's _locales convention uses underscores; the repo keeps hyphenated
// web bundle names, so map the one locale whose extension dir differs.
const EXT_DIR = { "zh-TW": "zh_TW" };
const readJson = (rel) => JSON.parse(readFileSync(join(ROOT, rel), "utf8"));
let enKeys = null;
for (const loc of LOCALES) {
  const extPath = `extension/_locales/${EXT_DIR[loc] || loc}/messages.json`;
  const webPath = `web/locales/${loc}.json`;
  if (!existsSync(join(ROOT, extPath)) || !existsSync(join(ROOT, webPath))) {
    failures.push(`locale "${loc}" missing bundle: ${extPath} / ${webPath}`);
    continue;
  }
  const ext = readJson(extPath);
  const web = readJson(webPath);
  if (loc === "en") enKeys = Object.keys(ext).sort();
  for (const [label, bundle] of [["extension", ext], ["web", web]]) {
    const keys = Object.keys(bundle).sort();
    ok(JSON.stringify(keys) === JSON.stringify(enKeys),
      `${label} locale "${loc}" key set differs from en (${keys.length} vs ${enKeys.length} keys)`);
  }
}
if (enKeys) {
  const manifest = readJson("extension/manifest.json");
  ok(manifest.default_locale === "en", 'extension/manifest.json must declare default_locale "en"');
}
sections.push(`${failures.length === localeBefore ? "PASS" : "FAIL"}  locale parity (12 languages, extension + web)`);

/* ---------- (e): static HTML ↔ JS DOM ID contract (scripts/audit-dom.mjs) ---------- */

const domBefore = failures.length;
for (const f of domContractFailures()) ok(false, f);
sections.push(`${failures.length === domBefore ? "PASS" : "FAIL"}  DOM ID contract (page scripts vs page markup)`);

/* ---------- report ---------- */

for (const line of sections) console.log(line);
if (failures.length) {
  console.error(`\naudit FAILED (${failures.length} problem${failures.length === 1 ? "" : "s"}):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`\naudit PASS — ${sourceFiles.length} modules scanned, all gates green.`);
