# StreamSync Security

Threat model and mitigations for StreamSync v2.4.0. StreamSync relays room
state between a host and many listeners, accepts HTTP queue/tip webhooks from
streaming tools, embeds third-party video players, and ships code that runs on
YouTube pages — so the design assumes hostile clients, replayed requests, and
untrusted URLs at every boundary.

## Trust boundaries

| Boundary | Who/what crosses it | Primary controls |
| --- | --- | --- |
| Client → relay WebSocket/HTTP | hosts & listeners | Derived Bearer keys, room ID validation, rate limits |
| Host publish (`POST /rooms/:room/state`) | room host | Bearer relay key, schema-validated packets |
| Paid-queue webhooks (Streamer.bot/SAMMI/tips) | streaming tools | Bearer relay key + `tipId` idempotency |
| Stream embeds (Twitch/Kick/YouTube) | third-party players | HTTPS domain allowlist (SSRF guard) |
| Discord webhook delivery | outbound only | Strict URL allowlist, private storage, mention stripping |
| Directory federation / check-ins | other relays | Origin allowlist + Ed25519-signed primary registration |
| Relay → browser DOM | room state, themes | No dynamic `innerHTML`/`eval` (audit-enforced), strict theme-hash parsing |

## Authentication & keys

### Host relay-key auth (SHA-256 derived, hashed server-side)

Room secrets never travel over the network. Clients derive per-room keys with
SHA-256 (`shared/keys.ts`, SPEC.md §2):

```
relay_key     = sha256(master_secret + ":relay")
directory_key = sha256(master_secret + ":directory")
```

The relay stores only `host_key_sha256` (a further SHA-256 hash of the derived
key) and authenticates host publishes, queue adds/removes, and claims with
`Authorization: Bearer <relay_key>`. Different rooms get independent keys, so a
leaked room key cannot authenticate against another room. Missing/invalid keys
are rejected with `401`/`403`; claim throttling (`claim-limit.ts`) slows down
room-claim guessing.

### Supporter Passes (Ed25519)

Supporter Pass tokens are portable Ed25519-signed credentials
(`shared/supporter-pass.js`, minted with `scripts/mint-pass.mjs`):

- Format: `ss_sup_<base64url payload>.<base64url signature>`, where the payload
  carries `v`, `jti`, `label`, `iat`, `exp`; the signature covers the exact
  ASCII bytes of the token prefix.
- Verification uses a dependency-free BigInt Ed25519 implementation (RFC 8032)
  with an embedded public key — no third-party crypto on the relay or in the PWA.
- Expired tokens, bad signatures, and revoked jtis (`SUPPORTER_REVOKED` env)
  are rejected; each verified jti may hold at most **5 concurrent sockets**
  (`supporter-slots.ts`, dead-man's-switch pruning after 30 min idle), so a
  pass cannot be shared to multiplex an unbounded audience.

## Input validation

### Room IDs

Room IDs must match `^[a-z0-9_-]{3,32}$` (`shared/room-id.ts`). Anything else —
path separators, Unicode tricks, overlong IDs — is rejected before any storage
or routing happens, keeping DO ids and URL paths safe.

### Stream embed URLs (SSRF guard)

Live stream embeds are restricted to official HTTPS domains: `twitch.tv`,
`youtube.com`, `youtu.be`, `kick.com`. Discord webhooks must match
`https://discord.com/api/webhooks/...` or `https://discordapp.com/api/webhooks/...`
(`validateDiscordWebhookUrl`). Relay origins themselves are validated by
`shared/origins.ts`: bare `https://` origin only in production — no path, query,
hash, userinfo; IP literals, `localhost`, `.local/.internal/.lan/.home`, and
private ranges (10/8, 127/8, 169.254/16, 172.16/12, 192.168/16) are rejected.
Plain `http://` is accepted only for `127.0.0.1`/`localhost` and only when local
dev mode is explicitly allowed.

### Directory origin allowlists & signed primary registration

Signed primary-directory registration (`POST /directory/primary`) accepts peer
relays only from an allowlist: `https://*.trycloudflare.com` (Cloudflare Tunnel
origins) or pinned operator domains (`FEDERATION_PINNED_ORIGINS`). The
registration must carry an Ed25519 signature from the project's mint key, so a
rogue relay cannot impersonate the primary directory or inject fake rooms into
listings served to every client. Federated entries live 90s and each federated
`(relay_url, room)` pair gets a sentinel lock row: later legacy bearer
check-ins for that pair are rejected with `403 directory_key_mismatch`, so only
the signed path can refresh a federated listing. Legacy `POST /directory/checkin`
keeps its own origin validation (public DNS names, no IP literals) without the
federation allowlist.

### Theme hashes

Room accent colors are parsed with the strict rule `/^#[0-9a-fA-F]{6}$/`
(`shared/room-fields.ts`). Anything else (CSS functions, `url(...)`, extra
tokens) is discarded and the default theme is used — theme values can never
reach style sinks as arbitrary strings.

### Packets & payloads

All WebSocket/VOD JSON inputs are schema-validated against the shared protocol
modules (`shared/packets.ts`, `queue.ts`, `reactions.ts`, `suggestions.ts`):
video ids must be well-formed YouTube ids, queue items respect the 25-item cap
and host max-length rules, reactions are drawn from fixed emoji sets, and
playlist titles/URLs pass dedicated validators. Every JSON body is capped at
**256 KB** before parsing (`readJsonRecord` in `relay/src/util.ts`): the
declared `Content-Length` is rejected first (cheap), then the decoded text as a
backstop for chunked/streamed requests — unauthenticated callers can never make
the relay buffer an oversized payload.

### Room chat fields (v2.4.x)

Chat frames carry an optional platform tag validated against a closed enum
(`twitch`, `youtube`, `kick`, `music` — `shared/chat-fields.ts`) and an optional
reply reference (`sender` ≤ 32 chars, `snippet` ≤ 50 chars) sanitized with the
same control-character-stripping rules as chat text. Invalid optional fields are
dropped silently; a missing platform falls back to `music` for old clients.

### Room chat is ephemeral

`relay/src/room-chat.ts` validates, sanitizes, and rate-limits each message,
then broadcasts it as a `chat_msg` frame — **nothing is ever written to
SQLite**. A dropped socket simply missed the message, by design: there is no
chat history to leak, retain, or subpoena. Rejections are silent (chat mode
off, empty/over-cap text, host blocked word, 10 s slow-mode window), matching
the suggest/react behavior so rejected senders learn nothing about the filter.

## Replay & idempotency protection

### Paid-queue `tipId` idempotency

Paid queue webhooks (channel-point/tip integrations) may be retried by the
caller or an attacker replaying captured requests. Each webhook carries a
unique `tipId`; the room DO records processed ids and answers a replay with
**`409 DUPLICATE_TIP`** instead of enqueuing the track twice. This makes tip
processing exactly-once from the caller's perspective even under network retries.

## XSS & code-execution posture

- **No dynamic HTML sinks.** Sources are audited for `.innerHTML =`/`+=`
  assignment and `eval()` calls; `scripts/audit.mjs` fails on any match
  (comment-safe regex matching so legitimate mentions don't false-positive).
  All room UI is built with safe DOM APIs (`textContent`, `createElement`).
- **No remote code.** The extension, PWA, and relay are dependency-free or
  vendored; the supporter-pass verifier is hand-written BigInt Ed25519.
- **Mentions impossible in Discord embeds.** Outgoing embeds use
  `allowed_mentions: { parse: [] }` and strip `@` from track text, so a song
  title like `@everyone remix` can never ping anyone.
- **Emotes resolve from a local allowlist only.** `web/emote-catalog.js` maps
  verified BetterTTV/7TV codes to fixed CDN ids; unknown codes resolve to null,
  so chat can never load arbitrary remote images. Rendering is DOM-node based
  and capped at 5 emotes per message.

## Client-side guards

- **Stream lock** (`web/stream-lock.js`): while a room's last known host status
  is `idle`, the local stream URL loader is disabled and listeners see a prompt
  to wait for the host; deep-link `?stream=` loads still work before the first
  packet arrives (unknown status is not locked).
- **OBS-only transparency.** The overlay paints its background transparent only
  when `window.obsstudio` exists — an object injected by a real OBS browser
  source and set by nothing else — so `?obs=1` in an ordinary tab can no longer
  punch a hole in the dark stage backdrop.

## Rate limiting & quota protection

- **Per-connection WS rate limits** (`relay/src/room-ws.ts`): listener
  suggestions are limited to 1 per 15 s per connection; reactions to 1 per 1.5 s
  per socket (bursts silently dropped).
- **Daily quota guard** (`relay/src/quota-guard.ts`): public unauthenticated
  reads (polling + WS handshakes) count against a **95,000 requests/day** soft
  cap with UTC-midnight rollover; over-cap requests are rejected without
  incrementing and carry `retryAfterSec`. Supporter Pass traffic bypasses the
  gate and never consumes budget.
- **Edge caching as a shield.** `state.json` is served with
  `cache-control: public, max-age=2, stale-while-revalidate=3` and the public
  `/room/:id/next` endpoint with `max-age=3`, so Cloudflare's edge absorbs poll
  storms before they reach the Durable Object. Directory listings are cached 15 s.
- **Host-authenticated moderation.** Queue mutation, removes, and state
  publishes require the host key; listeners can only suggest/vote within the
  rate limits above.
- **Directory check-in limits** (`directory-limit.ts`): `POST /directory/checkin`
  accepts at most 6 check-ins per IP per rolling 60 s window and at most one per
  room every 10 s (HTTP 429 beyond that), bounding heartbeat spam against the
  global directory DO. Limits are in-memory best-effort — a DO restart resets
  the windows, which is a safe failure mode for a heartbeat endpoint.

## Privacy

- Discord webhook URLs live only in the room DO's private storage — never in
  state packets, `state.json`, or WebSocket broadcasts.
- The public `/room/:id/next` endpoint exposes now-playing metadata only, never
  credentials.
- Sender-mute and Focus Mode preferences are stored per-device and never
  broadcast.

## Reporting vulnerabilities

Please report security issues through GitHub private vulnerability reporting at
**https://github.com/MarijuanJii/streamsync/security/advisories/new** rather
than opening a public issue. Include:

- A description of the vulnerability and its impact.
- Steps to reproduce (PoC scripts, request samples, or room IDs are welcome).
- The affected component (relay, extension, plugin, web PWA) and version.

We aim to acknowledge reports within 72 hours and will coordinate disclosure
timing with reporters. Thank you for helping keep StreamSync and its community
safe.
