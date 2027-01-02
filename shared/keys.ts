// ---------------------------------------------------------------------------
// Derived keys (SPEC.md §2): SHA-256, never send the master_secret itself.
//   relay_key     = sha256(master_secret + ":relay")
//   directory_key = sha256(master_secret + ":directory")
// ---------------------------------------------------------------------------

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function deriveRelayKey(masterSecret: string): Promise<string> {
  return sha256Hex(`${masterSecret}:relay`);
}

export async function deriveDirectoryKey(masterSecret: string): Promise<string> {
  return sha256Hex(`${masterSecret}:directory`);
}

/**
 * v2.4.4: cryptographically scoped moderation key for a room.
 *   mod_key = sha256(master_secret + ":mod" + mod_salt)
 * The salt is host-side only; "Rotate Mod Key" increments it so every link
 * carrying an older salt stops validating (the relay stores just the hash).
 */
export async function deriveModKey(masterSecret: string, modSalt: number): Promise<string> {
  return sha256Hex(`${masterSecret}:mod${modSalt}`);
}

/** Hash of an already-derived key, as stored server-side (`host_key_sha256`). */
export async function sha256OfKey(key: string): Promise<string> {
  return sha256Hex(key);
}
