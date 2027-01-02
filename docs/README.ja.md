# StreamSync

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Install_Now-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) [![Firefox Add-ons](https://img.shields.io/badge/Firefox_Add--ons-Install_Now-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

> **公式ストアページ:** [Chrome Web Store](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) · [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

**言語:** [English](../README.md) · [Deutsch](README.de.md) · [Español](README.es.md) · [Français](README.fr.md) · [Bahasa Indonesia](README.id.md) · **日本語** · [한국어](README.ko.md) · [Português (BR)](README.pt-BR.md) · [Русский](README.ru.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

**Firefox（YouTube & YouTube Music）**、**Pear Desktop**、**Web/モバイル PWA（iOS & Android）**、および **OBS Studio** 間で同期再生：1人のホストが配信し、他の全員が軽量な Cloudflare Workers リレー経由で追従し、自動クロックドリフト補正を行います。StreamSync は2つのユースケースを標準でサポートしています：純粋に同期 YouTube / YouTube Music を聴くだけのセッションと、音楽と併せて Twitch / YouTube Live / Kick の配信を埋め込むライブのマルチストリームルームです。

[![StreamSync — Phase-Locked Waveform](https://raw.githubusercontent.com/MarijuanJii/streamsync/main/web/hero-waveform.svg)](https://streamsync-web.streamsync-app.workers.dev/)

*StreamSync is an independent open-source project and is not affiliated with, endorsed by, or sponsored by YouTube, Google, YouTube Music, Twitch, Kick, Discord, BetterTTV, or 7TV.*

## クイックダウンロードとセットアップ（Windows、macOS、Linux & モバイル）

- **1. Web & モバイル PWA（iOS、Android、Chrome、Edge、Brave — ゼロインストール）：**
  - あらゆるブラウザで [**https://streamsync-web.streamsync-app.workers.dev**](https://streamsync-web.streamsync-app.workers.dev) を開き、すぐにどのルームにも参加できます。
- **2. Chrome Web Store & Firefox アドオン（デスクトップ & Android）：**
  - **Firefox アドオン（最も簡単、デスクトップアプリ不要）：** [**Releases ページ**](https://github.com)から `streamsync-firefox-extension-v2.2.2.zip` / `.xpi` をダウンロード（または `extension/manifest.json` を `about:debugging` で読み込み）。Windows、macOS、Linux、および Firefox for Android のいずれでも `https://music.youtube.com` と `https://www.youtube.com` でそのまま動作し、完全なホスト/リスナー同期、Saved Rooms（ライブステータスバッジ付きの友だちリスト）、Collaborative Queue、Live Reactions、ドック可能な Firefox サイドバーに対応。
  - **Chromium 拡張機能（Chrome、Edge、Brave、Opera — MV3）：** [**Releases ページ**](https://github.com)から `streamsync-chromium-extension-v2.2.2.zip` をダウンロードして展開し、`chrome://extensions` で **Developer mode** を有効にして、展開したフォルダで **Load unpacked** をクリック（ソースからのビルドについては下の [Browser Extensions](#browser-extensions-chromium--firefox-mv3) を参照）。Firefox ビルドと同じく、ホスト/リスナー同期、プレイリストインポーター、アクティブプレイリストバッジ、セッション履歴に対応。
- **3. Pear Desktop プラグイン（Windows、macOS & Linux）：**
  - [**Releases ページ**](https://github.com)から `stream-sync-pear-plugin-v2.2.2.zip` をダウンロードし、`stream-sync/` フォルダを Pear Desktop の `src/plugins/` ディレクトリに展開して、Pear Desktop をビルドします（`pnpm dist`）。
- **4. ヘッドレス CLI ブリッジ（新規）：** GUI なしで Pear Desktop のローカル API に対して同期を実行します — 下の **Bridge CLI** セクションを参照してください。

## v2.3.x – v2.4.0 Highlights

- **v2.4.0 — ディレクトリチェックインのレート制限：** リレーはディレクトリチェックインをレート制限するようになり（IPごと & ルームごと）、公開ルームの検索を悪用から強化しました。
- **v2.4.0 — ホスト制御の一時的なルームメッセージ：** open / slow / off の3モード＋ブロックワードに対応、永続化はゼロ — ルームメッセージは決して保存されません。
- **v2.4.0 — 共有 BTTV/7TV エモート：** チャットにインラインで描画され、Now Playing ステージと OBS オーバーレイの上にフローティングリアクションとしても表示されます。エモート CDN のための強化された CSP の背後で動作します。
- **v2.4.0 — オフラインルームのストリームボックスロック：** オフラインのルームには古い埋め込みの代わりに "Host this room to load a synced multi-stream" と表示されます。
- **v2.4.0 — ファーストペイントの高速化：** サービスワーカーによるアイコンとヒーローアートのプリキャッシュ。
- **v2.3.x — Theme Studio カスタマイズ：** Brightness / Blur / Glass Opacity スライダー、4つのワンタッププリセット、Room Backdrop プリセット、そして Follow Host Room Theme。
- **v2.3.x — マルチストリームリンク：** 同期音楽の隣に YouTube / Twitch / Kick 切り替えピル。
- **v2.3.x — VOD Replay、Saved Rooms、有料ティップ制限付きキュー & ディレクトリフェデレーション。**

## Web & モバイル PWA コンパニオン（iOS、Android、& Web）

インストールは不要です — Pear Desktop を持たない友だちや、iPhone、iPad、Android のリスナーは、ブラウザから直接public/プライベートのどのルームにも参加でき、StreamSync をアプリとしてインストールすることもできます：

- **Web アプリを開く：** [https://streamsync-web.streamsync-app.workers.dev](https://streamsync-web.streamsync-app.workers.dev)
- **iOS（Safari）にインストール：** 上のリンクを開き、**Share** をタップして **Add to Home Screen** を選択。*(注：iOS Safari は同時に1つのアクティブなオーディオソースしか許可しないため、ストリーム埋め込みは iOS で自動的にミュートされます — ボイスと音楽を同時に使うには **Join Discord ↗** を使ってネイティブの Discord アプリを開いてください。)*
- **Android（Chrome / Firefox）にインストール：** 上のリンクを開き、**⋮** をタップして **Install app** を選択（Firefox では **More → Add app to Home screen**）。Android の Firefox は1つのタブ内でデュアルオーディオを標準で同時に出力できますが、Samsung Sound Assistant / Multi sound や分割画面を使えば他の Android ブラウザでもストリームや Discord のオーディオをミックスできます。
- **デスクトップブラウザ（Firefox / Chrome / Edge / Brave）：** すべてのデスクトップブラウザは完全な同時デュアルオーディオ（ストリーム埋め込み + 同期音楽 + Discord）をネイティブでサポートしています。**Firefox** はゲーム中にバックグラウンドで同期するのに最適です。バックグラウンドタイマーを積極的にスロットリングしないためです（タブを右クリック → **Pin Tab**、または [PWAsForFirefox](https://github.com/filips123/PWAsForFirefox) 拡張機能を使って独立したウィンドウにするのも可）。**Chrome、Edge、または Brave** では、アドレスバーの **Install** アイコンをクリックして独立したウィンドウに し、最小化しないか **Keep Screen Awake** を有効にしてバックグラウンドタブのスロットリングを回避してください。
- **機能：** ジャンルフィルタリングと **Join Random** 付きの共有パブリックディレクトリ、ルーム ID と招待リンクの直接自動参加、RTT クロック同期 + 3段階ドリフト補正、ロック画面での Media Session メタデータ表示、**Keep Screen Awake** トグル、ライブ **Emoji Reactions**、**Up-Next Queue** 投票、**Track Suggestions**、**Notify when live** アラート、**Copy for Discord** 招待、コピー可能なトラックリスト付きの **Session Track History**、**Open in Pear Desktop ↗** ディープリンク、オーディオヘルスの再開ピル、**VOD Soundtrack Replay**（`vod.html`）、そして以下の v2.0 追加機能。

## 独自の Cloudflare リレーをセルフホストする（初心者向けガイド）

デフォルトでは、StreamSync は共有コミュニティリレー（`https://streamsync-relay.streamsync-app.workers.dev`）を使用します。大規模な観覧会や配信を行う場合は、自分専用のプライベート Cloudflare リレーを設定するのに約5〜10分かかり、共有の1日あたりの制限も回避できます。

### Relay & Scaling Tiers

| ティア | 費用 | 容量 / 最適 | 備考 |
| --- | --- | --- | --- |
| **共有コミュニティリレー**（デフォルト） | $0 | 友だちグループと小規模な配信 | 共有の Cloudflare Workers Free 枠 — 1日あたり最大95Kリクエスト；`state.json` はエッジキャッシュ（`max-age=2, stale-while-revalidate=3`）；Supporter Pass なら上限を回避。日常の視聴には十分ですが、非常に混雑した公開イベントでは枯渇する可能性があります |
| **フリー セルフホスト サイドカー + Cloudflare Tunnel** | $0/月 | 同時視聴者1,500〜5,000人以上、24時間7日 | 独自のリレーサイドカーを運用し、`cloudflared` トンネルで公開する |
| **Workers Free 上の独自リレー** | $0 | 中規模の配信と定期的な観覧会 | 自分のアカウントで1日あたり100,000リクエスト + SQLite Durable Objects（ルームが混雑すると自動的に HTTP ポーリングを使用） |
| **Workers Paid**（`RELAY_TIER=paid`） | $5/月 | 大規模な公開配信と常時稼働ルーム | 月10Mリクエスト — 全員をリアルタイムの WebSocket に接続したまま維持し、ソケットごとのレート制限を引き上げます。参加する場合は `RELAY_TIER=paid` を設定してください（以下のデプロイ手順を参照） |
| **大規模配信者向けティア** | $5/月（Workers Paid）または $5〜$10/月（VPS） | 同時視聴者10K〜50K人以上 | Workers Paid ならフリー枠のリクエスト上限が撤廃；エッジキャッシュされた `state.json` がポーリングトラフィックを吸収 |

### オプション A：1クリックのブラウザデプロイ（コーディングやターミナルは不要）

誰でもウェブブラウザだけで約5〜10分で自分専用のプライベートリレーを設定できます：

1. **まず2つの無料アカウントに登録します：**
   - [github.com](https://github.com) で無料の GitHub アカウントを作成します（Cloudflare はこれを使ってリレーのコピーを保存します）。
   - [cloudflare.com](https://cloudflare.com) で無料の Cloudflare アカウントを作成し、求められたら無料の `*.workers.dev` 名前を選択します。
2. **下のデプロイボタンをクリックします：**

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/MarijuanJii/streamsync/tree/main/relay)

3. **プロンプトに従って進めます：** GitHub の認証を求められたら承認し、すべてのデフォルト設定はそのままにして **Deploy** をクリックします。
   - *(Cloudflare に $5/月支払って Workers Paid プランを使う場合のみ)*：デプロイ後、Cloudflare で `streamsync-relay` プロジェクトを開き → **Settings → Variables and Secrets**、`RELAY_TIER` の横の **Edit** をクリックして `free` を `paid` に変更します。
4. **リンクを StreamSync にコピーします：** Cloudflare の処理が完了したら、`https://streamsync-relay.<your-name>.workers.dev` リンクをコピーして StreamSync 内の **Relay origin**（および **Directory relay**）に貼り付けます。

### オプション B：ターミナルでのデプロイ（Windows、macOS、& Linux）

#### 1. 前提ソフトウェアのインストール
- **Node.js（必須）：** [nodejs.org](https://nodejs.org) から LTS バージョンをダウンロードしてインストールします。
- **Git（任意）：** [git-scm.com](https://git-scm.com) からインストールするか、この GitHub ページで **Code -> Download ZIP** をクリックして展開するだけでも構いません。

#### 2. 無料の Cloudflare アカウントを作成
- [https://cloudflare.com](https://cloudflare.com) でサインアップします。無料の `*.workers.dev` サブドメインが自動的に含まれるため、ドメインを購入する必要はありません。

#### 3. リレーフォルダでターミナルを開く
- **Windows：** 展開した `streamsync` フォルダを開き、上部のアドレスバーをクリックして `powershell` と入力し、**Enter** を押します。
- **macOS / Linux：** ターミナルを開き、ダウンロードした `streamsync` フォルダに `cd` します。

`relay` フォルダに移動します：
```bash
cd relay
```

#### 4. ログインしてデプロイ
まず Cloudflare にログインします（ブラウザが開きます — **Allow** をクリックしてください）：
```bash
npx -y wrangler login
```
次に、Cloudflare のプランに合った **1つのコマンド** でデプロイします：
- **フリープラン（$0/月）：**
  ```bash
  npx -y wrangler deploy
  ```
- **有料プラン（$5/月）：**
  ```bash
  npx -y wrangler deploy --var RELAY_TIER:paid
  ```

Wrangler が SQLite Durable Objects（`RoomDurableObject` と `DirectoryDurableObject`）を自動的にプロビジョニングし、あなたの専用 URL（例：`https://streamsync-relay.<your-name>.workers.dev`）を表示します。

#### 5. StreamSync を接続
新しい `*.workers.dev` URL をコピーして、StreamSync パネル内の **Relay origin**（および **Directory relay**）に貼り付けます。これでコピーするすべての招待リンクが自動的にプライベートリレーを使用します！

## ストリーマー連携（Discord、チャットボット & Streamer.bot / SAMMI）

### プライベート Discord Webhook

ホストは **Host Settings → Discord Webhook URL (optional)** に Discord の webhook URL を貼り付けることができます（サーバーの *Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL* で作成）。ライブホストがトラックを変更すると、StreamSync があなたの Discord に **🎵 Now Playing** 埋め込みを投稿します：

- トラックのタイトルとアーティスト
- YouTube のアルバムサムネイル
- ルームのアクセントカラーを埋め込みの色として使用
- Web アプリに直接つながる **Listen in Sync** リンク（`?room=<id>`）

プライバシーと安全性の保護措置：

- **1ルームにつき10秒間に1投稿** — 連続したトラック変更でチャンネルをスパムすることはできません。
- **メンションは不可能** — 埋め込みは `allowed_mentions: { parse: [] }` で送信され、すべてのトラックテキストから `@` 記号が除去されるため、`@everyone remix` のような曲名でも誰も ping することはありません。
- **Webhook URL はリレーのプライベートストレージから出ません** — ルームステータスパケット、`state.json`、WebSocket ブロードキャストには含まれず、リスナーは読むこともできません。
- **厳格な URL 検証（SSRF 対策）** — `https://discord.com/api/webhooks/...` と `https://discordapp.com/api/webhooks/...` の URL のみ受け入れられ、それ以外はすべて拒否されます。フィールドを空にすると webhook 投稿は即座に無効になります。

### チャットボットエンドポイント：`!song` / `!next`

リレーはチャットボット（Nightbot、StreamElements、Fossabot、Carl-bot、または URL を取得できるものなら何でも）向けの公開読み取り専用エンドポイントを公開しています：

```
GET https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next
```

- **デフォルト（JSON）：** `{ live, room, now_playing, up_next, queue_count, suggestion_count, join_url }` — エッジで3秒間キャッシュ、CORS 有効。
- **`?format=text`：** `Now Playing: Song by Artist | Up Next: Another Song | Join: https://...` のような1行のプレーンテキスト（改行、制御文字、`@` 記号は除去）— コマンド出力に最適です。

ボットコマンドの例：

| ボット | コマンド |
| --- | --- |
| **Nightbot** | `$(urlfetch https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next?format=text)` |
| **StreamElements** | 同じ URL を指すカスタム API コマンド（`!song`、`!next`） |
| **Fossabot / Carl-bot** | `$customapi[...]` / テキストエンドポイントを使ったカスタムコマンド |

### ホスト認証付きキュー API（Streamer.bot / SAMMI）

WebSocket を保持できないツール — Streamer.bot のアクション、SAMMI デッキ、カスタムスクリプト — は、ルームのリレーキー（`sha256(<master secret>:relay)`、プラグインが認証に使うのと同じキー）を使ってプレーンな HTTP でキュー項目を追加できます：

```
POST https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/queue
Authorization: Bearer <relay-key>
Content-Type: application/json

{ "video_id": "dQw4w9WgXcQ", "title": "Track name", "artist": "Artist", "duration_s": 212 }
```

リレーは動画 ID を検証し、25項目のキュー上限とホストの最大トラック長設定を適用します（アプリ内のキュー追加と同じルール）。その後、更新されたキューをすべてのリスナーに再ブロードキャストします。無効または欠落したキーは `401`/`403` で拒否されます。

## ブラウザ拡張機能（Chromium & Firefox MV3）

両方の拡張機能は `extension/` で1つの MV3 ソースツリーを共有し、依存関係ゼロの Node スクリプトでビルドされます：

- **Firefox（`dist-firefox/`）：** `node scripts/build-firefox.mjs` を実行します。`extension/` をそのままコピーし（`browser_specific_settings` と Firefox サイドバーを保持）、マニフェストを検証して、`dist-firefox/` に展開済みビルドを出力し、`.zip` とインストール可能な `.xpi` の両方を `dist-releases/` にパッケージングします。
  - **展開版を読み込む：** `about:debugging#/runtime/this-firefox` を開き、**Load Temporary Add-on…** をクリックして `extension/manifest.json`（または `dist-firefox/` 内のマニフェスト）を選択します。恒久的にローカルへインストールする場合は、`about:config` で `xpinstall.signatures.required` を `false` に設定し、`.xpi` をサイドロードしてください。
- **Chromium（`dist-chromium/`）：** `node scripts/build-chromium.mjs` を実行します。Firefox マニフェストを Chromium MV3 マニフェスト（service-worker バックグラウンド、サイドバーの代わりに side panel）に変換し、`dist-chromium/` に展開済みビルドを出力して、`.zip` を `dist-releases/` にパッケージングします。
  - **展開版を読み込む：** `chrome://extensions` を開き、**Developer mode** を有効にして **Load unpacked** をクリックし、`dist-chromium/` フォルダを選択します。

両方のビルドは gitignore 済みの出力ディレクトリです。`dist-releases/` のパッケージ済みリリース（例：`streamsync-firefox-extension-v2.2.2.zip` / `.xpi`、`streamsync-chromium-extension-v2.2.2.zip`）がユーザーに配布するものです。

## v2.2.2 のハイライト

- **Pear Desktop と完全な同等機能（`plugin/stream-sync/`）：** YouTube & YouTube Music プレイリスト URL インポーター（`…?list=PL…` / `OLAK…`）、**Host → Off → Host** の切り替えをまたぐ永続的なホストキューのスナップショット、**Clear Queue**、共有のアクティブプレイリストバッジ、折りたたみ可能な **Played this session** トラックリスト、そして HTTP ペーシングのキュー配信と古いミラーのリトライを Pear Desktop にもたらします。
- **起動パネル & ウェルカムオーバーレイの制御：** **Open Panel on Startup**（パネルとメニュー）と **Don't show welcome overlay on startup**（起動をまたいで永続化）を追加しました。
- **拡張機能 PWA ハンドオフ：** ホストモードとリスナーモードの両方に常時表示される **Open Web PWA ↗** ボタンを追加し、Web/モバイル PWA への即時ハンドオフを可能にしました。

## v2.2.1 のハイライト

- **YouTube & YouTube Music プレイリスト URL インポーター：** プレイリストリンク（`…?list=PL…` / `OLAK…`）を貼り付けると、StreamSync がすべてのトラックをライブの読み込み進捗、**Clear Queue** ボタン、自動キュー永続化とともに解決します — インポートしたキューはホストを **Off → On** に切り替えても位置を失いません。
- **共有アクティブプレイリストバッジ：** ルーム UI のバッジが Chromium、Firefox、Web PWA をまたいでホストの現在アクティブなプレイリストを表示するため、リスナーは YouTube / YouTube Music で開いたり、自分のライブラリに1クリックで保存できます。
- **セッション履歴（"Copy Tracklist"）：** 両方のブラウザ拡張機能と Web PWA はルームで再生されたすべてのものを継続的に履歴として保持し、**Copy Tracklist** ボタンでセッション全体をテキストとしてコピーできます。Discord の投稿、VOD のメモ、セットリストに最適です。
- **シームレスな Web PWA → 拡張機能の自動ハンドオフ：** トラックが年齢制限されている場合や埋め込みがブロックされている場合、Web PWA から開くとインストール済みの拡張機能に自動的にハンドオフされます — 同じルームでリスナーモードを設定し、トラック終了時に Web PWA に自動で戻ります。ハンドオフは YouTube の自動再生も自動的に無効化します（ホストが制御を維持するため）。リスナーのニックネームに対応し、ライブのホスト切り替えを即座にミラーリングし、パネルから切り替えられる起動ガイドオーバーレイを追加します。

## v2.2 のハイライト

- **プライベート Discord Webhook：** ホストは Host Settings で任意の Discord webhook URL を追加できます（`type="password"`、SSRF 検証済み、リレー上にプライベートに保存）。トラック変更時にアルバムアートと `Listen in Sync` リンク付きの `🎵 Now Playing` 埋め込みを投稿します（1ルームあたり10秒のクールダウン、`@` メンションは除去）。
- **チャットボットエンドポイント（`!song` / `!next`）：** Nightbot、StreamElements、Fossabot、Carl-bot 向けの JSON または `?format=text` プレーンテキストを返す公開 `GET /room/<room-id>/next` エンドポイント。
- **ホスト認証付きキュー API：** Bearer 認証の `POST /room/<room-id>/queue` エンドポイントで、Streamer.bot、SAMMI、Twitch Channel Point リワードがプレーンな HTTP でトラックをキューに追加できるようにします。

## v2.0 のハイライト

- **同期歌詞（LRCLIB）：** ホストがトラックを変更すると、リスナーは [lrclib.net](https://lrclib.net) からタイムスタンプ付きの歌詞を取得し、折りたたみ可能な **Lyrics** カードが再生に合わせてアクティブな行をハイライトします。トラックに歌詞がない場合はカードは自動的に隠れます。結果はトラックごとにキャッシュされます。OBS オーバーレイではオーバーレイ URL に `&lyrics=1` を追加することで同じものを表示できます。
- **フォーカスモード：** ルームのアクション行にある **Focus** ボタンは、キュー、サジェスト、ストリーム埋め込み、セッション履歴、音量コントロールを非表示にし — Now Playing、ステータスピル、ミュート/スナップ、フローティングリアクションだけを残します。選択はデバイスに記憶されます。
- **キーボードショートカット**（リスナー側、入力フィールドへの入力は無視）：
  - `M` — 再生のミュート/ミュート解除
  - `S` — ホストの位置に戻る
  - `1`〜`9` — 9つの絵文字リアクションを送信（`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`、順番に）
- **ルームアクセントカラー：** ホストはキュー設定で任意の16進アクセントカラー（例：`#ff6b6b`）を設定できます。すべてのリスナーと OBS オーバーレイのルーム UI が色どめられます。フィールドを空にするとデフォルトのテーマに戻ります。
- **送信者のミュート：** キュー項目の "added by" バッジをクリックするとその送信者をローカルでミュートできます — 相手のフローティングリアクションは表示されなくなります（デバイスごとに保存され、ブロードキャストされることはありません）。
- **一括キューインポート（ホスト）：** Host Queue Settings で **Bulk import** を開き、最大25件の YouTube / YouTube Music の URL または `Artist - Title` 行を貼り付けると、各行が解決されてキューに追加されます。Spotify プレイリストはまず [TuneMyMusic](https://www.tunemymusic.com) や [Soundiiz](https://soundiiz.com) などの無料ツールで YouTube リンクに変換できます。
- **プレイリストインポート（ホスト）：** Queue タブで **Import a YouTube playlist** を開き、public または限定公開のプレイリストリンク（`…?list=PL…` / `OLAK…`）を貼り付けると — 最大100トラックがプレイリストページから直接解析され、必要に応じて現在のキューを置き換えます。何も再生されていない場合は最初のトラックが即座に再生されます。パーソナライズされたミックス / ラジオリスト（`RD…`）は拒否されます。

## リポジトリの構成

| パス | 内容 |
| --- | --- |
| `plugin/stream-sync/` | Pear Desktop プラグイン（パネル UI、メニューアクション、設定、接続ライフサイクル） |
| `extension/` | 共有 MV3 ブラウザ拡張機能ソース（Firefox 向け；ビルド時に Chromium 用に変換） |
| `scripts/build-chromium.mjs` / `scripts/build-firefox.mjs` | `dist-chromium/`、`dist-firefox/`、および `dist-releases/` のパッケージ済みリリースを出力する依存関係ゼロのビルドスクリプト |
| `relay/` | Cloudflare Worker リレー + Durable Object ルームとディレクトリ（`wrangler.jsonc`） |
| `wrangler.web.jsonc` | Web PWA デプロイ用の Cloudflare Workers 設定（`wrangler deploy -c wrangler.web.jsonc` でデプロイ） |
| `bridge/src/index.ts` | Pear Desktop のローカル API サーバーと通信するヘッドレス CLI ブリッジ |
| `shared/protocol.ts` | プラグイン、リレー、ブリッジで共有されるワイヤプロトコル（SPEC.md §4A） |
| `web/` | インストール可能な iOS、Android、デスクトップの Web リスナー PWA（`https://streamsync-web.streamsync-app.workers.dev`） |
| `docs/index.html` | GitHub Pages の招待ランディングページ（`?room=<id>&relay=<origin>`） |

## Pear Desktop Plugin

1. `plugin/stream-sync` をコピーまたはシンボリックリンクして、Pear Desktop のプラグインディレクトリに配置します。
2. プラグインメニューから **StreamSync** を有効にします。
3. パネルで：
   - **Host** または **Listener** モードとルーム ID（`a–z`、`0–9`、`-`、`_`；3〜32文字）を選択します。
   - リレーのデフォルトはコミュニティインスタンスの
     `https://streamsync-relay.streamsync-app.workers.dev` です。必要に応じて設定で自分の
     リレー（またはローカル開発用の `http://127.0.0.1:8787`）を指定してください。
   - ホストは **Stream Mode**（−2.5 秒のオフセットを適用し、リスナーをホストのライブ位置より
     2.5 秒遅れさせ、Discord/Twitch の配信遅延に合わせる）とジャンルタグ付きの **List in public directory** を
     切り替えられます。ホストは任意の **Discord invite link**（`https://discord.gg/...`）も貼り付けられ、
     Web リスナーには **Join Discord ↗** ボタンとして表示されます。
4. **Copy Invite Link** で他人を招待します —
   `https://marijuanjii.github.io/streamsync/?room=<id>&relay=<origin>` が生成され、参加ページ（`docs/index.html`）が開き、
   `pear://` ディープリンク経由で Pear Desktop にハンドオフされます。手動セットアップ用のクリップボードへのコピーフォールバックも用意されています。
5. **Join Random Room**（パネルボタンまたはメニューアクション）は、public ディレクトリからアクティブなジャンルフィルタを尊重して
   ランダムなライブルームを選び、リスナーとして参加します。
6. **Live Now Playing & コントロール** — アクティブなトラックのカバーアート、進捗バー、リスナー数バッジ（`🎧 N listening`）、**Play/Pause**、**Mute**、**Invite** を表示し、一時停止中や同期がずれているときは自動的に隠れる **Snap back to Host** 復元ボタンも用意されています。
7. **リスナーのトラックサジェスト & Collaborative Queue** — ホストは1曲ずつのトラック提案用の **Allow Listener Suggestions**、またはライブ投票キュー用の **Allow Up-Next Queue (Listener Voting)** + **Auto-play Top Queued Track** を切り替えられます。
8. **Live Reactions & VOD セットリストレコーダー** — フローティング絵文字リアクション（`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`）を送信し、タイムスタンプ付きの VOD セットリスト（`setlist.json` + YouTube チャプター）を記録し、共有コミュニティリレーが1日あたりの無料上限に達した場合に自動で案内を得られます。
9. **1クリックのディープリンク** — `pear://join?...` または `youtubemusic://join?...` URI を開くと、そのルームのリスナーモードで Pear Desktop が直接起動します。

## ブリッジ CLI（ヘッドレス / 上級者向け）

ブリッジは `127.0.0.1:26538` の Pear Desktop 内蔵 API サーバーと通信します：

```sh
npx tsx bridge/src/index.ts --mode host --room <id> [--relay <origin>] [--key <master_secret>] [--offset 0]
npx tsx bridge/src/index.ts --mode listener --room <id> [--relay <origin>] [--key <master_secret>] [--offset -2.5]
```

`--relay` のデフォルトは上記のコミュニティリレーです。`http://127.0.0.1[:port]` と
`http://localhost[:port]` はローカル開発専用で受け入れられます。Pear API トークンは `--pear-token` または
`PEAR_API_TOKEN` / `PEAR_TOKEN` 環境変数で渡すことができます。

## アーキテクチャの概要

- **リレー** — ルームのクレームとステータスパケットを検証する Cloudflare Worker で、
   WebSocket（`/ws`）で配信し、HTTP ポーリングにフォールバックし、public ディレクトリの
   Durable Object（タグによるルームの一覧表示/解除）を維持します。
- **ルーム** — 各ルームは最新のホストクレームとステータスパケットを保持する Durable Object です。
   ホストはイベント駆動で発行します（トラック変更 / 再生 / 一時停止では即時、シークはデバウンス、45秒のキープアライブ）。
   リスナーは WS で更新を受信します。
- **認証** — ルームごとのキーは `sha256(master_secret + ":relay")` として導出されるため、
   ルームのマスターシークレットが平文のままリレーに送られることはなく、異なるルームは
   独立したキーを得ます。
- **リスナー同期** — RTT ベースのクロックオフセット推定と、ヒステリシス付きの3段階ドリフト補正：
   1.5 秒未満は無視、1.5〜4.0 秒では0.3秒以内になるまで緩やかなレート調整（0.95×/1.05×）を適用し、
   それより大きなジャンプはハードシークを行います。
- **Stream Mode** — ホストは −2.5 秒のオフセットを適用してリスナーをホストより2.5秒遅らせ、
   Discord/Twitch の配信遅延とオーディオを揃えます。

- **iOS デュアルオーディオ保護** — ストリーム埋め込みは iPhone/iPad で自動的にミュートされ、
   iOS Safari が同期サウンドトラックのオーディオを途切れることなく再生し続けます（モバイルでボイスと音楽を同時に使うには **Join Discord ↗** を使用してください）。

## セキュリティとプライバシー

- **露出ゼロのルームキー** — ルームのシークレットはネットワークを流れることはありません。クライアントはリレーに認証する前にルームごとの SHA-256 トークン（`sha256(master_secret + ":relay")`）を導出します。
- **暗号化されたリモート接続** — リモートリレーは `https://` / `wss://` を厳格に要求します（平文の `http://` はローカル開発のため `localhost` / `127.0.0.1` に限定されます）。
- **厳格な埋め込み & ペイロード検証** — ライブストリームの埋め込みは公式 HTTPS ドメイン（`twitch.tv`、`youtube.com`、`youtu.be`、`kick.com`）に限定され、すべての WebSocket/VOD JSON 入力はスキーマ検証されます。
- **悪用 & クォータ保護** — 接続ごとのレート制限とホスト認証付きモデレーションが public ルームを保護し、フリー枠のリレーを1日あたりのリクエスト制限内に収めます。
- **プライベート Webhook、決してブロードキャストされない（v2.2）** — Discord の webhook URL はルーム Durable Object のプライベートストレージにのみ存在します：ステータスパケット、`state.json`、WebSocket ブロードキャストには一切含まれません。受信する URL は厳格な `https://discord.com/api/webhooks/...` 許可リストに一致する必要があります（SSRF 対策）。送信される埋め込みはメンション解析を無効化し（`allowed_mentions: { parse: [] }`）、`@` を除去したトラックテキストを使用します。公開の `/room/:id/next` エンドポイントが公開するのは Now Playing のメタデータのみで、認証情報は決して公開されません。
- **v2.3–v2.4 の強化** — 敵対的な「壊す」テストスイートがすべてのリリースを保護します；過大な JSON リクエストボディはエッジで上限が設けられ、ディレクトリチェックインは IPごと & ルームごとにレート制限され、一時的なルームチャットは @メンション/制御文字を除去して決して保存されず、強化された CSP が BTTV/7TV エモート CDN を管理します。

## 招待ページ / カスタムドメイン

`docs/index.html` は GitHub Pages（または任意の静的ホスト）向けの自己完結型の静的ページです。`?room=` と `?relay=` を読み込み、プラグインと同じルールで両方を検証し、1タップの **Listen in Web / PWA** ボタンと Pear Desktop への `pear://join?...` ディープリンクを提供します。さらに手動セットアップの手順付きの Copy Room ID / Copy Relay Origin ボタンにフォールバックします。

招待リンクは [`https://marijuanjii.github.io/streamsync`](https://marijuanjii.github.io/streamsync) のライブ GitHub Pages サイトを指しており、この `docs/` ディレクトリから直接配信されています。
