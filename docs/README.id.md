# StreamSync

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Install_Now-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) [![Firefox Add-ons](https://img.shields.io/badge/Firefox_Add--ons-Install_Now-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

> **Listing Resmi di Toko:** [Chrome Web Store](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) · [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

**Bahasa:** [English](../README.md) · [Deutsch](README.de.md) · [Español](README.es.md) · [Français](README.fr.md) · **Bahasa Indonesia** · [日本語](README.ja.md) · [한국어](README.ko.md) · [Português (BR)](README.pt-BR.md) · [Русский](README.ru.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

Pemutaran tersinkron di seluruh **Firefox (YouTube & YouTube Music)**, **Pear Desktop**, **PWA Web/Seluler (iOS & Android)**, dan **OBS Studio**: satu orang menjadi host, semua lainnya mengikuti melalui relay Cloudflare Workers yang ringan dengan koreksi selisih jam otomatis. StreamSync langsung melayani dua kasus penggunaan: sesi mendengarkan YouTube / YouTube Music yang sepenuhnya tersinkron, serta ruang multi-stream langsung yang menanamkan stream Twitch / YouTube Live / Kick di samping musik.

[![StreamSync — Phase-Locked Waveform](https://raw.githubusercontent.com/MarijuanJii/streamsync/main/web/hero-waveform.svg)](https://streamsync-web.streamsync-app.workers.dev/)

*StreamSync is an independent open-source project and is not affiliated with, endorsed by, or sponsored by YouTube, Google, YouTube Music, Twitch, Kick, Discord, BetterTTV, or 7TV.*

## Unduhan & Penyiapan Cepat (Windows, macOS, Linux & Seluler)

- **1. PWA Web & Seluler — Tanpa Instalasi (iOS, Android, Chrome, Edge, Brave):**
  - Buka [**https://streamsync-web.streamsync-app.workers.dev**](https://streamsync-web.streamsync-app.workers.dev) di browser mana pun dan langsung bergabung ke ruang mana pun.
- **2. Chrome Web Store & Firefox Add-ons:**
  - **Firefox (Desktop & Android):** unduh `streamsync-firefox-extension-v2.2.2.zip` / `.xpi` dari [**halaman Releases**](https://github.com) (atau muat `extension/manifest.json` melalui `about:debugging`). Berfungsi langsung di `https://music.youtube.com` dan `https://www.youtube.com` di Windows, macOS, Linux, dan Firefox untuk Android dengan sinkronisasi Host/Pendengar penuh, Ruang Tersimpan (daftar teman dengan badge status langsung), Antrean Kolaboratif, Reaksi Langsung, dan Firefox Sidebar yang dapat disematkan.
  - **Chromium (Chrome, Edge, Brave, Opera — MV3):** unduh `streamsync-chromium-extension-v2.2.2.zip` dari [**halaman Releases**](https://github.com), ekstrak, lalu di `chrome://extensions` aktifkan **Developer mode** dan klik **Load unpacked** pada folder hasil ekstraksi (lihat [Ekstensi Browser](#browser-extensions-chromium--firefox-mv3) di bawah untuk membangun dari sumber). Sinkronisasi Host/Pendengar, pengimpor daftar putar, badge daftar putar aktif, dan riwayat sesi yang sama dengan build Firefox.
- **3. Plugin Pear Desktop (Windows, macOS & Linux):**
  - Unduh `stream-sync-pear-plugin-v2.2.2.zip` dari [**halaman Releases**](https://github.com), ekstrak folder `stream-sync/` ke direktori `src/plugins/` Pear Desktop, lalu bangun Pear Desktop (`pnpm dist`).
- **4. Jembatan CLI Headless:**
  - Jalankan sinkronisasi tanpa GUI apa pun terhadap API lokal Pear Desktop — lihat [Bridge CLI](#bridge-cli-headless--advanced) di bawah.

## Sorotan v2.3.x – v2.4.0

- **v2.4.0 — Pembatasan laju check-in direktori:** relay kini membatasi laju check-in direktori (per IP dan per ruang), memperkuat penemuan ruang publik terhadap penyalahgunaan.
- **v2.4.0 — Pesan ruang sementara kendali host:** mode terbuka / lambat / nonaktif ditambah kata yang diblokir, tanpa penyimpanan sama sekali — pesan ruang tidak pernah disimpan.
- **v2.4.0 — Emote BTTV/7TV bersama:** dirender secara inline di obrolan dan sebagai reaksi melayang di atas panggung Now-Playing serta overlay OBS, dengan CSP yang diperketat untuk CDN emote.
- **v2.4.0 — Kunci kotak stream ruang offline:** ruang offline kini menampilkan "Host this room to load a synced multi-stream" alih-alih embed yang kedaluwarsa.
- **v2.4.0 — First paint lebih cepat:** pra-cache ikon dan karya hero oleh service-worker.
- **v2.3.x — Kustomisasi Studio Tema:** slider Brightness / Blur / Glass Opacity, 4 preset sekali ketuk, preset Latar Belakang Ruang, dan Ikuti Tema Ruang Host.
- **v2.3.x — Tautan Multi-Stream:** pil pemilih YouTube / Twitch / Kick di samping musik yang tersinkron.
- **v2.3.x — Putar Ulang VOD, Ruang Tersimpan, antrean terkunci tip berbayar & federasi direktori.**

## Pendamping PWA Web & Seluler (iOS, Android, & Web)

Tanpa perlu instalasi—teman tanpa Pear Desktop atau pendengar di iPhone, iPad, atau Android dapat bergabung ke ruang publik maupun privat mana pun langsung di browser mereka atau menginstal StreamSync sebagai aplikasi:

- **Buka Aplikasi Web:** [https://streamsync-web.streamsync-app.workers.dev](https://streamsync-web.streamsync-app.workers.dev)
- **Instal di iOS (Safari):** Buka tautan di atas, ketuk **Bagikan**, dan pilih **Tambahkan ke Layar Utama**. *(Catatan: Safari iOS hanya mengizinkan satu sumber audio aktif pada satu waktu, jadi embed stream dibisukan secara otomatis di iOS — gunakan **Join Discord ↗** untuk membuka aplikasi Discord native agar suara + musik berjalan bersamaan.)*
- **Instal di Android (Chrome / Firefox):** Buka tautan di atas, ketuk **⋮**, dan pilih **Instal app** (atau **More → Add app to Home screen** di Firefox — Firefox di Android mendukung keluaran audio ganda simultan langsung dari satu tab, sementara Samsung Sound Assistant / Multi sound atau split-screen juga memungkinkan browser Android lain mencampur audio stream atau Discord).
- **Browser Desktop (Firefox / Chrome / Edge / Brave):** Semua browser desktop mendukung keluaran audio ganda penuh secara native (embed stream + musik tersinkron + Discord). **Firefox** terbaik untuk sinkronisasi latar belakang saat bermain game karena tidak menekan timer latar belakang secara agresif (klik kanan tab → **Pin Tab**, atau opsional gunakan ekstensi [PWAsForFirefox](https://github.com/filips123/PWAsForFirefox) untuk jendela mandiri). Di **Chrome, Edge, atau Brave**, klik ikon **Instal** di bilah alamat untuk jendela mandiri dan biarkan tetap tidak diminimalkan atau aktifkan **Jaga Layar Tetap Aktif** untuk menghindari penekanan tab latar belakang.
- **Fitur:** Direktori Publik Bersama dengan penyaringan genre dan **Gabung Acak**, bergabung langsung melalui ID Ruang & tautan undangan, sinkronisasi jam RTT + koreksi drift tiga tingkat, metadata Media Session di layar kunci, sakelar **Jaga Layar Tetap Aktif**, **Reaksi Emoji** langsung, voting **Antrean Berikutnya**, **Saran Lagu**, notifikasi **Beri tahu saat live**, undangan **Salin untuk Discord**, **Riwayat Track Sesi** dengan daftar lagu yang dapat disalin, tautan dalam **Buka di Pear Desktop ↗**, pil pemulihan kesehatan audio, **Putar Ulang Soundtrack VOD** (`vod.html`), dan tambahan v2.0 di bawah.

## Menyalakan Relay Cloudflare Anda Sendiri (Panduan Ramah Pemula)

Secara default, StreamSync menggunakan relay komunitas bersama (`https://streamsync-relay.streamsync-app.workers.dev`). Jika Anda menyelenggarakan watch-party atau stream berskala besar, menyiapkan relay Cloudflare pribadi Anda sendiri memakan waktu sekitar 5–10 menit dan menghindari batas harian bersama.

### Tingkatan Relay & Skalabilitas

| Tingkatan | Biaya | Kapasitas / Cocok untuk | Catatan |
| --- | --- | --- | --- |
| **Relay komunitas bersama** (default) | $0 | Grup teman & stream kecil | Kuota Cloudflare Workers Free yang digunakan bersama — hingga 95K permintaan/hari; `state.json` di-edge-cache (`max-age=2, stale-while-revalidate=3`); Supporter Pass melewati batas ini. Cukup untuk mendengarkan sehari-hari, tetapi acara publik yang sangat ramai dapat mengurasnya |
| **Sidecar self-hosted gratis + Cloudflare Tunnel** | $0/bulan | 1.500–5.000+ penonton simultan, 24/7 | Jalankan sidecar relay Anda sendiri dan ekspos melalui terowongan `cloudflared` |
| **Relay Anda sendiri di Workers Free** | $0 | Stream ukuran menengah & watch-party rutin | 100.000 permintaan/hari di akun Anda sendiri + SQLite Durable Objects (otomatis menggunakan polling HTTP jika sebuah ruang menjadi ramai) |
| **Workers Paid** (`RELAY_TIER=paid`) | $5/bulan | Stream publik besar & ruang yang selalu aktif | 10 juta permintaan/bulan — menjaga semua orang tetap di WebSocket real-time dan menaikkan batas laju per-socket. Atur `RELAY_TIER=paid` (lihat langkah penerapan di bawah) untuk mengaktifkannya |
| **Tingkatan Streamer Besar** | $5/bulan (Workers Paid) atau $5–$10/bulan (VPS) | 10K–50K+ penonton simultan | Workers Paid menghilangkan plafon permintaan tier gratis; `state.json` yang di-edge-cache menyerap lalu lintas poll |

### Opsi A: Penerapan Browser Sekali Klik (Tanpa Koding atau Terminal)

Siapa pun dapat menyiapkan relay pribadi mereka sendiri dalam sekitar 5–10 menit hanya dengan browser web:

1. **Daftar dua akun gratis terlebih dahulu:**
   - Buat akun GitHub gratis di [github.com](https://github.com) (Cloudflare menggunakannya untuk menyimpan salinan relay Anda).
   - Buat akun Cloudflare gratis di [cloudflare.com](https://cloudflare.com) dan pilih nama `*.workers.dev` gratis Anda saat diminta.
2. **Klik tombol penerapan di bawah:**

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/MarijuanJii/streamsync/tree/main/relay)

3. **Ikuti petunjuk yang muncul:** Otorisasi GitHub saat diminta, biarkan semua pengaturan default apa adanya, dan klik **Deploy**.
   - *(Hanya jika Anda membayar Cloudflare $5/bulan untuk paket Workers Paid)*: Setelah penerapan, buka proyek `streamsync-relay` Anda di Cloudflare → **Settings → Variables and Secrets**, klik **Edit** di samping `RELAY_TIER`, dan ubah `free` menjadi `paid`.
4. **Salin tautan Anda ke StreamSync:** Saat Cloudflare selesai, salin tautan `https://streamsync-relay.<your-name>.workers.dev` Anda dan tempelkan ke **Asal relay** (dan **Relay direktori**) di dalam StreamSync.

### Opsi B: Penerapan Melalui Terminal (Windows, macOS, & Linux)

#### 1. Instal Prasyarat
- **Node.js (Wajib):** Unduh dan instal versi LTS dari [nodejs.org](https://nodejs.org).
- **Git (Opsional):** Instal dari [git-scm.com](https://git-scm.com), atau cukup klik **Code -> Download ZIP** di halaman GitHub ini dan ekstrak.

#### 2. Buat Akun Cloudflare Gratis
- Daftar di [https://cloudflare.com](https://cloudflare.com). Subdomain `*.workers.dev` gratis disertakan secara otomatis—Anda tidak perlu membeli domain.

#### 3. Buka Terminal Anda di Folder Relay
- **Windows:** Buka folder `streamsync` hasil ekstraksi, klik bilah alamat di bagian atas, ketik `powershell`, dan tekan **Enter**.
- **macOS / Linux:** Buka Terminal dan `cd` ke folder `streamsync` yang Anda unduh.

Masuk ke folder `relay`:
```bash
cd relay
```

#### 4. Masuk dan Terapkan
Pertama, masuk ke Cloudflare (membuka browser Anda—klik **Allow**):
```bash
npx -y wrangler login
```
Kemudian terapkan dengan **satu perintah** yang sesuai dengan paket Cloudflare Anda:
- **Paket gratis ($0/bulan):**
  ```bash
  npx -y wrangler deploy
  ```
- **Paket berbayar ($5/bulan):**
  ```bash
  npx -y wrangler deploy --var RELAY_TIER:paid
  ```

Wrangler secara otomatis menyediakan SQLite Durable Objects (`RoomDurableObject` dan `DirectoryDurableObject`) dan mencetak URL pribadi Anda (mis., `https://streamsync-relay.<your-name>.workers.dev`).

#### 5. Hubungkan StreamSync
Salin URL `*.workers.dev` baru Anda dan tempelkan ke **Asal relay** (dan **Relay direktori**) di dalam panel StreamSync. Setiap tautan undangan yang Anda salin kini akan otomatis menggunakan relay pribadi Anda!

## Integrasi Streamer (Discord, Bot Obrolan & Streamer.bot / SAMMI)

### Webhook Discord Pribadi

Host dapat menempelkan URL webhook Discord ke **Host Settings → Discord Webhook URL (optional)** (buat satu di server Anda melalui *Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL*). Saat host langsung mengganti lagu, StreamSync memposting embed **🎵 Now Playing** ke Discord Anda dengan:

- Judul dan artis lagu
- Thumbnail album YouTube
- Warna aksen ruang Anda sebagai warna embed
- Tautan **Listen in Sync** langsung ke aplikasi web (`?room=<id>`)

Pengamanan privasi & keamanan:

- **Satu kiriman per 10 detik per ruang** — pergantian lagu beruntun tidak dapat membanjiri kanal Anda.
- **Mention mustahil dilakukan** — embed dikirim dengan `allowed_mentions: { parse: [] }` dan semua teks lagu dibersihkan dari simbol `@`, sehingga judul lagu seperti `@everyone remix` tidak akan pernah men-tag siapa pun.
- **URL webhook tidak pernah meninggalkan penyimpanan pribadi relay** — bukan bagian dari paket state ruang, `state.json`, atau siaran WebSocket, dan pendengar tidak dapat membacanya.
- **Validasi URL ketat (pencegahan SSRF)** — hanya URL `https://discord.com/api/webhooks/...` dan `https://discordapp.com/api/webhooks/...` yang diterima; selain itu ditolak. Mengosongkan kolom langsung menonaktifkan kiriman webhook.

### Endpoint Bot Obrolan: `!song` / `!next`

Relay mengekspos endpoint publik, hanya-baca untuk bot obrolan (Nightbot, StreamElements, Fossabot, Carl-bot, atau apa pun yang dapat mengambil URL):

```
GET https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next
```

- **Default (JSON):** `{ live, room, now_playing, up_next, queue_count, suggestion_count, join_url }` — di-cache 3 detik di edge, CORS aktif.
- **`?format=text`:** satu baris teks polos seperti `Now Playing: Song by Artist | Up Next: Another Song | Join: https://...` (baris baru, karakter kontrol, dan simbol `@` dibersihkan) — sempurna untuk keluaran perintah.

Contoh perintah bot:

| Bot | Perintah |
| --- | --- |
| **Nightbot** | `$(urlfetch https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next?format=text)` |
| **StreamElements** | Perintah API kustom yang menunjuk URL yang sama (`!song`, `!next`) |
| **Fossabot / Carl-bot** | `$customapi[...]` / perintah kustom dengan endpoint teks |

### API Antrean dengan Autentikasi Host (Streamer.bot / SAMMI)

Alat yang tidak dapat memegang WebSocket — aksi Streamer.bot, deck SAMMI, skrip kustom — dapat menambahkan item antrean melalui HTTP polos menggunakan kunci relay ruang (`sha256(<master secret>:relay)`, kunci yang sama yang digunakan plugin untuk autentikasi):

```
POST https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/queue
Authorization: Bearer <relay-key>
Content-Type: application/json

{ "video_id": "dQw4w9WgXcQ", "title": "Track name", "artist": "Artist", "duration_s": 212 }
```

Relay memvalidasi id video, menegakkan batas antrean 25 item dan pengaturan panjang lagu maksimum host (aturan yang sama dengan penambahan antrean dalam aplikasi), lalu menyiarkan ulang antrean yang diperbarui ke setiap pendengar. Kunci yang tidak valid atau hilang ditolak dengan `401`/`403`.

## Ekstensi Browser (Chromium & Firefox MV3)

Kedua ekstensi berbagi satu pohon sumber MV3 di `extension/` dan dibangun dengan skrip Node tanpa dependensi:

- **Firefox (`dist-firefox/`):** jalankan `node scripts/build-firefox.mjs`. Skrip ini menyalin `extension/` apa adanya (mempertahankan `browser_specific_settings` dan Firefox Sidebar), memvalidasi manifest, menghasilkan build unpacked di `dist-firefox/`, dan mengemas `.zip` serta `.xpi` yang dapat diinstal ke `dist-releases/`.
  - **Muat sebagai unpacked:** buka `about:debugging#/runtime/this-firefox`, klik **Load Temporary Add-on…**, dan pilih `extension/manifest.json` (atau manifest di dalam `dist-firefox/`). Untuk instalasi lokal permanen, atur `xpinstall.signatures.required` ke `false` di `about:config` dan muat `.xpi` secara sideload.
- **Chromium (`dist-chromium/`):** jalankan `node scripts/build-chromium.mjs`. Skrip ini mengubah manifest Firefox menjadi manifest Chromium MV3 (latar belakang service-worker, side panel sebagai pengganti sidebar), menghasilkan build unpacked di `dist-chromium/`, dan mengemas `.zip` ke `dist-releases/`.
  - **Muat sebagai unpacked:** buka `chrome://extensions`, aktifkan **Developer mode**, klik **Load unpacked**, dan pilih folder `dist-chromium/`.

Kedua build adalah direktori keluaran yang di-gitignore; rilis yang dikemas di `dist-releases/` (mis. `streamsync-firefox-extension-v2.2.2.zip` / `.xpi`, `streamsync-chromium-extension-v2.2.2.zip`) adalah yang Anda serahkan kepada pengguna.

## Sorotan v2.2.2

- **Paritas Penuh Pear Desktop (`plugin/stream-sync/`):** Membawa Pengimpor URL Daftar Putar YouTube & YouTube Music (`…?list=PL…` / `OLAK…`), snapshot antrean host persisten lintas sakelar **Host → Off → Host**, **Bersihkan Antrean**, badge daftar putar aktif bersama, daftar lagu **Diputar sesi ini** yang dapat dilipat, dan pengiriman antrean berpacu HTTP dengan percobaan ulang mirror basi ke Pear Desktop.
- **Kontrol Panel Startup & Overlay Selamat Datang:** Menambahkan **Buka Panel Saat Startup** (panel & menu) dan **Jangan tampilkan overlay selamat datang saat startup** (tersimpan lintas peluncuran).
- **Alih Tangan Ekstensi ↔ PWA:** Menambahkan tombol **Open Web PWA ↗** yang selalu terlihat di mode Host maupun Pendengar untuk alih tangan instan ke PWA Web/Seluler.

## Sorotan v2.2.1

- **Pengimpor URL Daftar Putar YouTube & YouTube Music:** tempel tautan daftar putar (`…?list=PL…` / `OLAK…`) dan StreamSync menyelesaikan setiap lagu dengan progres pemuatan langsung, tombol **Bersihkan Antrean**, dan persistensi antrean otomatis — antrean yang Anda impor bertahan saat mengganti host **Off → On** tanpa kehilangan posisinya.
- **Badge Daftar Putar Aktif Bersama:** badge di UI ruang menampilkan daftar putar aktif host saat ini lintas Chromium, Firefox, dan PWA Web, sehingga pendengar dapat membukanya di YouTube / YouTube Music atau menyimpannya ke pustaka mereka sendiri dengan satu klik.
- **Riwayat Sesi ("Salin Daftar Lagu"):** kedua ekstensi browser dan PWA Web menyimpan riwayat berjalan dari semua yang diputar di ruang, dengan tombol **Salin Daftar Lagu** yang menyalin seluruh sesi sebagai teks untuk kiriman Discord, catatan VOD, atau setlist.
- **Alih Tangan Otomatis PWA Web → Ekstensi yang Mulus:** saat sebuah lagu dibatasi usia atau diblokir embed, membukanya dari PWA Web secara otomatis dialihkan ke ekstensi yang terinstal — mengonfigurasi mode Pendengar di ruang yang sama dan kembali otomatis ke PWA Web saat lagu selesai. Alih tangan juga menonaktifkan YouTube Autoplay secara otomatis (agar host tetap kendali), mendukung nama panggilan pendengar, mencerminkan sakelar host langsung seketika, dan menambahkan overlay panduan startup yang dapat Anda alihkan dari panel.

## Sorotan v2.2

- **Webhook Discord Pribadi:** Host dapat menambahkan URL webhook Discord opsional di Host Settings (`type="password"`, tervalidasi SSRF, disimpan secara pribadi di relay) untuk memposting embed `🎵 Now Playing` dengan sampul album dan tautan `Listen in Sync` saat ganti lagu (cooldown 10 detik per ruang, mention `@` dibersihkan).
- **Endpoint Bot Obrolan (`!song` / `!next`):** Endpoint `GET /room/<room-id>/next` publik yang mengembalikan JSON atau teks polos `?format=text` untuk Nightbot, StreamElements, Fossabot, dan Carl-bot.
- **API Antrean dengan Autentikasi Host:** Endpoint `POST /room/<room-id>/queue` dengan autentikasi Bearer yang memungkinkan Streamer.bot, SAMMI, dan Twitch Channel Point rewards mengantrekan lagu melalui HTTP polos.

## Sorotan v2.0

- **Lirik Tersinkron (LRCLIB):** saat host mengganti lagu, pendengar mengambil lirik berstempel waktu dari [lrclib.net](https://lrclib.net) dan kartu **Lirik** yang dapat dilipat menyoroti baris aktif seiring berjalannya pemutaran. Kartu ini menyembunyikan dirinya saat sebuah lagu tidak memiliki lirik; hasil di-cache per lagu. Overlay OBS dapat menampilkan hal yang sama dengan menambahkan `&lyrics=1` ke URL overlay.
- **Mode Fokus:** tombol **Fokus** (di baris aksi ruang) menyembunyikan antrean, saran, embed stream, riwayat sesi, dan kontrol volume — menyisakan Now Playing, pil status, Bisukan/Sinkron, dan reaksi melayang saja. Pilihan Anda diingat di perangkat.
- **Pintasan Papan Ketik** (sisi pendengar, diabaikan saat mengetik di kolom):
  - `M` — bisukan/bunyikan pemutaran
  - `S` — kembali ke posisi host
  - `1`–`9` — kirim sembilan reaksi emoji (`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`, berurutan)
- **Warna Aksen Ruang:** host dapat mengatur warna aksen heksadesimal opsional (mis. `#ff6b6b`) di pengaturan antrean; warna ini mewarnai UI ruang untuk setiap pendengar dan overlay OBS. Mengosongkan kolom memulihkan tema default.
- **Bisukan Pengirim:** klik badge "added by" pada item antrean untuk membisukan pengirim tersebut secara lokal — reaksi melayangnya berhenti muncul untuk Anda (disimpan per-perangkat, tidak pernah disiarkan).
- **Impor Antrean Massal (host):** di Host Queue Settings, buka **Bulk import** dan tempel hingga 25 URL YouTube / YouTube Music atau baris `Artist - Title`; setiap baris diselesaikan dan ditambahkan ke antrean. Daftar putar Spotify dapat dikonversi menjadi tautan YouTube terlebih dahulu dengan alat gratis seperti [TuneMyMusic](https://www.tunemymusic.com) atau [Soundiiz](https://soundiiz.com).
- **Impor Daftar Putar (host):** buka **Import a YouTube playlist** di tab Antrean dan tempel tautan daftar putar publik atau unlisted (`…?list=PL…` / `OLAK…`) — hingga 100 lagu diurai langsung dari halaman daftar putar, opsional mengganti antrean saat ini, dan lagu pertama langsung diputar saat tidak ada yang diputar. Mix / daftar radio yang dipersonalisasi (`RD…`) ditolak.

## Struktur Repositori

| Jalur | Isi |
| --- | --- |
| `plugin/stream-sync/` | Plugin Pear Desktop (UI panel, aksi menu, konfigurasi, siklus hidup koneksi) |
| `extension/` | Sumber ekstensi browser MV3 bersama (gaya Firefox; diubah untuk Chromium saat build) |
| `scripts/build-chromium.mjs` / `scripts/build-firefox.mjs` | Skrip build tanpa dependensi yang menghasilkan `dist-chromium/`, `dist-firefox/`, dan rilis terkemas di `dist-releases/` |
| `relay/` | Relay Cloudflare Worker + Durable Object untuk ruang dan direktori (`wrangler.jsonc`) |
| `wrangler.web.jsonc` | Konfigurasi Cloudflare Workers untuk penerapan PWA web (diterapkan via `wrangler deploy -c wrangler.web.jsonc`) |
| `bridge/src/index.ts` | Jembatan CLI headless yang berbicara dengan server API lokal Pear Desktop |
| `shared/protocol.ts` | Protokol wire yang digunakan bersama oleh plugin, relay, dan bridge (SPEC.md §4A) |
| `web/` | PWA pendengar web iOS, Android, dan desktop yang dapat diinstal (`https://streamsync-web.streamsync-app.workers.dev`) |
| `docs/index.html` | Halaman pendaratan undangan GitHub Pages (`?room=<id>&relay=<origin>`) |

## Plugin Pear Desktop

1. Salin atau buat symlink `plugin/stream-sync` ke direktori plugin Pear Desktop Anda.
2. Aktifkan **StreamSync** dari menu plugin.
3. Di panel:
   - Pilih mode **Host** atau **Listener** dan sebuah ID ruang (`a–z`, `0–9`, `-`, `_`; 3–32 karakter).
   - Relay secara default mengarah ke instance komunitas di
     `https://streamsync-relay.streamsync-app.workers.dev`. Arahkan ke relay Anda
     sendiri (atau `http://127.0.0.1:8787` untuk pengembangan lokal) di Settings jika perlu.
   - Host dapat mengganti **Stream Mode** (menerapkan offset −2,5 detik agar pendengar
     tertinggal 2,5 detik di belakang posisi langsung host untuk menyamakan dengan jeda stream Discord/Twitch) dan **List in public directory**
     dengan tag genre. Host juga dapat menempelkan **tautan undangan Discord** opsional
     (`https://discord.gg/...`), yang dilihat pendengar web sebagai tombol **Join Discord ↗**.
4. Undang orang lain dengan **Copy Invite Link** — ini menghasilkan
   `https://marijuanjii.github.io/streamsync/?room=<id>&relay=<origin>`, yang membuka halaman bergabung
   (`docs/index.html`) yang mengalihkan ke Pear Desktop melalui deep link `pear://`,
   dengan cadangan salin-ke-clipboard untuk penyiapan manual.
5. **Join Random Room** (tombol panel atau aksi menu) memilih ruang live acak dari
   direktori publik, mematuhi filter genre aktif, dan bergabung sebagai pendengar.
6. **Now Playing & Kontrol Langsung** — menampilkan sampul lagu aktif, bilah progres, badge jumlah pendengar (`🎧 N listening`), **Play/Pause**, **Senyapkan**, **Undang**, dan tombol pemulihan **Snap back to Host** yang tersembunyi otomatis setiap kali dijeda atau tidak sinkron.
7. **Saran Lagu Pendengar & Antrean Kolaboratif** — host dapat mengganti **Allow Listener Suggestions** untuk usulan lagu satu per satu atau **Allow Up-Next Queue (Listener Voting)** + **Auto-play Top Queued Track** untuk antrean yang divoting secara langsung.
8. **Reaksi Langsung & Perekam Setlist VOD** — kirim reaksi emoji melayang (`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`), rekam setlist VOD berstempel waktu (`setlist.json` + bab YouTube), dan dapatkan panduan otomatis jika relay komunitas bersama mencapai batas gratis hariannya.
9. **Deep Link Sekali Klik** — membuka URI `pear://join?...` atau `youtubemusic://join?...` langsung meluncurkan Pear Desktop ke mode Pendengar di ruang tersebut.

## Bridge CLI (Headless / Lanjutan)

Bridge berbicara dengan server API bawaan Pear Desktop di `127.0.0.1:26538`:

```sh
npx tsx bridge/src/index.ts --mode host --room <id> [--relay <origin>] [--key <master_secret>] [--offset 0]
npx tsx bridge/src/index.ts --mode listener --room <id> [--relay <origin>] [--key <master_secret>] [--offset -2.5]
```

`--relay` secara default mengarah ke relay komunitas di atas; `http://127.0.0.1[:port]` dan
`http://localhost[:port]` hanya diterima untuk pengembangan lokal. Token API Pear dapat
diberikan melalui `--pear-token` atau variabel lingkungan `PEAR_API_TOKEN` / `PEAR_TOKEN`.

## Ringkasan Arsitektur

- **Relay** — Cloudflare Worker yang memvalidasi klaim ruang dan paket state,
  melayaninya melalui WebSocket (`/ws`) dengan cadangan polling HTTP, dan memelihara
  Durable Object direktori publik (daftar/hapus daftar ruang berdasarkan tag).
- **Ruang** — setiap ruang adalah Durable Object yang menyimpan klaim host terbaru dan
  paket state; host menerbitkan secara event-driven (seketika saat ganti lagu / putar /
  jeda, seek dengan debounce, keepalive 45 detik), pendengar menerima pembaruan melalui WS.
- **Autentikasi** — kunci per ruang diturunkan sebagai `sha256(master_secret + ":relay")`, sehingga master secret
  sebuah ruang tidak pernah dikirim ke relay dalam bentuk polos dan ruang yang berbeda
  mendapatkan kunci yang independen.
- **Sinkronisasi pendengar** — estimasi offset jam berbasis RTT ditambah koreksi drift
  tiga tingkat dengan histeresis: di bawah 1,5 detik diabaikan, 1,5–4,0 detik menerapkan
  penyesuaian laju lembut (0,95×/1,05×) hingga dalam 0,3 detik, dan lompatan yang lebih besar melakukan hard-seek.
- **Stream Mode** — host menerapkan offset −2,5 detik agar pendengar tertinggal 2,5 detik di belakang host,
  menyelaraskan audio dengan jeda stream Discord/Twitch.

- **Proteksi Audio Ganda iOS** — embed stream dibisukan secara otomatis di iPhone/iPad agar Safari iOS tetap memutar audio soundtrack tersinkron tanpa gangguan (gunakan **Join Discord ↗** untuk suara + musik simultan di seluler).

## Keamanan & Privasi

- **Kunci Ruang Tanpa Eksposur** — rahasia ruang tidak pernah melintasi jaringan; klien menurunkan token SHA-256 per ruang (`sha256(master_secret + ":relay")`) sebelum diautentikasi dengan relay.
- **Koneksi Jarak Jauh Terenkripsi** — relay jarak jauh secara ketat mewajibkan `https://` / `wss://` (`http://` polos dibatasi ke `localhost` / `127.0.0.1` untuk pengembangan lokal).
- **Validasi Embed & Payload Ketat** — embed stream langsung dibatasi ke domain HTTPS resmi (`twitch.tv`, `youtube.com`, `youtu.be`, `kick.com`), dan semua input JSON WebSocket/VOD divalidasi terhadap skema.
- **Perlindungan Penyalahgunaan & Kuota** — pembatasan laju per-koneksi dan moderasi dengan autentikasi host melindungi ruang publik dan menjaga relay tier gratis dalam batas permintaan harian.
- **Webhook Pribadi, Tidak Pernah Disiarkan (v2.2)** — URL webhook Discord hanya berada di penyimpanan pribadi Durable Object ruang: tidak pernah disertakan dalam paket state, `state.json`, atau siaran WebSocket. URL masuk harus cocok dengan daftar izin ketat `https://discord.com/api/webhooks/...` (pencegahan SSRF), embed keluar menonaktifkan parsing mention (`allowed_mentions: { parse: [] }`) dengan teks lagu yang dibersihkan dari `@`, dan endpoint publik `/room/:id/next` hanya mengekspos metadata now-playing — tidak pernah kredensial.
- **Penguatan v2.3–v2.4** — suite pengujian "break-it" yang adversarial mengawal setiap rilis; tubuh permintaan JSON berlebih dibatasi di edge; check-in direktori dibatasi lajunya per IP dan per ruang; obrolan ruang sementara membersihkan mention @/karakter kontrol dan tidak pernah disimpan; serta CSP yang diperketat mengatur CDN emote BTTV/7TV.

## Halaman Undangan / Domain Kustom

`docs/index.html` adalah halaman statis mandiri yang ditujukan untuk GitHub Pages (atau
host statis apa pun). Halaman ini membaca `?room=` dan `?relay=`, memvalidasi keduanya terhadap aturan
yang sama seperti yang digunakan plugin, menyediakan tombol **Listen in Web / PWA** sekali ketuk di samping deep link `pear://join?...` ke Pear Desktop, dan jatuh
kembali ke tombol Salin ID Ruang / Salin Asal Relay dengan instruksi penyiapan manual.

Tautan undangan mengarah ke situs GitHub Pages yang aktif di [`https://marijuanjii.github.io/streamsync`](https://marijuanjii.github.io/streamsync), yang disajikan langsung dari direktori `docs/` ini.
