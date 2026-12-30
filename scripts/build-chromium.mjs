#!/usr/bin/env node
/* StreamSync Chromium build target.
 *
 * Reads extension/ (the Firefox-flavored MV3 source), transforms manifest.json
 * into a Chromium Manifest V3 manifest, then:
 *   1. emits an unpacked testing directory at dist-chromium/
 *   2. packages dist-releases/streamsync-chromium-extension-v<manifest.version>.zip
 *   3. ensures dist-chromium/ is gitignored
 *
 * Zero external dependencies — pure Node.js (node:fs, node:path, node:zlib). */

import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = join(ROOT, 'extension');
const SHARED_DIR = join(ROOT, 'shared');
const WEB_DIR = join(ROOT, 'web');
const DIST_DIR = join(ROOT, 'dist-chromium');
const RELEASES_DIR = join(ROOT, 'dist-releases');
const VERSION = JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8')).version;
const ZIP_NAME = `streamsync-chromium-extension-v${VERSION}.zip`;

/* ---------- manifest transform (Firefox MV3 → Chromium MV3) ---------- */

function toChromiumManifest(source) {
  const manifest = structuredClone(source);

  // Firefox-only keys: gecko settings + sidebar_action.
  delete manifest.browser_specific_settings;
  const sidebar = manifest.sidebar_action;
  delete manifest.sidebar_action;

  // background.scripts → background.service_worker (classic script; bg-*.js
  // modules are pulled in via importScripts inside background.js).
  if (manifest.background && Array.isArray(manifest.background.scripts)) {
    const [entry] = manifest.background.scripts;
    const next = { service_worker: entry || 'background.js' };
    if (manifest.background.type) next.type = manifest.background.type;
    manifest.background = next;
  }

  // Firefox sidebar_action → Chromium side_panel (fall back to the popup path).
  const panelPath =
    (sidebar && typeof sidebar.default_panel === 'string' && sidebar.default_panel) ||
    (manifest.action && typeof manifest.action.default_popup === 'string' && manifest.action.default_popup) ||
    'panel.html';
  manifest.side_panel = { default_path: panelPath };

  // sidePanel permission — added exactly once, whatever the source had.
  if (!Array.isArray(manifest.permissions)) manifest.permissions = [];
  if (!manifest.permissions.includes('sidePanel')) manifest.permissions.push('sidePanel');

  return manifest;
}

/* ---------- sanity checks on the transformed manifest ---------- */

function validateChromiumManifest(manifest, distDir) {
  const fail = (msg) => { throw new Error(`Chromium manifest check failed: ${msg}`); };

  if (manifest.manifest_version !== 3) fail('manifest_version must be 3');
  if ('browser_specific_settings' in manifest) fail('browser_specific_settings must be removed');
  if ('sidebar_action' in manifest) fail('sidebar_action must be removed');
  if (!manifest.background || typeof manifest.background.service_worker !== 'string') {
    fail('background.service_worker missing');
  }
  if (manifest.background.scripts) fail('background.scripts must be replaced');
  if (!manifest.side_panel || typeof manifest.side_panel.default_path !== 'string') {
    fail('side_panel.default_path missing');
  }
  const sidePanelCount = manifest.permissions.filter((p) => p === 'sidePanel').length;
  if (sidePanelCount !== 1) fail(`"sidePanel" permission must appear exactly once (found ${sidePanelCount})`);
  for (const size of ['16', '32', '48', '128']) {
    if (!manifest.icons || !manifest.icons[size]) fail(`icons.${size} missing`);
  }
  if (!manifest.action) fail('action missing');

  // Every file the manifest references must exist in the dist directory.
  const referenced = [
    manifest.background.service_worker,
    manifest.side_panel.default_path,
    ...(manifest.content_scripts || []).flatMap((cs) => cs.js || []),
    ...Object.values(manifest.icons || {}),
  ];
  for (const rel of referenced) {
    if (!existsSync(join(distDir, rel))) fail(`referenced file missing from dist: ${rel}`);
  }
}

/* ---------- minimal ZIP writer (deflate, no external deps) ---------- */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

/** files: [{ absPath, entryName }] → ZIP buffer (entries stored at zip root). */
function createZip(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { absPath, entryName } of files) {
    const data = readFileSync(absPath);
    const nameBuf = Buffer.from(entryName, 'utf8');
    const crc = crc32(data);
    const compressed = deflateRawSync(data, { level: 9 });
    const { time, day } = dosDateTime(statSync(absPath).mtime);

    // Local file header (30 bytes + name + data).
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // local file header signature
    local.writeUInt16LE(20, 4); // version needed to extract
    local.writeUInt16LE(0x0800, 6); // flag: UTF-8 file names
    local.writeUInt16LE(8, 8); // method: deflate
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28); // extra field length
    localParts.push(local, nameBuf, compressed);

    // Central directory header (46 bytes + name).
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); // central directory signature
    cd.writeUInt16LE(0x031e, 4); // made by: UNIX, PKZIP 3.0
    cd.writeUInt16LE(20, 6); // version needed to extract
    cd.writeUInt16LE(0x0800, 8); // flag: UTF-8 file names
    cd.writeUInt16LE(8, 10); // method: deflate
    cd.writeUInt16LE(time, 12);
    cd.writeUInt16LE(day, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(compressed.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    // extra / comment / disk / internal attrs stay zero
    cd.writeUInt32LE((0o100644 << 16) >>> 0, 38); // external attrs: regular file (rw-r--r--)
    cd.writeUInt32LE(offset, 42); // relative offset of local header
    centralParts.push(Buffer.concat([cd, nameBuf]));

    offset += local.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); // end of central directory signature
  end.writeUInt16LE(files.length, 8); // entries on this disk
  end.writeUInt16LE(files.length, 10); // total entries
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16); // central directory offset

  return Buffer.concat([...localParts, centralBuf, end]);
}

function listFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

/* ---------- .gitignore hygiene ---------- */

function ensureGitignored(repoRoot, entry) {
  const gitignorePath = join(repoRoot, '.gitignore');
  const current = existsSync(gitignorePath) ? readFileSync(gitignorePath, 'utf8') : '';
  const lines = current.split('\n').map((l) => l.trim());
  if (lines.includes(entry)) return false;
  const prefix = current.endsWith('\n') || current === '' ? '' : '\n';
  writeFileSync(gitignorePath, `${current}${prefix}${entry}\n`);
  return true;
}

/* ---------- shared classic-script modules ---------- */

/** Copy shared/*.js (host-key guard, supporter pass) into a target directory. */
function copySharedScripts(destDir) {
  mkdirSync(destDir, { recursive: true });
  for (const name of readdirSync(SHARED_DIR)) {
    if (name.endsWith('.js')) cpSync(join(SHARED_DIR, name), join(destDir, name));
  }
}

/* ---------- main ---------- */

function main() {
  const sourceManifest = JSON.parse(readFileSync(join(SRC_DIR, 'manifest.json'), 'utf8'));
  const chromiumManifest = toChromiumManifest(sourceManifest);

  // 1. Clean + recreate the unpacked dist directory and copy extension/ into it.
  rmSync(DIST_DIR, { recursive: true, force: true });
  mkdirSync(DIST_DIR, { recursive: true });
  cpSync(SRC_DIR, DIST_DIR, { recursive: true });

  // Shared JS ships inside the extension (dist/shared/) and stays mirrored in
  // web/shared/ so wrangler (which serves ./web) always has current copies.
  copySharedScripts(join(DIST_DIR, 'shared'));
  copySharedScripts(join(WEB_DIR, 'shared'));

  // 2. Overwrite the copied manifest with the transformed Chromium one.
  writeFileSync(join(DIST_DIR, 'manifest.json'), `${JSON.stringify(chromiumManifest, null, 2)}\n`);

  validateChromiumManifest(chromiumManifest, DIST_DIR);

  // 3. Package dist-chromium/ into the release zip (files at zip root).
  mkdirSync(RELEASES_DIR, { recursive: true });
  const zipPath = join(RELEASES_DIR, ZIP_NAME);
  rmSync(zipPath, { force: true });
  const files = listFiles(DIST_DIR).map((absPath) => ({
    absPath,
    entryName: relative(DIST_DIR, absPath).split(sep).join('/'),
  }));
  writeFileSync(zipPath, createZip(files));

  // 4. Keep dist-chromium/ out of git.
  const addedIgnore = ensureGitignored(ROOT, 'dist-chromium/');

  console.log(`Chromium manifest → ${relative(ROOT, join(DIST_DIR, 'manifest.json'))}`);
  console.log(`Unpacked extension → ${relative(ROOT, DIST_DIR)}/ (${files.length} files)`);
  console.log(`Release zip → ${relative(ROOT, zipPath)} (${statSync(zipPath).size} bytes)`);
  if (addedIgnore) console.log('Added dist-chromium/ to .gitignore');
}

main();
