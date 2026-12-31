#!/usr/bin/env node
/* StreamSync brand assets — "Neon Ribbon Weave" icon: per-pixel signed-distance
 * rasterization of the ribbon geometry + hand-rolled PNG encoder, zero deps. */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SIZES = [16, 32, 48, 128];
const OBSIDIAN = [13, 15, 23], SCARLET = [255, 30, 56]; // #0d0f17 badge, #ff1e38 ribbon start
const VIOLET = [139, 92, 246], LIME = [57, 255, 20];    // #8b5cf6 midpoint, #39ff14 ribbon end

/* ---------- hand-rolled PNG encoder (RGBA, color type 6) ---------- */
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const head = Buffer.alloc(8), crc = Buffer.alloc(4);
  head.writeUInt32BE(data.length, 0); head.write(type, 4, 'ascii');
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
/* ---------- geometry (design space 128×128; icon.svg is 512 = ×4) ---------- */
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a, b, t) => a.map((c, i) => c + (b[i] - c) * t);
const triGrad = (t) => (t < 0.5 ? mix(SCARLET, VIOLET, t * 2) : mix(VIOLET, LIME, (t - 0.5) * 2));
const band = (d, w) => clamp01(w / 2 - Math.abs(d) + 0.5); // stroke coverage w/ 1px AA
const glow = (d, r) => { const g = clamp01(1 - d / r); return g * g * 0.4; }; // soft neon halo
function rrect(px, py, cx, cy, hx, hy, r) { // signed distance to a rounded rect outline
  const qx = Math.abs(px - cx) - (hx - r), qy = Math.abs(py - cy) - (hy - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
/* Interlocking ribbons: two cubics each, sampled to polylines (icon.svg ÷4). */
function cubic(p0, p1, p2, p3, n = 22) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, s = 1 - t;
    pts.push([0, 1].map((j) => s ** 3 * p0[j] + 3 * s * s * t * p1[j] + 3 * s * t * t * p2[j] + t ** 3 * p3[j]));
  }
  return pts;
}
const chain = (a, b) => a.concat(b.slice(1));
const RIBBONS = [
  { pts: chain(cubic([12, 70], [18, 40], [44, 22], [74, 26]), cubic([74, 26], [98, 29], [112, 44], [114, 66])), c: [SCARLET, VIOLET] },
  { pts: chain(cubic([116, 62], [112, 92], [86, 110], [56, 106]), cubic([56, 106], [32, 103], [16, 88], [14, 72])), c: [VIOLET, LIME] },
];
function ribbonInfo(pts, px, py) { // nearest distance + along-curve param (gradient t)
  let dist = Infinity, at = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i], ex = pts[i + 1][0] - ax, ey = pts[i + 1][1] - ay;
    const t = clamp01(((px - ax) * ex + (py - ay) * ey) / (ex * ex + ey * ey || 1));
    const d = Math.hypot(px - ax - t * ex, py - ay - t * ey);
    if (d < dist) { dist = d; at = i / (pts.length - 1); }
  }
  return { dist, at };
}
const TRI = [[52, 44], [86, 64], [52, 84]]; // play triangle vertices (icon.svg ÷4)
function triInfo(px, py) { // { inside, dist } for the convex play triangle
  let inside = true, dist = Infinity;
  for (let i = 0; i < 3; i++) {
    const [ax, ay] = TRI[i], [bx, by] = TRI[(i + 1) % 3], ex = bx - ax, ey = by - ay;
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
      const u = (px + 0.5) * k, v = (py + 0.5) * k, pix = [0, 0, 0, 0];
      over(pix, OBSIDIAN, clamp01(0.5 - rrect(u, v, 64, 64, 64, 64, 28))); // badge (rx 112/4)
      for (const rib of RIBBONS) {
        const { dist, at } = ribbonInfo(rib.pts, u, v);
        const col = mix(rib.c[0], rib.c[1], at);
        over(pix, col, glow(dist, 14)); // soft neon halo
        over(pix, col, band(dist, 10)); // crisp ribbon core
      }
      const { inside, dist } = triInfo(u, v), tg = clamp01((u - 52) / 34);
      over(pix, triGrad(tg), glow(dist, 16) * 1.25); // triangle halo
      if (inside) over(pix, triGrad(tg), 1);         // glowing play triangle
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
