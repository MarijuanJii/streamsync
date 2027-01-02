# StreamSync

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Install_Now-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) [![Firefox Add-ons](https://img.shields.io/badge/Firefox_Add--ons-Install_Now-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

> **Official Store Listings:** [Chrome Web Store](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) · [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

**Language:** English · [Deutsch](docs/README.de.md) · [Español](docs/README.es.md) · [Français](docs/README.fr.md) · [Bahasa Indonesia](docs/README.id.md) · [日本語](docs/README.ja.md) · [한국어](docs/README.ko.md) · [Português (BR)](docs/README.pt-BR.md) · [Русский](docs/README.ru.md) · [Türkçe](docs/README.tr.md) · [简体中文](docs/README.zh-CN.md) · [繁體中文](docs/README.zh-TW.md)

Synchronized playback across **Firefox (YouTube & YouTube Music)**, **Pear Desktop**, **Web/Mobile PWA (iOS & Android)**, and **OBS Studio**: one person hosts, everyone else follows through a lightweight Cloudflare Workers relay with automatic clock-drift correction. StreamSync serves two use cases out of the box: pure synced YouTube / YouTube Music listening sessions, and live multi-stream rooms that embed Twitch / YouTube Live / Kick streams alongside the music.

[![StreamSync — Phase-Locked Waveform](web/hero-waveform.svg)](https://streamsync-web.streamsync-app.workers.dev/)

*StreamSync is an independent open-source project and is not affiliated with, endorsed by, or sponsored by YouTube, Google, YouTube Music, Twitch, Kick, Discord, BetterTTV, or 7TV.*

## Quick Downloads & Setup (Windows, macOS, Linux & Mobile)

- **1. Web & Mobile PWA — Zero Install (iOS, Android, Chrome, Edge, Brave):**
  - Open [**https://streamsync-web.streamsync-app.workers.dev**](https://streamsync-web.streamsync-app.workers.dev) in any browser and join any room immediately.
- **2. Chrome Web Store & Firefox Add-ons:**
  - **Firefox (Desktop & Android):** download `streamsync-firefox-extension-v2.2.2.zip` / `.xpi` from the [**Releases page**](https://github.com) (or load `extension/manifest.json` via `about:debugging`). Works directly on `https://music.youtube.com` and `https://www.youtube.com` across Windows, macOS, Linux, and Firefox for Android with full Host/Listener sync, Saved Rooms (Friends list with live status badges), Collaborative Queue, Live Reactions, and a dockable Firefox Sidebar.
  - **Chromium (Chrome, Edge, Brave, Opera — MV3):** download `streamsync-chromium-extension-v2.2.2.zip` from the [**Releases page**](https://github.com), extract it, then in `chrome://extensions` enable **Developer mode** and click **Load unpacked** on the extracted folder (see [Browser Extensions](#browser-extensions-chromium--firefox-mv3) below for building from source). Same Host/Listener sync, playlist importer, active-playlist badge, and session history as the Firefox build.
- **3. Pear Desktop Plugin (Windows, macOS & Linux):**
  - Download `stream-sync-pear-plugin-v2.2.2.zip` from the [**Releases page**](https://github.com), extract the `stream-sync/` folder into Pear Desktop's `src/plugins/` directory, and build Pear Desktop (`pnpm dist`).
- **4. Headless CLI Bridge:**
  - Run sync without any GUI against Pear Desktop's local API — see [Bridge CLI](#bridge-cli-headless--advanced) below.

## v2.3.x – v2.4.0 Highlights

- **v2.4.0 — Directory check-in rate limiting:** the relay now rate-limits directory check-ins (per IP and per room), hardening public-room discovery against abuse.
- **v2.4.0 — Host-controlled ephemeral room messages:** open / slow / off modes plus blocked words, with zero persistence — room messages are never stored.
- **v2.4.0 — Shared BTTV/7TV emotes:** rendered inline in chat and as floating reactions over the Now-Playing stage and the OBS overlay, behind a hardened CSP for emote CDNs.
- **v2.4.0 — Offline-room stream box lock:** offline rooms now show "Host this room to load a synced multi-stream" instead of stale embeds.
- **v2.4.0 — Faster first paint:** service-worker pre-cache of icons and hero art.
- **v2.3.x — Theme Studio customization:** Brightness / Blur / Glass Opacity sliders, 4 one-tap presets, Room Backdrop presets, and Follow Host Room Theme.
- **v2.3.x — Multi-Stream Links:** YouTube / Twitch / Kick switcher pills alongside the synced music.
- **v2.3.x — VOD Replay, Saved Rooms, paid tip-gated queue & directory federation.**

## Web & Mobile PWA Companion (iOS, Android, & Web)

No installation required—friends without Pear Desktop or listeners on iPhone, iPad, or Android can join any public or private room directly in their browser or install StreamSync as an app:

- **Open the Web App:** [https://streamsync-web.streamsync-app.workers.dev](https://streamsync-web.streamsync-app.workers.dev)
- **Install on iOS (Safari):** Open the link above, tap **Share**, and choose **Add to Home Screen**. *(Note: iOS Safari allows only one active audio source at a time, so stream embeds auto-mute on iOS — use **Join Discord ↗** to open the native Discord app for voice + music together.)*
- **Install on Android (Chrome / Firefox):** Open the link above, tap **⋮**, and choose **Install app** (or **More → Add app to Home screen** on Firefox — Firefox on Android supports concurrent dual audio out of the box inside one tab, while Samsung Sound Assistant / Multi sound or split-screen also lets other Android browsers mix stream or Discord audio).
- **Desktop Browsers (Firefox / Chrome / Edge / Brave):** All desktop browsers support full concurrent dual audio (stream embed + synced music + Discord) natively. **Firefox** is best for background sync while gaming because it does not aggressively throttle background timers (right-click the tab → **Pin Tab**, or optionally use the [PWAsForFirefox](https://github.com/filips123/PWAsForFirefox) extension for a standalone window). In **Chrome, Edge, or Brave**, click the **Install** icon in the address bar for a standalone window and keep it unminimized or enable **Keep Screen Awake** to avoid background-tab throttling.
- **Features:** Shared Public Directory with genre filtering and **Join Random**, direct Room ID & invite-link auto-join, RTT clock sync + three-tier drift correction, lock-screen Media Session metadata, **Keep Screen Awake** toggle, live **Emoji Reactions**, **Up-Next Queue** voting, **Track Suggestions**, **Notify when live** alerts, **Copy for Discord** invites, **Session Track History** with copyable tracklist, **Open in Pear Desktop ↗** deep link, audio-health resume pill, **VOD Soundtrack Replay** (`vod.html`), and the v2.0 extras below.

## Self-Hosting Your Own Cloudflare Relay (Beginner-Friendly Guide)

By default, StreamSync uses a shared community relay (`https://streamsync-relay.streamsync-app.workers.dev`). If you host large watch-parties or streams, setting up your own private Cloudflare relay takes about 5–10 minutes and avoids shared daily limits.

### Relay & Scaling Tiers

| Tier | Cost | Capacity / Best for | Notes |
| --- | --- | --- | --- |
| **Shared community relay** (default) | $0 | Friend groups & small streams | Shared Cloudflare Workers Free quota — up to 95K requests/day; `state.json` is edge-cached (`max-age=2, stale-while-revalidate=3`); Supporter Pass bypasses the cap. Fine for everyday listening, but a very busy public event can exhaust it |
| **Free self-hosted sidecar + Cloudflare Tunnel** | $0/mo | 1,500–5,000+ concurrent viewers, 24/7 | Run your own relay sidecar and expose it via a `cloudflared` tunnel |
| **Your own relay on Workers Free** | $0 | Mid-size streams & regular watch-parties | 100,000 requests/day on your own account + SQLite Durable Objects (automatically uses HTTP polling if a room gets busy) |
| **Workers Paid** (`RELAY_TIER=paid`) | $5/month | Large public streams & always-on rooms | 10M requests/month — keeps everyone on real-time WebSockets and raises per-socket rate limits. Set `RELAY_TIER=paid` (see the deploy steps below) to opt in |
| **Big Streamer Tier** | $5/mo (Workers Paid) or $5–$10/mo (VPS) | 10K–50K+ concurrent viewers | Workers Paid removes the free-tier request ceiling; edge-cached `state.json` absorbs poll traffic |

### Option A: 1-Click Browser Deploy (No Coding or Terminal Needed)

Anyone can set up their own private relay in about 5–10 minutes using just a web browser:

1. **Sign up for two free accounts first:**
   - Create a free GitHub account at [github.com](https://github.com) (Cloudflare uses this to save your copy of the relay).
   - Create a free Cloudflare account at [cloudflare.com](https://cloudflare.com) and choose your free `*.workers.dev` name when asked.
2. **Click the deploy button below:**

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/MarijuanJii/streamsync/tree/main/relay)

3. **Click through the prompts:** Authorize GitHub when asked, leave all default settings as-is, and click **Deploy**.
   - *(Only if you pay Cloudflare $5/mo for the Workers Paid plan)*: After deploying, open your `streamsync-relay` project in Cloudflare → **Settings → Variables and Secrets**, click **Edit** next to `RELAY_TIER`, and change `free` to `paid`.
4. **Copy your link into StreamSync:** When Cloudflare finishes, copy your `https://streamsync-relay.<your-name>.workers.dev` link and paste it into **Relay origin** (and **Directory relay**) inside StreamSync.

### Option B: Terminal Deploy (Windows, macOS, & Linux)

#### 1. Install Prerequisites
- **Node.js (Required):** Download and install the LTS version from [nodejs.org](https://nodejs.org).
- **Git (Optional):** Install from [git-scm.com](https://git-scm.com), or simply click **Code -> Download ZIP** on this GitHub page and extract it.

#### 2. Create a Free Cloudflare Account
- Sign up at [https://cloudflare.com](https://cloudflare.com). A free `*.workers.dev` subdomain is included automatically—you do not need to buy a domain.

#### 3. Open Your Terminal in the Relay Folder
- **Windows:** Open the extracted `streamsync` folder, click the address bar at the top, type `powershell`, and press **Enter**.
- **macOS / Linux:** Open Terminal and `cd` into your downloaded `streamsync` folder.

Move into the `relay` folder:
```bash
cd relay
```

#### 4. Log In and Deploy
First, log in to Cloudflare (opens your browser—click **Allow**):
```bash
npx -y wrangler login
```
Then deploy with **one command** matching your Cloudflare plan:
- **Free plan ($0/mo):**
  ```bash
  npx -y wrangler deploy
  ```
- **Paid plan ($5/mo):**
  ```bash
  npx -y wrangler deploy --var RELAY_TIER:paid
  ```

Wrangler automatically provisions the SQLite Durable Objects (`RoomDurableObject` and `DirectoryDurableObject`) and prints your personal URL (e.g., `https://streamsync-relay.<your-name>.workers.dev`).

#### 5. Connect StreamSync
Copy your new `*.workers.dev` URL and paste it into **Relay origin** (and **Directory relay**) inside the StreamSync panel. Any invite link you copy will now automatically use your private relay!

## Streamer Integrations (Discord, Chat Bots & Streamer.bot / SAMMI)

### Private Discord Webhooks

Hosts can paste a Discord webhook URL into **Host Settings → Discord Webhook URL (optional)** (create one in your server via *Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL*). When the live host changes tracks, StreamSync posts a **🎵 Now Playing** embed to your Discord with:

- The track title and artist
- The YouTube album thumbnail
- Your room's accent color as the embed color
- A **Listen in Sync** link straight into the web app (`?room=<id>`)

Privacy & safety guardrails:

- **One post per 10 seconds per room** — rapid-fire track changes can't spam your channel.
- **Mentions are impossible** — embeds are sent with `allowed_mentions: { parse: [] }` and all track text is stripped of `@` symbols, so a song title like `@everyone remix` can never ping anyone.
- **The webhook URL never leaves the relay's private storage** — it is not part of room state packets, `state.json`, or WebSocket broadcasts, and listeners cannot read it.
- **Strict URL validation (SSRF prevention)** — only `https://discord.com/api/webhooks/...` and `https://discordapp.com/api/webhooks/...` URLs are accepted; anything else is rejected. Clearing the field disables webhook posts immediately.

### Chat-Bot Endpoint: `!song` / `!next`

The relay exposes a public, read-only endpoint for chat bots (Nightbot, StreamElements, Fossabot, Carl-bot, or anything else that can fetch a URL):

```
GET https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next
```

- **Default (JSON):** `{ live, room, now_playing, up_next, queue_count, suggestion_count, join_url }` — cached 3 seconds at the edge, CORS enabled.
- **`?format=text`:** a single plain-text line like `Now Playing: Song by Artist | Up Next: Another Song | Join: https://...` (newlines, control characters, and `@` symbols stripped) — perfect for command outputs.

Example bot commands:

| Bot | Command |
| --- | --- |
| **Nightbot** | `$(urlfetch https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next?format=text)` |
| **StreamElements** | Custom API command pointing at the same URL (`!song`, `!next`) |
| **Fossabot / Carl-bot** | `$customapi[...]` / custom command with the text endpoint |

### Host-Authenticated Queue API (Streamer.bot / SAMMI)

Tools that can't hold a WebSocket — Streamer.bot actions, SAMMI decks, custom scripts — can add queue items over plain HTTP using the room's relay key (`sha256(<master secret>:relay)`, the same key the plugin authenticates with):

```
POST https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/queue
Authorization: Bearer <relay-key>
Content-Type: application/json

{ "video_id": "dQw4w9WgXcQ", "title": "Track name", "artist": "Artist", "duration_s": 212 }
```

The relay validates the video id, enforces the 25-item queue cap and the host's max track length setting (same rules as in-app queue adds), then rebroadcasts the updated queue to every listener. Invalid or missing keys are rejected with `401`/`403`.

## Browser Extensions (Chromium & Firefox MV3)

Both extensions share one MV3 source tree in `extension/` and are built with zero-dependency Node scripts:

- **Firefox (`dist-firefox/`):** run `node scripts/build-firefox.mjs`. It copies `extension/` as-is (keeping `browser_specific_settings` and the Firefox Sidebar), validates the manifest, emits an unpacked build at `dist-firefox/`, and packages both a `.zip` and an installable `.xpi` into `dist-releases/`.
  - **Load unpacked:** open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…**, and pick `extension/manifest.json` (or the manifest inside `dist-firefox/`). For a permanent local install, set `xpinstall.signatures.required` to `false` in `about:config` and sideload the `.xpi`.
- **Chromium (`dist-chromium/`):** run `node scripts/build-chromium.mjs`. It transforms the Firefox manifest into a Chromium MV3 manifest (service-worker background, side panel instead of sidebar), emits an unpacked build at `dist-chromium/`, and packages a `.zip` into `dist-releases/`.
  - **Load unpacked:** open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the `dist-chromium/` folder.

Both builds are gitignored output directories; the packaged releases in `dist-releases/` (e.g. `streamsync-firefox-extension-v2.2.2.zip` / `.xpi`, `streamsync-chromium-extension-v2.2.2.zip`) are what you hand to users.

## v2.2.2 Highlights

- **Full Pear Desktop Parity (`plugin/stream-sync/`):** Brings the YouTube & YouTube Music Playlist URL Importer (`…?list=PL…` / `OLAK…`), persistent host queue snapshots across **Host → Off → Host** toggles, **Clear Queue**, shared active-playlist badge, collapsible **Played this session** tracklist, and HTTP-paced queue dispatch with stale-mirror retry into Pear Desktop.
- **Startup Panel & Welcome Overlay Controls:** Added **Open Panel on Startup** (panel & menu) and **Don't show welcome overlay on startup** (persisted across launches).
- **Extension PWA Handoff:** Added an always-visible **Open Web PWA ↗** button in both Host and Listener modes for instant handoff into the Web/Mobile PWA.

## v2.2.1 Highlights

- **YouTube & YouTube Music Playlist URL Importer:** paste a playlist link (`…?list=PL…` / `OLAK…`) and StreamSync resolves every track with live loading progress, a **Clear Queue** button, and automatic queue persistence — your imported queue survives toggling the host **Off → On** without losing its place.
- **Shared Active Playlist Badge:** a badge on the room UI shows the host's currently active playlist across Chromium, Firefox, and the Web PWA, so listeners can open it on YouTube / YouTube Music or save it to their own library with one click.
- **Session History ("Copy Tracklist"):** both browser extensions and the Web PWA keep a running history of everything played in the room, with a **Copy Tracklist** button that copies the full session as text for Discord posts, VOD notes, or setlists.
- **Seamless Web PWA → Extension Auto-Handoff:** when a track is age-restricted or embed-blocked, opening it from the Web PWA automatically hands off to the installed extension — configuring Listener mode on the same room and auto-returning to the Web PWA when the track finishes. The handoff also auto-disables YouTube Autoplay (so the host stays in control), supports listener nicknames, mirrors live host toggles instantly, and adds a startup guide overlay you can toggle from the panel.

## v2.2 Highlights

- **Private Discord Webhooks:** Hosts can add an optional Discord webhook URL in Host Settings (`type="password"`, SSRF-validated, stored privately on the relay) to post `🎵 Now Playing` embeds with album art and a `Listen in Sync` link on track changes (10s per-room cooldown, `@` mentions stripped).
- **Chat-Bot Endpoint (`!song` / `!next`):** Public `GET /room/<room-id>/next` endpoint returning JSON or `?format=text` plain text for Nightbot, StreamElements, Fossabot, and Carl-bot.
- **Host-Authenticated Queue API:** Bearer-authenticated `POST /room/<room-id>/queue` endpoint allowing Streamer.bot, SAMMI, and Twitch Channel Point rewards to queue tracks over plain HTTP.

## v2.0 Highlights

- **Synced Lyrics (LRCLIB):** when the host changes tracks, listeners fetch timestamped lyrics from [lrclib.net](https://lrclib.net) and a collapsible **Lyrics** card highlights the active line in time with playback. The card hides itself when a track has no lyrics; results are cached per track. OBS overlays can show the same thing by adding `&lyrics=1` to the overlay URL.
- **Focus Mode:** the **Focus** button (in the room actions row) hides the queue, suggestions, stream embed, session history, and volume controls — leaving just Now Playing, status pills, Mute/Snap, and floating reactions. Your choice is remembered on the device.
- **Keyboard Shortcuts** (listener side, ignored while typing in a field):
  - `M` — mute/unmute playback
  - `S` — snap back to the host's position
  - `1`–`9` — send the nine emoji reactions (`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`, in order)
- **Room Accent Color:** hosts can set an optional hex accent color (e.g. `#ff6b6b`) in queue settings; it tints the room UI for every listener and the OBS overlay. Clearing the field restores the default theme.
- **Sender Mute:** click a queue item's "added by" badge to locally mute that sender — their floating reactions stop appearing for you (stored per-device, never broadcast).
- **Bulk Queue Import (host):** in Host Queue Settings, open **Bulk import** and paste up to 25 YouTube / YouTube Music URLs or `Artist - Title` lines; each line is resolved and added to the queue. Spotify playlists can be converted to YouTube links first with free tools like [TuneMyMusic](https://www.tunemymusic.com) or [Soundiiz](https://soundiiz.com).
- **Playlist Import (host):** open **Import a YouTube playlist** in the Queue tab and paste a public or unlisted playlist link (`…?list=PL…` / `OLAK…`) — up to 100 tracks are parsed straight from the playlist page, optionally replacing the current queue, and the first track starts playing immediately when nothing is playing. Personalized mixes / radio lists (`RD…`) are rejected.

## Repository layout

| Path | What it is |
| --- | --- |
| `plugin/stream-sync/` | Pear Desktop plugin (panel UI, menu actions, config, connection lifecycle) |
| `extension/` | Shared MV3 browser-extension source (Firefox-flavored; transformed for Chromium at build time) |
| `scripts/build-chromium.mjs` / `scripts/build-firefox.mjs` | Zero-dependency build scripts emitting `dist-chromium/`, `dist-firefox/`, and packaged releases in `dist-releases/` |
| `relay/` | Cloudflare Worker relay + Durable Object rooms and directory (`wrangler.jsonc`) |
| `wrangler.web.jsonc` | Cloudflare Workers config for the web PWA deploy (deployed via `wrangler deploy -c wrangler.web.jsonc`) |
| `bridge/src/index.ts` | Headless CLI bridge that talks to Pear Desktop's local API server |
| `shared/protocol.ts` | Wire protocol shared by plugin, relay, and bridge (SPEC.md §4A) |
| `web/` | Installable iOS, Android, and desktop web listener PWA (`https://streamsync-web.streamsync-app.workers.dev`) |
| `docs/index.html` | GitHub Pages invite landing page (`?room=<id>&relay=<origin>`) |

## Pear Desktop Plugin

1. Copy or symlink `plugin/stream-sync` into your Pear Desktop plugins directory.
2. Enable **StreamSync** from the plugin menu.
3. In the panel:
   - Choose **Host** or **Listener** mode and a room ID (`a–z`, `0–9`, `-`, `_`; 3–32 chars).
   - The relay defaults to the community instance at
     `https://streamsync-relay.streamsync-app.workers.dev`. Point it at your own
     relay (or `http://127.0.0.1:8787` for local dev) in Settings if needed.
   - Hosts can toggle **Stream Mode** (applies a −2.5 s offset so listeners trail
     2.5 s behind the host's live position to match Discord/Twitch stream delay) and **List in public directory**
     with a genre tag. Hosts can also paste an optional **Discord invite link**
     (`https://discord.gg/...`), which web listeners see as a **Join Discord ↗** button.
4. Invite others with **Copy Invite Link** — it produces
   `https://marijuanjii.github.io/streamsync/?room=<id>&relay=<origin>`, which opens the join page
   (`docs/index.html`) that hands off to Pear Desktop via a `pear://` deep link,
   with copy-to-clipboard fallbacks for manual setup.
5. **Join Random Room** (panel button or menu action) picks a random live room from
   the public directory, respecting the active genre filter, and joins it as a listener.
6. **Live Now Playing & Controls** — shows the active track cover, progress bar, listener count badge (`🎧 N listening`), **Play/Pause**, **Mute**, **Invite**, and an auto-hiding **Snap back to Host** recovery button whenever paused or out of sync.
7. **Listener Track Suggestions & Collaborative Queue** — hosts can toggle **Allow Listener Suggestions** for 1-by-1 track pitches or **Allow Up-Next Queue (Listener Voting)** + **Auto-play Top Queued Track** for a live voted queue.
8. **Live Reactions & VOD Setlist Recorder** — send floating emoji reactions (`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`), record timestamped VOD setlists (`setlist.json` + YouTube chapters), and get automatic guidance if the shared community relay hits its daily free limit.
9. **1-Click Deep Links** — opening a `pear://join?...` or `youtubemusic://join?...` URI launches Pear Desktop directly into Listener mode on that room.

## Bridge CLI (Headless / Advanced)

The bridge talks to Pear Desktop's built-in API server on `127.0.0.1:26538`:

```sh
npx tsx bridge/src/index.ts --mode host --room <id> [--relay <origin>] [--key <master_secret>] [--offset 0]
npx tsx bridge/src/index.ts --mode listener --room <id> [--relay <origin>] [--key <master_secret>] [--offset -2.5]
```

`--relay` defaults to the community relay above; `http://127.0.0.1[:port]` and
`http://localhost[:port]` are accepted for local dev only. A Pear API token can be
passed with `--pear-token` or the `PEAR_API_TOKEN` / `PEAR_TOKEN` environment variables.

## Architecture summary

- **Relay** — a Cloudflare Worker that validates room claims and state packets,
  serves them over WebSocket (`/ws`) with HTTP polling fallback, and maintains a
  public directory Durable Object (list/unlist rooms by tag).
- **Rooms** — each room is a Durable Object holding the latest host claim and
  state packet; hosts publish event-driven (immediate on track change / play /
  pause, debounced seek, 45 s keepalive), listeners receive updates over WS.
- **Auth** — per-room keys are derived as `sha256(master_secret + ":relay")`, so a
  room's master secret never travels to the relay in plain form and different rooms
  get independent keys.
- **Listener sync** — RTT-based clock-offset estimation plus three-tier drift
  correction with hysteresis: under 1.5 s is ignored, 1.5–4.0 s applies a gentle
  rate adjustment (0.95×/1.05×) until within 0.3 s, and larger jumps hard-seek.
- **Stream Mode** — hosts apply a −2.5 s offset so listeners trail 2.5 s behind the host,
  aligning audio with Discord/Twitch stream delay.

- **iOS Dual-Audio Protection** — stream embeds auto-mute on iPhone/iPad so iOS Safari keeps synced soundtrack audio playing uninterrupted (use **Join Discord ↗** for simultaneous voice + music on mobile).

## Security & Privacy

- **Zero-Exposure Room Keys** — room secrets never travel over the network; the client derives a per-room SHA-256 token (`sha256(master_secret + ":relay")`) before authenticating with the relay.
- **Encrypted Remote Connections** — remote relays strictly require `https://` / `wss://` (plain `http://` is restricted to `localhost` / `127.0.0.1` for local development).
- **Strict Embed & Payload Validation** — live stream embeds are restricted to official HTTPS domains (`twitch.tv`, `youtube.com`, `youtu.be`, `kick.com`), and all WebSocket/VOD JSON inputs are schema-validated.
- **Abuse & Quota Protection** — per-connection rate limiting and host-authenticated moderation protect public rooms and keep free-tier relays within daily request limits.
- **Private Webhooks, Never Broadcast (v2.2)** — Discord webhook URLs live only in the room Durable Object's private storage: they are never included in state packets, `state.json`, or WebSocket broadcasts. Incoming URLs must match a strict `https://discord.com/api/webhooks/...` allowlist (SSRF prevention), outgoing embeds disable mention parsing (`allowed_mentions: { parse: [] }`) with `@`-stripped track text, and the public `/room/:id/next` endpoint exposes only now-playing metadata — never credentials.
- **v2.3–v2.4 Hardening** — an adversarial break-it test suite guards every release; oversized-JSON request bodies are capped at the edge; directory check-ins are rate-limited per IP and per room; ephemeral room chat strips @mentions/control characters and is never stored; and a hardened CSP governs the BTTV/7TV emote CDNs.

## Invite page / custom domain

`docs/index.html` is a self-contained static page intended for GitHub Pages (or any
static host). It reads `?room=` and `?relay=`, validates both against the same rules
the plugin uses, offers a 1-tap **Listen in Web / PWA** button alongside a `pear://join?...` deep link into Pear Desktop, and falls
back to Copy Room ID / Copy Relay Origin buttons with manual setup instructions.

Invite links point to the live GitHub Pages site at [`https://marijuanjii.github.io/streamsync`](https://marijuanjii.github.io/streamsync), which is served directly from this `docs/` directory.
