# StreamSync

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Install_Now-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) [![Firefox Add-ons](https://img.shields.io/badge/Firefox_Add--ons-Install_Now-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

> **Fiches officielles sur les boutiques :** [Chrome Web Store](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) · [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

**Langue :** [English](../README.md) · [Deutsch](README.de.md) · [Español](README.es.md) · **Français** · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Português (BR)](README.pt-BR.md) · [Русский](README.ru.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

Lecture synchronisée sur **Firefox (YouTube & YouTube Music)**, **Pear Desktop**, **PWA Web/Mobile (iOS & Android)** et **OBS Studio** : une personne héberge, tous les autres suivent via un relais Cloudflare Workers léger avec correction automatique de la dérive d'horloge. StreamSync répond à deux cas d'usage dès l'installation : des sessions d'écoute synchronisée YouTube / YouTube Music pures, et des salons multi-streams en direct qui intègrent des streams Twitch / YouTube Live / Kick à côté de la musique.

[![StreamSync — Phase-Locked Waveform](https://raw.githubusercontent.com/MarijuanJii/streamsync/main/web/hero-waveform.svg)](https://streamsync-web.streamsync-app.workers.dev/)

*StreamSync is an independent open-source project and is not affiliated with, endorsed by, or sponsored by YouTube, Google, YouTube Music, Twitch, Kick, Discord, BetterTTV, or 7TV.*

## Téléchargements et installation rapides (Windows, macOS, Linux & Mobile)

- **1. PWA Web & Mobile — zéro installation (iOS, Android, Chrome, Edge, Brave) :**
  - Ouvrez [**https://streamsync-web.streamsync-app.workers.dev**](https://streamsync-web.streamsync-app.workers.dev) dans n'importe quel navigateur et rejoignez immédiatement n'importe quel salon.
- **2. Chrome Web Store & Firefox Add-ons :**
  - **Firefox (Bureau & Android) :** téléchargez `streamsync-firefox-extension-v2.2.2.zip` / `.xpi` depuis la [**page des Releases**](https://github.com) (ou chargez `extension/manifest.json` via `about:debugging`). Fonctionne directement sur `https://music.youtube.com` et `https://www.youtube.com` sous Windows, macOS, Linux et Firefox pour Android, avec synchronisation complète Hôte/Auditeur, Salons enregistrés (liste d'amis avec badges de statut en direct), File collaborative, Réactions en direct et une Sidebar Firefox ancrable.
  - **Chromium (Chrome, Edge, Brave, Opera — MV3) :** téléchargez `streamsync-chromium-extension-v2.2.2.zip` depuis la [**page des Releases**](https://github.com), décompressez-la, puis dans `chrome://extensions` activez le **mode Developer** et cliquez sur **Load unpacked** sur le dossier décompressé (voir [Browser Extensions](#browser-extensions-chromium--firefox-mv3) ci-dessous pour la compilation depuis les sources). Même synchronisation Hôte/Auditeur, importateur de playlists, badge de playlist active et historique de session que la version Firefox.
- **3. Plugin Pear Desktop (Windows, macOS & Linux) :**
  - Téléchargez `stream-sync-pear-plugin-v2.2.2.zip` depuis la [**page des Releases**](https://github.com), décompressez le dossier `stream-sync/` dans le répertoire `src/plugins/` de Pear Desktop, et compilez Pear Desktop (`pnpm dist`).
- **4. CLI Bridge sans interface :**
  - Lancez la synchronisation sans aucune interface graphique via l'API locale de Pear Desktop — voir la section **CLI Bridge** ci-dessous.

## v2.3.x – v2.4.0 Highlights

- **v2.4.0 — Limitation de débit des check-ins d'annuaire :** le relais limite désormais les check-ins d'annuaire (par IP et par salon), renforçant la découverte des salons publics contre les abus.
- **v2.4.0 — Messages éphémères du salon contrôlés par l'hôte :** modes ouvert / lent / désactivé plus mots bloqués, sans aucune persistance — les messages du salon ne sont jamais stockés.
- **v2.4.0 — Emotes BTTV/7TV partagées :** affichées en ligne dans le chat et en réactions flottantes au-dessus de la scène Now Playing et de l'overlay OBS, derrière une CSP renforcée pour les CDN d'emotes.
- **v2.4.0 — Verrouillage du bloc stream des salons hors ligne :** les salons hors ligne affichent désormais « Host this room to load a synced multi-stream » au lieu d'intégrations obsolètes.
- **v2.4.0 — Premier rendu plus rapide :** pré-mise en cache des icônes et de l'illustration principale par le service worker.
- **v2.3.x — Personnalisation avec Theme Studio :** curseurs Luminosité / Flou / Opacité du verre, 4 préréglages en un geste, préréglages Room Backdrop et Follow Host Room Theme.
- **v2.3.x — Liens Multi-Stream :** pastilles de bascule YouTube / Twitch / Kick à côté de la musique synchronisée.
- **v2.3.x — VOD Replay, Salons enregistrés, file tip-gated payante & fédération d'annuaire.**

## Application compagnon PWA Web & Mobile (iOS, Android & Web)

Aucune installation requise — les amis sans Pear Desktop ou les auditeurs sur iPhone, iPad ou Android peuvent rejoindre n'importe quel salon public ou privé directement dans leur navigateur ou installer StreamSync en tant qu'application :

- **Ouvrir l'application Web :** [https://streamsync-web.streamsync-app.workers.dev](https://streamsync-web.streamsync-app.workers.dev)
- **Installer sur iOS (Safari) :** ouvrez le lien ci-dessus, touchez **Partager**, puis choisissez **Sur l'écran d'accueil**. *(Remarque : Safari iOS n'autorise qu'une seule source audio active à la fois, les integrations de flux se mettent donc automatiquement en sourdine sur iOS — utilisez **Join Discord ↗** pour ouvrir l'application Discord native et avoir voix + musique ensemble.)*
- **Installer sur Android (Chrome / Firefox) :** ouvrez le lien ci-dessus, touchez **⋮**, puis choisissez **Installer l'application** (ou **Plus → Ajouter à l'écran d'accueil** sur Firefox — Firefox sur Android gère la double sortie audio simultanée nativement dans un seul onglet, tandis que Samsung Sound Assistant / Multi sound ou le mode écran partagé permettent aussi à d'autres navigateurs Android de mixer l'audio du flux ou de Discord).
- **Navigateurs de bureau (Firefox / Chrome / Edge / Brave) :** tous les navigateurs de bureau prennent en charge nativement la double audio simultanée complète (intégration de flux + musique synchronisée + Discord). **Firefox** est idéal pour la synchronisation en arrière-plan pendant que vous jouez, car il ne bride pas agressivement les minuteurs en arrière-plan (clic droit sur l'onglet → **Épingler l'onglet**, ou éventuellement utilisez l'extension [PWAsForFirefox](https://github.com/filips123/PWAsForFirefox) pour une fenêtre autonome). Dans **Chrome, Edge ou Brave**, cliquez sur l'icône **Installer** dans la barre d'adresse pour obtenir une fenêtre autonome et gardez-la non réduite ou activez **Keep Screen Awake** pour éviter le bridage des onglets en arrière-plan.
- **Fonctionnalités :** annuaire public partagé avec filtrage par genre et **Join Random**, connexion automatique via ID de salon et lien d'invitation, synchronisation d'horloge RTT + correction de dérive à trois niveaux, métadonnées Media Session sur l'écran verrouillé, interrupteur **Keep Screen Awake**, **Réactions Emoji** en direct, vote dans la **File à venir**, **Suggestions de titres**, alertes **Notify when live**, invitations **Copy for Discord**, **Historique des titres de session** avec liste copiable, lien profond **Open in Pear Desktop ↗**, pastille de reprise de santé audio, **Relecture de bande-son VOD** (`vod.html`), et les extras v2.0 ci-dessous.

## Auto-héberger votre propre relais Cloudflare (guide pour débutants)

Par défaut, StreamSync utilise un relais communautaire partagé (`https://streamsync-relay.streamsync-app.workers.dev`). Si vous hébergez de grandes séances de visionnage partagées ou des streams, la configuration de votre propre relais Cloudflare privé prend environ 5 à 10 minutes et évite les limites quotidiennes partagées.

### Relay & Scaling Tiers

| Palier | Coût | Capacité / Idéal pour | Remarques |
| --- | --- | --- | --- |
| **Relais communautaire partagé** (par défaut) | 0 $ | Groupes d'amis & petits streams | Quota partagé Cloudflare Workers Free — jusqu'à 95 000 requêtes/jour ; `state.json` est mis en cache en périphérie (`max-age=2, stale-while-revalidate=3`) ; le Supporter Pass contourne la limite. Suffisant pour l'écoute quotidienne, mais un événement public très fréquenté peut l'épuiser |
| **Sidecar auto-hébergé gratuit + Cloudflare Tunnel** | 0 $/mois | 1 500 à 5 000+ auditeurs simultanés, 24h/24 et 7j/7 | Exécutez votre propre sidecar relais et exposez-le via un tunnel `cloudflared` |
| **Votre propre relais sur Workers Free** | 0 $ | Streams de taille moyenne & séances de visionnage régulières | 100 000 requêtes/jour sur votre propre compte + Durable Objects SQLite (utilise automatiquement le polling HTTP si un salon devient fréquenté) |
| **Workers Paid** (`RELAY_TIER=paid`) | 5 $/mois | Grands streams publics & salons permanents | 10 M de requêtes/mois — garde tout le monde sur des WebSockets en temps réel et relève les limites de débit par socket. Définissez `RELAY_TIER=paid` (voir les étapes de déploiement ci-dessous) pour en profiter |
| **Palier grands streamers** | 5 $/mois (Workers Paid) ou 5 à 10 $/mois (VPS) | 10 000 à 50 000+ auditeurs simultanés | Workers Paid supprime le plafond de requêtes du palier gratuit ; `state.json` mis en cache en périphérie absorbe le trafic de sondage |

### Option A : déploiement navigateur en 1 clic (aucune compétence en codage ou terminal requise)

N'importe qui peut configurer son propre relais privé en environ 5 à 10 minutes avec un simple navigateur web :

1. **Créez d'abord deux comptes gratuits :**
   - Créez un compte GitHub gratuit sur [github.com](https://github.com) (Cloudflare l'utilise pour enregistrer votre copie du relais).
   - Créez un compte Cloudflare gratuit sur [cloudflare.com](https://cloudflare.com) et choisissez votre nom gratuit `*.workers.dev` lorsqu'on vous le demande.
2. **Cliquez sur le bouton de déploiement ci-dessous :**

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/MarijuanJii/streamsync/tree/main/relay)

3. **Suivez les invites à l'écran :** autorisez GitHub lorsqu'on vous le demande, laissez tous les paramètres par défaut tels quels et cliquez sur **Deploy**.
   - *(Uniquement si vous payez Cloudflare 5 $/mois pour le plan Workers Paid)* : après le déploiement, ouvrez votre projet `streamsync-relay` dans Cloudflare → **Settings → Variables and Secrets**, cliquez sur **Edit** à côté de `RELAY_TIER`, et remplacez `free` par `paid`.
4. **Copiez votre lien dans StreamSync :** quand Cloudflare a terminé, copiez votre lien `https://streamsync-relay.<your-name>.workers.dev` et collez-le dans **Relay origin** (et **Directory relay**) dans StreamSync.

### Option B : déploiement en terminal (Windows, macOS & Linux)

#### 1. Installer les prérequis
- **Node.js (requis) :** téléchargez et installez la version LTS depuis [nodejs.org](https://nodejs.org).
- **Git (facultatif) :** installez-le depuis [git-scm.com](https://git-scm.com), ou cliquez simplement sur **Code -> Download ZIP** sur cette page GitHub et décompressez-le.

#### 2. Créer un compte Cloudflare gratuit
- Inscrivez-vous sur [https://cloudflare.com](https://cloudflare.com). Un sous-domaine gratuit `*.workers.dev` est inclus automatiquement — vous n'avez pas besoin d'acheter un nom de domaine.

#### 3. Ouvrir votre terminal dans le dossier du relais
- **Windows :** ouvrez le dossier `streamsync` décompressé, cliquez sur la barre d'adresse en haut, tapez `powershell`, puis appuyez sur **Entrée**.
- **macOS / Linux :** ouvrez Terminal et faites un `cd` vers votre dossier `streamsync` téléchargé.

Déplacez-vous dans le dossier `relay` :
```bash
cd relay
```

#### 4. Se connecter et déployer
Tout d'abord, connectez-vous à Cloudflare (ouvre votre navigateur — cliquez sur **Allow**) :
```bash
npx -y wrangler login
```
Ensuite déployez avec **une seule commande** correspondant à votre plan Cloudflare :
- **Plan gratuit (0 $/mois) :**
  ```bash
  npx -y wrangler deploy
  ```
- **Plan payant (5 $/mois) :**
  ```bash
  npx -y wrangler deploy --var RELAY_TIER:paid
  ```

Wrangler provisionne automatiquement les Durable Objects SQLite (`RoomDurableObject` et `DirectoryDurableObject`) et affiche votre URL personnelle (par ex. `https://streamsync-relay.<your-name>.workers.dev`).

#### 5. Connecter StreamSync
Copiez votre nouvelle URL `*.workers.dev` et collez-la dans **Relay origin** (et **Directory relay**) dans le panneau StreamSync. Tout lien d'invitation que vous copiez utilisera désormais automatiquement votre relais privé !

## Intégrations streamer (Discord, bots de chat & Streamer.bot / SAMMI)

### Webhooks Discord privés

Les hôtes peuvent coller une URL de webhook Discord dans **Host Settings → Discord Webhook URL (optional)** (créez-en un dans votre serveur via *Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL*). Quand l'hôte en direct change de titre, StreamSync publie une intégration **🎵 Now Playing** sur votre Discord avec :

- Le titre et l'artiste du morceau
- La miniature d'album YouTube
- La couleur d'accent de votre salon comme couleur de l'intégration
- Un lien **Listen in Sync** qui mène directement à l'application web (`?room=<id>`)

Garde-fous de confidentialité et de sécurité :

- **Un message tous les 10 secondes par salon** — les changements de titre frénétiques ne peuvent pas spammer votre canal.
- **Les mentions sont impossibles** — les intégrations sont envoyées avec `allowed_mentions: { parse: [] }` et tout le texte des titres est débarrassé des symboles `@`, donc un titre comme `@everyone remix` ne peut jamais notifier personne.
- **L'URL du webhook ne quitte jamais le stockage privé du relais** — elle ne fait pas partie des paquets d'état du salon, de `state.json`, ni des diffusions WebSocket, et les auditeurs ne peuvent pas la lire.
- **Validation stricte des URL (prévention SSRF)** — seules les URL `https://discord.com/api/webhooks/...` et `https://discordapp.com/api/webhooks/...` sont acceptées ; tout le reste est rejeté. Vider le champ désactive immédiatement les publications de webhook.

### Point d'accès pour bots de chat : `!song` / `!next`

Le relais expose un point d'accès public en lecture seule pour les bots de chat (Nightbot, StreamElements, Fossabot, Carl-bot, ou tout autre outil capable de récupérer une URL) :

```
GET https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next
```

- **Par défaut (JSON) :** `{ live, room, now_playing, up_next, queue_count, suggestion_count, join_url }` — mis en cache 3 secondes en périphérie, CORS activé.
- **`?format=text` :** une seule ligne de texte brut comme `Now Playing: Song by Artist | Up Next: Another Song | Join: https://...` (retours à la ligne, caractères de contrôle et symboles `@` supprimés) — parfait pour les sorties de commandes.

Exemples de commandes de bot :

| Bot | Commande |
| --- | --- |
| **Nightbot** | `$(urlfetch https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next?format=text)` |
| **StreamElements** | Commande d'API personnalisée pointant vers la même URL (`!song`, `!next`) |
| **Fossabot / Carl-bot** | `$customapi[...]` / commande personnalisée avec le point d'accès texte |

### API de file d'attente authentifiée par l'hôte (Streamer.bot / SAMMI)

Les outils qui ne peuvent pas maintenir un WebSocket — actions Streamer.bot, decks SAMMI, scripts personnalisés — peuvent ajouter des éléments à la file via HTTP simple en utilisant la clé relais du salon (`sha256(<master secret>:relay)`, la même clé avec laquelle le plugin s'authentifie) :

```
POST https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/queue
Authorization: Bearer <relay-key>
Content-Type: application/json

{ "video_id": "dQw4w9WgXcQ", "title": "Track name", "artist": "Artist", "duration_s": 212 }
```

Le relais valide l'identifiant vidéo, applique la limite de 25 éléments à la file et le réglage de durée maximale des titres de l'hôte (mêmes règles que les ajouts à la file dans l'application), puis rediffuse la file mise à jour à tous les auditeurs. Les clés invalides ou manquantes sont rejetées avec `401`/`403`.

## Extensions de navigateur (Chromium & Firefox MV3)

Les deux extensions partagent une même arborescence de sources MV3 dans `extension/` et sont compilées avec des scripts Node sans dépendances :

- **Firefox (`dist-firefox/`) :** exécutez `node scripts/build-firefox.mjs`. Il copie `extension/` tel quel (en conservant `browser_specific_settings` et la Sidebar Firefox), valide le manifeste, génère une version décompressée dans `dist-firefox/`, et empaquette à la fois un `.zip` et un `.xpi` installable dans `dist-releases/`.
  - **Charger un complément décompressé :** ouvrez `about:debugging#/runtime/this-firefox`, cliquez sur **Load Temporary Add-on…**, et sélectionnez `extension/manifest.json` (ou le manifeste dans `dist-firefox/`). Pour une installation locale permanente, définissez `xpinstall.signatures.required` à `false` dans `about:config` et installez le `.xpi` par sideload.
- **Chromium (`dist-chromium/`) :** exécutez `node scripts/build-chromium.mjs`. Il transforme le manifeste Firefox en manifeste MV3 Chromium (background en service-worker, side panel au lieu de la sidebar), génère une version décompressée dans `dist-chromium/`, et empaquette un `.zip` dans `dist-releases/`.
  - **Charger une extension décompressée :** ouvrez `chrome://extensions`, activez le **mode Developer**, cliquez sur **Load unpacked**, et sélectionnez le dossier `dist-chromium/`.

Les deux versions sont des répertoires de sortie ignorés par git ; les versions empaquetées dans `dist-releases/` (par ex. `streamsync-firefox-extension-v2.2.2.zip` / `.xpi`, `streamsync-chromium-extension-v2.2.2.zip`) sont celles que vous remettez aux utilisateurs.

## Nouveautés v2.2.2

- **Parité complète avec Pear Desktop (`plugin/stream-sync/`) :** apporte l'importateur d'URL de playlist YouTube & YouTube Music (`…?list=PL…` / `OLAK…`), les instantanés persistants de la file hôte à travers les bascules **Host → Off → Host**, **Clear Queue**, le badge partagé de playlist active, la liste repliable des titres **Played this session**, et l'envoi de la file à cadence HTTP avec nouvelle tentative du miroir périmé dans Pear Desktop.
- **Contrôles du panneau au démarrage et de l'overlay de bienvenue :** ajout de **Open Panel on Startup** (panneau & menu) et **Don't show welcome overlay on startup** (persistant entre les lancements).
- **Transfert vers la PWA d'extension :** ajout d'un bouton toujours visible **Open Web PWA ↗** dans les modes Hôte et Auditeur pour un transfert instantané vers la PWA Web/Mobile.

## Nouveautés v2.2.1

- **Importateur d'URL de playlist YouTube & YouTube Music :** collez un lien de playlist (`…?list=PL…` / `OLAK…`) et StreamSync résout chaque titre avec une progression de chargement en direct, un bouton **Clear Queue** et une persistance automatique de la file — votre file importée survit à une bascule hôte **Off → On** sans perdre sa position.
- **Badge partagé de playlist active :** un badge dans l'interface du salon affiche la playlist actuellement active de l'hôte sur Chromium, Firefox et la PWA Web, afin que les auditeurs puissent l'ouvrir sur YouTube / YouTube Music ou l'enregistrer dans leur propre bibliothèque en un clic.
- **Historique de session (« Copy Tracklist ») :** les deux extensions de navigateur et la PWA Web conservent un historique continu de tout ce qui a été joué dans le salon, avec un bouton **Copy Tracklist** qui copie toute la session sous forme de texte pour les publications Discord, les notes de VOD ou les setlists.
- **Transfert automatique fluide PWA Web → extension :** quand un titre est restreint par âge ou bloqué en intégration, l'ouvrir depuis la PWA Web transfère automatiquement vers l'extension installée — configure le mode Auditeur sur le même salon et revient automatiquement à la PWA Web quand le titre se termine. Le transfert désactive aussi automatiquement la lecture automatique de YouTube (pour que l'hôte garde le contrôle), prend en charge les pseudos d'auditeurs, reflète instantanément les bascules de l'hôte en direct, et ajoute un overlay de guide au démarrage que vous pouvez activer depuis le panneau.

## Nouveautés v2.2

- **Webhooks Discord privés :** les hôtes peuvent ajouter une URL de webhook Discord facultative dans Host Settings (`type="password"`, validée contre SSRF, stockée de manière privée sur le relais) pour publier des intégrations `🎵 Now Playing` avec la pochette d'album et un lien `Listen in Sync` lors des changements de titre (délai de 10 s par salon, mentions `@` supprimées).
- **Point d'accès pour bots de chat (`!song` / `!next`) :** point d'accès public `GET /room/<room-id>/next` renvoyant du JSON ou du texte brut avec `?format=text` pour Nightbot, StreamElements, Fossabot et Carl-bot.
- **API de file d'attente authentifiée par l'hôte :** point d'accès `POST /room/<room-id>/queue` authentifié par Bearer permettant à Streamer.bot, SAMMI et aux récompenses Twitch Channel Point de mettre des titres en file via HTTP simple.

## Nouveautés v2.0

- **Paroles synchronisées (LRCLIB) :** quand l'hôte change de titre, les auditeurs récupèrent des paroles horodatées depuis [lrclib.net](https://lrclib.net) et une carte **Lyrics** repliable met en évidence la ligne active en rythme avec la lecture. La carte se masque quand un titre n'a pas de paroles ; les résultats sont mis en cache par titre. Les overlays OBS peuvent afficher la même chose en ajoutant `&lyrics=1` à l'URL de l'overlay.
- **Mode Concentration :** le bouton **Focus** (dans la rangée d'actions du salon) masque la file, les suggestions, l'intégration du flux, l'historique de session et les contrôles de volume — ne laissant que Now Playing, les pastilles de statut, Mute/Snap et les réactions flottantes. Votre choix est mémorisé sur l'appareil.
- **Raccourcis clavier** (côté auditeur, ignorés pendant la saisie dans un champ) :
  - `M` — activer/couper le son
  - `S` — revenir instantanément à la position de l'hôte
  - `1`–`9` — envoyer les neuf réactions emoji (`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`, dans cet ordre)
- **Couleur d'accent du salon :** les hôtes peuvent définir une couleur d'accent hexadécimale facultative (par ex. `#ff6b6b`) dans les réglages de la file ; elle teinte l'interface du salon pour tous les auditeurs et l'overlay OBS. Vider le champ rétablit le thème par défaut.
- **Mute d'expéditeur :** cliquez sur le badge « added by » d'un élément de la file pour mettre localement en sourdine cet expéditeur — ses réactions flottantes cessent d'apparaître pour vous (stocké par appareil, jamais diffusé).
- **Importation groupée dans la file (hôte) :** dans Host Queue Settings, ouvrez **Bulk import** et collez jusqu'à 25 URL YouTube / YouTube Music ou des lignes `Artist - Title` ; chaque ligne est résolue et ajoutée à la file. Les playlists Spotify peuvent d'abord être converties en liens YouTube avec des outils gratuits comme [TuneMyMusic](https://www.tunemymusic.com) ou [Soundiiz](https://soundiiz.com).
- **Importation de playlist (hôte) :** ouvrez **Import a YouTube playlist** dans l'onglet Queue et collez un lien de playlist publique ou non répertoriée (`…?list=PL…` / `OLAK…`) — jusqu'à 100 titres sont analysés directement depuis la page de la playlist, avec possibility de remplacer la file actuelle, et le premier titre commence à jouer immédiatement si rien ne joue. Les mixes personnalisés / listes radio (`RD…`) sont rejetés.

## Structure du dépôt

| Chemin | Description |
| --- | --- |
| `plugin/stream-sync/` | Plugin Pear Desktop (interface du panneau, actions du menu, configuration, cycle de vie de la connexion) |
| `extension/` | Source partagée d'extension de navigateur MV3 (variante Firefox ; transformée pour Chromium à la compilation) |
| `scripts/build-chromium.mjs` / `scripts/build-firefox.mjs` | Scripts de compilation sans dépendances générant `dist-chromium/`, `dist-firefox/` et les versions empaquetées dans `dist-releases/` |
| `relay/` | Relais Cloudflare Worker + salons Durable Object et annuaire (`wrangler.jsonc`) |
| `wrangler.web.jsonc` | Configuration Cloudflare Workers pour le déploiement de la PWA web (déployée via `wrangler deploy -c wrangler.web.jsonc`) |
| `bridge/src/index.ts` | Pont CLI sans interface qui dialogue avec le serveur d'API local de Pear Desktop |
| `shared/protocol.ts` | Protocole de communication partagé par le plugin, le relais et le pont (SPEC.md §4A) |
| `web/` | PWA d'auditeur web installable pour iOS, Android et bureau (`https://streamsync-web.streamsync-app.workers.dev`) |
| `docs/index.html` | Page d'atterrissage d'invitation GitHub Pages (`?room=<id>&relay=<origin>`) |

## Pear Desktop Plugin

1. Copiez ou créez un lien symbolique vers `plugin/stream-sync` dans votre répertoire de plugins Pear Desktop.
2. Activez **StreamSync** depuis le menu des plugins.
3. Dans le panneau :
   - Choisissez le mode **Host** ou **Listener** et un ID de salon (`a–z`, `0–9`, `-`, `_` ; 3 à 32 caractères).
   - Le relais utilise par défaut l'instance communautaire
     `https://streamsync-relay.streamsync-app.workers.dev`. Pointer-le vers votre propre
     relais (ou `http://127.0.0.1:8787` pour le développement local) dans Settings si besoin.
   - Les hôtes peuvent activer **Stream Mode** (applique un décalage de −2,5 s pour que les auditeurs
     restent 2,5 s derrière la position en direct de l'hôte afin de correspondre au délai de stream Discord/Twitch) et **List in public directory**
     avec une étiquette de genre. Les hôtes peuvent aussi coller un **lien d'invitation Discord**
     facultatif (`https://discord.gg/...`), que les auditeurs web voient sous forme d'un bouton **Join Discord ↗**.
4. Invitez d'autres personnes avec **Copy Invite Link** — cela produit
   `https://marijuanjii.github.io/streamsync/?room=<id>&relay=<origin>`, qui ouvre la page de connexion
   (`docs/index.html`) qui transfère vers Pear Desktop via un lien profond `pear://`,
   avec des solutions de repli de copie dans le presse-papiers pour une configuration manuelle.
5. **Join Random Room** (bouton du panneau ou action du menu) choisit un salon en direct au hasard depuis
   l'annuaire public, en respectant le filtre de genre actif, et le rejoint en tant qu'auditeur.
6. **Now Playing en direct & contrôles** — affiche la pochette du titre actif, la barre de progression, le badge du nombre d'auditeurs (`🎧 N listening`), **Play/Pause**, **Mute**, **Invite**, et un bouton de récupération **Snap back to Host** qui se masque automatiquement dès que la lecture est en pause ou désynchronisée.
7. **Suggestions de titres par les auditeurs & file collaborative** — les hôtes peuvent activer **Allow Listener Suggestions** pour des propositions de titre une par une ou **Allow Up-Next Queue (Listener Voting)** + **Auto-play Top Queued Track** pour une file votée en direct.
8. **Réactions en direct & enregistreur de setlist VOD** — envoyez des réactions emoji flottantes (`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`), enregistrez des setlists VOD horodatées (`setlist.json` + chapitres YouTube), et recevez des conseils automatiques si le relais communautaire partagé atteint sa limite gratuite quotidienne.
9. **Liens profonds en 1 clic** — ouvrir une URI `pear://join?...` ou `youtubemusic://join?...` lance Pear Desktop directement en mode Auditeur sur ce salon.

## CLI Bridge (sans interface / avancé)

Le pont dialogue avec le serveur d'API intégré de Pear Desktop sur `127.0.0.1:26538` :

```sh
npx tsx bridge/src/index.ts --mode host --room <id> [--relay <origin>] [--key <master_secret>] [--offset 0]
npx tsx bridge/src/index.ts --mode listener --room <id> [--relay <origin>] [--key <master_secret>] [--offset -2.5]
```

`--relay` utilise par défaut le relais communautaire ci-dessus ; `http://127.0.0.1[:port]` et
`http://localhost[:port]` sont acceptés uniquement pour le développement local. Un jeton d'API Pear peut être
fourni avec `--pear-token` ou les variables d'environnement `PEAR_API_TOKEN` / `PEAR_TOKEN`.

## Résumé de l'architecture

- **Relais** — un Cloudflare Worker qui valide les revendications de salon et les paquets d'état,
  les sert via WebSocket (`/ws`) avec repli en polling HTTP, et maintient un Durable Object
  d'annuaire public (lister/dérépertorier les salons par étiquette).
- **Salons** — chaque salon est un Durable Object qui détient la dernière revendication hôte et le
  paquet d'état ; les hôtes publient de manière événementielle (immédiat au changement de titre / lecture /
  pause, seek débouncé, keepalive de 45 s), les auditeurs reçoivent les mises à jour via WS.
- **Authentification** — les clés par salon sont dérivées comme `sha256(master_secret + ":relay")`, donc le
  secret maître d'un salon ne voyage jamais vers le relais en clair et différents salons
  obtiennent des clés indépendantes.
- **Synchronisation des auditeurs** — estimation de décalage d'horloge basée sur le RTT plus correction de dérive
  à trois niveaux avec hystérésis : sous 1,5 s c'est ignoré, 1,5–4,0 s applique un léger
  ajustement de vitesse (0,95×/1,05×) jusqu'à être à moins de 0,3 s, et les sauts plus grands forcent un seek.
- **Stream Mode** — les hôtes appliquent un décalage de −2,5 s pour que les auditeurs restent 2,5 s derrière l'hôte,
  alignant l'audio avec le délai de stream Discord/Twitch.

- **Protection double audio iOS** — les intégrations de flux se mettent automatiquement en sourdine sur iPhone/iPad afin que Safari iOS continue de lire la bande-son synchronisée sans interruption (utilisez **Join Discord ↗** pour la voix + musique simultanées sur mobile).

## Sécurité & confidentialité

- **Clés de salon à exposition nulle** — les secrets des salons ne voyagent jamais sur le réseau ; le client dérive un jeton SHA-256 par salon (`sha256(master_secret + ":relay")`) avant de s'authentifier auprès du relais.
- **Connexions distantes chiffrées** — les relais distants exigent strictement `https://` / `wss://` (`http://` simple est restreint à `localhost` / `127.0.0.1` pour le développement local).
- **Validation stricte des intégrations et des charges utiles** — les intégrations de flux en direct sont restreintes aux domaines HTTPS officiels (`twitch.tv`, `youtube.com`, `youtu.be`, `kick.com`), et toutes les entrées JSON WebSocket/VOD sont validées par schéma.
- **Protection contre les abus & quotas** — limitation de débit par connexion et modération authentifiée par l'hôte protègent les salons publics et maintiennent les relais gratuits dans les limites quotidiennes de requêtes.
- **Webhooks privés, jamais diffusés (v2.2)** — les URL de webhook Discord résident uniquement dans le stockage privé du Durable Object du salon : elles ne sont jamais incluses dans les paquets d'état, `state.json`, ni les diffusions WebSocket. Les URL entrantes doivent correspondre à une liste d'autorisation stricte `https://discord.com/api/webhooks/...` (prévention SSRF), les intégrations sortantes désactivent l'analyse des mentions (`allowed_mentions: { parse: [] }`) avec un texte de titre débarrassé des `@`, et le point d'accès public `/room/:id/next` n'expose que les métadonnées du titre en cours — jamais d'identifiants.
- **Renforcement v2.3–v2.4** — une suite de tests adversariaux qui cherche à tout casser (break-it tests) protège chaque version ; les corps de requête JSON surdimensionnés sont plafonnés en périphérie ; les check-ins d'annuaire sont limités en débit par IP et par salon ; le chat éphémère du salon supprime les @mentions et les caractères de contrôle et n'est jamais stocké ; et une CSP renforcée régit les CDN d'emotes BTTV/7TV.

## Page d'invitation / domaine personnalisé

`docs/index.html` est une page statique autonome destinée à GitHub Pages (ou à tout
hébergeur statique). Elle lit `?room=` et `?relay=`, les valide selon les mêmes règles
que celles utilisées par le plugin, propose un bouton **Listen in Web / PWA** en un geste à côté d'un lien profond `pear://join?...` vers Pear Desktop, et revient
aux boutons Copy Room ID / Copy Relay Origin avec des instructions de configuration manuelle.

Les liens d'invitation pointent vers le site GitHub Pages en ligne sur [`https://marijuanjii.github.io/streamsync`](https://marijuanjii.github.io/streamsync), servi directement depuis ce répertoire `docs/`.