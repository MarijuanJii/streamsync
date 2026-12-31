#!/usr/bin/env node
/* StreamSync brand assets — "Infinity Twin-Link" icon: rasterizes extension/icons/icon.svg
 * with per-pixel signed-distance math + a hand-rolled PNG encoder. Zero dependencies. */

import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SIZES = [16, 32, 48, 128];
const OBSIDIAN = [13, 15, 20]; // #0d0f14 badge + triangle screen fill
const SCARLET = [255, 30, 56]; // #ff1e38 left frame
const VIOLET = [139, 92, 246]; // #8b5cf6 gradient start
const LIME = [57, 255, 20];    // #39ff14 gradient end

/* ---------- hand-rolled PNG encoder (RGBA, color type 6) ---------- */
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0); head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height); // filter byte 0 per scanline
  for (let y = 0; y < height; y++) rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; // bit depth 8, color type: truecolor + alpha
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/* ---------- geometry (design space is 128×128, same as icon.svg) ---------- */
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a, b, t) => a.map((c, i) => c + (b[i] - c) * t);
const triGrad = (t) => (t < 0.5 ? mix(SCARLET, VIOLET, t * 2) : mix(VIOLET, LIME, (t - 0.5) * 2));
const band = (d, w) => clamp01(w / 2 - Math.abs(d) + 0.5); // stroke coverage w/ 1px AA

function rrect(px, py, cx, cy, hx, hy, r) { // signed distance to a rounded rect outline
  const qx = Math.abs(px - cx) - (hx - r), qy = Math.abs(py - cy) - (hy - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function rot(px, py, cx, cy, deg) { // rotate a sample point (inverse of the SVG transform)
  const a = (deg * Math.PI) / 180, dx = px - cx, dy = py - cy;
  return [cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)];
}

const TRI = [[50, 42], [88, 64], [50, 86]]; // play triangle vertices (icon.svg)
function triInfo(px, py) { // { inside, dist } for the convex play triangle
  let inside = true, dist = Infinity;
  for (let i = 0; i < 3; i++) {
    const [ax, ay] = TRI[i];
    const [bx, by] = TRI[(i + 1) % 3];
    const ex = bx - ax, ey = by - ay;
    if (ex * (py - ay) - ey * (px - ax) < 0) inside = false;
    const t = clamp01(((px - ax) * ex + (py - ay) * ey) / (ex * ex + ey * ey));
    dist = Math.min(dist, Math.hypot(px - ax - t * ex, py - ay - t * ey));
  }
  return { inside, dist };
}

function over(pix, rgb, ca) { // source-over composite onto [r, g, b, a]
  if (ca <= 0) return;
  const na = ca + pix[3] * (1 - ca);
  for (let i = 0; i < 3; i++) pix[i] = (rgb[i] * ca + pix[i] * pix[3] * (1 - ca)) / na;
  pix[3] = na;
}

function render(size) {
  const out = Buffer.alloc(size * size * 4);
  const k = 128 / size; // design-space units per pixel
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const u = (px + 0.5) * k, v = (py + 0.5) * k;
      const pix = [0, 0, 0, 0];
      over(pix, OBSIDIAN, clamp01(0.5 - rrect(u, v, 64, 64, 64, 64, 28))); // badge
      const [lu, lv] = rot(u, v, 46, 64, 10); // left frame (scarlet, tilted -10°)
      over(pix, SCARLET, band(rrect(lu, lv, 46, 64, 28, 28, 14), 12));
      const [ru, rv] = rot(u, v, 82, 64, -10); // right frame (gradient, tilted +10°)
      const rawGt = clamp01(((ru - 54) / 56 * 0.35 + (rv - 36) / 56)); const gt = clamp01((rawGt - 0.56) / 0.30);
      over(pix, mix(VIOLET, LIME, gt), band(rrect(ru, rv, 82, 64, 28, 28, 14), 12));
      const { inside, dist } = triInfo(u, v); // glowing play triangle
      const tg = clamp01((u - 50) / 38);
      over(pix, triGrad(tg), band(dist, 16) * 0.28); // soft halo
      if (inside) over(pix, OBSIDIAN, 1);            // screen fill
      over(pix, triGrad(tg), band(dist, 7));         // crisp tri-color outline
      const o = (py * size + px) * 4;
      out[o] = pix[0]; out[o + 1] = pix[1]; out[o + 2] = pix[2]; out[o + 3] = pix[3] * 255;
    }
  }
  return out;
}

for (const size of SIZES) { // write extension/icons/ + web/ PNGs
  const png = encodePng(size, size, render(size));
  for (const dir of ['extension/icons', 'web']) {
    const path = join(ROOT, dir, `icon-${size}.png`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, png);
    console.log(`wrote ${path} (${size}x${size}, ${png.length} bytes)`);
  }
}
