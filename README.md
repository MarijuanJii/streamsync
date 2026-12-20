# StreamSync

Synchronized playback for Pear Desktop: one person hosts, everyone else follows.
StreamSync keeps listeners' play/pause/seek state aligned with the host through a
small Cloudflare Workers relay, with drift correction so long sessions stay in sync.

- **Host** — publishes playback state (track changes, play/pause, seeks) to a relay room.
- **Listener** — subscribes to the room and mirrors the host's state, correcting clock drift.
- **Public directory** — rooms can be listed with a genre tag so others can discover and join them.
- **Collaborative Up-Next Queue** — host-toggleable democratic queue (up to 25 tracks) with live listener upvoting, optional host auto-advance, max song length caps (`5`–`12` min), and 1-click host removal.
- **Live Emoji Reactions** — real-time floating reactions (`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`) broadcast across desktop and mobile listeners.
- **OBS Browser Source Overlay** — zero-audio transparent broadcast widget (`overlay.html`) showing live cover art, progress, Up-Next track, and floating viewer reactions inside OBS. Add `&lyrics=1` to the overlay URL for synced lyrics on-stream.
- **Synced Lyrics (LRCLIB — Web PWA & OBS Overlay only)** — collapsible Lyrics card that fetches timestamped lyrics from [LRCLIB](https://lrclib.net) when the host changes tracks, highlights the active line in time with playback, and hides itself automatically when no lyrics are found. Cached per track for instant re-entry (kept on the Web PWA and OBS Overlay so it complements Pear Desktop’s built-in `synced-lyrics` plugin without duplicating it).
- **Focus Mode & Keyboard Shortcuts** — a Focus toggle strips the room down to Now Playing + reactions; keyboard shortcuts: `M` mute/unmute, `S` snap to host, `1`–`9` fire the nine emoji reactions. Works with the PWA installed on your phone's home screen.
- **Room Accent Color** — hosts can set an optional accent color (hex) that tints the room UI for every listener and the OBS overlay, so rooms get their own visual identity.
- **Sender Mute** — tap a queue item's "added by" badge to locally mute that sender: their floating reactions stop appearing for you, without blocking them from the room.
- **Bulk Queue Import (host)** — paste up to 25 YouTube / YouTube Music URLs or `Artist - Title` lines into the host's queue settings and StreamSync resolves and queues them in one shot. For Spotify playlists, convert first with a free tool like [TuneMyMusic](https://www.tunemymusic.com) or [Soundiiz](https://soundiiz.com), then paste the exported YouTube links.
- **1-Click Discord Invites & Live Alerts** — copy formatted Discord markdown room invites and get browser **Notify when live** alerts when a room goes live.
- **Live Stream & Chat Embeds** — watch Twitch, YouTube Live, or Kick streams (with toggleable chat) right alongside synced music, plus 1-tap **Random room** channel surfing. While a stream is embedded, web listeners also get one-tap **Watch on Twitch / YouTube / Kick** jump buttons and an inline cookie note for the embedded chat.
- **Room Discord Invite Links** — hosts can publish an optional `discord.gg` invite link that shows up as a **Join Discord ↗** button in the web app's room actions.
- **Discord Webhooks, Chat-Bot Endpoint & Queue API (v2.2)** — an optional private Discord webhook posts a 🎵 Now Playing embed on every track change; a public `GET /room/:id/next` endpoint feeds Nightbot / StreamElements / Fossabot / Carl-bot `!song` and `!next` commands; and a host-key-authenticated `POST /room/:id/queue` lets Streamer.bot / SAMMI add tracks without holding a WebSocket.
- **Opt-In Host Volume & Keybind Ducking** — hosts can sync volume or hit a configurable hotkey (`Ctrl+Shift+D`) to smoothly duck music while talking.
- **VOD Soundtrack Replay** — record timestamped setlists during a stream and replay muted Twitch/YouTube VODs with the soundtrack synced in real time at [https://streamsync-web.streamsync-app.workers.dev/vod.html](https://streamsync-web.streamsync-app.workers.dev/vod.html).
- **3-State `? Hints` & Click-to-Seek Bar** — cycle `? Hints` between **On** (inline descriptions + button tooltips), **Hover** (compact hover tooltips), and **Off**, and click or hover anywhere along the Now Playing progress bar with a live cursor timestamp preview.
- **3-State `? Hints` & Click-to-Seek Bar** — cycle `? Hints` between **On** (inline descriptions + button tooltips), **Hover** (compact hover tooltips), and **Off**, and click or hover anywhere along the Now Playing progress bar with a live cursor timestamp preview.
- **3-State `? Hints` & Click-to-Seek Bar** — cycle `? Hints` between **On** (inline descriptions + button tooltips), **Hover** (compact hover tooltips), and **Off**, and click or hover anywhere along the Now Playing progress bar with a live cursor timestamp preview.
- **Mini/Compact Gaming View** — one tap in the plugin panel header hides secondary sections (config, directory, VOD recorder, status) and keeps only Now Playing, reactions, queue, and incoming suggestions on screen while you're live.
- **Session Track History** — the web app records every track played during your visit (deduped, up to 100) in a compact card with clickable YouTube Music links and a one-tap **Copy Tracklist** button.
- **Open in Pear Desktop ↗** — room pages include a deep-link button (`pear://join?room=…`) that hands the room straight off to the desktop app, plus an audio-health pill that offers **🔇 Tap to Resume Audio** if iOS/browser autoplay policy pauses playback mid-stream.
- **30s Disconnect Grace Period** — if the host's connection drops, the relay keeps the room live for 30 seconds so brief network hiccups (or a quick reload) don't bounce everyone back to idle; reconnecting within the window cancels the transition.
- **Web & Mobile PWA** — iOS, Android, and desktop browser listeners can join any room with zero setup at [https://streamsync-web.streamsync-app.workers.dev](https://streamsync-web.streamsync-app.workers.dev).

## Web & Mobile PWA Companion (iOS, Android, & Web)

No installation required—friends without Pear Desktop or listeners on iPhone, iPad, or Android can join any public or private room directly in their browser or install StreamSync as an app:

- **Open the Web App:** [https://streamsync-web.streamsync-app.workers.dev](https://streamsync-web.streamsync-app.workers.dev)
- **Install on iOS (Safari):** Open the link above, tap **Share**, and choose **Add to Home Screen**. *(Note: iOS Safari allows only one active audio source at a time, so stream embeds auto-mute on iOS — use **Join Discord ↗** to open the native Discord app for voice + music together.)*
- **Install on Android (Chrome / Firefox):** Open the link above, tap **⋮**, and choose **Install app** (or **More → Add app to Home screen** on Firefox — Firefox on Android supports concurrent dual audio out of the box inside one tab, while Samsung Sound Assistant / Multi sound or split-screen also lets other Android browsers mix stream or Discord audio).
- **Desktop Browsers (Firefox / Chrome / Edge / Brave):** All desktop browsers support full concurrent dual audio (stream embed + synced music + Discord) natively. **Firefox** is best for background sync while gaming because it does not aggressively throttle background timers (right-click the tab → **Pin Tab**, or optionally use the [PWAsForFirefox](https://github.com/filips123/PWAsForFirefox) extension for a standalone window). In **Chrome, Edge, or Brave**, click the **Install** icon in the address bar for a standalone window and keep it unminimized or enable **Keep Screen Awake** to avoid background-tab throttling.
- **Features:** Shared Public Directory with genre filtering and **Join Random**, direct Room ID & invite-link auto-join, RTT clock sync + three-tier drift correction, lock-screen Media Session metadata, **Keep Screen Awake** toggle, live **Emoji Reactions**, **Up-Next Queue** voting, **Track Suggestions**, **Notify when live** alerts, **Copy for Discord** invites, **Session Track History** with copyable tracklist, **Open in Pear Desktop ↗** deep link, audio-health resume pill, **VOD Soundtrack Replay** (`vod.html`), and the v2.0 extras below.

## Self-Hosting Your Own Cloudflare Relay (Beginner-Friendly Guide)

By default, StreamSync uses a shared community relay (`https://streamsync-relay.streamsync-app.workers.dev`). If you host large watch-parties or streams, setting up your own private Cloudflare relay takes about 5–10 minutes and avoids shared daily limits.

### Choosing Your Relay Tier (Scaling Guide)

| Setup | Cost | Best for | Request budget |
| --- | --- | --- | --- |
| **Shared community relay** (the default) | $0 | Friend groups & small streams | Shared free-tier pool — fine for everyday listening, but a very busy public event can exhaust it |
| **Your own relay on Workers Free** | $0 | Mid-size streams & regular watch-parties | 100,000 requests/day on your own account (automatically uses HTTP polling if a room gets busy) |
| **Workers Paid** (`RELAY_TIER=paid`) | $5/month | Large public streams & always-on rooms | 10M requests/month — keeps everyone on real-time WebSockets |

- **Workers Free ($0/month):** Includes 100,000 requests/day and SQLite Durable Objects. Great for friend groups and small rooms (automatically uses HTTP polling if a room gets busy).
- **Workers Paid ($5/month):** Includes 10M requests/month. Best for large streams and public rooms (keeps everyone on real-time WebSockets and raises per-socket rate limits). Set `RELAY_TIER=paid` (see the deploy steps below) to opt in.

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

## Repository layout

| Path | What it is |
| --- | --- |
| `plugin/stream-sync/` | Pear Desktop plugin (panel UI, menu actions, config, connection lifecycle) |
| `relay/` | Cloudflare Worker relay + Durable Object rooms and directory (`wrangler.jsonc`) |
| `bridge/src/index.ts` | Headless CLI bridge that talks to Pear Desktop's local API server |
| `shared/protocol.ts` | Wire protocol shared by plugin, relay, and bridge (SPEC.md §4A) |
| `web/` | Installable iOS, Android, and desktop web listener PWA (`https://streamsync-web.streamsync-app.workers.dev`) |
| `docs/index.html` | GitHub Pages invite landing page (`?room=<id>&relay=<origin>`) |

## Plugin (recommended)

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

## Invite page / custom domain

`docs/index.html` is a self-contained static page intended for GitHub Pages (or any
static host). It reads `?room=` and `?relay=`, validates both against the same rules
the plugin uses, offers a 1-tap **Listen in Web / PWA** button alongside a `pear://join?...` deep link into Pear Desktop, and falls
back to Copy Room ID / Copy Relay Origin buttons with manual setup instructions.

Invite links point to the live GitHub Pages site at [`https://marijuanjii.github.io/streamsync`](https://marijuanjii.github.io/streamsync), which is served directly from this `docs/` directory.
