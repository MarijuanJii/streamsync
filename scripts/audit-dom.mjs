#!/usr/bin/env node
/**
 * v2.4.4 static HTML ↔ JS DOM ID contract gate (zero deps). Every literal
 * element id a page's scripts reference — getElementById("x"), chatEl("x") or
 * querySelector("#x") — must exist as an id="..." in that same page's markup,
 * be created by one of the page's own scripts at runtime (.id = "x"), or be
 * listed in OPTIONAL_IDS. Catches renames/removals that would otherwise only
 * surface as runtime null derefs. Run standalone (node scripts/audit-dom.mjs)
 * or via scripts/audit.mjs.
 */
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WEB = join(ROOT, "web");
const read = (p) => readFileSync(p, "utf8");

/** Pages whose scripts must only touch ids their own markup defines. */
const PAGES = ["index.html", "overlay.html", "vod.html"];

/** Ids some shared scripts probe defensively; absence is legal by design. */
export const OPTIONAL_IDS = new Set(["lang-select"]); // runtime-guarded in i18n.js

/** Literal #id references in one script source (string-literal call args only). */
function referencedIds(js) {
  const ids = new Set();
  const patterns = [
    /getElementById\(\s*"([^"]+)"/g,
    /getElementById\(\s*'([^']+)'/g,
    /\bchatEl\(\s*"([^"]+)"/g,
    /\bchatEl\(\s*'([^']+)'/g,
    /querySelector(?:All)?\(\s*"#([A-Za-z][\w-]*)"/g,
  ];
  for (const re of patterns) for (const m of js.matchAll(re)) ids.add(m[1]);
  return ids;
}

/** Ids a script creates itself at runtime (e.g. injected <style id="...">). */
function createdIds(js) {
  const ids = new Set();
  for (const m of js.matchAll(/\.id\s*=\s*["']([A-Za-z][\w-]*)["']/g)) ids.add(m[1]);
  for (const m of js.matchAll(/setAttribute\(\s*["']id["']\s*,\s*["']([A-Za-z][\w-]*)["']/g)) ids.add(m[1]);
  return ids;
}

/** External script srcs of a page, normalized against web/ ("/x.js" and "x.js"). */
function pageScripts(html) {
  return [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1].replace(/^\//, ""));
}

/** All contract violations across every page; an empty array means the gate holds. */
export function domContractFailures() {
  const failures = [];
  for (const page of PAGES) {
    const htmlPath = join(WEB, page);
    if (!existsSync(htmlPath)) { failures.push(`dom: ${page} is missing`); continue; }
    const html = read(htmlPath);
    const defined = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    for (const src of pageScripts(html)) {
      const jsPath = join(WEB, src);
      if (!existsSync(jsPath)) { failures.push(`dom: ${page} loads missing script ${src}`); continue; }
      const js = read(jsPath);
      for (const id of referencedIds(js)) {
        if (!defined.has(id) && !createdIds(js).has(id) && !OPTIONAL_IDS.has(id)) {
          failures.push(`dom: ${page} script ${src} references #${id}, which the page never defines`);
        }
      }
    }
  }
  return failures;
}

/* Standalone run: node scripts/audit-dom.mjs (exits non-zero on any violation). */
if (process.argv[1] && process.argv[1].endsWith("audit-dom.mjs")) {
  const fails = domContractFailures();
  for (const f of fails) console.error("  - " + f);
  if (fails.length) { console.error(`\ndom contract FAILED (${fails.length} violation${fails.length === 1 ? "" : "s"})`); process.exit(1); }
  console.log("dom contract PASS — every page script only touches ids its markup (or its own code) defines");
}
