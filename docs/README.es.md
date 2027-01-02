# StreamSync

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Install_Now-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) [![Firefox Add-ons](https://img.shields.io/badge/Firefox_Add--ons-Install_Now-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

> **Listados oficiales en las tiendas:** [Chrome Web Store](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) · [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

**Idioma:** [English](../README.md) · [Deutsch](README.de.md) · **Español** · [Français](README.fr.md) · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Português (BR)](README.pt-BR.md) · [Русский](README.ru.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

Reproducción sincronizada en **Firefox (YouTube & YouTube Music)**, **Pear Desktop**, **PWA web/móvil (iOS y Android)** y **OBS Studio**: una persona hospeda y todas las demás siguen a través de un relay ligero de Cloudflare Workers con corrección automática de deriva del reloj. StreamSync sirve a dos casos de uso listos para usar: sesiones de escucha sincronizada de YouTube / YouTube Music puras, y salas multi-stream en vivo que integran streams de Twitch / YouTube Live / Kick junto a la música.

[![StreamSync — Phase-Locked Waveform](https://raw.githubusercontent.com/MarijuanJii/streamsync/main/web/hero-waveform.svg)](https://streamsync-web.streamsync-app.workers.dev/)

*StreamSync is an independent open-source project and is not affiliated with, endorsed by, or sponsored by YouTube, Google, YouTube Music, Twitch, Kick, Discord, BetterTTV, or 7TV.*

## Descargas rápidas y configuración (Windows, macOS, Linux y móvil)

- **1. PWA web y móvil — cero instalación (iOS, Android, Chrome, Edge, Brave):**
  - Abre [**https://streamsync-web.streamsync-app.workers.dev**](https://streamsync-web.streamsync-app.workers.dev) en cualquier navegador y únete a cualquier sala de inmediato.
- **2. Chrome Web Store & Firefox Add-ons:**
  - **Firefox (escritorio y Android):** descarga `streamsync-firefox-extension-v2.2.2.zip` / `.xpi` desde la [**página de Releases**](https://github.com) (o carga `extension/manifest.json` mediante `about:debugging`). Funciona directamente en `https://music.youtube.com` y `https://www.youtube.com` en Windows, macOS, Linux y Firefox para Android con sincronización completa Host/Oyente, Salas guardadas (lista de amigos con insignias de estado en vivo), Cola colaborativa, Reacciones en vivo y una barra lateral de Firefox acoplable.
  - **Chromium (Chrome, Edge, Brave, Opera — MV3):** descarga `streamsync-chromium-extension-v2.2.2.zip` desde la [**página de Releases**](https://github.com), extráelo y luego en `chrome://extensions` activa el **modo Desarrollador** y haz clic en **Cargar descomprimido** en la carpeta extraída (consulta [Extensiones del navegador](#browser-extensions-chromium--firefox-mv3) más abajo para compilar desde el código fuente). La misma sincronización Host/Oyente, importador de listas de reproducción, insignia de lista de reproducción activa e historial de sesiones que la versión para Firefox.
- **3. Complemento para Pear Desktop (Windows, macOS y Linux):**
  - Descarga `stream-sync-pear-plugin-v2.2.2.zip` desde la [**página de Releases**](https://github.com), extrae la carpeta `stream-sync/` en el directorio `src/plugins/` de Pear Desktop y compila Pear Desktop (`pnpm dist`).
- **4. Bridge CLI headless:**
  - Ejecuta la sincronización sin ninguna GUI contra la API local de Pear Desktop — consulta la sección **CLI Bridge** más abajo.

## v2.3.x – v2.4.0 Highlights

- **v2.4.0 — Límite de velocidad para check-ins del directorio:** el relay ahora limita los check-ins del directorio (por IP y por sala), reforzando la detección de salas públicas contra el abuso.
- **v2.4.0 — Mensajes efímeros de sala controlados por el anfitrión:** modos abierto / lento / desactivado más palabras bloqueadas, sin ninguna persistencia — los mensajes de la sala nunca se almacenan.
- **v2.4.0 — Emotes compartidos de BTTV/7TV:** se muestran en línea en el chat y como reacciones flotantes sobre el escenario Now Playing y la superposición de OBS, detrás de una CSP reforzada para los CDNs de emotes.
- **v2.4.0 — Bloqueo del cuadro de stream en salas sin conexión:** las salas sin conexión ahora muestran «Host this room to load a synced multi-stream» en lugar de integraciones obsoletas.
- **v2.4.0 — Primer renderizado más rápido:** pre-caché de iconos y arte principal por parte del service worker.
- **v2.3.x — Personalización con Theme Studio:** deslizadores de Brillo / Desenfoque / Opacidad de vidrio, 4 presets de un toque, presets de Room Backdrop y Follow Host Room Theme.
- **v2.3.x — Enlaces Multi-Stream:** píldoras de cambio entre YouTube / Twitch / Kick junto a la música sincronizada.
- **v2.3.x — VOD Replay, Salas guardadas, cola tip-gated de pago y federación del directorio.**

## Aplicación complementaria PWA web y móvil (iOS, Android y web)

No se requiere instalación: los amigos sin Pear Desktop u oyentes con iPhone, iPad o Android pueden unirse a cualquier sala pública o privada directamente en su navegador o instalar StreamSync como una aplicación:

- **Abre la aplicación web:** [https://streamsync-web.streamsync-app.workers.dev](https://streamsync-web.streamsync-app.workers.dev)
- **Instalar en iOS (Safari):** abre el enlace anterior, toca **Compartir** y elige **Añadir a pantalla de inicio**. *(Nota: Safari en iOS solo permite una fuente de audio activa a la vez, por lo que las transmisiones incrustadas se silencian automáticamente en iOS — usa **Join Discord ↗** para abrir la aplicación nativa de Discord con voz + música a la vez.)*
- **Instalar en Android (Chrome / Firefox):** abre el enlace anterior, toca **⋮** y elige **Instalar aplicación** (o **Más → Añadir aplicación a la pantalla de inicio** en Firefox — Firefox en Android admite audio dual simultáneo de forma nativa dentro de una sola pestaña, mientras que Samsung Sound Assistant / Multi sound o la pantalla dividida también permiten que otros navegadores de Android mezclen el audio de la transmisión o de Discord).
- **Navegadores de escritorio (Firefox / Chrome / Edge / Brave):** todos los navegadores de escritorio admiten audio dual simultáneo completo (transmisión incrustada + música sincronizada + Discord) de forma nativa. **Firefox** es el mejor para la sincronización en segundo plano mientras juegas porque no restringe agresivamente los temporizadores en segundo plano (haz clic derecho en la pestaña → **Fijar pestaña**, o opcionalmente usa la extensión [PWAsForFirefox](https://github.com/filips123/PWAsForFirefox) para una ventana independiente). En **Chrome, Edge o Brave**, haz clic en el icono **Instalar** de la barra de direcciones para obtener una ventana independiente y mantenla sin minimizar o activa **Keep Screen Awake** para evitar la restricción de pestañas en segundo plano.
- **Funciones:** directorio público compartido con filtrado por género y **Join Random**, unión directa mediante ID de sala y enlace de invitación, sincronización de reloj por RTT + corrección de deriva en tres niveles, metadatos de Media Session en la pantalla de bloqueo, interruptor **Keep Screen Awake**, **reacciones con emojis** en vivo, votación de la **cola de próxima reproducción**, **sugerencias de pistas**, alertas de **notificarme cuando esté en vivo**, invitaciones **Copiar para Discord**, **historial de pistas de la sesión** con lista de pistas copiable, enlace directo **Open in Pear Desktop ↗**, píldora de reanudación del estado del audio, **reproducción de banda sonora de VOD** (`vod.html`) y los extras de v2.0 que se detallan abajo.

## Aloja tu propio relay de Cloudflare (guía para principiantes)

De forma predeterminada, StreamSync utiliza un relay comunitario compartido (`https://streamsync-relay.streamsync-app.workers.dev`). Si organizas watch-parties o transmisiones grandes, configurar tu propio relay privado de Cloudflare toma unos 5–10 minutos y evita los límites diarios compartidos.

### Relay & Scaling Tiers

| Nivel | Coste | Capacidad / Ideal para | Notas |
| --- | --- | --- | --- |
| **Relay comunitario compartido** (el predeterminado) | $0 | Grupos de amigos y transmisiones pequeñas | Cuota gratuita compartida de Cloudflare Workers — hasta 95.000 solicitudes/día; `state.json` se almacena en caché en el edge (`max-age=2, stale-while-revalidate=3`); el Supporter Pass omite el límite. Suficiente para escuchar a diario, pero un evento público muy concurrido puede agotarlo |
| **Sidecar autoalojado gratuito + Cloudflare Tunnel** | $0/mes | 1.500–5.000+ espectadores simultáneos, 24/7 | Ejecuta tu propio sidecar de relay y expónlo mediante un túnel de `cloudflared` |
| **Tu propio relay en Workers Free** | $0 | Transmisiones medianas y watch-parties habituales | 100.000 solicitudes/día en tu propia cuenta + SQLite Durable Objects (usa automáticamente sondeo HTTP si una sala se vuelve muy activa) |
| **Workers Paid** (`RELAY_TIER=paid`) | $5/mes | Transmisiones públicas grandes y salas siempre activas | 10M de solicitudes/mes — mantiene a todos en WebSockets en tiempo real y eleva los límites de velocidad por socket. Establece `RELAY_TIER=paid` (consulta los pasos de despliegue abajo) para activarlo |
| **Nivel para streamers grandes** | $5/mes (Workers Paid) o $5–$10/mes (VPS) | 10K–50K+ espectadores simultáneos | Workers Paid elimina el límite de solicitudes del nivel gratuito; el `state.json` en caché del edge absorbe el tráfico de sondeo |

### Opción A: despliegue en el navegador con 1 clic (sin programación ni terminal)

Cualquiera puede configurar su propio relay privado en unos 5–10 minutos usando solo un navegador web:

1. **Regístrate primero en dos cuentas gratuitas:**
   - Crea una cuenta gratuita de GitHub en [github.com](https://github.com) (Cloudflare la utiliza para guardar tu copia del relay).
   - Crea una cuenta gratuita de Cloudflare en [cloudflare.com](https://cloudflare.com) y elige tu nombre gratuito `*.workers.dev` cuando te lo pidan.
2. **Haz clic en el botón de despliegue de abajo:**

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/MarijuanJii/streamsync/tree/main/relay)

3. **Sigue las indicaciones:** autoriza GitHub cuando te lo pidan, deja todos los ajustes predeterminados tal cual y haz clic en **Deploy**.
   - *(Solo si pagas $5/mes a Cloudflare por el plan Workers Paid)*: después de desplegar, abre tu proyecto `streamsync-relay` en Cloudflare → **Settings → Variables and Secrets**, haz clic en **Edit** junto a `RELAY_TIER` y cambia `free` por `paid`.
4. **Copia tu enlace en StreamSync:** cuando Cloudflare haya terminado, copia tu enlace `https://streamsync-relay.<your-name>.workers.dev` y pégalo en **Relay origin** (y **Directory relay**) dentro de StreamSync.

### Opción B: despliegue por terminal (Windows, macOS y Linux)

#### 1. Instala los requisitos previos
- **Node.js (obligatorio):** descarga e instala la versión LTS desde [nodejs.org](https://nodejs.org).
- **Git (opcional):** instálalo desde [git-scm.com](https://git-scm.com), o simplemente haz clic en **Code -> Download ZIP** en esta página de GitHub y extráelo.

#### 2. Crea una cuenta gratuita de Cloudflare
- Regístrate en [https://cloudflare.com](https://cloudflare.com). Se incluye automáticamente un subdominio gratuito `*.workers.dev`; no necesitas comprar un dominio.

#### 3. Abre tu terminal en la carpeta del relay
- **Windows:** abre la carpeta extraída `streamsync`, haz clic en la barra de direcciones en la parte superior, escribe `powershell` y pulsa **Enter**.
- **macOS / Linux:** abre Terminal y haz `cd` a la carpeta `streamsync` que descargaste.

Entra en la carpeta `relay`:
```bash
cd relay
```

#### 4. Inicia sesión y despliega
Primero, inicia sesión en Cloudflare (se abrirá tu navegador; haz clic en **Allow**):
```bash
npx -y wrangler login
```
Luego despliega con **un solo comando** según tu plan de Cloudflare:
- **Plan gratuito ($0/mes):**
  ```bash
  npx -y wrangler deploy
  ```
- **Plan de pago ($5/mes):**
  ```bash
  npx -y wrangler deploy --var RELAY_TIER:paid
  ```

Wrangler aprovisiona automáticamente los SQLite Durable Objects (`RoomDurableObject` y `DirectoryDurableObject`) e imprime tu URL personal (por ejemplo, `https://streamsync-relay.<your-name>.workers.dev`).

#### 5. Conecta StreamSync
Copia tu nueva URL `*.workers.dev` y pégala en **Relay origin** (y **Directory relay**) dentro del panel de StreamSync. ¡Cualquier enlace de invitación que copies ahora utilizará automáticamente tu relay privado!

## Integraciones para streamers (Discord, bots de chat y Streamer.bot / SAMMI)

### Webhooks privados de Discord

Los anfitriones pueden pegar una URL de webhook de Discord en **Host Settings → Discord Webhook URL (optional)** (créala en tu servidor mediante *Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL*). Cuando el anfitrión en vivo cambia de pista, StreamSync publica un embed **🎵 Now Playing** en tu Discord con:

- El título y el artista de la pista
- La miniatura del álbum de YouTube
- El color de acento de tu sala como color del embed
- Un enlace **Listen in Sync** directamente a la aplicación web (`?room=<id>`)

Garantías de privacidad y seguridad:

- **Una publicación por cada 10 segundos por sala** — los cambios de pista rápidos no pueden saturar tu canal.
- **Las menciones son imposibles** — los embeds se envían con `allowed_mentions: { parse: [] }` y todo el texto de las pistas se limpia de símbolos `@`, por lo que un título de canción como `@everyone remix` nunca puede notificar a nadie.
- **La URL del webhook nunca sale del almacenamiento privado del relay** — no forma parte de los paquetes de estado de la sala, de `state.json` ni de las transmisiones WebSocket, y los oyentes no pueden leerla.
- **Validación estricta de URLs (prevención de SSRF)** — solo se aceptan URLs `https://discord.com/api/webhooks/...` y `https://discordapp.com/api/webhooks/...`; cualquier otra cosa se rechaza. Borrar el campo desactiva las publicaciones del webhook de inmediato.

### Endpoint para bots de chat: `!song` / `!next`

El relay expone un endpoint público de solo lectura para bots de chat (Nightbot, StreamElements, Fossabot, Carl-bot o cualquier otra cosa que pueda obtener una URL):

```
GET https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next
```

- **Predeterminado (JSON):** `{ live, room, now_playing, up_next, queue_count, suggestion_count, join_url }` — en caché 3 segundos en el edge, con CORS habilitado.
- **`?format=text`:** una única línea de texto sin formato como `Now Playing: Song by Artist | Up Next: Another Song | Join: https://...` (se eliminan saltos de línea, caracteres de control y símbolos `@`) — perfecto para salidas de comandos.

Ejemplos de comandos para bots:

| Bot | Comando |
| --- | --- |
| **Nightbot** | `$(urlfetch https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next?format=text)` |
| **StreamElements** | Comando de API personalizado que apunta a la misma URL (`!song`, `!next`) |
| **Fossabot / Carl-bot** | `$customapi[...]` / comando personalizado con el endpoint de texto |

### API de cola autenticada por el anfitrión (Streamer.bot / SAMMI)

Las herramientas que no pueden mantener un WebSocket — acciones de Streamer.bot, mazos de SAMMI, scripts personalizados — pueden añadir elementos a la cola mediante HTTP sin más usando la clave del relay de la sala (`sha256(<master secret>:relay)`, la misma clave con la que el complemento se autentica):

```
POST https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/queue
Authorization: Bearer <relay-key>
Content-Type: application/json

{ "video_id": "dQw4w9WgXcQ", "title": "Track name", "artist": "Artist", "duration_s": 212 }
```

El relay valida el id del vídeo, aplica el límite de la cola de 25 elementos y el ajuste de duración máxima de pista del anfitrión (las mismas reglas que al añadir pistas a la cola desde la aplicación), y luego retransmite la cola actualizada a todos los oyentes. Las claves no válidas o ausentes se rechazan con `401`/`403`.

## Extensiones del navegador (Chromium y Firefox MV3)

Ambas extensiones comparten un único árbol de código fuente MV3 en `extension/` y se compilan con scripts de Node sin dependencias:

- **Firefox (`dist-firefox/`):** ejecuta `node scripts/build-firefox.mjs`. Copia `extension/` tal cual (conservando `browser_specific_settings` y la barra lateral de Firefox), valida el manifiesto, genera una versión sin comprimir en `dist-firefox/` y empaqueta tanto un `.zip` como un `.xpi` instalable en `dist-releases/`.
  - **Cargar descomprimido:** abre `about:debugging#/runtime/this-firefox`, haz clic en **Load Temporary Add-on…** y elige `extension/manifest.json` (o el manifiesto dentro de `dist-firefox/`). Para una instalación local permanente, establece `xpinstall.signatures.required` en `false` en `about:config` e instala el `.xpi` manualmente.
- **Chromium (`dist-chromium/`):** ejecuta `node scripts/build-chromium.mjs`. Transforma el manifiesto de Firefox en un manifiesto MV3 de Chromium (background con service worker, panel lateral en lugar de barra lateral), genera una versión sin comprimir en `dist-chromium/` y empaqueta un `.zip` en `dist-releases/`.
  - **Cargar descomprimido:** abre `chrome://extensions`, activa el **modo Desarrollador**, haz clic en **Cargar descomprimido** y selecciona la carpeta `dist-chromium/`.

Ambas compilaciones son directorios de salida ignorados por git; las versiones empaquetadas en `dist-releases/` (por ejemplo, `streamsync-firefox-extension-v2.2.2.zip` / `.xpi`, `streamsync-chromium-extension-v2.2.2.zip`) son las que entregas a los usuarios.

## Novedades de v2.2.2

- **Paridad total con Pear Desktop (`plugin/stream-sync/`):** incorpora el importador de URLs de listas de reproducción de YouTube y YouTube Music (`…?list=PL…` / `OLAK…`), instantáneas persistentes de la cola del anfitrión entre alternancias **Host → Off → Host**, **Clear Queue**, insignia compartida de lista de reproducción activa, lista de pistas **Played this session** plegable y despacho de cola a ritmo HTTP con reintento de espejo obsoleto en Pear Desktop.
- **Controles del panel de inicio y de la superposición de bienvenida:** se añadieron **Open Panel on Startup** (panel y menú) y **Don't show welcome overlay on startup** (persistente entre inicios).
- **Traspaso a la PWA de la extensión:** se añadió un botón siempre visible **Open Web PWA ↗** tanto en el modo Anfitrión como en el modo Oyente para un traspaso instantáneo a la PWA web/móvil.

## Novedades de v2.2.1

- **Importador de URLs de listas de reproducción de YouTube y YouTube Music:** pega un enlace de lista de reproducción (`…?list=PL…` / `OLAK…`) y StreamSync resuelve cada pista con progreso de carga en vivo, un botón **Clear Queue** y persistencia automática de la cola — tu cola importada sobrevive a alternar el anfitrión **Off → On** sin perder su posición.
- **Insignia compartida de lista de reproducción activa:** una insignia en la interfaz de la sala muestra la lista de reproducción actualmente activa del anfitrión en Chromium, Firefox y la PWA web, para que los oyentes puedan abrirla en YouTube / YouTube Music o guardarla en su propia biblioteca con un clic.
- **Historial de sesiones ("Copy Tracklist"):** tanto las extensiones del navegador como la PWA web llevan un historial continuo de todo lo reproducido en la sala, con un botón **Copy Tracklist** que copia toda la sesión como texto para publicaciones en Discord, notas de VOD o setlists.
- **Traspaso automático fluido de la PWA web a la extensión:** cuando una pista está restringida por edad o bloqueada para incrustar, abrirla desde la PWA web traspasa automáticamente a la extensión instalada — configura el modo Oyente en la misma sala y vuelve automáticamente a la PWA web cuando termine la pista. El traspaso también desactiva automáticamente la reproducción automática de YouTube (para que el anfitrión mantenga el control), admite apodos de oyentes, refleja al instante las alternancias del anfitrión en vivo y añade una superposición guía de inicio que puedes activar desde el panel.

## Novedades de v2.2

- **Webhooks privados de Discord:** los anfitriones pueden añadir una URL de webhook opcional de Discord en Host Settings (`type="password"`, validada contra SSRF, almacenada privadamente en el relay) para publicar embeds `🎵 Now Playing` con la portada del álbum y un enlace `Listen in Sync` al cambiar de pista (cooldown de 10 s por sala, menciones `@` eliminadas).
- **Endpoint para bots de chat (`!song` / `!next`):** endpoint público `GET /room/<room-id>/next` que devuelve JSON o texto sin formato con `?format=text` para Nightbot, StreamElements, Fossabot y Carl-bot.
- **API de cola autenticada por el anfitrión:** endpoint `POST /room/<room-id>/queue` con autenticación Bearer que permite a Streamer.bot, SAMMI y las recompensas de Channel Points de Twitch encolar pistas mediante HTTP sin más.

## Novedades de v2.0

- **Letras sincronizadas (LRCLIB):** cuando el anfitrión cambia de pista, los oyentes obtienen letras con marcas de tiempo de [lrclib.net](https://lrclib.net) y una tarjeta plegable de **Lyrics** resalta la línea activa al ritmo de la reproducción. La tarjeta se oculta cuando una pista no tiene letra; los resultados se almacenan en caché por pista. Las superposiciones de OBS pueden mostrar lo mismo añadiendo `&lyrics=1` a la URL de la superposición.
- **Modo concentración:** el botón **Focus** (en la fila de acciones de la sala) oculta la cola, las sugerencias, la transmisión incrustada, el historial de sesiones y los controles de volumen — dejando solo Now Playing, las píldoras de estado, Mute/Snap y las reacciones flotantes. Tu elección se recuerda en el dispositivo.
- **Atajos de teclado** (lado del oyente, ignorados mientras se escribe en un campo):
  - `M` — silenciar/activar el audio de la reproducción
  - `S` — volver a la posición del anfitrión
  - `1`–`9` — enviar las nueve reacciones con emojis (`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`, en orden)
- **Color de acento de la sala:** los anfitriones pueden establecer un color de acento hexadecimal opcional (por ejemplo, `#ff6b6b`) en los ajustes de la cola; tiñe la interfaz de la sala para todos los oyentes y la superposición de OBS. Borrar el campo restaura el tema predeterminado.
- **Silenciar remitente:** haz clic en la insignia "añadido por" de un elemento de la cola para silenciar localmente a ese remitente — sus reacciones flotantes dejan de aparecer para ti (se almacena por dispositivo, nunca se transmite).
- **Importación masiva a la cola (anfitrión):** en Host Queue Settings, abre **Bulk import** y pega hasta 25 URLs de YouTube / YouTube Music o líneas `Artist - Title`; cada línea se resuelve y se añade a la cola. Las listas de reproducción de Spotify pueden convertirse primero en enlaces de YouTube con herramientas gratuitas como [TuneMyMusic](https://www.tunemymusic.com) o [Soundiiz](https://soundiiz.com).
- **Importación de listas de reproducción (anfitrión):** abre **Import a YouTube playlist** en la pestaña Queue y pega un enlace de lista de reproducción pública o no listada (`…?list=PL…` / `OLAK…`) — se analizan hasta 100 pistas directamente desde la página de la lista, opcionalmente reemplazando la cola actual, y la primera pista comienza a reproducirse de inmediato si no hay nada reproduciéndose. Los mixes personalizados / listas de radio (`RD…`) se rechazan.

## Estructura del repositorio

| Ruta | Qué es |
| --- | --- |
| `plugin/stream-sync/` | Complemento para Pear Desktop (interfaz del panel, acciones del menú, configuración, ciclo de vida de la conexión) |
| `extension/` | Código fuente compartido de la extensión del navegador MV3 (sabor Firefox; transformado para Chromium en tiempo de compilación) |
| `scripts/build-chromium.mjs` / `scripts/build-firefox.mjs` | Scripts de compilación sin dependencias que generan `dist-chromium/`, `dist-firefox/` y las versiones empaquetadas en `dist-releases/` |
| `relay/` | Relay de Cloudflare Worker + salas y directorio con Durable Objects (`wrangler.jsonc`) |
| `wrangler.web.jsonc` | Configuración de Cloudflare Workers para el despliegue de la PWA web (se despliega con `wrangler deploy -c wrangler.web.jsonc`) |
| `bridge/src/index.ts` | Puente CLI headless que se comunica con el servidor de API local de Pear Desktop |
| `shared/protocol.ts` | Protocolo de red compartido por el complemento, el relay y el puente (SPEC.md §4A) |
| `web/` | PWA instalable de oyente web para iOS, Android y escritorio (`https://streamsync-web.streamsync-app.workers.dev`) |
| `docs/index.html` | Página de aterrizaje de invitación para GitHub Pages (`?room=<id>&relay=<origin>`) |

## Pear Desktop Plugin

1. Copia o enlaza simbólicamente `plugin/stream-sync` en el directorio de complementos de Pear Desktop.
2. Activa **StreamSync** desde el menú de complementos.
3. En el panel:
   - Elige el modo **Host** u **Listener** y un ID de sala (`a–z`, `0–9`, `-`, `_`; 3–32 caracteres).
   - El relay apunta por defecto a la instancia comunitaria
     `https://streamsync-relay.streamsync-app.workers.dev`. Apúntalo a tu propio
     relay (o a `http://127.0.0.1:8787` para desarrollo local) en Settings si es necesario.
   - Los anfitriones pueden alternar **Stream Mode** (aplica un desfase de −2,5 s para que los oyentes vayan
     2,5 s por detrás de la posición en vivo del anfitrión y coincida con el retardo de las transmisiones de Discord/Twitch) y **List in public directory**
     con una etiqueta de género. Los anfitriones también pueden pegar un **enlace de invitación de Discord** opcional
     (`https://discord.gg/...`), que los oyentes web ven como un botón **Join Discord ↗**.
4. Invita a otros con **Copy Invite Link** — genera
   `https://marijuanjii.github.io/streamsync/?room=<id>&relay=<origin>`, que abre la página de unión
   (`docs/index.html`) que traspasa a Pear Desktop mediante un enlace directo `pear://`,
   con alternativas de copiar al portapapeles para la configuración manual.
5. **Join Random Room** (botón del panel o acción del menú) elige una sala en vivo aleatoria del
   directorio público, respetando el filtro de género activo, y se une a ella como oyente.
6. **Now Playing en vivo y controles** — muestra la portada de la pista activa, la barra de progreso, la insignia con el número de oyentes (`🎧 N listening`), **Play/Pause**, **Mute**, **Invite** y un botón de recuperación **Snap back to Host** que se oculta automáticamente cuando está en pausa o fuera de sincronización.
7. **Sugerencias de pistas del oyente y cola colaborativa** — los anfitriones pueden activar **Allow Listener Suggestions** para propuestas de pista una a una, u **Allow Up-Next Queue (Listener Voting)** + **Auto-play Top Queued Track** para una cola en vivo con votación.
8. **Reacciones en vivo y grabador de setlists de VOD** — envía reacciones flotantes con emojis (`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`), graba setlists de VOD con marcas de tiempo (`setlist.json` + capítulos de YouTube) y recibe orientación automática si el relay comunitario compartido alcanza su límite gratuito diario.
9. **Enlaces directos con 1 clic** — abrir una URI `pear://join?...` o `youtubemusic://join?...` lanza Pear Desktop directamente en modo Oyente en esa sala.

## CLI Bridge (headless / avanzado)

El puente se comunica con el servidor de API integrado de Pear Desktop en `127.0.0.1:26538`:

```sh
npx tsx bridge/src/index.ts --mode host --room <id> [--relay <origin>] [--key <master_secret>] [--offset 0]
npx tsx bridge/src/index.ts --mode listener --room <id> [--relay <origin>] [--key <master_secret>] [--offset -2.5]
```

`--relay` apunta por defecto al relay comunitario anterior; `http://127.0.0.1[:port]` y
`http://localhost[:port]` se aceptan solo para desarrollo local. Un token de la API de Pear puede
pasarse con `--pear-token` o con las variables de entorno `PEAR_API_TOKEN` / `PEAR_TOKEN`.

## Resumen de la arquitectura

- **Relay** — un Cloudflare Worker que valida las reivindicaciones de sala y los paquetes de estado,
  los sirve por WebSocket (`/ws`) con respaldo de sondeo HTTP, y mantiene un Durable Object
  de directorio público (listar/deslistar salas por etiqueta).
- **Salas** — cada sala es un Durable Object que conserva la última reivindicación del anfitrión y el
  paquete de estado; los anfitriones publican guiados por eventos (inmediato al cambiar de pista / reproducir /
  pausar, seek con debounce, keepalive de 45 s), y los oyentes reciben las actualizaciones por WS.
- **Autenticación** — las claves por sala se derivan como `sha256(master_secret + ":relay")`, por lo que el
  secreto maestro de una sala nunca viaja al relay en forma sin procesar y salas distintas
  obtienen claves independientes.
- **Sincronización del oyente** — estimación del desfase del reloj basada en RTT más corrección de deriva
  en tres niveles con histéresis: por debajo de 1,5 s se ignora, entre 1,5–4,0 s se aplica un suave
  ajuste de velocidad (0,95×/1,05×) hasta quedar dentro de 0,3 s, y los saltos mayores hacen un seek forzado.
- **Stream Mode** — los anfitriones aplican un desfase de −2,5 s para que los oyentes vayan 2,5 s por detrás del anfitrión,
  alineando el audio con el retardo de las transmisiones de Discord/Twitch.

- **Protección de audio dual en iOS** — las transmisiones incrustadas se silencian automáticamente en iPhone/iPad para que Safari en iOS siga reproduciendo el audio de la banda sonora sincronizada sin interrupciones (usa **Join Discord ↗** para voz + música simultáneas en móvil).

## Seguridad y privacidad

- **Claves de sala con exposición cero** — los secretos de las salas nunca viajan por la red; el cliente deriva un token SHA-256 por sala (`sha256(master_secret + ":relay")`) antes de autenticarse con el relay.
- **Conexiones remotas cifradas** — los relays remotos exigen estrictamente `https://` / `wss://` (`http://` sin procesar está restringido a `localhost` / `127.0.0.1` para desarrollo local).
- **Validación estricta de incrustaciones y cargas** — las transmisiones incrustadas en vivo se restringen a dominios HTTPS oficiales (`twitch.tv`, `youtube.com`, `youtu.be`, `kick.com`), y todas las entradas JSON de WebSocket/VOD se validan contra un esquema.
- **Protección contra abusos y cuotas** — el límite de velocidad por conexión y la moderación autenticada por el anfitrión protegen las salas públicas y mantienen los relays del nivel gratuito dentro de los límites diarios de solicitudes.
- **Webhooks privados, nunca transmitidos (v2.2)** — las URLs de webhook de Discord solo existen en el almacenamiento privado del Durable Object de la sala: nunca se incluyen en los paquetes de estado, `state.json` ni en las transmisiones WebSocket. Las URLs entrantes deben coincidir con una lista estricta `https://discord.com/api/webhooks/...` (prevención de SSRF), los embeds salientes desactivan el análisis de menciones (`allowed_mentions: { parse: [] }`) con el texto de las pistas limpio de `@`, y el endpoint público `/room/:id/next` expone solo metadatos de la pista en reproducción — nunca credenciales.
- **Refuerzo de v2.3–v2.4** — una suite de pruebas adversariales que busca romperlo todo (break-it tests) protege cada versión; los cuerpos de solicitud JSON excesivamente grandes se limitan en el edge; los check-ins del directorio tienen límite de velocidad por IP y por sala; el chat efímero de la sala elimina las menciones con @ y los caracteres de control y nunca se almacena; y una CSP reforzada gobierna los CDNs de emotes de BTTV/7TV.

## Página de invitación / dominio personalizado

`docs/index.html` es una página estática autocontenida pensada para GitHub Pages (o cualquier
alojamiento estático). Lee `?room=` y `?relay=`, valida ambos con las mismas reglas
que utiliza el complemento, ofrece un botón **Listen in Web / PWA** de un toque junto a un enlace directo `pear://join?...` hacia Pear Desktop, y recurre
a los botones Copy Room ID / Copy Relay Origin con instrucciones de configuración manual.

Los enlaces de invitación apuntan al sitio de GitHub Pages en vivo en [`https://marijuanjii.github.io/streamsync`](https://marijuanjii.github.io/streamsync), que se sirve directamente desde este directorio `docs/`.
