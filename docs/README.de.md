# StreamSync

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Install_Now-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) [![Firefox Add-ons](https://img.shields.io/badge/Firefox_Add--ons-Install_Now-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

> **Offizielle Store-Einträge:** [Chrome Web Store](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) · [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

**Sprache:** [English](../README.md) · **Deutsch** · [Español](README.es.md) · [Français](README.fr.md) · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Português (BR)](README.pt-BR.md) · [Русский](README.ru.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

Synchronisierte Wiedergabe über **Firefox (YouTube & YouTube Music)**, **Pear Desktop**, **Web-/Mobile-PWA (iOS & Android)** und **OBS Studio**: eine Person hostet, alle anderen folgen über einen leichtgewichtigen Cloudflare-Workers-Relay mit automatischer Korrektur der Uhrabweichung. StreamSync bietet ab Werk zwei Anwendungsfälle: reine synchronisierte YouTube-/YouTube-Music-Lauesessions sowie Live-Multi-Stream-Räume, die Twitch-, YouTube-Live- und Kick-Streams neben der Musik einbetten.

[![StreamSync — Phase-Locked Waveform](https://raw.githubusercontent.com/MarijuanJii/streamsync/main/web/hero-waveform.svg)](https://streamsync-web.streamsync-app.workers.dev/)

*StreamSync is an independent open-source project and is not affiliated with, endorsed by, or sponsored by YouTube, Google, YouTube Music, Twitch, Kick, Discord, BetterTTV, or 7TV.*

## Schnelle Downloads & Einrichtung (Windows, macOS, Linux & Mobil)

- **1. Web- & Mobile-PWA — ohne Installation (iOS, Android, Chrome, Edge, Brave):**
  - Öffnen Sie [**https://streamsync-web.streamsync-app.workers.dev**](https://streamsync-web.streamsync-app.workers.dev) in einem beliebigen Browser und treten Sie sofort einem beliebigen Raum bei.
- **2. Chrome Web Store & Firefox Add-ons:**
  - **Firefox (Desktop & Android):** Laden Sie `streamsync-firefox-extension-v2.2.2.zip` / `.xpi` von der [**Releases-Seite**](https://github.com) herunter (oder laden Sie `extension/manifest.json` über `about:debugging`). Funktioniert direkt auf `https://music.youtube.com` und `https://www.youtube.com` unter Windows, macOS, Linux und Firefox für Android mit vollständiger Host/Listener-Synchronisierung, gespeicherten Räumen (Freundesliste mit Live-Status-Badges), collaborativer Warteschlange, Live-Reaktionen und einer andockbaren Firefox-Sidebar.
  - **Chromium (Chrome, Edge, Brave, Opera — MV3):** Laden Sie `streamsync-chromium-extension-v2.2.2.zip` von der [**Releases-Seite**](https://github.com) herunter, entpacken Sie sie und aktivieren Sie dann in `chrome://extensions` den **Developer mode** und klicken Sie auf **Load unpacked** im entpackten Ordner (siehe [Browser Extensions](#browser-extensions-chromium--firefox-mv3) unten zum Bauen aus dem Quellcode). Dieselbe Host/Listener-Synchronisierung, Playlist-Importer, aktives-Playlist-Badge und Versionshistorie wie die Firefox-Version.
- **3. Pear Desktop Plugin (Windows, macOS & Linux):**
  - Laden Sie `stream-sync-pear-plugin-v2.2.2.zip` von der [**Releases-Seite**](https://github.com) herunter, entpacken Sie den Ordner `stream-sync/` in das `src/plugins/`-Verzeichnis von Pear Desktop und bauen Sie Pear Desktop (`pnpm dist`).
- **4. Headless CLI Bridge:**
  - Führen Sie die Synchronisierung ohne GUI gegen die lokale API von Pear Desktop aus — siehe den Abschnitt **Bridge CLI** unten.

## v2.3.x – v2.4.0 Highlights

- **v2.4.0 — Rate-Limiting für Verzeichnis-Check-ins:** Das Relay begrenzt jetzt Verzeichnis-Check-ins (pro IP und pro Raum) und härtet damit die öffentliche Raumsuche gegen Missbrauch ab.
- **v2.4.0 — Host-gesteuerte temporäre Raum-Nachrichten:** Modi offen / langsam / aus plus Blockierte Wörter, ohne jede Persistenz — Raumnachrichten werden niemals gespeichert.
- **v2.4.0 — Gemeinsame BTTV/7TV-Emotes:** werden inline im Chat und als schwebende Reaktionen über der Now-Playing-Bühne und dem OBS Overlay dargestellt, hinter einer gehärteten CSP für Emote-CDNs.
- **v2.4.0 — Stream-Box-Sperre in Offline-Räumen:** Offline-Räume zeigen jetzt "Host this room to load a synced multi-stream" statt veralteter Einbettungen.
- **v2.4.0 — Schnellerer First Paint:** Service-Worker-Precaching von Icons und Hero-Art.
- **v2.3.x — Theme Studio Anpassung:** Helligkeit / Unschärfe / Glas-Deckkraft-Regler, 4 Ein-Tipp-Presets, Room Backdrop Presets und Follow Host Room Theme.
- **v2.3.x — Multi-Stream Links:** YouTube / Twitch / Kick Switcher Pills neben der synchronisierten Musik.
- **v2.3.x — VOD Replay, Saved Rooms, zahlungsabhängige Tip-gated Queue & Verzeichnis-Föderation.**

## Web- & Mobile-PWA-Begleit-App (iOS, Android & Web)

Keine Installation erforderlich—Freunde ohne Pear Desktop oder Zuhörer auf iPhone, iPad oder Android können jedem öffentlichen oder privaten Raum direkt im Browser beitreten oder StreamSync als App installieren:

- **Web-App öffnen:** [https://streamsync-web.streamsync-app.workers.dev](https://streamsync-web.streamsync-app.workers.dev)
- **Auf iOS installieren (Safari):** Öffnen Sie den obigen Link, tippen Sie auf **Share** und wählen Sie **Add to Home Screen**. *(Hinweis: iOS Safari erlaubt nur eine aktive Audioquelle gleichzeitig, daher Stream-Einbettungen stummgeschaltet auf iOS — verwenden Sie **Join Discord ↗**, um die native Discord-App für Sprache + Musik gemeinsam zu öffnen.)*
- **Auf Android installieren (Chrome / Firefox):** Öffnen Sie den obigen Link, tippen Sie auf **⋮** und wählen Sie **Install app** (oder **More → Add app to Home screen** bei Firefox — Firefox für Android unterstützt gleichzeitige Dual-Audio ab Werk innerhalb eines Tabs, während Samsung Sound Assistant / Multi sound oder der Split Screen auch anderen Android-Browsern das Mischen von Stream- oder Discord-Audio ermöglicht).
- **Desktop-Browser (Firefox / Chrome / Edge / Brave):** Alle Desktop-Browser unterstützen vollständiges gleichzeitiges Dual-Audio (Stream-Einbettung + synchronisierte Musik + Discord) nativ. **Firefox** ist am besten für Hintergrund-Synchronisierung beim Gaming geeignet, da er Hintergrund-Timer nicht aggressiv drosselt (Rechtsklick auf den Tab → **Pin Tab**, oder optional die Erweiterung [PWAsForFirefox](https://github.com/filips123/PWAsForFirefox) für ein eigenständiges Fenster verwenden). In **Chrome, Edge oder Brave** klicken Sie auf das **Install**-Symbol in der Adressleiste für ein eigenständiges Fenster und lassen es nicht minimiert, oder aktivieren Sie **Keep Screen Awake**, um eine Drosselung von Hintergrund-Tabs zu vermeiden.
- **Funktionen:** Gemeinsames öffentliches Verzeichnis mit Genre-Filterung und **Join Random**, direkte Raum-ID- & Einladungslink-Autoverbindung, RTT-Uhrsynthronisation + dreistufige Driftkorrektur, Media Session Metadaten auf dem Sperrbildschirm, **Keep Screen Awake**-Schalter, live **Emoji Reaktionen**, Abstimmung über die **Up-Next Queue**, **Track Suggestions**, **Notify when live** Benachrichtigungen, **Copy for Discord** Einladungen, **Session Track History** mit kopierbarer Trackliste, Deep Link **Open in Pear Desktop ↗**, Audio-Health-Fortsetzungspille, **VOD Soundtrack Replay** (`vod.html`) und die v2.0 Extras unten.

## Selbst ein Cloudflare-Relay hosten (Einsteigerfreundliche Anleitung)

Standardmäßig nutzt StreamSync ein gemeinsames Community-Relay (`https://streamsync-relay.streamsync-app.workers.dev`). Wenn Sie große Watch-Partys oder Streams hosten, dauert die Einrichtung Ihres eigenen privaten Cloudflare-Relays etwa 5–10 Minuten und vermeidet gemeinsame tägliche Limits.

### Relay & Scaling Tiers

| Stufe | Kosten | Kapazität / Am besten geeignet für | Hinweise |
| --- | --- | --- | --- |
| **Gemeinsames Community-Relay** (der Standard) | $0 | Freundesgruppen & kleine Streams | Gemeinsames Cloudflare Workers Free Kontingent — bis zu 95.000 Anfragen/Tag; `state.json` wird am Edge zwischengespeichert (`max-age=2, stale-while-revalidate=3`); der Supporter Pass umgeht die Begrenzung. Für tägliches Hören in Ordnung, aber ein sehr belebtes öffentliches Ereignis kann es erschöpfen |
| **Kostenloses selbst gehostetes Sidecar + Cloudflare Tunnel** | $0/Monat | 1.500–5.000+ gleichzeitige Zuschauer, 24/7 | Betreiben Sie Ihr eigenes Relay-Sidecar und stellen Sie es über einen `cloudflared`-Tunnel bereit |
| **Ihr eigenes Relay auf Workers Free** | $0 | Mittelgroße Streams & regelmäßige Watch-Partys | 100.000 Anfragen/Tag auf Ihrem eigenen Konto + SQLite Durable Objects (nutzt automatisch HTTP-Polling, wenn ein Raum belebt wird) |
| **Workers Paid** (`RELAY_TIER=paid`) | $5/Monat | Große öffentliche Streams & dauerhaft aktive Räume | 10 Mio. Anfragen/Monat — hält alle auf Echtzeit-WebSockets und erhöht die Ratenlimits pro Socket. Setzen Sie `RELAY_TIER=paid` (siehe die Deploy-Schritte unten), um dies zu aktivieren |
| **Big-Streamer-Stufe** | $5/Monat (Workers Paid) oder $5–$10/Monat (VPS) | 10.000–50.000+ gleichzeitige Zuschauer | Workers Paid entfernt das Anfrage-Limit der kostenlosen Stufe; edge-zwischengespeicherte `state.json` puffert die Abfrage-Traffic |

### Option A: 1-Klick Browser-Deploy (Kein Programmieren oder Terminal nötig)

Jeder kann in etwa 5–10 Minuten sein eigenes privates Relay einrichten — nur mit einem Webbrowser:

1. **Zuerst zwei kostenlose Konten registrieren:**
   - Erstellen Sie ein kostenloses GitHub-Konto unter [github.com](https://github.com) (Cloudflare nutzt dies, um Ihre Kopie des Relays zu speichern).
   - Erstellen Sie ein kostenloses Cloudflare-Konto unter [cloudflare.com](https://cloudflare.com) und wählen Sie bei Aufforderung Ihren kostenlosen `*.workers.dev`-Namen.
2. **Auf die Deploy-Schaltfläche unten klicken:**

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/MarijuanJii/streamsync/tree/main/relay)

3. **Die Eingaben durchklicken:** Autorisieren Sie GitHub bei Aufforderung, lassen Sie alle Standardeinstellungen unverändert und klicken Sie auf **Deploy**.
   - *(Nur wenn Sie Cloudflare $5/Monat für den Workers Paid Plan zahlen):* Öffnen Sie nach dem Deployen Ihr `streamsync-relay`-Projekt in Cloudflare → **Settings → Variables and Secrets**, klicken Sie neben `RELAY_TIER` auf **Edit** und ändern Sie `free` in `paid`.
4. **Ihren Link in StreamSync einfügen:** Wenn Cloudflare fertig ist, kopieren Sie Ihren Link `https://streamsync-relay.<your-name>.workers.dev` und fügen Sie ihn in **Relay origin** (und **Directory relay**) in StreamSync ein.

### Option B: Terminal-Deploy (Windows, macOS & Linux)

#### 1. Voraussetzungen installieren
- **Node.js (Erforderlich):** Laden Sie die LTS-Version von [nodejs.org](https://nodejs.org) herunter und installieren Sie sie.
- **Git (Optional):** Installieren Sie es von [git-scm.com](https://git-scm.com), oder klicken Sie einfach auf dieser GitHub-Seite auf **Code -> Download ZIP** und entpacken Sie es.

#### 2. Ein kostenloses Cloudflare-Konto erstellen
- Registrieren Sie sich unter [https://cloudflare.com](https://cloudflare.com). Eine kostenlose `*.workers.dev`-Subdomain ist automatisch enthalten—Sie müssen keine Domain kaufen.

#### 3. Terminal im Relay-Ordner öffnen
- **Windows:** Öffnen Sie den entpackten `streamsync`-Ordner, klicken Sie auf die Adressleiste oben, tippen Sie `powershell` und drücken Sie **Enter**.
- **macOS / Linux:** Öffnen Sie das Terminal und `cd` Sie in Ihren heruntergeladenen `streamsync`-Ordner.

Wechseln Sie in den `relay`-Ordner:
```bash
cd relay
```

#### 4. Anmelden und Deployen
Melden Sie sich zuerst bei Cloudflare an (öffnet Ihren Browser—klicken Sie auf **Allow**):
```bash
npx -y wrangler login
```
Deployen Sie dann mit **einem Befehl**, der zu Ihrem Cloudflare-Plan passt:
- **Free-Plan ($0/Monat):**
  ```bash
  npx -y wrangler deploy
  ```
- **Paid-Plan ($5/Monat):**
  ```bash
  npx -y wrangler deploy --var RELAY_TIER:paid
  ```

Wrangler stellt automatisch die SQLite Durable Objects (`RoomDurableObject` und `DirectoryDurableObject`) bereit und gibt Ihre persönliche URL aus (z. B. `https://streamsync-relay.<your-name>.workers.dev`).

#### 5. StreamSync verbinden
Kopieren Sie Ihre neue `*.workers.dev`-URL und fügen Sie sie in **Relay origin** (und **Directory relay**) im StreamSync-Panel ein. Jeder Einladungslink, den Sie kopieren, nutzt nun automatisch Ihr privates Relay!

## Streamer-Integrationen (Discord, Chat-Bots & Streamer.bot / SAMMI)

### Private Discord Webhooks

Hosts können eine Discord Webhook URL in **Host Settings → Discord Webhook URL (optional)** einfügen (erstellen Sie einen auf Ihrem Server über *Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL*). Wenn der Live-Host den Titel wechselt, sendet StreamSync ein **🎵 Now Playing** Embed in Ihr Discord mit:

- Dem Titel- und Künstler-Namen des Tracks
- Dem YouTube-Album-Thumbnails
- Der Akzentfarbe Ihres Raums als Embed-Farbe
- Einem **Listen in Sync** Link direkt in die Web-App (`?room=<id>`)

Datenschutz- & Sicherheits-Leitplanken:

- **Ein Beitrag alle 10 Sekunden pro Raum** — schnelle Titelwechsel können Ihren Kanal nicht zuspammen.
- **Erwähnungen sind unmöglich** — Embeds werden mit `allowed_mentions: { parse: [] }` gesendet und aller Track-Text ist von `@`-Symbolen bereinigt, damit ein Songtitel wie `@everyone remix` niemals jemanden pingt.
- **Die Webhook URL verlässt nie den privaten Speicher des Relays** — sie ist nicht Teil von Raum-State-Paketen, `state.json` oder WebSocket-Broadcasts, und Listener können sie nicht lesen.
- **Strenge URL-Validierung (SSRF-Prävention)** — nur URLs wie `https://discord.com/api/webhooks/...` und `https://discordapp.com/api/webhooks/...` werden akzeptiert; alles andere wird abgelehnt. Das Leeren des Feldes deaktiviert Webhook-Beiträge sofort.

### Chat-Bot Endpunkt: `!song` / `!next`

Das Relay stellt einen öffentlichen, schreibgeschützten Endpunkt für Chat-Bots bereit (Nightbot, StreamElements, Fossabot, Carl-bot oder alles andere, was eine URL abrufen kann):

```
GET https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next
```

- **Standard (JSON):** `{ live, room, now_playing, up_next, queue_count, suggestion_count, join_url }` — 3 Sekunden am Edge zwischengespeichert, CORS aktiviert.
- **`?format=text`:** eine einzelne Klartext-Zeile wie `Now Playing: Song by Artist | Up Next: Another Song | Join: https://...` (Zeilenumbrüche, Steuerzeichen und `@`-Symbole entfernt) — perfekt für Befehlsausgaben.

Beispiel-Bot-Befehle:

| Bot | Befehl |
| --- | --- |
| **Nightbot** | `$(urlfetch https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next?format=text)` |
| **StreamElements** | Benutzerdefinierter API-Befehl, der auf dieselbe URL zeigt (`!song`, `!next`) |
| **Fossabot / Carl-bot** | `$customapi[...]` / benutzerdefinierter Befehl mit dem Text-Endpunkt |

### Host-authentifizierte Queue-API (Streamer.bot / SAMMI)

Tools, die keinen WebSocket halten können — Streamer.bot-Aktionen, SAMMI-Decks, benutzerdefinierte Skripte — können Queue-Einträge über einfaches HTTP hinzufügen, unter Verwendung des Relay-Schlüssels des Raums (`sha256(<master secret>:relay)`, derselbe Schlüssel, mit dem sich das Plugin authentifiziert):

```
POST https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/queue
Authorization: Bearer <relay-key>
Content-Type: application/json

{ "video_id": "dQw4w9WgXcQ", "title": "Track name", "artist": "Artist", "duration_s": 212 }
```

Das Relay validiert die Video-ID, erzwingt das 25-Einträge-Queue-Limit und die maximalen Track-Länge-Einstellung des Hosts (dieselben Regeln wie beim Hinzufügen zur Queue in der App) und überträgt die aktualisierte Queue dann an jeden Listener. Ungültige oder fehlende Schlüssel werden mit `401`/`403` abgelehnt.

## Browser-Erweiterungen (Chromium & Firefox MV3)

Beide Erweiterungen teilen einen gemeinsamen MV3-Quellbaum in `extension/` und werden mit Abhängigkeits-freien Node-Skripten gebaut:

- **Firefox (`dist-firefox/`):** Führen Sie `node scripts/build-firefox.mjs` aus. Es kopiert `extension/` unverändert (behält `browser_specific_settings` und die Firefox Sidebar bei), validiert das Manifest, erzeugt ein entpacktes Build unter `dist-firefox/` und packt sowohl eine `.zip` als auch eine installierbare `.xpi` nach `dist-releases/`.
  - **Als entpacktes Extension laden:** Öffnen Sie `about:debugging#/runtime/this-firefox`, klicken Sie auf **Load Temporary Add-on…** und wählen Sie `extension/manifest.json` (oder das Manifest in `dist-firefox/`). Für eine dauerhafte lokale Installation setzen Sie `xpinstall.signatures.required` in `about:config` auf `false` und sideloaden die `.xpi`.
- **Chromium (`dist-chromium/`):** Führen Sie `node scripts/build-chromium.mjs` aus. Es wandelt das Firefox-Manifest in ein Chromium-MV3-Manifest um (Service-Worker-Hintergrund, Side Panel anstelle der Sidebar), erzeugt ein entpacktes Build unter `dist-chromium/` und packt eine `.zip` nach `dist-releases/`.
  - **Als entpacktes Extension laden:** Öffnen Sie `chrome://extensions`, aktivieren Sie den **Developer mode**, klicken Sie auf **Load unpacked** und wählen Sie den Ordner `dist-chromium/` aus.

Beide Builds sind gitignorete Ausgabeverzeichnisse; die gepackten Releases in `dist-releases/` (z. B. `streamsync-firefox-extension-v2.2.2.zip` / `.xpi`, `streamsync-chromium-extension-v2.2.2.zip`) sind das, was Sie an Benutzer weitergeben.

## v2.2.2 Highlights

- **Vollständige Pear Desktop Parität (`plugin/stream-sync/`):** Bringt den YouTube & YouTube Music Playlist URL Importer (`…?list=PL…` / `OLAK…`), persistente Host-Queue-Snapshots über **Host → Off → Host**-Umschalter, **Clear Queue**, das gemeinsame active-playlist badge, die einklappbare **Played this session** Trackliste und HTTP-getaktete Queue-Disposition mit stale-mirror retry in Pear Desktop.
- **Startup Panel & Welcome Overlay Controls:** Hinzugefügt: **Open Panel on Startup** (Panel & Menü) und **Don't show welcome overlay on startup** (bei Starts beibehalten).
- **Extension PWA Handoff:** Immer sichtbarer **Open Web PWA ↗** Button in beiden Host- und Listener-Modi für sofortigen Übergang in die Web/Mobile PWA hinzugefügt.

## v2.2.1 Highlights

- **YouTube & YouTube Music Playlist URL Importer:** Fügen Sie einen Playlist-Link ein (`…?list=PL…` / `OLAK…`) und StreamSync löst jeden Track mit Live-Ladefortschritt, einem **Clear Queue** Button und automatischer Queue-Persistierung auf — Ihre importierte Queue übersteht das Umschalten des Hosts **Off → On**, ohne ihren Platz zu verlieren.
- **Gemeinsames Active Playlist Badge:** Ein Badge in der Raum-UI zeigt die aktuell aktive Playlist des Hosts über Chromium, Firefox und die Web PWA hinweg an, damit Listener sie auf YouTube / YouTube Music öffnen oder mit einem Klick in ihrer eigenen Bibliothek speichern können.
- **Session History ("Copy Tracklist"):** Beide Browser-Erweiterungen und die Web PWA führen eine fortlaufende Historie von allem, was im Raum abgespielt wurde, mit einem **Copy Tracklist** Button, der die gesamte Session als Text für Discord-Beiträge, VOD-Notizen oder Setlists kopiert.
- **Nahtloser Web PWA → Extension Auto-Handoff:** Wenn ein Track altersbeschränkt oder einbettungsgesperrt ist, wird er beim Öffnen aus der Web PWA automatisch an die installierte Erweiterung übergeben — der Listener-Modus wird für denselben Raum konfiguriert und nach Ende des Tracks automatisch zur Web PWA zurückgekehrt. Der Handoff deaktiviert außerdem automatisch YouTube Autoplay (damit der Host die Kontrolle behält), unterstützt Listener-Nicknamen, spiegelt Live-Host-Umschalter sofort und fügt ein Startup-Anleitungs-Overlay hinzu, das im Panel umgeschaltet werden kann.

## v2.2 Highlights

- **Private Discord Webhooks:** Hosts können in den Host Settings eine optionale Discord Webhook URL hinzufügen (`type="password"`, SSRF-validiert, privat auf dem Relay gespeichert), um bei Titelwechseln `🎵 Now Playing` Embeds mit Album-Cover und einem `Listen in Sync` Link zu posten (10s Cooldown pro Raum, `@`-Erwähnungen entfernt).
- **Chat-Bot Endpunkt (`!song` / `!next`):** Öffentlicher `GET /room/<room-id>/next` Endpunkt, der JSON oder `?format=text` Klartext für Nightbot, StreamElements, Fossabot und Carl-bot zurückgibt.
- **Host-authentifizierte Queue-API:** Bearer-authentifizierter `POST /room/<room-id>/queue` Endpunkt, es Streamer.bot, SAMMI und Twitch Channel Point Rewards ermöglicht, Tracks über einfaches HTTP in die Queue einzureihen.

## v2.0 Highlights

- **Synchronisierte Lyrics (LRCLIB):** Wenn der Host den Track wechselt, rufen Listener zeitgestempelte Lyrics von [lrclib.net](https://lrclib.net) ab und eine einklappbare **Lyrics** Karte hebt die aktive Zeile im Takt der Wiedergabe hervor. Die Karte verbirgt sich, wenn ein Track keine Lyrics hat; Ergebnisse werden pro Track zwischengespeichert. OBS Overlays können dasselbe anzeigen, indem `&lyrics=1` an die Overlay-URL angehängt wird.
- **Focus Mode:** Der **Focus** Button (in der Raum-Aktionszeile) verbirgt Queue, Vorschläge, Stream-Einbettung, Session-Historie und Lautstärkeregler — es bleiben nur Now Playing, Status-Pills, Mute/Snap und schwebende Reaktionen. Ihre Auswahl wird auf dem Gerät gespeichert.
- **Tastenkürzel** (Listener-Seite, ignoriert während der Eingabe in einem Feld):
  - `M` — Wiedergabe stummschalten/einschalten
  - `S` — zur Position des Hosts zurückschnappen
  - `1`–`9` — die neun Emoji-Reaktionen senden (`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`, in dieser Reihenfolge)
- **Raum-Akzentfarbe:** Hosts können in den Queue-Einstellungen eine optionale Hex-Akzentfarbe (z. B. `#ff6b6b`) festlegen; sie färbt die Raum-UI für jeden Listener und das OBS Overlay ein. Das Leeren des Feldes stellt das Standardthema wieder her.
- **Absender-Stummschaltung:** Klicken Sie auf das "added by" Badge eines Queue-Eintrags, um diesen Absender lokal stummzuschalten — ihre schwebenden Reaktionen erscheinen für Sie nicht mehr (pro Gerät gespeichert, nie broadcastet).
- **Massen-Queue-Import (Host):** Öffnen Sie in den Host Queue Settings **Bulk import** und fügen Sie bis zu 25 YouTube / YouTube Music URLs oder `Artist - Title` Zeilen ein; jede Zeile wird aufgelöst und zur Queue hinzugefügt. Spotify-Playlists können zuerst mit kostenlosen Tools wie [TuneMyMusic](https://www.tunemymusic.com) oder [Soundiiz](https://soundiiz.com) in YouTube-Links konvertiert werden.
- **Playlist-Import (Host):** Öffnen Sie im Queue-Tab **Import a YouTube playlist** und fügen Sie einen öffentlichen oder nicht gelisteten Playlist-Link ein (`…?list=PL…` / `OLAK…`) — bis zu 100 Tracks werden direkt von der Playlist-Seite geparst, optional wird die aktuelle Queue ersetzt, und der erste Track beginnt sofort mit der Wiedergabe, wenn nichts abgespielt wird. Personalisierte Mixe / Radiolisten (`RD…`) werden abgelehnt.

## Repository-Layout

| Pfad | Was es ist |
| --- | --- |
| `plugin/stream-sync/` | Pear Desktop Plugin (Panel UI, Menüaktionen, Konfiguration, Verbindungs-Lebenszyklus) |
| `extension/` | Gemeinsame MV3-Browser-Erweiterungs-Quelle (Firefox-Variante; zur Build-Zeit für Chromium umgewandelt) |
| `scripts/build-chromium.mjs` / `scripts/build-firefox.mjs` | Abhängigkeits-freie Build-Skripte, die `dist-chromium/`, `dist-firefox/` und gepackte Releases in `dist-releases/` erzeugen |
| `relay/` | Cloudflare Worker Relay + Durable Object Räume und Verzeichnis (`wrangler.jsonc`) |
| `wrangler.web.jsonc` | Cloudflare Workers Konfiguration für das Web-PWA-Deploy (wird via `wrangler deploy -c wrangler.web.jsonc` deployt) |
| `bridge/src/index.ts` | Headless CLI-Bridge, die mit dem lokalen API-Server von Pear Desktop spricht |
| `shared/protocol.ts` | Drahtprotokoll, das von Plugin, Relay und Bridge geteilt wird (SPEC.md §4A) |
| `web/` | Installierbare iOS-, Android- und Desktop-Web-Listener-PWA (`https://streamsync-web.streamsync-app.workers.dev`) |
| `docs/index.html` | GitHub Pages Einladungs-Landingpage (`?room=<id>&relay=<origin>`) |

## Pear Desktop Plugin

1. Kopieren oder symlinken Sie `plugin/stream-sync` in Ihr Pear Desktop Plugins-Verzeichnis.
2. Aktivieren Sie **StreamSync** über das Plugin-Menü.
3. Im Panel:
   - Wählen Sie den **Host** oder **Listener** Modus und eine Raum-ID (`a–z`, `0–9`, `-`, `_`; 3–32 Zeichen).
   - Das Relay zeigt standardmäßig auf die Community-Instanz unter
     `https://streamsync-relay.streamsync-app.workers.dev`. Zeigen Sie es bei Bedarf in den Einstellungen auf Ihr eigenes
     Relay (oder `http://127.0.0.1:8787` für lokale Entwicklung).
   - Hosts können den **Stream Mode** umschalten (wendet einen −2,5 s Offset an, damit Listener
     2,5 s hinter der Live-Position des Hosts liegen, um die Discord/Twitch Stream-Verzögerung auszugleichen) und **List in public directory**
     mit einem Genre-Tag. Hosts können außerdem einen optionalen **Discord invite link**
     (`https://discord.gg/...`) einfügen, den Web-Listener als **Join Discord ↗** Button sehen.
4. Laden Sie andere mit **Copy Invite Link** ein — es erzeugt
   `https://marijuanjii.github.io/streamsync/?room=<id>&relay=<origin>`, was die Beitrittsseite
   (`docs/index.html`) öffnet, die über einen `pear://` Deep Link an Pear Desktop übergibt,
   mit Copy-to-Clipboard-Fallbacks für die manuelle Einrichtung.
5. **Join Random Room** (Panel-Button oder Menüaktion) wählt einen zufälligen Live-Raum aus
   dem öffentlichen Verzeichnis unter Berücksichtigung des aktiven Genre-Filters und tritt ihm als Listener bei.
6. **Live Now Playing & Controls** — zeigt das Cover des aktiven Tracks, den Fortschrittsbalken, die Listener-Anzahl-Badge (`🎧 N listening`), **Play/Pause**, **Mute**, **Invite** und einen automatisch verschwindenden **Snap back to Host** Wiederherstellungs-Button, sobald pausiert oder unsynchronisiert.
7. **Listener Track Suggestions & Collaborative Queue** — Hosts können **Allow Listener Suggestions** für Einzel-Vorschläge umschalten oder **Allow Up-Next Queue (Listener Voting)** + **Auto-play Top Queued Track** für eine live abgestimmte Queue.
8. **Live Reactions & VOD Setlist Recorder** — senden Sie schwebende Emoji-Reaktionen (`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`), zeichnen Sie zeitgestempelte VOD-Setlists auf (`setlist.json` + YouTube chapters) und erhalten Sie automatische Hinweise, wenn das gemeinsame Community-Relay sein tägliches Free-Limit erreicht.
9. **1-Klick Deep Links** — das Öffnen einer `pear://join?...` oder `youtubemusic://join?...` URI startet Pear Desktop direkt im Listener-Modus in diesem Raum.

## Bridge CLI (Headless / Fortgeschritten)

Die Bridge spricht mit dem integrierten API-Server von Pear Desktop auf `127.0.0.1:26538`:

```sh
npx tsx bridge/src/index.ts --mode host --room <id> [--relay <origin>] [--key <master_secret>] [--offset 0]
npx tsx bridge/src/index.ts --mode listener --room <id> [--relay <origin>] [--key <master_secret>] [--offset -2.5]
```

`--relay` zeigt standardmäßig auf das oben genannte Community-Relay; `http://127.0.0.1[:port]` und
`http://localhost[:port]` werden nur für lokale Entwicklung akzeptiert. Ein Pear API Token kann
mit `--pear-token` oder den Umgebungsvariablen `PEAR_API_TOKEN` / `PEAR_TOKEN` übergeben werden.

## Architektur-Zusammenfassung

- **Relay** — ein Cloudflare Worker, der Raum-Anmeldungen und State-Pakete validiert,
   sie über WebSocket (`/ws`) mit HTTP-Polling-Fallback ausliefert und ein
   öffentliches Verzeichnis-Durable Object unterhält (Räume per Tag listen/unlisten).
- **Räume** — jeder Raum ist ein Durable Object, das die letzte Host-Anmeldung und das
   State-Paket hält; Hosts veröffentlichen ereignisgesteuert (sofort bei Track-Wechsel / Play /
   Pause, entprellter Seek, 45 s Keepalive), Listener empehmen Updates über WS.
- **Auth** — raumspezifische Schlüssel werden als `sha256(master_secret + ":relay")` abgeleitet, damit der
   Master-Secret eines Raums dem Relay nie in KlartextForm folgt und verschiedene Räume
   unabhängige Schlüssel erhalten.
- **Listener-Synchronisierung** — RTT-basierte Schätzungen des Uhrversatzes plus dreistufige Driftkorrektur
   mit Hysterese: unter 1,5 s wird ignoriert, 1,5–4,0 s wendet eine sanfte
   Rate-Anpassung (0,95×/1,05×) an, bis innerhalb von 0,3 s, und größere Sprünge hard-seeken.
- **Stream Mode** — Hosts wenden einen −2,5 s Offset an, damit Listener 2,5 s hinter dem Host liegen,
   um Audio mit der Discord/Twitch Stream-Verzögerung abzugleichen.

- **iOS Dual-Audio-Schutz** — Stream-Einbettungen werden auf iPhone/iPad stummgeschaltet, damit iOS Safari den synchronisierten Soundtrack ununterbrochen weiterabspielt (verwenden Sie **Join Discord ↗** für gleichzeitige Sprache + Musik auf Mobilgeräten).

## Sicherheit & Datenschutz

- **Zero-Exposure Raum-Schlüssel** — Raum-Secrets werden nie über das Network übertragen; der Client leitet einen raumspezifischen SHA-256-Token ab (`sha256(master_secret + ":relay")`), bevor er sich beim Relay authentifiziert.
- **Verschlüsselte Remote-Verbindungen** — Remote-Relays erfordern strikt `https://` / `wss://` (einfaches `http://` ist nur für lokale Entwicklung auf `localhost` / `127.0.0.1` beschränkt).
- **Strenge Embed- & Payload-Validierung** — Live-Stream-Einbettungen sind auf offizielle HTTPS-Domains beschränkt (`twitch.tv`, `youtube.com`, `youtu.be`, `kick.com`), und alle WebSocket/VOD JSON-Eingaben werden schemata-validiert.
- **Missbrauchs- & Quota-Schutz** — Ratenbegrenzung pro Verbindung und host-authentifizierte Moderation schützen öffentliche Räume und halten Free-Stufen-Relays innerhalb der täglichen Anfrage-Limits.
- **Private Webhooks, nie broadcastet (v2.2)** — Discord Webhook URLs existieren nur im privaten Speicher des Raum Durable Objects: sie werden niemals in State-Paketen, `state.json` oder WebSocket-Broadcasts einbezogen. Eingehende URLs müssen mit einer strengen Allowlist `https://discord.com/api/webhooks/...` übereinstimmen (SSRF-Prävention), ausgehende Embeds deaktivieren Mention-Parsing (`allowed_mentions: { parse: [] }`) mit `@`-bereinigtem Track-Text, und der öffentliche `/room/:id/next` Endpunkt stellt nur Now-Playing-Metadaten bereit — niemals Zugangsdaten.
- **v2.3–v2.4 Härtung** — eine adversorielle Test-Suite, die alles kaputtprobiert (break-it tests), sichert jedes Release ab; übermäßig große JSON-Request-Bodies werden am Edge begrenzt; Verzeichnis-Check-ins sind pro IP und pro Raum ratenbegrenzt; temporärer Raum-Chat entfernt @Erwähnungen und Steuerzeichen und wird niemals gespeichert; und eine gehärtete CSP kontrolliert die BTTV/7TV-Emote-CDNs.

## Einladungsseite / eigene Domain

`docs/index.html` ist eine in sich geschlossene statische Seite für GitHub Pages (oder jeden
statischen Host). Sie liest `?room=` und `?relay=`, validiert beide nach denselben Regeln,
die das Plugin verwendet, bietet einen 1-Tipp **Listen in Web / PWA** Button neben einem `pear://join?...` Deep Link in Pear Desktop und fällt
auf Copy Room ID / Copy Relay Origin Buttons mit manuellen Einrichtungsanweisungen zurück.

Einladungslinks zeigen auf die live GitHub Pages Site unter [`https://marijuanjii.github.io/streamsync`](https://marijuanjii.github.io/streamsync), die direkt aus diesem `docs/` Verzeichnis ausgeliefert wird.
