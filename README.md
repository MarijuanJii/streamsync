# StreamSync

Synchronized playback for Pear Desktop: one person hosts, everyone else follows.
StreamSync keeps listeners' play/pause/seek state aligned with the host through a
small Cloudflare Workers relay, with drift correction so long sessions stay in sync.

- **Host** — publishes playback state (track changes, play/pause, seeks) to a relay room.
- **Listener** — subscribes to the room and mirrors the host's state, correcting clock drift.
- **Public directory** — rooms can be listed with a genre tag so others can discover and join them.

## Self-Hosting Your Own Cloudflare Relay (Free or Paid)

By default, StreamSync connects to the shared free community relay (`https://streamsync-relay.streamsync-app.workers.dev`). **If you are hosting large streams, public rooms, or Discord watch-parties, spinning up your own private Cloudflare relay takes ~2 minutes** and keeps your rooms independent from shared daily quotas.

### Which Cloudflare Plan Should You Choose?

| Plan | Cost | Daily / Monthly Limits | Best For |
| :--- | :--- | :--- | :--- |
| **Workers Free** (`RELAY_TIER = "free"`) | **$0 / mo** | 100,000 requests/day; SQLite Durable Objects (100k reads + 50k writes/day) | Personal friend groups & small rooms (automatically shifts busy rooms to HTTP polling to stay inside free limits) |
| **Workers Paid** (`RELAY_TIER = "paid"`) | **$5 / mo** | 10M requests/month included + high Durable Object throughput | Streamers, public directory hubs & large rooms (keeps rooms on low-latency WebSockets without polling fallback) |

### 4-Step Setup Guide

1. **Create a free Cloudflare account** at https://dash.cloudflare.com/sign-up (includes a free `*.workers.dev` subdomain—no custom domain needed).
2. **Clone this repo and install Wrangler dependencies:**
   ```bash
   git clone https://github.com/MarijuanJii/streamsync.git
   cd streamsync/relay
   npm install
   ```
3. *(Optional)* **Switch to Paid Tier:** If you subscribe to Workers Paid ($5/mo), open `relay/wrangler.jsonc` and change `"RELAY_TIER": "free"` to `"RELAY_TIER": "paid"`.
4. **Log in and deploy to Cloudflare's edge:**
```bash
npx wrangler login
npx wrangler deploy
```
Wrangler automatically creates the SQLite Durable Objects (`RoomDurableObject` and `DirectoryDurableObject`) and outputs your personal relay URL (`https://streamsync-relay.<your-subdomain>.workers.dev`).
5. **Connect StreamSync to your relay:** Paste your new `*.workers.dev` URL into **Relay origin** (and **Directory relay**) in StreamSync's panel—every invite link you copy will automatically include your custom relay URL.

## Repository layout

| Path | What it is |
| --- | --- |
| `plugin/stream-sync/` | Pear Desktop plugin (panel UI, menu actions, config, connection lifecycle) |
| `relay/` | Cloudflare Worker relay + Durable Object rooms and directory (`wrangler.jsonc`) |
| `bridge/src/index.ts` | Phase 1 CLI bridge that talks to Pear Desktop's local API server |
| `shared/protocol.ts` | Wire protocol shared by plugin, relay, and bridge (SPEC.md §4A) |
| `docs/index.html` | GitHub Pages invite redirect page (`?room=<id>&relay=<origin>`) |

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
     with a genre tag.
4. Invite others with **Copy Invite Link** — it produces
   `https://marijuanjii.github.io/streamsync/?room=<id>&relay=<origin>`, which opens the join page
   (`docs/index.html`) that hands off to Pear Desktop via a `pear://` deep link,
   with copy-to-clipboard fallbacks for manual setup.
5. **Join Random Room** (panel button or menu action) picks a random live room from
   the public directory, respecting the active genre filter, and joins it as a listener.
6. **Live Now Playing & Controls** — shows the active track cover, progress bar, listener count badge (`🎧 N listening`), **Play/Pause**, **Mute**, **Invite**, and an auto-hiding **Snap back to Host** recovery button whenever paused or out of sync.
7. **Listener Track Suggestions** — hosts can toggle **Allow Listener Suggestions** so connected listeners can suggest YouTube Music tracks (with an optional nickname) for 1-click **Play Now** or dismissal.
8. **1-Click Deep Links** — opening a `pear://join?...` or `youtubemusic://join?...` URI launches Pear Desktop directly into Listener mode on that room.

## Bridge CLI (Phase 1)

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

## Invite page / custom domain

`docs/index.html` is a self-contained static page intended for GitHub Pages (or any
static host). It reads `?room=` and `?relay=`, validates both against the same rules
the plugin uses, attempts a `pear://join?...` deep link into Pear Desktop, and falls
back to Copy Room ID / Copy Relay Origin buttons with manual setup instructions.

Invite links use the canonical domain `streamsync.app`; point that domain (or the
GitHub Pages site) at this `docs/` directory so invite links resolve.
