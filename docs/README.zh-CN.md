# StreamSync

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Install_Now-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) [![Firefox Add-ons](https://img.shields.io/badge/Firefox_Add--ons-Install_Now-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

> **官方商店页面：** [Chrome Web Store](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) · [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

**语言:** [English](../README.md) · [Deutsch](README.de.md) · [Español](README.es.md) · [Français](README.fr.md) · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Português (BR)](README.pt-BR.md) · [Русский](README.ru.md) · [Türkçe](README.tr.md) · **简体中文** · [繁體中文](README.zh-TW.md)

在 **Firefox（YouTube 与 YouTube Music）**、**Pear Desktop**、**网页/移动 PWA（iOS 与 Android）** 以及 **OBS Studio** 之间实现同步播放：一人主持，其余人通过轻量级 Cloudflare Workers 中继跟随，并带有自动时钟漂移校正。StreamSync 开箱即用，支持两种使用场景：纯粹的同步 YouTube / YouTube Music 收听会话，以及在音乐之外嵌入 Twitch / YouTube Live / Kick 直播流的实时多流房间。

[![StreamSync — Phase-Locked Waveform](https://raw.githubusercontent.com/MarijuanJii/streamsync/main/web/hero-waveform.svg)](https://streamsync-web.streamsync-app.workers.dev/)

*StreamSync is an independent open-source project and is not affiliated with, endorsed by, or sponsored by YouTube, Google, YouTube Music, Twitch, Kick, Discord, BetterTTV, or 7TV.*

## 快速下载与安装（Windows、macOS、Linux 与移动端）

- **1. 网页与移动 PWA（iOS、Android、Chrome、Edge、Brave —— 零安装）：**
  - 在任意浏览器中打开 [**https://streamsync-web.streamsync-app.workers.dev**](https://streamsync-web.streamsync-app.workers.dev)，即可立即加入任意房间。
- **2. Chrome Web Store & Firefox 扩展（桌面端与 Android）：**
  - **Firefox 扩展（最简单，无需桌面应用）：** 从 [**Releases 页面**](https://github.com) 下载 `streamsync-firefox-extension-v2.2.2.zip` / `.xpi`（或通过 `about:debugging` 加载 `extension/manifest.json`）。可直接在 `https://music.youtube.com` 和 `https://www.youtube.com` 上使用，支持 Windows、macOS、Linux 以及 Firefox for Android，具备完整的主持人/听众同步、Saved Rooms（带实时状态徽章的好友列表）、协作队列、实时表情反应，以及可停靠的 Firefox 侧边栏。
  - **Chromium 扩展（Chrome、Edge、Brave、Opera —— MV3）：** 从 [**Releases 页面**](https://github.com) 下载 `streamsync-chromium-extension-v2.2.2.zip`，解压后在 `chrome://extensions` 中启用**开发者模式**并点击**加载已解压的扩展程序**选择解压后的文件夹（从源码构建请参阅下方的[浏览器扩展](#browser-extensions-chromium--firefox-mv3)部分）。与 Firefox 版本相同的主持人/听众同步、播放列表导入器、活动播放列表徽章和会话历史记录。
- **3. Pear Desktop 插件（Windows、macOS 与 Linux）：**
  - 从 [**Releases 页面**](https://github.com) 下载 `stream-sync-pear-plugin-v2.2.2.zip`，将 `stream-sync/` 文件夹解压到 Pear Desktop 的 `src/plugins/` 目录，然后构建 Pear Desktop（`pnpm dist`）。
- **4. 无头 CLI Bridge（新增）：** 无需任何 GUI 即可针对 Pear Desktop 的本地 API 运行同步——请参阅下方的 **Bridge CLI** 部分。

## v2.3.x – v2.4.0 Highlights

- **v2.4.0 — 目录签到速率限制：** 中继现在会对目录签到进行速率限制（按 IP 与按房间），加强公开房间发现功能抵御滥用的能力。
- **v2.4.0 — 主持人控制的临时房间消息：** open / slow / off 三种模式加屏蔽词，零持久化——房间消息绝不会被存储。
- **v2.4.0 — 共享 BTTV/7TV 表情：** 在聊天中内联渲染，并以浮动反应形式呈现在 Now Playing 舞台和 OBS 覆盖层之上，由针对表情 CDN 的强化 CSP 保护。
- **v2.4.0 — 离线房间流媒体框锁定：** 离线房间现在显示 "Host this room to load a synced multi-stream"，而不是过期的嵌入内容。
- **v2.4.0 — 更快首屏渲染：** Service Worker 预缓存图标与主视觉图。
- **v2.3.x — Theme Studio 自定义：** Brightness / Blur / Glass Opacity 滑块、4 个一键预设、Room Backdrop 预设，以及 Follow Host Room Theme。
- **v2.3.x — 多流链接：** 同步音乐旁的 YouTube / Twitch / Kick 切换胶囊按钮。
- **v2.3.x — VOD Replay、Saved Rooms、付费打赏限制队列与目录联邦。**

## 网页与移动 PWA 伴侣应用（iOS、Android 与 Web）

无需安装——没有 Pear Desktop 的朋友，或使用 iPhone、iPad、Android 的听众，都可以直接在浏览器中加入任何公开或私密房间，或将 StreamSync 安装为应用：

- **打开网页应用：** [https://streamsync-web.streamsync-app.workers.dev](https://streamsync-web.streamsync-app.workers.dev)
- **在 iOS 上安装（Safari）：** 打开上面的链接，点击**分享**，选择**添加到主屏幕**。*（注意：iOS Safari 同一时间只允许一个活动音频源，因此流媒体嵌入在 iOS 上会自动静音——请使用 **Join Discord ↗** 打开原生 Discord 应用，实现语音 + 音乐同时播放。）*
- **在 Android 上安装（Chrome / Firefox）：** 打开上面的链接，点击 **⋮**，选择**安装应用**（Firefox 上则为**更多 → 将应用添加到主屏幕**——Android 上的 Firefox 开箱即支持在同一标签页内双路音频并发播放，而 Samsung Sound Assistant / Multi sound 或分屏功能也能让其他 Android 浏览器混音流媒体或 Discord 音频）。
- **桌面浏览器（Firefox / Chrome / Edge / Brave）：** 所有桌面浏览器都原生支持完整的双路音频并发（流媒体嵌入 + 同步音乐 + Discord）。**Firefox** 最适合边玩游戏边后台同步，因为它不会对后台计时器进行激进限流（右键点击标签页 → **固定标签页**，或者可选使用 [PWAsForFirefox](https://github.com/filips123/PWAsForFirefox) 扩展获得独立窗口）。在 **Chrome、Edge 或 Brave** 中，点击地址栏中的**安装**图标以获得独立窗口，并保持其不最小化或启用 **Keep Screen Awake** 以避免后台标签页限流。
- **功能：** 带类型筛选的共享公开目录与**随机加入**、房间 ID 与邀请链接直接自动加入、RTT 时钟同步 + 三级漂移校正、锁屏 Media Session 元数据、**Keep Screen Awake** 开关、实时**表情反应**、**Up-Next Queue** 投票、**曲目推荐**、**开播通知**提醒、**Copy for Discord** 邀请、带可复制曲目列表的**会话曲目历史**、**Open in Pear Desktop ↗** 深度链接、音频健康恢复胶囊、**VOD 原声回放**（`vod.html`），以及下文列出的 v2.0 新增功能。

## 自托管你自己的 Cloudflare 中继（新手友好指南）

默认情况下，StreamSync 使用共享社区中继（`https://streamsync-relay.streamsync-app.workers.dev`）。如果你举办大型观影派对或直播，搭建自己的私有 Cloudflare 中继大约只需 5–10 分钟，并可避免共享的每日限额。

### Relay & Scaling Tiers

| 层级 | 费用 | 容量 / 最适合 | 说明 |
| --- | --- | --- | --- |
| **共享社区中继**（默认） | $0 | 朋友圈与小型直播 | 共享 Cloudflare Workers 免费额度——每天最多 9.5 万次请求；`state.json` 走边缘缓存（`max-age=2, stale-while-revalidate=3`）；Supporter Pass 可绕过该上限。日常收听足够，但非常繁忙的公开活动可能耗尽额度 |
| **免费自托管 Sidecar + Cloudflare Tunnel** | $0/月 | 1,500–5,000+ 并发观众，全天候 | 运行自己的中继 sidecar 并通过 `cloudflared` 隧道暴露 |
| **Workers Free 上的自有中继** | $0 | 中型直播与常规观影派对 | 你的账户每天 100,000 次请求 + SQLite Durable Objects（房间繁忙时自动使用 HTTP 轮询） |
| **Workers Paid**（`RELAY_TIER=paid`） | $5/月 | 大型公开直播与常开房间 | 每月 1000 万次请求——让所有人保持实时 WebSocket 连接并提高每个套接字的速率限制。设置 `RELAY_TIER=paid`（见下方部署步骤）即可启用 |
| **大型主播层级** | $5/月（Workers Paid）或 $5–$10/月（VPS） | 1 万–5 万+ 并发观众 | Workers Paid 解除免费层级的请求上限；边缘缓存的 `state.json` 可吸收轮询流量 |

### 方案 A：一键浏览器部署（无需编程或终端）

任何人都只需一个网页浏览器，约 5–10 分钟即可搭建自己的私有中继：

1. **先注册两个免费账户：**
   - 在 [github.com](https://github.com) 创建免费的 GitHub 账户（Cloudflare 用它来保存你的中继副本）。
   - 在 [cloudflare.com](https://cloudflare.com) 创建免费的 Cloudflare 账户，并在被询问时选择你的免费 `*.workers.dev` 名称。
2. **点击下方的部署按钮：**

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/MarijuanJii/streamsync/tree/main/relay)

3. **按提示逐步操作：** 在被询问时授权 GitHub，保留所有默认设置不变，然后点击 **Deploy**。
   - *（仅当你为 Cloudflare 支付 $5/月的 Workers Paid 计划时）*：部署完成后，在 Cloudflare 中打开你的 `streamsync-relay` 项目 → **Settings → Variables and Secrets**，点击 `RELAY_TIER` 旁边的 **Edit**，将 `free` 改为 `paid`。
4. **将你的链接复制到 StreamSync 中：** Cloudflare 完成后，复制你的 `https://streamsync-relay.<your-name>.workers.dev` 链接并粘贴到 StreamSync 内的 **Relay origin**（以及 **Directory relay**）中。

### 方案 B：终端部署（Windows、macOS 与 Linux）

#### 1. 安装前置条件
- **Node.js（必需）：** 从 [nodejs.org](https://nodejs.org) 下载并安装 LTS 版本。
- **Git（可选）：** 从 [git-scm.com](https://git-scm.com) 安装，或直接在此 GitHub 页面点击 **Code -> Download ZIP** 并解压。

#### 2. 创建免费的 Cloudflare 账户
- 在 [https://cloudflare.com](https://cloudflare.com) 注册。系统会自动包含一个免费的 `*.workers.dev` 子域名——你无需购买域名。

#### 3. 在中继文件夹中打开终端
- **Windows：** 打开解压后的 `streamsync` 文件夹，点击顶部地址栏，输入 `powershell`，然后按 **Enter**。
- **macOS / Linux：** 打开终端并 `cd` 进入你下载的 `streamsync` 文件夹。

进入 `relay` 文件夹：
```bash
cd relay
```

#### 4. 登录并部署
首先，登录 Cloudflare（会打开你的浏览器——点击 **Allow**）：
```bash
npx -y wrangler login
```
然后用**一条命令**按照你的 Cloudflare 计划进行部署：
- **免费计划（$0/月）：**
  ```bash
  npx -y wrangler deploy
  ```
- **付费计划（$5/月）：**
  ```bash
  npx -y wrangler deploy --var RELAY_TIER:paid
  ```

Wrangler 会自动配置 SQLite Durable Objects（`RoomDurableObject` 和 `DirectoryDurableObject`）并打印你的个人 URL（例如 `https://streamsync-relay.<your-name>.workers.dev`）。

#### 5. 连接 StreamSync
复制你新的 `*.workers.dev` URL 并粘贴到 StreamSync 面板中的 **Relay origin**（以及 **Directory relay**）里。之后你复制的任何邀请链接都会自动使用你的私有中继！

## 主播集成（Discord、聊天机器人 & Streamer.bot / SAMMI）

### 私有 Discord Webhooks

主持人可以将 Discord webhook URL 粘贴到 **Host Settings → Discord Webhook URL (optional)**（在你的服务器中通过 *Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL* 创建）。当直播主持人切换曲目时，StreamSync 会向你的 Discord 发布一条 **🎵 Now Playing** 嵌入消息，包含：

- 曲目名称和艺术家
- YouTube 专辑缩略图
- 你房间的强调色作为嵌入颜色
- 一个 **Listen in Sync** 链接，直接跳转到网页应用（`?room=<id>`）

隐私与安全保护措施：

- **每个房间每 10 秒只发布一条消息** —— 快速切换曲目不会刷屏你的频道。
- **不可能出现提及（@）** —— 嵌入消息发送时带有 `allowed_mentions: { parse: [] }`，且所有曲目文本都会去除 `@` 符号，因此像 `@everyone remix` 这样的歌名永远不会 ping 到任何人。
- **Webhook URL 绝不会离开中继的私有存储** —— 它不属于房间状态数据包、`state.json` 或 WebSocket 广播的一部分，听众无法读取。
- **严格的 URL 验证（SSRF 防护）** —— 仅接受 `https://discord.com/api/webhooks/...` 和 `https://discordapp.com/api/webhooks/...` URL；其他一律拒绝。清空该字段会立即禁用 webhook 发布。

### 聊天机器人端点：`!song` / `!next`

中继为聊天机器人（Nightbot、StreamElements、Fossabot、Carl-bot，或任何其他能抓取 URL 的工具）提供了一个公开的只读端点：

```
GET https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next
```

- **默认（JSON）：** `{ live, room, now_playing, up_next, queue_count, suggestion_count, join_url }` —— 在边缘缓存 3 秒，启用 CORS。
- **`?format=text`：** 一行纯文本，例如 `Now Playing: Song by Artist | Up Next: Another Song | Join: https://...`（去除换行符、控制字符和 `@` 符号）—— 非常适合命令输出。

机器人命令示例：

| 机器人 | 命令 |
| --- | --- |
| **Nightbot** | `$(urlfetch https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next?format=text)` |
| **StreamElements** | 指向同一 URL 的自定义 API 命令（`!song`、`!next`） |
| **Fossabot / Carl-bot** | `$customapi[...]` / 使用文本端点的自定义命令 |

### 主持人认证的队列 API（Streamer.bot / SAMMI）

无法持有 WebSocket 的工具——Streamer.bot 动作、SAMMI decks、自定义脚本——可以使用房间的中继密钥（`sha256(<master secret>:relay)`，与插件用于身份验证的密钥相同）通过普通 HTTP 添加队列项：

```
POST https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/queue
Authorization: Bearer <relay-key>
Content-Type: application/json

{ "video_id": "dQw4w9WgXcQ", "title": "Track name", "artist": "Artist", "duration_s": 212 }
```

中继会验证视频 ID，执行 25 项队列上限和主持人的最长曲目时长设置（与应用内添加队列相同的规则），然后将更新后的队列重新广播给每位听众。无效或缺失的密钥会以 `401`/`403` 拒绝。

## 浏览器扩展（Chromium 与 Firefox MV3）

两个扩展共享 `extension/` 中的一套 MV3 源码树，并使用零依赖 Node 脚本构建：

- **Firefox（`dist-firefox/`）：** 运行 `node scripts/build-firefox.mjs`。它会原样复制 `extension/`（保留 `browser_specific_settings` 和 Firefox 侧边栏）、验证 manifest、在 `dist-firefox/` 生成未打包构建，并在 `dist-releases/` 中打包 `.zip` 和可安装的 `.xpi`。
  - **加载已解压的扩展程序：** 打开 `about:debugging#/runtime/this-firefox`，点击**加载临时附加组件…**，选择 `extension/manifest.json`（或 `dist-firefox/` 内的 manifest）。如需永久本地安装，请在 `about:config` 中将 `xpinstall.signatures.required` 设为 `false` 并侧载 `.xpi`。
- **Chromium（`dist-chromium/`）：** 运行 `node scripts/build-chromium.mjs`。它会将 Firefox manifest 转换为 Chromium MV3 manifest（service-worker 后台、side panel 替代 sidebar）、在 `dist-chromium/` 生成未打包构建，并在 `dist-releases/` 中打包 `.zip`。
  - **加载已解压的扩展程序：** 打开 `chrome://extensions`，启用**开发者模式**，点击**加载已解压的扩展程序**，选择 `dist-chromium/` 文件夹。

两个构建目录都是被 gitignore 的输出目录；`dist-releases/` 中打包的发布文件（例如 `streamsync-firefox-extension-v2.2.2.zip` / `.xpi`、`streamsync-chromium-extension-v2.2.2.zip`）才是你分发给用户的内容。

## v2.2.2 亮点

- **完整 Pear Desktop 对等功能（`plugin/stream-sync/`）：** 带来 YouTube 与 YouTube Music 播放列表 URL 导入器（`…?list=PL…` / `OLAK…`）、跨**主持人 → 关 → 主持人**切换的持久化主持人队列快照、**Clear Queue**、共享活动播放列表徽章、可折叠的**Played this session**曲目列表，以及带过期镜像重试的 HTTP 节流队列分发。
- **启动面板与欢迎覆盖层控制：** 新增**Open Panel on Startup**（面板与菜单）和 **Don't show welcome overlay on startup**（跨启动持久保存）。
- **扩展 PWA 交接：** 在主持人和听众模式下都新增了始终可见的 **Open Web PWA ↗** 按钮，可即时切换到网页/移动 PWA。

## v2.2.1 亮点

- **YouTube 与 YouTube Music 播放列表 URL 导入器：** 粘贴播放列表链接（`…?list=PL…` / `OLAK…`），StreamSync 会解析每首曲目并显示实时加载进度、**Clear Queue** 按钮和自动队列持久化——你导入的队列在将主持人**关 → 开**切换后仍保留原有位置。
- **共享活动播放列表徽章：** 房间 UI 上的一个徽章会显示主持人当前活动的播放列表，跨 Chromium、Firefox 和网页 PWA 同步，听众可以在 YouTube / YouTube Music 上打开它，或一键保存到自己的资料库。
- **会话历史（"Copy Tracklist"）：** 两款浏览器扩展和网页 PWA 都会记录房间中播放过的所有内容，并提供 **Copy Tracklist** 按钮，将整个会话以文本形式复制，用于 Discord 发布、VOD 备注或歌单。
- **无缝网页 PWA → 扩展自动交接：** 当曲目受年龄限制或被禁止嵌入时，从网页 PWA 打开它会自动交接给已安装的扩展——在同一房间配置听众模式，并在曲目结束时自动返回网页 PWA。该交接还会自动禁用 YouTube Autoplay（让主持人保持控制）、支持听众昵称、即时镜像主持人的实时切换，并新增一个可从面板切换的启动引导覆盖层。

## v2.2 亮点

- **私有 Discord Webhooks：** 主持人可在 Host Settings 中添加可选的 Discord webhook URL（`type="password"`、经 SSRF 验证、私密存储在中继上），在曲目切换时发布带专辑封面和 `Listen in Sync` 链接的 `🎵 Now Playing` 嵌入消息（每房间 10 秒冷却，去除 `@` 提及）。
- **聊天机器人端点（`!song` / `!next`）：** 公开的 `GET /room/<room-id>/next` 端点，为 Nightbot、StreamElements、Fossabot 和 Carl-bot 返回 JSON 或 `?format=text` 纯文本。
- **主持人认证的队列 API：** 使用 Bearer 认证的 `POST /room/<room-id>/queue` 端点，允许 Streamer.bot、SAMMI 和 Twitch Channel Point rewards 通过普通 HTTP 添加曲目到队列。

## v2.0 亮点

- **同步歌词（LRCLIB）：** 当主持人切换曲目时，听众会从 [lrclib.net](https://lrclib.net) 获取带时间戳的歌词，可折叠的**Lyrics**卡片会随播放进度高亮当前行。若曲目没有歌词则卡片自动隐藏；结果按曲目缓存。OBS 覆盖层只需在 URL 中添加 `&lyrics=1` 即可显示相同内容。
- **专注模式：** **Focus** 按钮（位于房间操作行）会隐藏队列、推荐、流媒体嵌入、会话历史和音量控制——只留下 Now Playing、状态胶囊、Mute/Snap 和浮动表情反应。你的选择会在设备上被记住。
- **键盘快捷键**（听众端，在输入框中输入时忽略）：
  - `M` —— 静音/取消静音播放
  - `S` —— 跳回主持人的位置
  - `1`–`9` —— 发送九个表情反应（`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`，按顺序）
- **房间强调色：** 主持人可在队列设置中设置可选的十六进制强调色（例如 `#ff6b6b`）；它会为每位听众和 OBS 覆盖层的房间 UI 着色。清空该字段可恢复默认主题。
- **发送者静音：** 点击队列项的"added by"徽章可在本地静音该发送者——他们的浮动表情反应对你不再显示（按设备存储，绝不广播）。
- **批量队列导入（主持人）：** 在 Host Queue Settings 中打开 **Bulk import**，粘贴最多 25 条 YouTube / YouTube Music URL 或 `Artist - Title` 行；每行都会被解析并添加到队列。Spotify 播放列表可先通过 [TuneMyMusic](https://www.tunemymusic.com) 或 [Soundiiz](https://soundiiz.com) 等免费工具转换为 YouTube 链接。
- **播放列表导入（主持人）：** 在 Queue 标签页中打开**Import a YouTube playlist**，粘贴公开或不公开的播放列表链接（`…?list=PL…` / `OLAK…`）——最多 100 首曲目会直接从播放列表页面解析，可选择替换当前队列；若当前没有播放内容，第一首曲目会立即开始播放。个性化混音/电台列表（`RD…`）会被拒绝。

## 仓库结构

| 路径 | 说明 |
| --- | --- |
| `plugin/stream-sync/` | Pear Desktop 插件（面板 UI、菜单操作、配置、连接生命周期） |
| `extension/` | 共享的 MV3 浏览器扩展源码（Firefox 风格；构建时转换为 Chromium） |
| `scripts/build-chromium.mjs` / `scripts/build-firefox.mjs` | 零依赖构建脚本，生成 `dist-chromium/`、`dist-firefox/` 及 `dist-releases/` 中的打包发布文件 |
| `relay/` | Cloudflare Worker 中继 + Durable Object 房间和目录（`wrangler.jsonc`） |
| `wrangler.web.jsonc` | Web PWA 部署的 Cloudflare Workers 配置（通过 `wrangler deploy -c wrangler.web.jsonc` 部署） |
| `bridge/src/index.ts` | 与 Pear Desktop 本地 API 服务器通信的无头 CLI bridge |
| `shared/protocol.ts` | 插件、中继和 bridge 共享的线路协议（SPEC.md §4A） |
| `web/` | 可安装的 iOS、Android 和桌面网页听众 PWA（`https://streamsync-web.streamsync-app.workers.dev`） |
| `docs/index.html` | GitHub Pages 邀请落地页（`?room=<id>&relay=<origin>`） |

## Pear Desktop Plugin

1. 将 `plugin/stream-sync` 复制或符号链接到你的 Pear Desktop 插件目录。
2. 在插件菜单中启用 **StreamSync**。
3. 在面板中：
   - 选择**主持人**或**听众**模式和一个房间 ID（`a–z`、`0–9`、`-`、`_`；3–32 个字符）。
   - 中继默认为社区实例
     `https://streamsync-relay.streamsync-app.workers.dev`。如有需要，可在设置中指向你自己的
     中继（本地开发可用 `http://127.0.0.1:8787`）。
   - 主持人可以切换**Stream Mode**（应用 −2.5 秒偏移，使听众落后主持人直播位置
     2.5 秒，以匹配 Discord/Twitch 流延迟）以及**List in public directory**并附带类型标签。主持人还可以粘贴可选的 **Discord invite link**
     （`https://discord.gg/...`），网页听众会看到一个 **Join Discord ↗** 按钮。
4. 使用 **Copy Invite Link** 邀请他人——它会生成
   `https://marijuanjii.github.io/streamsync/?room=<id>&relay=<origin>`，打开加入页面
   （`docs/index.html`），通过 `pear://` 深度链接交接给 Pear Desktop，
   并提供复制到剪贴板的回退方式以便手动设置。
5. **Join Random Room**（面板按钮或菜单操作）会从公开目录中随机挑选一个正在直播的房间，
   遵循当前的类型筛选条件，并以听众身份加入。
6. **实时 Now Playing 与控制** —— 显示当前曲目封面、进度条、听众数徽章（`🎧 N listening`）、**Play/Pause**、**Mute**、**Invite**，以及在暂停或失步时自动隐藏的 **Snap back to Host** 恢复按钮。
7. **听众曲目推荐与协作队列** —— 主持人可切换**Allow Listener Suggestions**进行逐首推荐，或启用**Allow Up-Next Queue (Listener Voting)** + **Auto-play Top Queued Track**实现实时投票队列。
8. **实时反应与 VOD 歌单录制器** —— 发送浮动表情反应（`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`）、录制带时间戳的 VOD 歌单（`setlist.json` + YouTube chapters），并在共享社区中继达到每日免费限额时获得自动提示。
9. **一键深度链接** —— 打开 `pear://join?...` 或 `youtubemusic://join?...` URI 会直接启动 Pear Desktop 进入该房间的听众模式。

## Bridge CLI（无头 / 高级）

Bridge 与 Pear Desktop 内置的 API 服务器通信，地址为 `127.0.0.1:26538`：

```sh
npx tsx bridge/src/index.ts --mode host --room <id> [--relay <origin>] [--key <master_secret>] [--offset 0]
npx tsx bridge/src/index.ts --mode listener --room <id> [--relay <origin>] [--key <master_secret>] [--offset -2.5]
```

`--relay` 默认为上述社区中继；`http://127.0.0.1[:port]` 和
`http://localhost[:port]` 仅接受用于本地开发。Pear API token 可通过 `--pear-token` 或
`PEAR_API_TOKEN` / `PEAR_TOKEN` 环境变量传入。

## 架构概述

- **中继（Relay）** —— 一个 Cloudflare Worker，负责验证房间声明和状态数据包，
  通过 WebSocket（`/ws`）提供服务并支持 HTTP 轮询回退，同时维护一个
  公开目录 Durable Object（按标签列出/取消列出房间）。
- **房间（Rooms）** —— 每个房间是一个 Durable Object，保存最新的主持人声明和
  状态数据包；主持人以事件驱动方式发布（曲目切换/播放/暂停时立即发送、
  防抖 seek、45 秒 keepalive），听众通过 WS 接收更新。
- **认证（Auth）** —— 每房间密钥由 `sha256(master_secret + ":relay")` 派生，因此房间的
  master secret 绝不会以明文形式传输到中继，且不同房间拥有独立的密钥。
- **听众同步** —— 基于 RTT 的时钟偏移估计加上带滞回的三级漂移
  校正：1.5 秒以内忽略；1.5–4.0 秒应用温和的速率调整（0.95×/1.05×）直到误差在 0.3 秒内；更大的跳变则硬 seek。
- **Stream Mode** —— 主持人应用 −2.5 秒偏移，使听众落后主持人 2.5 秒，
  以对齐 Discord/Twitch 流延迟的音频。

- **iOS 双音频保护** —— 流媒体嵌入在 iPhone/iPad 上会自动静音，让 iOS Safari 保持同步原声音频不间断播放（在移动端使用 **Join Discord ↗** 实现语音 + 音乐同时播放）。

## 安全与隐私

- **零暴露房间密钥** —— 房间机密绝不会在网络上传输；客户端在向中继认证之前会派生一个每房间 SHA-256 token（`sha256(master_secret + ":relay")`）。
- **加密远程连接** —— 远程中继严格需要 `https://` / `wss://`（明文 `http://` 仅限 `localhost` / `127.0.0.1` 用于本地开发）。
- **严格的嵌入与负载验证** —— 直播流媒体嵌入限制为官方 HTTPS 域名（`twitch.tv`、`youtube.com`、`youtu.be`、`kick.com`），所有 WebSocket/VOD JSON 输入都经过 schema 验证。
- **滥用与配额保护** —— 每连接速率限制和主持人认证的审核功能保护公开房间，并使免费层级中继保持在每日请求限额之内。
- **私有 Webhooks，绝不广播（v2.2）** —— Discord webhook URL 仅存在于房间 Durable Object 的私有存储中：它们绝不会出现在状态数据包、`state.json` 或 WebSocket 广播中。传入的 URL 必须匹配严格的 `https://discord.com/api/webhooks/...` 白名单（SSRF 防护），发出的嵌入消息禁用提及解析（`allowed_mentions: { parse: [] }`）并去除曲目文本中的 `@`，公开的 `/room/:id/next` 端点只暴露正在播放的元数据——绝不暴露凭据。
- **v2.3–v2.4 安全加固** —— 对抗性破坏测试套件守护每一次发布；超大 JSON 请求体在边缘层被限制大小；目录签到按 IP 与按房间进行速率限制；临时房间聊天会剥离 @提及/控制字符且绝不会被存储；强化 CSP 管理 BTTV/7TV 表情 CDN。

## 邀请页面 / 自定义域名

`docs/index.html` 是一个自包含的静态页面，用于 GitHub Pages（或任何
静态托管）。它读取 `?room=` 和 `?relay=`，按照与插件相同的规则验证两者，提供一个一键 **Listen in Web / PWA** 按钮，以及指向 Pear Desktop 的 `pear://join?...` 深度链接，并回退到 Copy Room ID / Copy Relay Origin 按钮及手动设置说明。

邀请链接指向 GitHub Pages 上的实时站点 [`https://marijuanjii.github.io/streamsync`](https://marijuanjii.github.io/streamsync)，该站点直接由此 `docs/` 目录提供服务。