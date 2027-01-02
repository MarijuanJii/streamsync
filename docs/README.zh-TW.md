# StreamSync

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Install_Now-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) [![Firefox Add-ons](https://img.shields.io/badge/Firefox_Add--ons-Install_Now-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

> **公式儲存清單：** [Chrome Web Store](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) · [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

**語言：** [English](../README.md) · [Deutsch](README.de.md) · [Español](README.es.md) · [Français](README.fr.md) · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Português (BR)](README.pt-BR.md) · [Русский](README.ru.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · **繁體中文**

在 **Firefox（YouTube 與 YouTube Music）**、**Pear Desktop**、**網頁/行動 PWA（iOS 與 Android）** 以及 **OBS Studio** 之間實現同步播放：一人主持，其餘人透過輕量級的 Cloudflare Workers 中繼跟隨，並具備自動時鐘漂移校正。StreamSync 開箱即用，支援兩種使用情境：純粹的同步 YouTube / YouTube Music 收聽工作階段，以及在音樂之外嵌入 Twitch / YouTube Live / Kick 直播串流的即時多串流房間。

[![StreamSync — Phase-Locked Waveform](https://raw.githubusercontent.com/MarijuanJii/streamsync/main/web/hero-waveform.svg)](https://streamsync-web.streamsync-app.workers.dev/)

*StreamSync is an independent open-source project and is not affiliated with, endorsed by, or sponsored by YouTube, Google, YouTube Music, Twitch, Kick, Discord, BetterTTV, or 7TV.*

## 快速下載與安裝（Windows、macOS、Linux 與行動裝置）

- **1. 網頁與行動 PWA —— 零安裝（iOS、Android、Chrome、Edge、Brave）：**
  - 在任意瀏覽器中開啟 [**https://streamsync-web.streamsync-app.workers.dev**](https://streamsync-web.streamsync-app.workers.dev)，即可立即加入任何房間。
- **2. Chrome Web Store 與 Firefox 附加元件：**
  - **Firefox（桌面版與 Android）：** 從 [**Releases 頁面**](https://github.com) 下載 `streamsync-firefox-extension-v2.2.2.zip` / `.xpi`（或透過 `about:debugging` 載入 `extension/manifest.json`）。可在 Windows、macOS、Linux 與 Firefox for Android 上直接於 `https://music.youtube.com` 和 `https://www.youtube.com` 使用，具備完整的主持人/聽眾同步、已儲存房間（含即時狀態徽章的好友清單）、協作佇列、即時反應，以及可停靠的 Firefox 側邊欄。
  - **Chromium（Chrome、Edge、Brave、Opera —— MV3）：** 從 [**Releases 頁面**](https://github.com) 下載 `streamsync-chromium-extension-v2.2.2.zip`，解壓後在 `chrome://extensions` 啟用**開發者模式**，並點擊**載入未封裝的擴充功能**選取解壓資料夾（從原始碼建構請參見下方[瀏覽器擴充功能](#browser-extensions-chromium--firefox-mv3)）。與 Firefox 版本相同的主持人/聽眾同步、播放清單匯入器、作用中播放清單徽章與工作階段紀錄。
- **3. Pear Desktop 外掛（Windows、macOS 與 Linux）：**
  - 從 [**Releases 頁面**](https://github.com) 下載 `stream-sync-pear-plugin-v2.2.2.zip`，將 `stream-sync/` 資料夾解壓到 Pear Desktop 的 `src/plugins/` 目錄，然後建構 Pear Desktop（`pnpm dist`）。
- **4. 無頭 CLI 橋接器：**
  - 不需任何 GUI，直接透過 Pear Desktop 的本地 API 執行同步——請參見下方[橋接器 CLI](#bridge-cli-headless--advanced)。

## v2.3.x – v2.4.0 亮點

- **v2.4.0 —— 目錄簽到速率限制：** 中繼現在會限制目錄簽到（依 IP 與房間），強化公開房間探索機制以防止濫用。
- **v2.4.0 —— 主持人可控的暫存房間訊息：** 開放 / 緩速 / 關閉三種模式，加上封鎖詞，完全不持久化——房間訊息絕不會被儲存。
- **v2.4.0 —— 共用 BTTV/7TV 表情：** 在聊天中內嵌渲染，並作為漂浮反應出現在正在播放舞台與 OBS 覆蓋層上，表情 CDN 採用強化版 CSP。
- **v2.4.0 —— 離線房間串流方塊鎖定：** 離線房間現在會顯示「主持此房間即可載入同步多串流」，而非過期的嵌入內容。
- **v2.4.0 —— 更快首次渲染：** service worker 預先快取圖示與主視覺圖。
- **v2.3.x —— 主題工作室自訂：** 亮度 / 模糊 / 玻璃不透明度滑桿、4 個一鍵預設、房間背景預設，以及跟隨主持人房間主題。
- **v2.3.x —— 多串流連結：** 在同步音樂旁提供 YouTube / Twitch / Kick 切換膠囊按鈕。
- **v2.3.x —— VOD 重播、已儲存房間、付費打賞解鎖佇列與目錄互通（federation）。**

## 網頁與行動 PWA 夥伴（iOS、Android 與網頁）

無需安裝——沒有 Pear Desktop 的朋友，或使用 iPhone、iPad、Android 的聽眾，都能直接在瀏覽器中加入任何公開或私人房間，或將 StreamSync 安裝為應用程式：

- **開啟網頁版：** [https://streamsync-web.streamsync-app.workers.dev](https://streamsync-web.streamsync-app.workers.dev)
- **安裝於 iOS（Safari）：** 開啟上方連結，點擊**分享**，選擇**加入主畫面**。*（注意：iOS Safari 同一時間只允許一個作用中的音訊來源，因此串流嵌入在 iOS 上會自動靜音——請使用 **Join Discord ↗** 開啟原生 Discord 應用程式，讓語音與音樂同時播放。）*
- **安裝於 Android（Chrome / Firefox）：** 開啟上方連結，點擊 **⋮**，選擇**安裝應用程式**（Firefox 上則為**更多 → 加到主畫面**——Android 上的 Firefox 在單一分頁內開箱即用支援雙重音訊並行輸出，而 Samsung Sound Assistant / Multi sound 或分割畫面也能讓其他 Android 瀏覽器混音串流或 Discord 音訊）。
- **桌面瀏覽器（Firefox / Chrome / Edge / Brave）：** 所有桌面瀏覽器都原生支援完整的雙重音訊並行（串流嵌入 + 同步音樂 + Discord）。**Firefox** 最適合邊玩遊戲邊背景同步，因為它不會過度節流背景計時器（右鍵點擊分頁 → **固定分頁**，或選擇使用 [PWAsForFirefox](https://github.com/filips123/PWAsForFirefox) 附加元件取得獨立視窗）。在 **Chrome、Edge 或 Brave** 中，點擊網址列的**安裝**圖示即可取得獨立視窗，並保持其未被最小化，或啟用**保持螢幕不休眠**以避免背景分頁節流。
- **功能：** 共用公開目錄（含類型篩選與**隨機加入**）、房間 ID 與邀請連結自動加入、RTT 時鐘同步 + 三級漂移校正、鎖定畫面 Media Session 中繼資料、**保持螢幕不休眠**開關、即時**表情反應**、**待播佇列**投票、**歌曲推薦**、**直播通知**提醒、**Copy for Discord** 邀請、含可複製曲目清單的**工作階段曲目紀錄**、**Open in Pear Desktop ↗** 深層連結、音訊健康度恢復膠囊、**VOD 配樂重播**（`vod.html`），以及下方的 v2.0 新增功能。

## 自行架設 Cloudflare 中繼（新手友善指南）

預設情況下，StreamSync 使用共用的社群中繼（`https://streamsync-relay.streamsync-app.workers.dev`）。如果您要舉辦大型同步觀影或直播串流，架設自己的私人 Cloudflare 中繼約需 5–10 分鐘，並可避開共用每日限額。

### 中繼與擴展層級

| 層級 | 費用 | 容量 / 最適合 | 備註 |
| --- | --- | --- | --- |
| **共用社群中繼**（預設） | $0 | 朋友圈與小型串流 | 共用 Cloudflare Workers 免費額度——每天最多 95K 次請求；`state.json` 具邊緣快取（`max-age=2, stale-while-revalidate=3`）；Supporter Pass 可繞過上限。日常收聽足夠，但非常熱鬧的公開活動可能耗盡配額 |
| **免費自建 sidecar + Cloudflare Tunnel** | $0/月 | 1,500–5,000+ 同時觀看者、24/7 | 執行自己的中繼 sidecar，並透過 `cloudflared` tunnel 對外公開 |
| **Workers Free 上的自有中繼** | $0 | 中型串流與定期觀影會 | 自有帳號每天 100,000 次請求 + SQLite Durable Objects（房間繁忙時自動改用 HTTP polling） |
| **Workers Paid**（`RELAY_TIER=paid`） | $5/月 | 大型公開串流與常時在線房間 | 每月 1,000 萬次請求——讓所有人都保持即時 WebSocket 連線，並提高單一連線的速率上限。設定 `RELAY_TIER=paid`（見下方部署步驟）即可加入 |
| **大主播層級** | $5/月（Workers Paid）或 $5–$10/月（VPS） | 10K–50K+ 同時觀看者 | Workers Paid 移除免費層請求上限；邊緣快取的 `state.json` 可吸收 polling 流量 |

### 選項 A：一鍵瀏覽器部署（無需寫程式或終端機）

任何只用網頁瀏覽器的人，都能約在 5–10 分鐘內架設自己的私人中繼：

1. **先註冊兩個免費帳號：**
   - 在 [github.com](https://github.com) 建立免費 GitHub 帳號（Cloudflare 會用它來儲存您的中繼副本）。
   - 在 [cloudflare.com](https://cloudflare.com) 建立免費 Cloudflare 帳號，並在詢問時選擇您要的免費 `*.workers.dev` 名稱。
2. **點擊下方的部署按鈕：**

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/MarijuanJii/streamsync/tree/main/relay)

3. **依提示操作：** 被要求時授權 GitHub，所有預設設定保持不變，然後點擊 **Deploy**。
   - *（僅當您每月支付 Cloudflare $5 使用 Workers Paid 方案）*：部署完成後，在 Cloudflare 中開啟您的 `streamsync-relay` 專案 → **Settings → Variables and Secrets**，點擊 `RELAY_TIER` 旁的 **Edit**，將 `free` 改為 `paid`。
4. **將您的連結複製到 StreamSync：** Cloudflare 完成後，複製您的 `https://streamsync-relay.<your-name>.workers.dev` 連結，並貼到 StreamSync 中的**中繼來源**（以及**目錄中繼**）。

### 選項 B：終端機部署（Windows、macOS 與 Linux）

#### 1. 安裝先決條件
- **Node.js（必要）：** 從 [nodejs.org](https://nodejs.org) 下載並安裝 LTS 版本。
- **Git（選填）：** 從 [git-scm.com](https://git-scm.com) 安裝，或直接在這個 GitHub 頁面點擊 **Code -> Download ZIP** 並解壓。

#### 2. 建立免費的 Cloudflare 帳號
- 在 [https://cloudflare.com](https://cloudflare.com) 註冊。系統會自動包含一個免費的 `*.workers.dev` 子網域——您不需要購買網域。

#### 3. 在 relay 資料夾開啟終端機
- **Windows：** 開啟解壓後的 `streamsync` 資料夾，點擊上方網址列，輸入 `powershell`，然後按 **Enter**。
- **macOS / Linux：** 開啟終端機並 `cd` 到您下載的 `streamsync` 資料夾。

進入 `relay` 資料夾：
```bash
cd relay
```

#### 4. 登入並部署
首先，登入 Cloudflare（會開啟您的瀏覽器——點擊 **Allow**）：
```bash
npx -y wrangler login
```
然後用**一行指令**依您的 Cloudflare 方案部署：
- **免費方案（$0/月）：**
  ```bash
  npx -y wrangler deploy
  ```
- **付費方案（$5/月）：**
  ```bash
  npx -y wrangler deploy --var RELAY_TIER:paid
  ```

Wrangler 會自動佈建 SQLite Durable Objects（`RoomDurableObject` 與 `DirectoryDurableObject`），並印出您的個人網址（例如 `https://streamsync-relay.<your-name>.workers.dev`）。

#### 5. 連接 StreamSync
複製您新的 `*.workers.dev` 網址，貼到 StreamSync 面板中的**中繼來源**（以及**目錄中繼**）。之後您複製的任何邀請連結都會自動使用您的私人中繼！

## 主播整合（Discord、聊天機器人與 Streamer.bot / SAMMI）

### 私人 Discord Webhook

主持人可以將 Discord webhook URL 貼到**主機設定 → Discord Webhook URL (optional)**（在您的伺服器中透過*Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL*建立）。當直播中的主持人切換歌曲時，StreamSync 會將 **🎵 Now Playing** 嵌入貼文發布到您的 Discord，內容包含：

- 曲目名稱與藝人
- YouTube 專輯縮圖
- 以您房間的強調色作為嵌入色彩
- 直接前往網頁版的 **Listen in Sync** 連結（`?room=<id>`）

隱私與安全防護：

- **每個房間每 10 秒只發布一次**——頻繁切歌不會洗版您的頻道。
- **不可能出現提及（mention）**——嵌入內容以 `allowed_mentions: { parse: [] }` 發送，且所有曲目文字都會去除 `@` 符號，因此像 `@everyone remix` 這種歌名永遠不會通知到任何人。
- **Webhook URL 絕不離開中繼的私人儲存空間**——它不是房間狀態封包、`state.json` 或 WebSocket 廣播 的一部分，聽眾也無法讀取。
- **嚴格的 URL 驗證（防止 SSRF）**——只接受 `https://discord.com/api/webhooks/...` 與 `https://discordapp.com/api/webhooks/...` URL；其他一律拒絕。清空欄位會立即停用 webhook 發布。

### 聊天機器人端點：`!song` / `!next`

中繼提供一個公開、唯讀的端點給聊天機器人（Nightbot、StreamElements、Fossabot、Carl-bot，或任何能抓取 URL 的工具）：

```
GET https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next
```

- **預設（JSON）：** `{ live, room, now_playing, up_next, queue_count, suggestion_count, join_url }`——在邊緣快取 3 秒，啟用 CORS。
- **`?format=text`：** 一行純文字，例如 `Now Playing: Song by Artist | Up Next: Another Song | Join: https://...`（會去除換行、控制字元與 `@` 符號）——非常適合作為指令輸出。

機器人指令範例：

| 機器人 | 指令 |
| --- | --- |
| **Nightbot** | `$(urlfetch https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next?format=text)` |
| **StreamElements** | 指向相同 URL 的自訂 API 指令（`!song`、`!next`） |
| **Fossabot / Carl-bot** | `$customapi[...]` / 使用純文字端點的自訂指令 |

### 主持人驗證佇列 API（Streamer.bot / SAMMI）

無法維持 WebSocket 的工具——Streamer.bot actions、SAMMI decks、自訂腳本——可以使用房間的中繼金鑰（`sha256(<master secret>:relay)`，與外掛用於驗證的相同金鑰）透過純 HTTP 加入佇列項目：

```
POST https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/queue
Authorization: Bearer <relay-key>
Content-Type: application/json

{ "video_id": "dQw4w9WgXcQ", "title": "Track name", "artist": "Artist", "duration_s": 212 }
```

中繼會驗證影片 id、強制執行 25 首的佇列上限與主持人的最長曲目設定（與應用程式內加入佇列的規則相同），然後將更新後的佇列重新廣播給每位聽眾。無效或缺失的金鑰會被以 `401`/`403` 拒絕。

## 瀏覽器擴充功能（Chromium 與 Firefox MV3）

兩個擴充功能共用 `extension/` 中的同一份 MV3 原始碼樹，並使用零依賴的 Node 腳本建構：

- **Firefox（`dist-firefox/`）：** 執行 `node scripts/build-firefox.mjs`。它會原封不動地複製 `extension/`（保留 `browser_specific_settings` 與 Firefox 側邊欄）、驗證 manifest、在 `dist-firefox/` 產生未封裝建構，並將 `.zip` 與可安裝的 `.xpi` 打包到 `dist-releases/`。
  - **載入未封鎖的擴充功能：** 開啟 `about:debugging#/runtime/this-firefox`，點擊**載入暫時性附加元件…**，選取 `extension/manifest.json`（或 `dist-firefox/` 內的 manifest）。若要永久本地安裝，請在 `about:config` 中將 `xpinstall.signatures.required` 設為 `false`，並側載 `.xpi`。
- **Chromium（`dist-chromium/`）：** 執行 `node scripts/build-chromium.mjs`。它會將 Firefox manifest 轉換為 Chromium MV3 manifest（service-worker 背景、side panel 取代 sidebar）、在 `dist-chromium/` 產生未封裝建構，並將 `.zip` 打包到 `dist-releases/`。
  - **載入未封鎖的擴充功能：** 開啟 `chrome://extensions`，啟用**開發者模式**，點擊**載入未封裝的擴充功能**，選取 `dist-chromium/` 資料夾。

兩個建構輸出目錄都被 gitignore；`dist-releases/` 中打包好的發布版本（例如 `streamsync-firefox-extension-v2.2.2.zip` / `.xpi`、`streamsync-chromium-extension-v2.2.2.zip`）就是要提供給使用者的檔案。

## v2.2.2 亮點

- **完整 Pear Desktop 支援（`plugin/stream-sync/`）：** 帶來 YouTube 與 YouTube Music 播放清單 URL 匯入器（`…?list=PL…` / `OLAK…`）、跨**主持人 → 關閉 → 主持人**切換的持久化主機佇列快照、**清空佇列**、共用的作用中播放清單徽章、可收合的**本次工作階段已播放**曲目清單，以及具節流與過期鏡像重試機制的 HTTP 佇列派送至 Pear Desktop。
- **啟動面板與歡迎覆蓋層控制：** 新增**啟動時開啟面板**（面板與選單）與**啟動時不顯示歡迎覆蓋層**（跨次啟動持久化）。
- **擴充功能 PWA 交接：** 在主持人與聽眾模式下都新增了恆常可見的**Open Web PWA ↗** 按鈕，可立即交接至網頁/行動 PWA。

## v2.2.1 亮點

- **YouTube 與 YouTube Music 播放清單 URL 匯入器：** 貼上播放清單連結（`…?list=PL…` / `OLAK…`），StreamSync 會解析每一首曲目，並顯示即時載入進度、**清空佇列**按鈕與自動佇列持久化——您匯入的佇列在切換主持人**關閉 → 開啟**後不會遺失位置。
- **共用作用中播放清單徽章：** 房間 UI 上的徽章會顯示主持人目前作用中的播放清單，跨 Chromium、Firefox 與網頁 PWA 一致，聽眾可以在 YouTube / YouTube Music 上開啟它，或一鍵儲存到自己的函式庫。
- **工作階段紀錄（「複製曲目清單」）：** 兩個瀏覽器擴充功能與網頁 PWA 都會記錄房間中播放過的所有內容，並附**複製曲目清單**按鈕，可將完整工作階段複製為文字，方便發布到 Discord、VOD 備註或曲目清單。
- **無縫網頁 PWA → 擴充功能自動交接：** 當曲目有年齡限制或被封鎖嵌入時，從網頁 PWA 開啟會自動交接給已安裝的擴充功能——在同一房間設定聽眾模式，並在曲目結束後自動返回網頁 PWA。交接也會自動停用 YouTube 自動播放（讓主持人保持主導）、支援聽眾暱稱、即時鏡像主持人的切換，並新增可從面板切換的啟動指南覆蓋層。

## v2.2 亮點

- **私人 Discord Webhook：** 主持人可在主機設定中新增選填的 Discord webhook URL（`type="password"`、經 SSRF 驗證、私下儲存在中繼上），在切歌時發布含專輯封面與 `Listen in Sync` 連結的 `🎵 Now Playing` 嵌入（每房間 10 秒冷卻、去除 `@` 提及）。
- **聊天機器人端點（`!song` / `!next`）：** 公開的 `GET /room/<room-id>/next` 端點，回傳 JSON 或 `?format=text` 純文字，供 Nightbot、StreamElements、Fossabot 與 Carl-bot 使用。
- **主持人驗證佇列 API：** 以 Bearer 驗證的 `POST /room/<room-id>/queue` 端點，允許 Streamer.bot、SAMMI 與 Twitch Channel Point 獎勵透過純 HTTP 加入曲目。

## v2.0 亮點

- **同步歌詞（LRCLIB）：** 當主持人切歌時，聽眾會從 [lrclib.net](https://lrclib.net) 抓取時間戳歌詞，可收合的**歌詞**卡片會隨著播放即時標示當前行。曲目沒有歌詞時卡片會自動隱藏；結果依曲目快取。OBS 覆蓋層只要在 URL 加上 `&lyrics=1` 即可顯示相同內容。
- **專注模式：** **Focus** 按鈕（位於房間操作列）會隱藏佇列、推薦、串流嵌入、工作階段紀錄與音量控制——只留下正在播放、狀態膠囊、靜音/對齊與漂浮反應。您的選擇會記在裝置上。
- **鍵盤快捷鍵**（聽眾端，在欄位中輸入時忽略）：
  - `M` —— 播放靜音/取消靜音
  - `S` —— 跳回主持人的位置
  - `1`–`9` —— 發送九個表情反應（`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`，依序）
- **房間強調色：** 主持人可在佇列設定中設定選填的十六進位強調色（例如 `#ff6b6b`）；它會為每位聽眾與 OBS 覆蓋層渲染房間 UI。清空欄位即可恢復預設主題。
- **封鎖發送者：** 點擊佇列項目的「added by」徽章即可在本地封鎖該發送者——他們的漂浮反應將不再對您顯示（依裝置儲存，永不廣播）。
- **大量佇列匯入（主持人）：** 在主機佇列設定中開啟**大量匯入**，貼上最多 25 個 YouTube / YouTube Music URL 或 `藝人 - 名稱` 行；每行都會被解析並加入佇列。Spotify 播放清單可先用 [TuneMyMusic](https://www.tunemymusic.com) 或 [Soundiiz](https://soundiiz.com) 等免費工具轉換為 YouTube 連結。
- **播放清單匯入（主持人）：** 在佇列分頁中開啟**匯入 YouTube 播放清單**，貼上公開或未列出播放清單連結（`…?list=PL…` / `OLAK…`）——最多 100 首曲目會直接從播放清單頁面解析，可選擇性取代目前佇列，且在沒有播放內容時第一首會立即開始播放。個人化混音 / 電台清單（`RD…`）會被拒絕。

## 儲存庫結構

| 路徑 | 內容 |
| --- | --- |
| `plugin/stream-sync/` | Pear Desktop 外掛（面板 UI、選單操作、設定、連線生命週期） |
| `extension/` | 共用的 MV3 瀏覽器擴充功能原始碼（Firefox 版本；建構時轉換為 Chromium） |
| `scripts/build-chromium.mjs` / `scripts/build-firefox.mjs` | 零依賴建構腳本，輸出 `dist-chromium/`、`dist-firefox/`，並在 `dist-releases/` 打包發布版本 |
| `relay/` | Cloudflare Worker 中繼 + Durable Object 房間與目錄（`wrangler.jsonc`） |
| `wrangler.web.jsonc` | 網頁 PWA 部署的 Cloudflare Workers 設定（透過 `wrangler deploy -c wrangler.web.jsonc` 部署） |
| `bridge/src/index.ts` | 與 Pear Desktop 本地 API 伺服器通訊的無頭 CLI 橋接器 |
| `shared/protocol.ts` | 外掛、中繼與橋接器共用的線路協定（SPEC.md §4A） |
| `web/` | 可安裝的 iOS、Android 與桌面網頁聽眾 PWA（`https://streamsync-web.streamsync-app.workers.dev`） |
| `docs/index.html` | GitHub Pages 邀請登陸頁（`?room=<id>&relay=<origin>`） |

## Pear Desktop 外掛

1. 將 `plugin/stream-sync` 複製或符號連結到您的 Pear Desktop 外掛目錄。
2. 從外掛選單啟用 **StreamSync**。
3. 在面板中：
   - 選擇**主持人**或**聽眾**模式與房間 ID（`a–z`、`0–9`、`-`、`_`；3–32 字元）。
   - 中繼預設為社群執行個體
     `https://streamsync-relay.streamsync-app.workers.dev`。如有需要，請在設定中指向您自己的
     中繼（本地開發可用 `http://127.0.0.1:8787`）。
   - 主持人可以切換**串流模式**（套用 −2.5 秒偏移，讓聽眾落後主持人
     即時位置 2.5 秒，以符合 Discord/Twitch 串流延遲）與**列入公開目錄**
     並加上類型標籤。主持人也可以貼上選填的 **Discord 邀請連結**
     （`https://discord.gg/...`），網頁聽眾會看到為 **Join Discord ↗** 按鈕。
4. 使用**複製邀請連結**邀請他人——它會產生
   `https://marijuanjii.github.io/streamsync/?room=<id>&relay=<origin>`，開啟加入頁面
   （`docs/index.html`），並透過 `pear://` 深層連結交接給 Pear Desktop，
   另有複製到剪貼簿的備援方式供手動設定。
5. **隨機加入房間**（面板按鈕或選單操作）會從公開目錄中挑選一個隨機的即時房間，
   並遵守當前的類型篩選，以聽眾身分加入。
6. **即時正在播放與控制項**——顯示作用中曲目封面、進度條、聽眾人數徽章（`🎧 N listening`）、**播放/暫停**、**靜音**、**邀請**，以及暫停或失步時自動隱藏的**跳回主持人**恢復按鈕。
7. **聽眾歌曲推薦與協作佇列**——主持人可切換**允許聽眾推薦**（逐首提案）或**允許待播佇列（聽眾投票）** + **自動播放最高票曲目**，形成即時投票佇列。
8. **即時反應與 VOD 曲目清單錄製器**——發送漂浮表情反應（`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`）、錄製時間戳 VOD 曲目清單（`setlist.json` + YouTube 章節），並在共用社群中繼達到每日免費上限時取得自動指引。
9. **一鍵深層連結**——開啟 `pear://join?...` 或 `youtubemusic://join?...` URI 會直接啟動 Pear Desktop 進入該房間的聽眾模式。

## 橋接器 CLI（無頭 / 進階）

橋接器會與 Pear Desktop 內建 API 伺服器（`127.0.0.1:26538`）通訊：

```sh
npx tsx bridge/src/index.ts --mode host --room <id> [--relay <origin>] [--key <master_secret>] [--offset 0]
npx tsx bridge/src/index.ts --mode listener --room <id> [--relay <origin>] [--key <master_secret>] [--offset -2.5]
```

`--relay` 預設為上述社群中繼；`http://127.0.0.1[:port]` 與
`http://localhost[:port]` 僅供本地開發使用。Pear API token 可透過
`--pear-token` 或 `PEAR_API_TOKEN` / `PEAR_TOKEN` 環境變數傳入。

## 架構摘要

- **中繼（Relay）**——一個 Cloudflare Worker，負責驗證房間認領與狀態封包，
   透過 WebSocket（`/ws`）提供服務並以 HTTP polling 作為後援，並維護
   公開目錄 Durable Object（依標籤列出/取消列出房間）。
- **房間（Rooms）**——每個房間是一個 Durable Object，持有最新的主持人認領與
   狀態封包；主持人以事件驅動發布（切歌/播放/暫停時立即、seek 去抖動、45 秒 keepalive），聽眾透過 WS 接收更新。
- **驗證（Auth）**——各房間金鑰由 `sha256(master_secret + ":relay")` 衍生，因此房間的主機密絕不以
   明文傳到中繼，不同房間也有各自獨立的金鑰。
- **聽眾同步**——基於 RTT 的時鐘偏移估計，加上具滯回性的三級漂移
   校正：小於 1.5 秒忽略不計，1.5–4.0 秒套用溫和的速率調整（0.95×/1.05×）直到差距小於 0.3 秒，更大的跳變則硬性 seek。
- **串流模式**——主持人套用 −2.5 秒偏移，讓聽眾落後主持人 2.5 秒，
   使音訊與 Discord/Twitch 串流延遲對齊。

- **iOS 雙重音訊保護**——串流嵌入在 iPhone/iPad 上會自動靜音，讓 iOS Safari 的同步配樂音訊不受中斷地持續播放（行動裝置上要語音與音樂並行請使用 **Join Discord ↗**）。

## 安全與隱私

- **零暴露房間金鑰**——房間密鑰絕不透過網路傳輸；用戶端在與中繼驗證前先衍生各房間的 SHA-256 token（`sha256(master_secret + ":relay")`）。
- **加密遠端連線**——遠端中繼嚴格要求 `https://` / `wss://`（純 `http://` 僅限 `localhost` / `127.0.0.1` 供本地開發）。
- **嚴格嵌入與負載驗證**——直播串流嵌入僅限官方 HTTPS 網域（`twitch.tv`、`youtube.com`、`youtu.be`、`kick.com`），所有 WebSocket/VOD JSON 輸入都經過 schema 驗證。
- **濫用與配額防護**——逐連線速率限制與主持人驗證的審核機制保護公開房間，並讓免費層中繼維持在每日請求限額內。
- **私人 Webhook、絕不廣播（v2.2）**——Discord webhook URL 只存放在房間 Durable Object 的私人儲存空間：絕不會出現在狀態封包、`state.json` 或 WebSocket 廣播中。傳入的 URL 必須符合嚴格的 `https://discord.com/api/webhooks/...` 允許清單（防止 SSRF），輸出的嵌入會停用提及解析（`allowed_mentions: { parse: [] }`）並去除曲目文字中的 `@`，公開的 `/room/:id/next` 端點只公開正在播放的中繼資料——絕不暴露憑證。
- **v2.3–v2.4 強化**——一套對抗性「搞破壞」測試套件守護每次發布；過大 JSON 請求主體在邊緣被限額；目錄簽到依 IP 與房間進行速率限制；暫存房間聊天會去除 @提及/控制字元且絕不儲存；強化的 CSP 管理 BTTV/7TV 表情 CDN。

## 邀請頁面 / 自訂網域

`docs/index.html` 是獨立自主的靜態頁面，供 GitHub Pages（或任何
靜態主機）使用。它會讀取 `?room=` 與 `?relay=`、依外掛使用的相同規則驗證兩者，
提供一鍵**在網頁 / PWA 收聽**按鈕，以及通往 Pear Desktop 的 `pear://join?...` 深層連結，並
備援為複製房間 ID / 複製中繼來源按鈕與手動設定說明。

邀請連結指向 GitHub Pages 正式網站 [`https://marijuanjii.github.io/streamsync`](https://marijuanjii.github.io/streamsync)，直接由這個 `docs/` 目錄提供服務。
