/**
 * Type declarations for shared/supporter-pass.js (classic/ESM dual-use module).
 * The relay (TypeScript) imports this; browsers load it as <script type="module">.
 */

export interface SupporterPassPayload {
  v: number;
  jti: string;
  label: string;
  iat: number;
  exp: number;
}

export interface ParsedSupporterPass {
  payload: SupporterPassPayload;
  signingInput: string;
  sigBytes: Uint8Array;
}

export type VerifyResult =
  | { ok: true; payload: SupporterPassPayload }
  | { ok: false; reason: "malformed" | "revoked" | "expired" | "bad_signature" };

export interface VerifyOptions {
  nowMs?: number;
  revokedIds?: string[];
  publicKey?: string; // base64url raw 32 bytes; defaults to the embedded key
}

export const SUPPORTER_PASS_PUBLIC_KEY: string;

export function parseSupporterPass(token: unknown): ParsedSupporterPass | null;

export function verifySupporterPass(token: unknown, options?: VerifyOptions): Promise<VerifyResult>;

export function ed25519Verify(publicKey: Uint8Array, sig: Uint8Array, msg: Uint8Array): Promise<boolean>;

/** Probe primaryUrl (GET /probe) and fail over to fallbackUrl; cached 5 minutes. */
export function probePrimaryWithFallback(primaryUrl: string, fallbackUrl: string, timeoutMs?: number): Promise<string>;

export function resetRelayProbeCache(): void;

declare const api: {
  SUPPORTER_PASS_PUBLIC_KEY: string;
  parseSupporterPass: typeof parseSupporterPass;
  verifySupporterPass: typeof verifySupporterPass;
  ed25519Verify: typeof ed25519Verify;
  probePrimaryWithFallback: typeof probePrimaryWithFallback;
  resetRelayProbeCache: typeof resetRelayProbeCache;
};

export default api;