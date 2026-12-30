// ---------------------------------------------------------------------------
// Relay origins (SPEC.md §2): bare https:// origin only in production.
//   - no path (beyond "/"), query, hash, userinfo
//   - no localhost / IPv4 / IPv6 literals / .local / private ranges in prod
//   - http://127.0.0.1 and http://localhost only when allowLocalDev is true
// ---------------------------------------------------------------------------

const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost']);

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (LOCAL_HOSTNAMES.has(host)) return true;
  if (
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.lan') ||
    host.endsWith('.home')
  ) {
    return true;
  }
  if (!host.includes('.')) return true; // single label, e.g. "intranet"
  // IPv4 literals (incl. private / loopback / link-local ranges)
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
    return true; // any https IPv4 literal is rejected (handled by caller too)
  }
  if (host.includes(':')) return true; // IPv6 literal
  return false;
}

/**
 * Validate a relay origin. Returns the bare normalized origin
 * (e.g. "https://relay.example.com") or null when invalid.
 */
export function validateRelayOrigin(
  origin: unknown,
  allowLocalDev = false,
): string | null {
  if (typeof origin !== 'string' || origin.trim() === '') return null;
  let url: URL;
  try {
    url = new URL(origin.trim());
  } catch {
    return null;
  }
  // Node preserves trailing dots in hostnames ("https://localhost./" keeps
  // "localhost."), which would slip past the local/private checks below.
  if (url.hostname.endsWith('.')) {
    url.hostname = url.hostname.replace(/\.+$/, '');
  }
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== '' && url.pathname !== '/') return null;

  if (url.protocol === 'http:') {
    if (!allowLocalDev) return null;
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost')
      return null;
    return url.origin; // exactly http://127.0.0.1[:port] / http://localhost[:port]
  }

  if (url.protocol !== 'https:') return null;
  // Production https: reject IPs, localhost, .local and private names outright.
  if (isPrivateOrLocalHostname(url.hostname)) return null;
  return url.origin;
}

export function isValidRelayOrigin(
  origin: unknown,
  allowLocalDev = false,
): boolean {
  return validateRelayOrigin(origin, allowLocalDev) !== null;
}

/**
 * Directory `relay_url`: bare https:// origin only (http://127.0.0.1 and
 * http://localhost only when allowLocalDev is true). Returns the normalized
 * origin or null.
 */
export function validateDirectoryRelayUrl(
  relayUrl: unknown,
  allowLocalDev = false,
): string | null {
  return validateRelayOrigin(relayUrl, allowLocalDev);
}

export function isValidDirectoryRelayUrl(
  relayUrl: unknown,
  allowLocalDev = false,
): boolean {
  return validateDirectoryRelayUrl(relayUrl, allowLocalDev) !== null;
}

/** `https://<host>` (the bare-origin base used as `poll_url` in packets). */
export function relayOriginFromPollUrl(pollUrl: string): string | null {
  return validateRelayOrigin(pollUrl, true);
}

export function stateJsonUrl(origin: string, room: string): string {
  return `${origin}/rooms/${room}/state.json`;
}

export function roomWsUrl(origin: string, room: string): string {
  const wsOrigin = origin.startsWith('https://')
    ? `wss://${origin.slice('https://'.length)}`
    : `ws://${origin.slice('http://'.length)}`;
  return `${wsOrigin}/rooms/${room}/ws`;
}
