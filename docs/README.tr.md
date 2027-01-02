# StreamSync

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Install_Now-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) [![Firefox Add-ons](https://img.shields.io/badge/Firefox_Add--ons-Install_Now-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

> **Resmi Maçaz Sayfaları:** [Chrome Web Store](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) · [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

**Dil:** [English](../README.md) · [Deutsch](README.de.md) · [Español](README.es.md) · [Français](README.fr.md) · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Português (BR)](README.pt-BR.md) · [Русский](README.ru.md) · **Türkçe** · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

**Firefox (YouTube & YouTube Music)**, **Pear Desktop**, **Web/Mobil PWA (iOS & Android)** ve **OBS Studio** üzerinde senkronize oynatma: bir kişi sunuculuk yapar, diğer herkes hafif bir Cloudflare Workers rölesi üzerinden otomatik saat kayması düzeltmesiyle takip eder. StreamSync kutudan çıktığı gibi iki kullanım senaryosunu destekler: tamamen senkronize YouTube / YouTube Music dinleme oturumları ve müziğin yanında Twitch / YouTube Live / Kick yayınlarını gömen canlı çok yayınlı odalar.

[![StreamSync — Phase-Locked Waveform](https://raw.githubusercontent.com/MarijuanJii/streamsync/main/web/hero-waveform.svg)](https://streamsync-web.streamsync-app.workers.dev/)

*StreamSync is an independent open-source project and is not affiliated with, endorsed by, or sponsored by YouTube, Google, YouTube Music, Twitch, Kick, Discord, BetterTTV, or 7TV.*

## Hızlı İndirmeler ve Kurulum (Windows, macOS, Linux & Mobil)

- **1. Web & Mobil PWA — Sıfır Kurulum (iOS, Android, Chrome, Edge, Brave):**
  - Herhangi bir tarayıcıda [**https://streamsync-web.streamsync-app.workers.dev**](https://streamsync-web.streamsync-app.workers.dev) adresini açın ve hemen herhangi bir odaya katılın.
- **2. Chrome Web Store & Firefox Add-ons:**
  - **Firefox (Masaüstü & Android):** `streamsync-firefox-extension-v2.2.2.zip` / `.xpi` dosyasını [**Releases page**](https://github.com) adresinden indirin (veya `extension/manifest.json` dosyasını `about:debugging` üzerinden yükleyin). Windows, macOS, Linux ve Firefox for Android üzerinde `https://music.youtube.com` ve `https://www.youtube.com` üzerinde doğrudan çalışır; tam Sunucu/Dinleyici senkronizasyonu, Kayıtlı Odalar (canlı durum rozetleri olan Arkadaş listesi), İşbirlikçi Sıra, Canlı Tepkiler ve ayrılabilir bir Firefox Kenar Çubuğu içerir.
  - **Chromium (Chrome, Edge, Brave, Opera — MV3):** `streamsync-chromium-extension-v2.2.2.zip` dosyasını [**Releases page**](https://github.com) adresinden indirin, çıkarın ve ardından `chrome://extensions` içinde **Developer mode**'u etkinleştirip çıkarılan klasörde **Load unpacked** düğmesine tıklayın (kaynak koddan derlemek için aşağıda [Browser Extensions](#browser-extensions-chromium--firefox-mv3) bölümüne bakın). Firefox sürümüyle aynı Sunucu/Dinleyici senkronizasyonu, çalma listesi içe aktarıcı, etkin çalma listesi rozeti ve oturum geçmişi.
- **3. Pear Desktop Eklentisi (Windows, macOS & Linux):**
  - `stream-sync-pear-plugin-v2.2.2.zip` dosyasını [**Releases page**](https://github.com) adresinden indirin, `stream-sync/` klasörünü Pear Desktop'un `src/plugins/` dizinine çıkarın ve Pear Desktop'u derleyin (`pnpm dist`).
- **4. Köprü CLI (Başsız):**
  - Herhangi bir grafik arayüz olmadan Pear Desktop'un yerel API'si üzerinden senkronizasyon çalıştırın — aşağıda [Köprü CLI](#köprü-cli-başsız--gelişmiş) bölümüne bakın.

## v2.3.x – v2.4.0 Highlights

- **v2.4.0 — Dizin check-in hız sınırlaması:** röle artık dizin check-in'lerini (IP başına ve oda başına) sınırlıyor; herkese açık oda keşfini kötüye kullanıma karşı güçlendiriyor.
- **v2.4.0 — Sunucu kontrollü geçici oda mesajları:** açık / yavaş / kapalı kipleri artı engellenen kelimeler — sıfır kalıcılık: oda mesajları hiçbir zaman saklanmaz.
- **v2.4.0 — Paylaşımlı BTTV/7TV emojileri:** sohbette satır içi olarak ve Şimdi Çalıyor sahnesi ile OBS yer overlay'i üzerinde yüzen tepkiler olarak işleniyor; emote CDN'leri için sıkılaştırılmış bir CSP arkasında.
- **v2.4.0 — Çevrimdışı odalarda stream kutusu kilidi:** çevrimdışı odalar artık bayat gömmeler yerine «Senkronize çoklu stream yüklemek için bu odaya sunuculuk yapın» mesajını gösteriyor.
- **v2.4.0 — Daha hızlı ilk çizim:** simgeler ve kahraman görselinin service worker ile ön önbelleği.
- **v2.3.x — Theme Studio ile özelleştirme:** Parlaklık / Bulanıklık / Cam Opaklığı kaydırıcıları, 4 tek dokunuşlu ön ayar, Oda Arka Planı ön ayarları ve Oda Teması'nın Sunucuyu izlemesi.
- **v2.3.x — Multi-Stream Links:** senkronize müziğin yanında YouTube / Twitch / Kick değiştirici haplar.
- **v2.3.x — VOD Replay, Kayıtlı Odalar, bahşiş kapılı ücretli sıra & dizin federasyonu.**

## Web & Mobil PWA Eşlikçisi (iOS, Android, & Web)

Kurulum gerekmez—Pear Desktop'u olmayan arkadaşlar veya iPhone, iPad, Android kullanan dinleyiciler herhangi bir herkese açık veya özel odaya doğrudan tarayıcılarından katılabilir ya da StreamSync'i uygulama olarak yükleyebilir:

- **Web Uygulamasını Açın:** [https://streamsync-web.streamsync-app.workers.dev](https://streamsync-web.streamsync-app.workers.dev)
- **iOS'a Yükleyin (Safari):** Yukarıdaki bağlantıyı açın, **Share** düğmesine dokunun ve **Add to Home Screen** seçeneğini seçin. *(Not: iOS Safari aynı anda yalnızca bir etkin ses kaynağına izin verir, bu yüzden yayın gömme elemanları iOS'ta otomatik olarak sessize alınır — ses + müzik birlikte için yerel Discord uygulamasını açmak üzere **Join Discord ↗** düğmesini kullanın.)*
- **Android'e Yükleyin (Chrome / Firefox):** Yukarıdaki bağlantıyı açın, **⋮** düğmesine dokunun ve **Install app** seçeneğini seçin (Firefox'ta **More → Add app to Home screen** — Android'deki Firefox tek bir sekme içinde eşzamanlı çift sesi kutudan çıktığı gibi destekler; Samsung Sound Assistant / Multi sound veya bölünmüş ekran da diğer Android tarayıcılarının yayın ya da Discord sesini karıştırmasına izin verir).
- **Masaüstü Tarayıcılar (Firefox / Chrome / Edge / Brave):** Tüm masaüstü tarayıcılar tam eşzamanlı çift sesi (yayın gömme + senkronize müzik + Discord) yerel olarak destekler. Oyun oynarken arka planda senkronizasyon için **Firefox** en iyisidir çünkü arka plan zamanlayıcılarını agresif bir şekilde kısıtlamaz (sekmeye sağ tıklayın → **Pin Tab**, veya bağımsız bir pencere için isteğe bağlı olarak [PWAsForFirefox](https://github.com/filips123/PWAsForFirefox) eklentisini kullanın). **Chrome, Edge veya Brave**'de bağımsız bir pencere için adres çubuğundaki **Install** simgesine tıklayın ve küçültülmüş durumda bırakmamak ya da arka plan sekmesi kısıtlamasından kaçınmak için **Keep Screen Awake**'ı etkinleştirmek için tutun.
- **Özellikler:** Tür filtrelemeli ve **Join Random** düğmeli Paylaşımlı Herkese Açık Dizin, doğrudan Oda Kimliği & davet bağlantısıyla otomatik katılma, RTT saat senkronizasyonu + üç kademeli kayma düzeltmesi, kilit ekranı Media Session meta verileri, **Keep Screen Awake** düğmesi, canlı **Emoji Reactions**, **Up-Next Queue** oylaması, **Track Suggestions**, **Notify when live** uyarıları, **Copy for Discord** davetleri, kopyalanabilir çalma listesiyle **Session Track History**, **Open in Pear Desktop ↗** derin bağlantısı, ses sağlığı devam hapı, **VOD Soundtrack Replay** (`vod.html`) ve aşağıdaki v2.0 ek özellikleri.

## Kendi Cloudflare Rölenizi Barındırma (Başlangıç Dostu Rehber)

Varsayılan olarak StreamSync paylaşımlı bir topluluk rölesi kullanır (`https://streamsync-relay.streamsync-app.workers.dev`). Büyük izleme partileri veya yayınlar düzenliyorsanız, kendi özel Cloudflare rölenizi kurmak yaklaşık 5–10 dakika sürer ve paylaşımlı günlük sınırlardan kaçınmanızı sağlar.

### Röle & Ölçeklendirme Katmanları

| Katman | Maliyet | Kapasite / En uygun kullanım | Notlar |
| --- | --- | --- | --- |
| **Paylaşımlı topluluk rölesi** (varsayılan) | $0 | Arkadaş grupları & küçük yayınlar | Paylaşımlı Cloudflare Workers Free kotası — günde 95 bin istek; `state.json` kenarda önbelleklenir (`max-age=2, stale-while-revalidate=3`); Supporter Pass bu sınırı atlar. Günlük dinleme için yeterli, ancak çok yoğun bir herkese açık etkinlik bunu tüketebilir |
| **Ücretsiz kendi barındırmalı sidecar + Cloudflare Tunnel** | $0/ay | 1.500–5.000+ eşzamanlı izleyici, 7/24 | Kendi röle sidecar'ınızı çalıştırın ve bir `cloudflared` tüneli aracılığıyla dışa açın |
| **Workers Free üzerinde kendi röleniz** | $0 | Orta ölçekli yayınlar & düzenli izleme partileri | Kendi hesabınızda günde 100.000 istek + SQLite Durable Objects (bir oda yoğunlaşırsa otomatik olarak HTTP yoklaması kullanır) |
| **Workers Paid** (`RELAY_TIER=paid`) | $5/ay | Büyük herkese açık yayınlar & her zaman açık odalar | Ayda 10M istek — herkesi gerçek zamanlı WebSockets'te tutar ve soket başına hız sınırlarını yükseltir. Devam etmek için `RELAY_TIER=paid` ayarlayın (aşağıdaki dağıtım adımlarına bakın) |
| **Büyük Yayıncı Katmanı** | $5/ay (Workers Paid) veya $5–$10/ay (VPS) | 10 bin–50 bin+ eşzamanlı izleyici | Workers Paid ücretsiz katman istek tavanını kaldırır; kenarda önbelleklenmiş `state.json` yoklama trafiğini emer |

### Seçenek A: Tek Tıkla Tarayıcıda Dağıtım (Kodlama veya Terminal Gerekmez)

Herhangi biri yalnızca bir web tarayıcısı kullanarak yaklaşık 5–10 dakikada kendi özel rölesini kurabilir:

1. **Önce iki ücretsiz hesap oluşturun:**
   - [github.com](https://github.com) adresinde ücretsiz bir GitHub hesabı oluşturun (Cloudflare rölenizin kopyasını burada saklar).
   - [cloudflare.com](https://cloudflare.com) adresinde ücretsiz bir Cloudflare hesabı oluşturun ve sizden istendiğinde ücretsiz `*.workers.dev` adınızı seçin.
2. **Aşağıdaki dağıtım düğmesine tıklayın:**

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/MarijuanJii/streamsync/tree/main/relay)

3. **İstemleri takiben ilerleyin:** Sizden istendiğinde GitHub'ı yetkilendirin, tüm varsayılan ayarları olduğu gibi bırakın ve **Deploy** düğmesine tıklayın.
   - *(Yalnızca Cloudflare'e Workers Paid planı için $5/ay ödüyorsanız)*: Dağıtımdan sonra Cloudflare'de `streamsync-relay` projenizi açın → **Settings → Variables and Secrets**, `RELAY_TIER` yanındaki **Edit** düğmesine tıklayın ve `free` değerini `paid` olarak değiştirin.
4. **Bağlantınızı StreamSync'e yapıştırın:** Cloudflare işlemi tamamladığında `https://streamsync-relay.<your-name>.workers.dev` bağlantınızı kopyalayın ve StreamSync içindeki **Relay origin** (ve **Directory relay**) alanına yapıştırın.

### Seçenek B: Terminal ile Dağıtım (Windows, macOS, & Linux)

#### 1. Ön Koşulları Yükleyin
- **Node.js (Gerekli):** [nodejs.org](https://nodejs.org) adresinden LTS sürümünü indirin ve yükleyin.
- **Git (İsteğe Bağlı):** [git-scm.com](https://git-scm.com) adresinden yükleyin veya bu GitHub sayfasında **Code -> Download ZIP** düğmesine tıklayıp çıkarın.

#### 2. Ücretsiz Cloudflare Hesabı Oluşturun
- [https://cloudflare.com](https://cloudflare.com) adresinde kayıt olun. Ücretsiz bir `*.workers.dev` alt alan adı otomatik olarak dahildir—bir alan adı satın almanız gerekmez.

#### 3. Röle Klasöründe Terminalinizi Açın
- **Windows:** Çıkarılan `streamsync` klasörünü açın, üstteki adres çubuğuna tıklayın, `powershell` yazın ve **Enter** tuşuna basın.
- **macOS / Linux:** Terminal'i açın ve indirilen `streamsync` klasörüne `cd` ile gidin.

`relay` klasörüne geçin:
```bash
cd relay
```

#### 4. Giriş Yapın ve Dağıtın
Önce Cloudflare'e giriş yapın (tarayıcınız açılır—**Allow** düğmesine tıklayın):
```bash
npx -y wrangler login
```
Ardından Cloudflare planınıza uygun **tek komutla** dağıtın:
- **Ücretsiz plan ($0/ay):**
  ```bash
  npx -y wrangler deploy
  ```
- **Ücretli plan ($5/ay):**
  ```bash
  npx -y wrangler deploy --var RELAY_TIER:paid
  ```

Wrangler, SQLite Durable Objects'i (`RoomDurableObject` ve `DirectoryDurableObject`) otomatik olarak oluşturur ve kişisel URL'nizi yazdırır (ör. `https://streamsync-relay.<your-name>.workers.dev`).

#### 5. StreamSync'i Bağlayın
Yeni `*.workers.dev` URL'nizi kopyalayın ve StreamSync panelindeki **Relay origin** (ve **Directory relay**) alanına yapıştırın. Artık kopyaladığınız tüm davet bağlantıları otomatik olarak özel rölenizi kullanacak!

## Yayınçı Entegrasyonları (Discord, Sohbet Botları & Streamer.bot / SAMMI)

### Özel Discord Webhook'ları

Sunucular bir Discord webhook URL'sini **Host Settings → Discord Webhook URL (optional)** alanına yapıştırabilir (sunucunuzda *Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL* ile oluşturun). Canlı sunucu parça değiştirdiğinde, StreamSync Discord'unıza albüm kapağı ve bir `Listen in Sync` bağlantısıyla birlikte `🎵 Now Playing` gömme elemanı gönderir:

- Parça başlığı ve sanatçı
- YouTube albüm küçük resmi
- Oda vurgu rengi olarak gömme rengi
- Web uygulamasına doğrudan giden bir **Listen in Sync** bağlantısı (`?room=<id>`)

Gizlilik & güvenlik önlemleri:

- **Oda başına 10 saniyede bir gönderim** — hızlı parça değişiklikleri kanalınızı spam'leyemez.
- **Bahsetme (mention) imkansızdır** — gömme elemanları `allowed_mentions: { parse: [] }` ile gönderilir ve tüm parça metnindeki `@` sembolleri temizlenir, böylece `@everyone remix` gibi bir şarkı başlığı asla kimseyi ping'leyemez.
- **Webhook URL'si rölenin özel deposundan asla çıkmaz** — oda durum paketlerinin, `state.json`'ın veya WebSocket yayının parçası değildir ve dinleyiciler onu okuyamaz.
- **Sıkı URL doğrulaması (SSRF önleme)** — yalnızca `https://discord.com/api/webhooks/...` ve `https://discordapp.com/api/webhooks/...` URL'leri kabul edilir; başka her şey reddedilir. Alanı temizlemek webhook gönderimlerini hemen devre dışı bırakır.

### Sohbet Botu Uç Noktası: `!song` / `!next`

Röle, sohbet botları için herkese açık, salt okunur bir uç nokta sunar (Nightbot, StreamElements, Fossabot, Carl-bot veya bir URL'yi alabilen herhangi biri):

```
GET https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next
```

- **Varsayılan (JSON):** `{ live, room, now_playing, up_next, queue_count, suggestion_count, join_url }` — kenarda 3 saniye önbellekli, CORS etkin.
- **`?format=text`:** `Now Playing: Song by Artist | Up Next: Another Song | Join: https://...` gibi tek bir düz metin satırı (satır sonları, kontrol karakterleri ve `@` sembolleri temizlenir) — komut çıktıları için mükemmel.

Örnek bot komutları:

| Bot | Komut |
| --- | --- |
| **Nightbot** | `$(urlfetch https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next?format=text)` |
| **StreamElements** | Aynı URL'yi işaret eden özel API komutu (`!song`, `!next`) |
| **Fossabot / Carl-bot** | `$customapi[...]` / metin uç noktalı özel komut |

### Sunucu Doğrulamalı Sıra API'si (Streamer.bot / SAMMI)

WebSocket tutamayan araçlar — Streamer.bot eylemleri, SAMMI desteleri, özel betikler — odanın röle anahtarını (`sha256(<master secret>:relay)`, eklentinin kimlik doğrulamasında kullandığı aynı anahtar) kullanarak düz HTTP üzerinden sıra öğeleri ekleyebilir:

```
POST https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/queue
Authorization: Bearer <relay-key>
Content-Type: application/json

{ "video_id": "dQw4w9WgXcQ", "title": "Track name", "artist": "Artist", "duration_s": 212 }
```

Röle video kimliğini doğrular, 25 öğe sıra sınırını ve sunucunun azami parça uzunluğu ayarını uygular (uygulama içi sıra ekleme kurallarıyla aynı), ardından güncellenen sırayı her dinleyiciye yeniden yayınlar. Geçersiz veya eksik anahtarlar `401`/`403` ile reddedilir.

## Tarayıcı Eklentileri (Chromium & Firefox MV3)

Her iki eklenti `extension/` içinde tek bir MV3 kaynak ağacını paylaşır ve bağımlılıksız Node betikleri ile derlenir:

- **Firefox (`dist-firefox/`):** `node scripts/build-firefox.mjs` komutunu çalıştırın. `extension/` klasörünü olduğu gibi kopyalar (`browser_specific_settings` ve Firefox Kenar Çubuğu korunur), manifest'i doğrular, `dist-firefox/` içinde açılmış bir derleme oluşturur ve hem bir `.zip` hem de kurulabilir bir `.xpi` paketini `dist-releases/` içine koyar.
  - **Açık yükleme:** `about:debugging#/runtime/this-firefox` adresini açın, **Load Temporary Add-on…**, tıklayın ve `extension/manifest.json`'ı seçin (veya `dist-firefox/` içindeki manifest'i). Kalıcı yerel kurulum için `about:config` içinde `xpinstall.signatures.required` değerini `false` yapın ve `.xpi` dosyasını yükleyin.
- **Chromium (`dist-chromium/`):** `node scripts/build-chromium.mjs` komutunu çalıştırın. Firefox manifest'ini Chromium MV3 manifest'ine dönüştürür (service-worker arka planı, kenar çubuğu yerine yan panel), `dist-chromium/` içinde açılmış bir derleme oluşturur ve bir `.zip` paketini `dist-releases/` içine koyar.
  - **Açık yükleme:** `chrome://extensions` adresini açın, **Developer mode**'u etkinleştirin, **Load unpacked** düğmesine tıklayın ve `dist-chromium/` klasörünü seçin.

Her iki derleme de gitignore edilen çıktı dizinleridir; `dist-releases/` içindeki paketlenmiş sürümler (ör. `streamsync-firefox-extension-v2.2.2.zip` / `.xpi`, `streamsync-chromium-extension-v2.2.2.zip`) kullanıcılara verilecek olanlardır.

## v2.2.2 Öne Çıkanlar

- **Tam Pear Desktop Eşitliği (`plugin/stream-sync/`):** YouTube & YouTube Music Çalma Listesi URL İçe Aktarıcı'yı (`…?list=PL…` / `OLAK…`), **Host → Off → Host** geçişlerinde kalıcı sunucu sıra anlık görüntülerini, **Clear Queue**, paylaşımlı etkin çalma listesi rozetini, daraltılabilir **Played this session** parça listesini ve Pear Desktop'a HTTP hızında sıra dağıtımı ile bayatan ayna yeniden denemesini getirir.
- **Açılış Paneli & Karşılama Kaplaması Kontrolleri:** **Open Panel on Startup** (panel & menü) ve **Don't show welcome overlay on startup** (başlatmalar arasında kalıcı) eklendi.
- **Eklenti PWA Devri:** Hem Sunucu hem Dinleyici modlarında Web/Mobil PWA'ya anında devret için her zaman görünen bir **Open Web PWA ↗** düğmesi eklendi.

## v2.2.1 Öne Çıkanlar

- **YouTube & YouTube Music Çalma Listesi URL İçe Aktarıcı:** Bir çalma listesi bağlantısı yapıştırın (`…?list=PL…` / `OLAK…`) ve StreamSync her parçayı canlı yükleme ilerlemesi, bir **Clear Queue** düğmesi ve otomatik sıra kalıcılığıyla çözer — içe aktardığınız sıra, sunucuyu **Off → On** arasında değiştirirken yerini kaybetmeden yaşar.
- **Paylaşımlı Etkin Çalma Listesi Rozeti:** Oda arayüzündeki bir rozet, Chromium, Firefox ve Web PWA boyunca sunucunun o anda etkin çalma listesini gösterir; böylece dinleyiciler bunu YouTube / YouTube Music'te açabilir veya tek tıkla kendi kitaplıklarına kaydedebilir.
- **Oturum Geçmişi ("Copy Tracklist"):** Her iki tarayıcı eklentisi ve Web PWA, odada çalınan her şeyin çalışan bir geçmişini tutar; Discord gönderileri, VOD notları veya set listeleri için tüm oturumu metin olarak kopyalayan bir **Copy Tracklist** düğmesi içerir.
- **Kesintisiz Web PWA → Eklenti Otomatik Devri:** Bir parça yaş sınırlıysa veya gömme engellenmişse, Web PWA'dan açıldığında otomatik olarak kurulu eklentiye devreder — aynı odada Dinleyici modunu yapılandırır ve parça bittiğinde Web PWA'ya otomatik olarak geri döner. Devir ayrıca YouTube'un Otomatik Oynatma'sını otomatik olarak devre dışı bırakır (böylece sunucu kontrolü elinde tutar), dinleyici takma adlarını destekler, canlı sunucu geçişlerini anında yansıtır ve panelden açıp kapatabileceğiniz bir başlangıç rehberi kaplaması ekler.

## v2.2 Öne Çıkanlar

- **Özel Discord Webhook'ları:** Sunucular, parça değişimlerinde albüm kapağı ve `Listen in Sync` bağlantısıyla birlikte `🎵 Now Playing` gömme elemanları göndermek için Host Settings'te isteğe bağlı bir Discord webhook URL'si ekleyebilir (`type="password"`, SSRF doğrulamalı, rölede özel olarak saklanır) (10sn oda başına bekleme süresi, `@` bahsetmeleri temizlenir).
- **Sohbet Botu Uç Noktası (`!song` / `!next`):** Nightbot, StreamElements, Fossabot ve Carl-bot için JSON veya `?format=text` düz metin döndüren herkese açık `GET /room/<room-id>/next` uç noktası.
- **Sunucu Doğrulamalı Sıra API'si:** Streamer.bot, SAMMI ve Twitch Channel Point ödüllerinin düz HTTP üzerinden parça sıraya eklemesine izin veren Bearer kimlik doğrulamalı `POST /room/<room-id>/queue` uç noktası.

## v2.0 Öne Çıkanlar

- **Senkronize Şarkı Sözleri (LRCLIB):** Sunucu parça değiştirdiğinde dinleyiciler [lrclib.net](https://lrclib.net) adresinden zaman damgalı şarkı sözlerini getirir ve daraltılabilir bir **Lyrics** kartı aktif satırı oynatmayla eş zamanlı vurgular. Kart, bir parçanın sözü yokken kendini gizler; sonuçlar parça başına önbelleklenir. OBS katmanları, katman URL'sine `&lyrics=1` ekleyerek aynı şeyi gösterebilir.
- **Odak Modu:** **Focus** düğmesi (oda eylemleri sırasında) sırayı, önerileri, yayın gömme elemanını, oturum geçmişini ve ses kontrollerini gizler — yalnızca Now Playing, durum hapları, Sessize Al/Hızla Dön ve yüzen tepkiler kalır. Tercihiniz cihazda hatırlanır.
- **Klavye Kısayolları** (dinleyici tarafında, bir alana yazarken yok sayılır):
  - `M` — sessize al/sesi aç
  - `S` — sunucunun konumuna hızla dön
  - `1`–`9` — dokuz emoji tepkisini gönder (`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`, sırayla)
- **Oda Vurgu Rengi:** Sunucular sıra ayarlarında isteğe bağlı bir hex vurgu rengi (ör. `#ff6b6b`) belirleyebilir; bu renk her dinleyici ve OBS katmanı için oda arayüzünü renklendirir. Alanı temizlemek varsayılan temayı geri getirir.
- **Gönderen Sessize Alma:** Bir sıra öğesinin "added by" rozetine tıklayarak o göndereni yerel olarak sessize alın — yüzen tepkileri sizin için görünmez (cihaz başına saklanır, asla yayınlanmaz).
- **Toplu Sıra İçe Aktarma (sunucu):** Host Queue Settings'te **Bulk import**'u açın ve en fazla 25 YouTube / YouTube Music URL'si veya `Artist - Title` satırı yapıştırın; her satır çözümlenir ve sıraya eklenir. Spotify çalma listeleri önce [TuneMyMusic](https://www.tunemymusic.com) veya [Soundiiz](https://soundiiz.com) gibi ücretsiz araçlarla YouTube bağlantılarına dönüştürülebilir.
- **Çalma Listesi İçe Aktarma (sunucu):** Queue sekmesinde **Import a YouTube playlist**'i açın ve herkese açık veya listelenmemiş bir çalma listesi bağlantısı yapıştırın (`…?list=PL…` / `OLAK…`) — en fazla 100 parça doğrudan çalma listesi sayfasından ayrıştırılır, isteğe bağlı olarak mevcut sıranın yerine geçer ve hiçbir şey çalınmıyken ilk parça hemen çalmaya başlar. Kişiselleştirilmiş mix / radyo listeleri (`RD…`) reddedilir.

## Depo Düzeni

| Yol | Nedir |
| --- | --- |
| `plugin/stream-sync/` | Pear Desktop eklentisi (panel arayüzü, menü eylemleri, yapılandırma, bağlantı yaşam döngüsü) |
| `extension/` | Paylaşımlı MV3 tarayıcı eklentisi kaynağı (Firefox tarzı; derleme zamanında Chromium için dönüştürülür) |
| `scripts/build-chromium.mjs` / `scripts/build-firefox.mjs` | `dist-chromium/`, `dist-firefox/` ve `dist-releases/` içinde paketlenmiş sürümler üreten bağımlılıksız derleme betikleri |
| `relay/` | Cloudflare Worker rölesi + Durable Object odaları ve dizin (`wrangler.jsonc`) |
| `wrangler.web.jsonc` | Web PWA dağıtımı için Cloudflare Workers yapılandırması (`wrangler deploy -c wrangler.web.jsonc` ile dağıtılır) |
| `bridge/src/index.ts` | Pear Desktop'un yerel API sunucusuyla konuşan başsız CLI köprüsü |
| `shared/protocol.ts` | Eklenti, röle ve köprü tarafından paylaşılan tel protokolü (SPEC.md §4A) |
| `web/` | Kurulabilir iOS, Android ve masaüstü web dinleyici PWA'sı (`https://streamsync-web.streamsync-app.workers.dev`) |
| `docs/index.html` | GitHub Pages davet açılış sayfası (`?room=<id>&relay=<origin>`) |

## Pear Desktop Plugin

1. `plugin/stream-sync` klasörünü Pear Desktop eklenti dizininize kopyalayın veya sembolik bağlantı verin.
2. Eklenti menüsünden **StreamSync**'i etkinleştirin.
3. Panelde:
   - **Host** veya **Listener** modu ve bir oda kimliği seçin (`a–z`, `0–9`, `-`, `_`; 3–32 karakter).
   - Röle varsayılan olarak topluluk örneğidir:
     `https://streamsync-relay.streamsync-app.workers.dev`. Gerekirse Ayarlar'dan kendi
     rölenize (veya yerel geliştirme için `http://127.0.0.1:8787`) yönlendirin.
   - Sunucular **Stream Mode**'u (dinleyicilerin canlı konumun 2,5 sn gerisinde kalmasını sağlayan −2,5 sn ofset uygular; Discord/Twitch yayın gecikmesiyle eşleşir) ve bir tür etiketiyle birlikte **List in public directory** ayarlarını açıp kapatabilir. Sunucular ayrıca isteğe bağlı bir **Discord invite link** (`https://discord.gg/...`) yapıştırabilir; web dinleyicileri bunu **Join Discord ↗** düğmesi olarak görür.
4. **Copy Invite Link** ile başkalarını davet edin — bu, `pear://` derin bağlantısıyla Pear Desktop'a devreden katılma sayfasını (`docs/index.html`) açan
   `https://marijuanjii.github.io/streamsync/?room=<id>&relay=<origin>` bağlantısını üretir; manuel kurulum için panoya kopyalama yedekleriyle birlikte.
5. **Join Random Room** (panel düğmesi veya menü eylemi), herkese açık dizinden etkin tür filtresine saygılı rastgele canlı bir oda seçer ve dinleyici olarak katılır.
6. **Live Now Playing & Controls** — etkin parçanın kapağını, ilerleme çubuğunu, dinleyici sayısı rozetini (`🎧 N listening`), **Play/Pause**, **Mute**, **Invite** ve duraklatıldığında veya senkron dışındayken otomatik gizlenen bir **Snap back to Host** kurtarma düğmesini gösterir.
7. **Listener Track Suggestions & Collaborative Queue** — Sunucular tek tek parça önerileri için **Allow Listener Suggestions**'ı veya canlı oylamalı bir sıra için **Allow Up-Next Queue (Listener Voting)** + **Auto-play Top Queued Track**'ı açıp kapatabilir.
8. **Live Reactions & VOD Setlist Recorder** — yüzen emoji tepkileri gönderin (`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`), zaman damgalı VOD set listeleri kaydedin (`setlist.json` + YouTube bölümleri) ve paylaşımlı topluluk rölesi günlük ücretsiz sınırına ulaşırsa otomatik yönlendirme alın.
9. **Tek Tıkla Derin Bağlantılar** — Bir `pear://join?...` veya `youtubemusic://join?...` URI'sini açmak Pear Desktop'u doğrudan o odada Dinleyici moduna getirir.

## Köprü CLI (Başsız / Gelişmiş)

Köprü, Pear Desktop'un yerleşik API sunucusuyla `127.0.0.1:26538` adresinde konuşur:

```sh
npx tsx bridge/src/index.ts --mode host --room <id> [--relay <origin>] [--key <master_secret>] [--offset 0]
npx tsx bridge/src/index.ts --mode listener --room <id> [--relay <origin>] [--key <master_secret>] [--offset -2.5]
```

`--relay` varsayılan olarak yukarıdaki topluluk rölesidir; `http://127.0.0.1[:port]` ve
`http://localhost[:port]` yalnızca yerel geliştirme için kabul edilir. Bir Pear API token'ı
`--pear-token` ile veya `PEAR_API_TOKEN` / `PEAR_TOKEN` ortam değişkenleriyle geçirilebilir.

## Mimari özeti

- **Röle** — Oda iddialarını ve durum paketlerini doğrulayan, bunları HTTP yoklaması geri dönüşüyle WebSocket (`/ws`) üzerinden sunan ve
  herkese açık bir dizin Durable Object'i tutan (etikete göre oda listeleme/listeden çıkarma) bir Cloudflare Worker.
- **Odalar** — Her oda, en son sunucu iddiasını ve durum paketini tutan bir Durable Object'tir; sunucular olay güdümlü yayınlar (parça değişimi / oynatma /
  duraklatmada hemen, geciktirilmiş arama, 45 sn keepalive), dinleyiciler güncellemeleri WS üzerinden alır.
- **Kimlik doğrulama** — Oda başına anahtarlar `sha256(master_secret + ":relay")` olarak türetilir, böylece bir odanın master secret'ı düz metin olarak röleye asla gitmez ve farklı odalar bağımsız anahtarlar alır.
- **Dinleyici senkronizasyonu** — RTT tabanlı saat ofseti tahmini artı histerezisli üç kademeli kayma
  düzeltmesi: 1,5 sn altı yok sayılır, 1,5–4,0 sn 0,3 sn'ye inene kadar yumuşak bir hız ayarı (0,95×/1,05×) uygulanır ve daha büyük sıçramalarda sert arama yapılır.
- **Stream Mode** — Sunucular dinleyicilerin sunucunun 2,5 sn gerisinde kalmasını sağlayan −2,5 sn ofset uygular;
  sesi Discord/Twitch yayın gecikmesiyle hizalar.

- **iOS Çift Ses Koruması** — Yayın gömme elemanları iPhone/iPad'de otomatik olarak sessize alınır, böylece iOS Safari senkronize film müziği sesini kesintisiz çalmaya devam eder (mobilde aynı anda ses + müzik için **Join Discord ↗** kullanın).

## Güvenlik & Gizlilik

- **Sıfır Maruziyetli Oda Anahtarları** — Oda sırları ağ üzerinden asla taşınmaz; istemci, röleyle kimlik doğrulamadan önce oda başına bir SHA-256 jetonu (`sha256(master_secret + ":relay")`) türetir.
- **Şifreli Uzaktan Bağlantılar** — Uzaktan röleler kesinlikle `https://` / `wss://` gerektirir (düz `http://`, yerel geliştirme için `localhost` / `127.0.0.1` ile sınırlıdır).
- **Sıkı Gömme & Yük Doğrulaması** — Canlı yayın gömme elemanları resmi HTTPS alan adlarıyla (`twitch.tv`, `youtube.com`, `youtu.be`, `kick.com`) sınırlıdır ve tüm WebSocket/VOD JSON girdileri şema doğrulamalandan geçer.
- **Kötüye Kullanım & Kota Koruması** — Bağlantı başına hız sınırlaması ve sunucu doğrulamalı moderasyon, herkese açık odaları korur ve ücretsiz katman rölelerini günlük istek sınırları içinde tutar.
- **Özel Webhook'lar, Asla Yayınlanmaz (v2.2)** — Discord webhook URL'leri yalnızca oda Durable Object'inin özel deposunda bulunur: durum paketlerinde, `state.json`'da veya WebSocket yayında asla yer almaz. Gelen URL'ler sıkı bir `https://discord.com/api/webhooks/...` izin listesiyle eşleşmelidir (SSRF önleme), giden gömme elemanları `@`-temizlenmiş parça metniyle bahsetme ayrıştırmayı devre dışı bırakır (`allowed_mentions: { parse: [] }`) ve herkese açık `/room/:id/next` uç noktası yalnızca çalan parça meta verilerini ortaya koyar — asla kimlik bilgilerini değil.
- **v2.3–v2.4 Sıkılaştırması** — her sürüm, düşmanca bir «kır onu» test paketiyle korunur; aşırı büyük JSON istek gövdeleri kenarda sınırlanır; dizin check-in'leri IP başına ve oda başına hız sınırlamasına tabidir; geçici oda sohbeti @bahsetmeleri/kontrol karakterlerini temizler ve hiçbir zaman saklanmaz; sıkılaştırılmış bir CSP BTTV/7TV emote CDN'lerini yönetir.

## Davet sayfası / özel alan adı

`docs/index.html`, GitHub Pages (veya herhangi bir statik sunucu) için tasarlanmış kendi kendine yeten statik bir sayfadır. `?room=` ve `?relay=` değerlerini okur, her ikisini eklentinin kullandığı aynı kurallara göre doğrular, Pear Desktop'a giden bir `pear://join?...` derin bağlantısıyla birlikte tek dokunuşla **Listen in Web / PWA** düğmesi sunar ve manuel kurulum talimatlarıyla Copy Room ID / Copy Relay Origin düğmelerine geri döner.

Davet bağlantıları, bu `docs/` dizininden doğrudan sunulan canlı GitHub Pages sitesindeki [`https://marijuanjii.github.io/streamsync`](https://marijuanjii.github.io/streamsync) adresine işaret eder.