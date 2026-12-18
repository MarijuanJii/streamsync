# StreamSync Plugin for Pear Desktop

Synchronized playback for Pear Desktop: one person hosts, everyone else follows.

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
