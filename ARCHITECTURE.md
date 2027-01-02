# StreamSync Architecture

This document describes how StreamSync v2.4.0 is put together: the clients
(browser extension, Pear Desktop plugin, web PWA), the Cloudflare Workers
relay that keeps everyone in sync, and the shared modules and build scripts
that tie them together.

## System Overview

StreamSync synchronizes music playback across YouTube / YouTube Music for one
**host** and many **listeners**. The host's client publishes playback state to
a relay; listeners receive it over WebSockets (with HTTP polling fallback) and
apply clock-drift correction so everyone hears the same track at the same
position.

There are four client surfaces and one relay:

| Component | Location | Role |
| --- | --- | --- |
| Browser extension (MV3) | `extension/` | Host/listener content scripts on YouTube & YouTube Music, panel UI, background service worker |
| Pear Desktop plugin | `plugin/stream-sync/` | Host/listener inside Pear Desktop (panel UI, menu actions, connection lifecycle) |
| Cloudflare Worker relay | `relay/src/` | Rooms + directory Durable Objects, SQLite storage, WebSocket fan-out, quota guard |
| Web / Mobile PWA | `web/` | Zero-install lobby, room player, OBS overlay, VOD replay, theme/accent customization |

## Data Flow

```
  Host client                        Cloudflare Worker relay                    Listener clients
 (extension / plugin / web)          (relay/src/)                      (extension / plugin / web PWA / OBS)
 ┌─────────────────────┐            ┌──────────────────────────┐           ┌─────────────────────────┐
 │ YouTube Music tab   │  POST      │ index.ts (router)        │           │ Room player / overlay   │
 │ content scripts     │ ─────────► │  ├─ quota guard (95K/day)│           │ sync-engine             │
 │ publish state       │  Bearer    │  └─ route to room DO     │  WS push  │                         │
 │                     │            │                          │ ────────► │ RTT clock offset +      │
 │ claim room          │            │ RoomDurableObject        │           │ 3-tier drift correction │
 │ (host-key hash)     │            │  ├─ SQLite rooms table   │           │                         │
 └─────────────────────┘            │  ├─ WS Hibernation       │           └───────────▲─────────────┘
                                    │  └─ state.json cache     │                      │
                                    │     (max-age=2, swr=3)   │ ◄──── HTTP polling ──┤ (fallback)
                                    │                          │                      │
                                    │ DirectoryDurableObject   │           Public /room/:id/next
                                    │  ├─ room list by tag     │           chat-bot endpoint
                                    │  └─ edge-cached (15s)    │
                                    └──────────────────────────┘
```

## Clients

### Browser Extension (`extension/`)

A single MV3 source tree shared by Firefox and Chromium:

- **Content scripts** (`content-boot.js`, `content-core.js`, `content-main.js`,
  `content-state.js`, `content-sync.js`, `content-ui.js`, `content-volume.js`,
  `content-web.js`) run on `music.youtube.com` / `www.youtube.com`. They find
  the `<video>` element, mirror playback position into room state packets, and
  render the in-page room UI (Now Playing, queue, reactions).
- **Background scripts** (`background.js`, `bg-relay.js`, `bg-engine.js`,
  `bg-state.js`, `bg-queue.js`, `bg-playlist.js`, `bg-directory.js`,
  `bg-suggestions.js`, `bg-reactions` via protocol modules, `bg-vod.js`, …)
  own the WebSocket/polling connection to the relay, queue dispatch, playlist
  import, and directory browsing.
- **Panel UI** (`panel.html`, `panel.js`, `panel-*.js`) provides Host/Listener
  mode selection, room settings, Saved Rooms (friends list), track history,
  lyrics, reactions, and onboarding.

The Firefox build is the source of truth; `scripts/build-chromium.mjs`
transforms the manifest into a Chromium MV3 variant (service-worker background,
side panel instead of sidebar).

### Pear Desktop Plugin (`plugin/stream-sync/`)

Brings full Host/Listener parity to Pear Desktop: playlist URL importer
(`…?list=PL…` / `OLAK…`), persistent host queue snapshots across Host → Off →
Host toggles, Clear Queue, shared active-playlist badge, session tracklist, and
HTTP-paced queue dispatch with stale-mirror retry. It speaks the same wire
protocol as the extension via `plugin/stream-sync/proto-*.ts` mirrors of the
shared modules.

### Web / Mobile PWA (`web/`)

An installable Progressive Web App served from Cloudflare Workers:

- **Lobby & directory** — `index.html` + `directory-ui.js`: public room list
  with genre filtering, Join Random, invite-link auto-join.
- **Room player** — `app.js`, `app-core.js`, `app-controls.js`, `app-media.js`,
  `app-packet.js`, `sync-engine.js`: the listener experience (RTT sync, queue
  voting, suggestions, reactions, session history).
- **Stream embeds** — `app-embed.js`, `player-embed.js`: Twitch/Kick/YouTube
  live embeds next to synced music (with iOS dual-audio protection). While the
  host is offline, `stream-lock.js` disables the local stream URL loader and
  shows a wait-for-host prompt.
- **Room chat UX** — `app-chat.js`, `chat-ux.js`, `chat-popover.js`,
  `emote-catalog.js`: ephemeral multi-stream chat with per-message platform
  dots, local timestamps with hover relative age, Twitch-style compact replies,
  click-username Mute/Blur/Add-to-Saved-Rooms popover, Tab emote autocomplete
  (capped at 5 emotes per message, resolved from a local BetterTTV/7TV
  allowlist), and floating emotes.
- **OBS overlay** — `overlay.html` + `overlay.js` (+ `overlay-lyrics.js`):
  transparent browser-source overlay for streamers (`&lyrics=1` shows lyrics).
  The transparent background activates only inside a real OBS browser source
  (`window.obsstudio`), never via a URL parameter in an ordinary tab.
- **VOD replay** — `vod.html`, `vod.js`, `vod-player.js`, `vod-sync.js`:
  timestamped VOD soundtrack replay.
- **Theming** — room accent color customization tinting the PWA and overlay,
  parsed with a strict `#rrggbb` theme-hash rule (see SECURITY.md).

## Relay (`relay/src/`)

A Cloudflare Worker entry point (`index.ts`) routes requests to two Durable
Object classes declared in `wrangler.jsonc`:

### RoomDurableObject (`room.ts`, SQLite-backed)

One instance per room, using **SQLite Durable Objects**
(`new_sqlite_classes` in `wrangler.jsonc`). The `rooms` table stores the latest
state packet (`seq`, `state_json`, `started_at`, `live_expires_at`) plus private
room settings (Discord webhook URL, stream URL, accent color).

- **Claims & publishes** — hosts claim a room with a hashed host key
  (`claim-limit.ts`), then publish state packets (`room-publish.ts`,
  `room-state.ts`). Event-driven on track change/play/pause, debounced seeks,
  45 s keepalive.
- **WebSocket Hibernation** — `room-ws.ts` calls `acceptWebSocket()` and lets
  the socket hibernate; incoming messages wake the DO via event handlers, and
  broadcasts use the Hibernation WebSocket API, so idle rooms cost almost
  nothing. A single-alarm discipline (`room-lifecycle.ts`) prunes expired rooms
  and survives hibernation.
- **Edge-cached `state.json`** — polling clients read
  `GET /rooms/:room/state.json`, served with
  `cache-control: public, max-age=2, stale-while-revalidate=3` so Cloudflare's
  edge absorbs most poll traffic (`room-http.ts`).
- **Public HTTP API** — `room-public-api.ts`: `/room/:id/next` (chat-bot,
  3 s edge cache), host-authenticated queue add/remove with Bearer relay keys.
- **Ephemeral room chat** (`room-chat.ts`) — chat messages are validated,
  sanitized, and rate-limited (mode off / length cap / blocked word / 10 s
  slow-mode window; rejections silent), then broadcast as `chat_msg` frames.
  Nothing is persisted to SQLite: chat is fire-and-forget by design. Frames may
  carry a closed-enum platform tag and a sanitized reply reference
  (`shared/chat-fields.ts`).
- **Quota guard** (`quota-guard.ts`) — public unauthenticated traffic is gated
  by a daily soft cap of **95,000 requests/day** (a 5K margin under Workers
  Free's 100K limit), keyed per UTC day. Supporter Pass holders bypass the cap;
  rejected requests report `retryAfterSec` until the next midnight reset.
- **Supporter slots** (`supporter-slots.ts`) — each verified pass jti may hold
  up to 5 concurrent sockets (dead-man's-switch pruning after 30 min idle).

### DirectoryDurableObject (`directory.ts`, SQLite-backed)

A single global DO holding the public room directory: verified local rooms plus
external Community Relay check-ins (`POST /directory/checkin`), keyed by
`relay_url + room`. Listings are served with a 15 s edge cache and pruned by
TTL (`constants.ts`). `directory-cache.ts` fronts repeated reads.

### Supporting modules

- `constants.ts`, `types.ts`, `util.ts` — protocol constants, Env types, JSON/CORS helpers (`readJsonRecord` caps every JSON body at 256 KB before parsing).
- `claim-limit.ts` — host claim throttling.
- `directory-limit.ts` — per-IP (6/60 s) and per-room (10 s gap) rate limits for directory check-ins.
- `room-types.ts`, `packets` (shared) — packet shapes and validation.

## Shared Protocol Modules (`shared/`)

TypeScript/JS modules imported by the extension, plugin mirrors, relay, and web
app so all clients agree on the wire format:

| Module | Purpose |
| --- | --- |
| `protocol.ts` | Wire protocol entry point (SPEC.md §4A); re-exports validators |
| `packets.ts` | Host state publish / room state packet shapes |
| `keys.ts` | SHA-256 key derivation (`sha256(master_secret + ":relay")`, `:directory`) |
| `room-id.ts` | Room ID rule: `^[a-z0-9_-]{3,32}$` |
| `origins.ts` | Relay origin validation (https-only in prod, SSRF/private-range rejection) |
| `queue.ts` | Queue item shape + 25-item cap rules |
| `reactions.ts` | Emoji reaction sets (desktop-exclusive vs PWA-spicy) |
| `room-fields.ts` | Accent color (`#rrggbb`), playlist title, stream URL validation |
| `chat-fields.ts` | Chat platform enum (`twitch`/`youtube`/`kick`/`music`) + reply-reference sanitizer |
| `directory.ts` | Directory entry/tag types and validation |
| `suggestions.ts` | Listener suggestion shapes |
| `supporter-pass.js` | Portable Ed25519 supporter pass verification (BigInt, no deps) |
| `errors.ts`, `core.ts`, `host-key-guard.js` | Error codes, core helpers, host key guards |

## Build & Tooling (`scripts/`)

Zero-dependency Node scripts:

- `build-firefox.mjs` — validates the manifest, emits `dist-firefox/`, packages
  `.zip` + installable `.xpi` into `dist-releases/`.
- `build-chromium.mjs` — transforms the Firefox manifest to Chromium MV3, emits
  `dist-chromium/`, packages a `.zip` into `dist-releases/`.
- `audit.mjs` — static audit: scans sources for forbidden sinks (dynamic
  `innerHTML` assignment, `eval()`), runs unit-testable pure modules (e.g. the
  quota guard) under Node's native type-stripping.
- `generate-icons.mjs` — regenerates extension/PWA icons.
- `mint-pass.mjs` — mints Ed25519-signed supporter passes for the relay.

## Bridge CLI (`bridge/src/index.ts`)

A headless CLI that talks to Pear Desktop's local API server
(`127.0.0.1:26538`) and relays room state, for environments without a GUI. It
uses `shared/protocol.ts` directly.

## Sync Model (summary)

1. Host publishes state packets event-driven (track change, play/pause,
   debounced seek, 45 s keepalive).
2. The room DO persists the packet in SQLite and fans it out to hibernating
   WebSocket listeners; pollers read edge-cached `state.json`.
3. Listeners estimate clock offset via RTT probes and correct drift in three
   tiers with hysteresis: <1.5 s ignored, 1.5–4.0 s gentle rate adjustment
   (0.95×/1.05×) until within 0.3 s, larger jumps hard-seek.
4. Stream Mode applies a −2.5 s host offset so listeners trail live
   Discord/Twitch stream delay.
