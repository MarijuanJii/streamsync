/**
 * StreamSync portable Ed25519 supporter pass — shared by the web app and the relay.
 *
 * Token format:  ss_sup_<base64urlPayload>.<base64urlEd25519Signature>
 *   payload = {"v":1,"jti":"...","label":"...","iat":<ms>,"exp":<ms>}
 *   signature is over the exact ASCII bytes of "ss_sup_<payload>".
 *
 * ES module (relay imports it) AND attaches globalThis.StreamSyncSupporterPass
 * so classic <script type="module"> pages get it without a bundler. Safe-DOM
 * free; no innerHTML/eval anywhere.
 */

/** Embedded verification public key (raw 32 bytes, base64url). Mint with scripts/mint-pass.mjs. */
export const SUPPORTER_PASS_PUBLIC_KEY = "9dbDn2ghjc0XrQJrDKDZ4RxgRtwhqRv9Zh5_ShURZlk";

const TOKEN_RE = /^ss_sup_([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/;
const PROBE_TTL_MS = 5 * 60 * 1000; // re-probe the primary relay at most every 5 minutes

/* ---------------- base64url + bytes helpers ---------------- */

function b64urlToBytes(b64) {
  const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
  const bin = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/* ---------------- Ed25519 verification (RFC 8032, BigInt) ---------------- */

const P = 2n ** 255n - 19n;
const L = 2n ** 252n + 27742317777372353535851937790883648493n;

function modInv(x, m) { // Fermat inverse (m is prime)
  let r = 1n, b = x % m, e = m - 2n;
  while (e > 0n) { if (e & 1n) r = r * b % m; b = b * b % m; e >>= 1n; }
  return r;
}

const D = (-121665n * modInv(121666n, P) % P + P) % P;
const SQRT_M1 = (() => { // sqrt(-1) mod p = 2^((p-1)/4)
  let r = 1n, b = 2n, e = (P - 1n) / 4n; while (e > 0n) { if (e & 1n) r = r * b % P; b = b * b % P; e >>= 1n; } return r;
})();

function modPow(base, exp, mod) { let r = 1n, b = base % mod; while (exp > 0n) { if (exp & 1n) r = r * b % mod; b = b * b % mod; exp >>= 1n; } return r; }
function leBytesToNum(bytes) { let n = 0n; for (let i = bytes.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(bytes[i]); return n; }
function numToLe32(n) { const out = new Uint8Array(32); for (let i = 0; i < 32; i++) { out[i] = Number(n & 0xffn); n >>= 8n; } return out; }

/** Decompress a point: y (LE, top bit = x parity) -> [x, y] or null if not on curve. */
function decodePoint(yBytes) {
  const copy = Uint8Array.from(yBytes);
  const sign = copy[31] >> 7;
  copy[31] &= 0x7f;
  const y = leBytesToNum(copy);
  if (y >= P) return null;
  // Curve: -x^2 + y^2 = 1 + d x^2 y^2  =>  x^2 = (y^2 - 1) / (d y^2 + 1) = u / v
  const u = (y * y - 1n + P) % P;
  const v = (D * y * y + 1n) % P;
  if (v === 0n) return null; // y^2 == -1/d: no x solves the curve equation
  const w = u * modInv(v, P) % P;
  let x = modPow(w, (P + 3n) / 8n, P);
  if ((x * x - w + P) % P !== 0n) x = x * SQRT_M1 % P; // multiply by sqrt(-1)
  if ((x * x - w + P) % P !== 0n) return null; // no square root: not on curve
  if (sign === 1 ? x % 2n === 0n : x % 2n !== 0n) x = (P - x) % P; // fix parity
  return [x, y];
}

function encodePointY(point) { // -> 32 LE bytes with x-parity in the top bit
  const [x, y] = point;
  const out = numToLe32(y);
  if (x % 2n === 1n) out[31] |= 0x80;
  return out;
}

function pointAdd(p1, p2) {
  const [x1, y1] = p1, [x2, y2] = p2;
  const t = D * x1 % P * x2 % P * y1 % P * y2 % P;
  const x3 = (x1 * y2 + y1 * x2) % P * modPow((1n + t) % P, P - 2n, P) % P;
  const y3 = (y1 * y2 + x1 * x2) % P * modPow((1n - t + P) % P, P - 2n, P) % P;
  return [x3, y3];
}

function scalarMult(point, k) {
  let result = [0n, 1n]; // identity (0, 1)
  let term = point;
  let n = k;
  while (n > 0n) {
    if (n & 1n) result = pointAdd(result, term);
    term = pointAdd(term, term);
    n >>= 1n;
  }
  return result;
}

const BASE_POINT = (() => {
  // ed25519 base point: y = 4/5 mod p (x recovered by decodePoint's parity logic).
  const yBytes = numToLe32(4n * modInv(5n, P) % P);
  return decodePoint(yBytes);
})();

async function sha512(...parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const buf = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { buf.set(p, off); off += p.length; }
  return new Uint8Array(await crypto.subtle.digest("SHA-512", buf));
}

/** Pure-JS Ed25519 verify. publicKey = raw 32 bytes; sig = 64 bytes; msg = UTF-8 bytes. */
export async function ed25519Verify(publicKey, sig, msg) {
  if (sig.length !== 64 || publicKey.length !== 32) return false;
  const rBytes = sig.slice(0, 32), sBytes = sig.slice(32);
  const s = leBytesToNum(sBytes);
  if (s >= L) return false;
  const point = decodePoint(publicKey);
  if (!point) return false;
  // R is a POINT encoding (bit 255 = x parity), not a scalar: decode it as a
  // point. Never range-check the raw bytes as an integer — that would reject
  // every signature whose R happens to have odd x (~50% of all valid sigs).
  const rPoint = decodePoint(rBytes);
  if (!rPoint) return false;
  const hBytes = await sha512(rBytes, publicKey, msg);
  let h = 0n;
  for (let i = hBytes.length - 1; i >= 0; i--) h = (h << 8n) | BigInt(hBytes[i]); // RFC 8032: little-endian
  h %= L;
  const lhs = encodePointY(scalarMult(BASE_POINT, s));
  const rhs = encodePointY(pointAdd(rPoint, scalarMult(point, h)));
  return lhs.every((b, i) => b === rhs[i]);
}

/* ---------------- token parse / verify ---------------- */

/** Parse the token envelope + payload without checking the signature. Null if malformed. */
export function parseSupporterPass(token) {
  if (typeof token !== "string") return null;
  const m = TOKEN_RE.exec(token.trim());
  if (!m) return null;
  try {
    const json = new TextDecoder().decode(b64urlToBytes(m[1]));
    const payload = JSON.parse(json);
    if (!payload || typeof payload.jti !== "string" || !payload.jti ||
        typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) return null;
    return { payload, signingInput: `ss_sup_${m[1]}`, sigBytes: b64urlToBytes(m[2]) };
  } catch {
    return null;
  }
}

/**
 * Full verification: format, expiry (per-person exp), revocation list and the
 * Ed25519 signature. Returns {ok:true,payload} or {ok:false,reason}.
 */
export async function verifySupporterPass(token, options = {}) {
  const nowMs = typeof options.nowMs === "number" ? options.nowMs : Date.now();
  const revoked = new Set(Array.isArray(options.revokedIds) ? options.revokedIds : []);
  const publicKeyB64 = options.publicKey || SUPPORTER_PASS_PUBLIC_KEY;
  const parsed = parseSupporterPass(token);
  if (!parsed) return { ok: false, reason: "malformed" };
  if (revoked.has(parsed.payload.jti)) return { ok: false, reason: "revoked" };
  if (!(parsed.payload.exp > nowMs)) return { ok: false, reason: "expired" };
  let sigOk = false;
  try {
    sigOk = await ed25519Verify(b64urlToBytes(publicKeyB64), parsed.sigBytes,
      new TextEncoder().encode(parsed.signingInput));
  } catch { /* verifier threw: treat as invalid */ }
  if (!sigOk) return { ok: false, reason: "bad_signature" };
  return { ok: true, payload: parsed.payload };
}

/* ---------------- relay probing with dead-man's-switch failover ---------------- */

const probeCache = new Map(); // primaryUrl -> { origin, at }

/** Reset the 5-minute probe cache (tests / manual "retry now"). */
export function resetRelayProbeCache() { probeCache.clear(); }

/**
 * Probe `primaryUrl` (GET /probe, hard timeout) and fall back to `fallbackUrl`
 * when it is unreachable or slow. Results are cached for 5 minutes so the
 * primary is re-probed at most every 5 min, not on every call.
 */
export async function probePrimaryWithFallback(primaryUrl, fallbackUrl, timeoutMs = 2500) {
  const primary = String(primaryUrl || "").replace(/\/+$/, "");
  if (!primary) return fallbackUrl;
  const cached = probeCache.get(primary);
  if (cached && Date.now() - cached.at < PROBE_TTL_MS) return cached.origin;
  let origin = fallbackUrl;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(`${primary}/probe`, { signal: ctrl.signal, cache: "no-store" });
    clearTimeout(timer);
    if (res.ok) origin = primary;
  } catch { /* timeout or network error -> fallback */ }
  probeCache.set(primary, { origin, at: Date.now() });
  return origin;
}

const api = { SUPPORTER_PASS_PUBLIC_KEY, parseSupporterPass, verifySupporterPass, ed25519Verify, probePrimaryWithFallback, resetRelayProbeCache };
globalThis.StreamSyncSupporterPass = api;
export default api;