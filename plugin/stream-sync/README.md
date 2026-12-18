# StreamSync Plugin for Pear Desktop

Synchronized playback for Pear Desktop: one person hosts, everyone else follows.

## Self-Hosting Your Own Cloudflare Relay (Beginner-Friendly Guide)

By default, StreamSync uses a shared community relay (`https://streamsync-relay.streamsync-app.workers.dev`). If you host large watch-parties or streams, setting up your own private Cloudflare relay takes about 3 minutes and avoids shared daily limits.

### Free vs. Paid Cloudflare Plans
- **Workers Free ($0/month):** Includes 100,000 requests/day and SQLite Durable Objects. Great for friend groups and small rooms (automatically uses HTTP polling if a room gets busy).
- **Workers Paid ($5/month):** Includes 10M requests/month. Best for large streams and public rooms (keeps everyone on real-time WebSockets).

### Step-by-Step Setup (Windows, macOS, & Linux)

#### 1. Install Prerequisites
- **Node.js (Required):** Download and install the LTS version from [nodejs.org](https://nodejs.org).
- **Git (Optional):** Install from [git-scm.com](https://git-scm.com), or simply click **Code -> Download ZIP** on this GitHub page and extract it.

#### 2. Create a Free Cloudflare Account
- Sign up at [https://cloudflare.com](https://cloudflare.com). A free `*.workers.dev` subdomain is included automatically—you do not need to buy a domain.

#### 3. Open Your Terminal in the Relay Folder
- **Windows:** Open the extracted `streamsync` folder, click the address bar at the top, type `powershell`, and press **Enter**.
- **macOS / Linux:** Open Terminal and `cd` into your downloaded `streamsync` folder.

Run these commands to enter the relay folder and install Wrangler:
```bash
cd relay
npm install
```

*(Optional)* If you bought the $5/mo Workers Paid plan, open `relay/wrangler.jsonc` in any text editor and change `"RELAY_TIER": "free"` to `"RELAY_TIER": "paid"`.

#### 4. Log In and Deploy
Run these two commands:
```bash
npx wrangler login
npx wrangler deploy
```
- The first command opens your browser—click **Allow** to connect Wrangler to Cloudflare.
- The second command deploys your server and prints your personal URL (e.g., `https://streamsync-relay.<your-name>.workers.dev`).

#### 5. Connect StreamSync
Copy your new `*.workers.dev` URL and paste it into **Relay origin** (and **Directory relay**) inside the StreamSync panel. Any invite link you copy will now automatically use your private relay!
