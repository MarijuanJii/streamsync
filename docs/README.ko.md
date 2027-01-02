# StreamSync

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Install_Now-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) [![Firefox Add-ons](https://img.shields.io/badge/Firefox_Add--ons-Install_Now-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

> **공식 스토어 등록 페이지:** [Chrome Web Store](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) · [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

**언어:** [English](../README.md) · [Deutsch](README.de.md) · [Español](README.es.md) · [Français](README.fr.md) · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · **한국어** · [Português (BR)](README.pt-BR.md) · [Русский](README.ru.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

**Firefox(YouTube & YouTube Music)**, **Pear Desktop**, **웹/모바일 PWA(iOS & Android)**, **OBS Studio** 전반에 걸친 동기화 재생: 한 사람이 호스트가 되고, 나머지 모두는 자동 시계 드리보정 기능이 있는 가벼운 Cloudflare Workers 릴레이를 통해 따라갑니다. StreamSync는 기본적으로 두 가지 사용 사례를 지원합니다: 순수한 동기화 YouTube / YouTube Music 청취 세션, 그리고 음악과 함께 Twitch / YouTube Live / Kick 스트림을 임베드하는 라이브 멀티스트림 방입니다.

[![StreamSync — Phase-Locked Waveform](https://raw.githubusercontent.com/MarijuanJii/streamsync/main/web/hero-waveform.svg)](https://streamsync-web.streamsync-app.workers.dev/)

*StreamSync is an independent open-source project and is not affiliated with, endorsed by, or sponsored by YouTube, Google, YouTube Music, Twitch, Kick, Discord, BetterTTV, or 7TV.*

## 빠른 다운로드 & 설정 (Windows, macOS, Linux & 모바일)

- **1. 웹 & 모바일 PWA (iOS, Android, Chrome, Edge, Brave — 제로 설치):**
  - 아무 브라우저에서나 [**https://streamsync-web.streamsync-app.workers.dev**](https://streamsync-web.streamsync-app.workers.dev)를 열고 즉시 모든 방에 참여할 수 있습니다.
- **2. Chrome Web Store & Firefox 애드온 (데스크톱 & Android):**
  - **Firefox 애드온 (가장 간단하며 데스크톱 앱 불필요):** [**Releases 페이지**](https://github.com)에서 `streamsync-firefox-extension-v2.2.2.zip` / `.xpi`를 다운로드하거나(`about:debugging`를 통해 `extension/manifest.json`을 로드). Windows, macOS, Linux 및 Firefox for Android 전역에서 `https://music.youtube.com`과 `https://www.youtube.com`에서 직접 작동하며, 전체 호스트/청취자 동기화, 저장된 방(라이브 상태 배지가 있는 친구 목록), 협업 큐, 라이브 리액션, 그리고 도킹 가능한 Firefox 사이드바를 지원합니다.
  - **Chromium 확장 프로그램 (Chrome, Edge, Brave, Opera — MV3):** [**Releases 페이지**](https://github.com)에서 `streamsync-chromium-extension-v2.2.2.zip`를 다운로드한 후 압축을 풀고, `chrome://extensions`에서 **Developer mode**를 활성화하고 압축을 푼 폴더에서 **Load unpacked**를 클릭합니다(소스에서 빌드하는 방법은 아래 [Browser Extensions](#browser-extensions-chromium--firefox-mv3) 참조). Firefox 빌드와 동일한 호스트/청취자 동기화, 재생목록 가져오기, 활성 재생목록 배지, 세션 기록을 지원합니다.
- **3. Pear Desktop 플러그인 (Windows, macOS & Linux):**
  - [**Releases 페이지**](https://github.com)에서 `stream-sync-pear-plugin-v2.2.2.zip`를 다운로드하고, `stream-sync/` 폴더를 Pear Desktop의 `src/plugins/` 디렉터리로 압축 해제한 후 Pear Desktop을 빌드합니다(`pnpm dist`).
- **4. 헤드리스 CLI 브리지 (신규):** GUI 없이 Pear Desktop의 로컬 API에 대해 동기화를 실행합니다 — 아래 **Bridge CLI** 섹션을 참조하세요.

## v2.3.x – v2.4.0 Highlights

- **v2.4.0 — 디렉터리 체크인 속도 제한:** 릴레이가 이제 디렉터리 체크인을 속도 제한(IP별 & 방별)하여 공개 방 검색을 악용으로부터 강화했습니다.
- **v2.4.0 — 호스트 제어 일회성 방 메시지:** open / slow / off 모드 + 차단 단어, 영구 저장 없음 — 방 메시지는 절대 저장되지 않습니다.
- **v2.4.0 — 공유 BTTV/7TV 이모트:** 채팅에 인라인으로 렌더링되고 Now Playing 스테이지와 OBS 오버레이 위에 플로팅 리액션으로도 표시되며, 이모트 CDN용 강화된 CSP 뒤에 보호됩니다.
- **v2.4.0 — 오프라인 방 스트림 박스 잠금:** 오프라인 방은 이제 오래된 임베드 대신 "Host this room to load a synced multi-stream"을 표시합니다.
- **v2.4.0 — 더 빠른 첫 페인트:** 서비스 워커의 아이콘 & 히어로 아트 사전 캐싱.
- **v2.3.x — Theme Studio 사용자 정의:** Brightness / Blur / Glass Opacity 슬라이더, 4개의 원탭 프리셋, Room Backdrop 프리셋, 그리고 Follow Host Room Theme.
- **v2.3.x — 멀티스트림 링크:** 동기화된 음악 옆에 YouTube / Twitch / Kick 전환 필.
- **v2.3.x — VOD Replay, Saved Rooms, 유료 팁 제한 큐 & 디렉터리 페데레이션.**

## 웹 & 모바일 PWA 동반 앱 (iOS, Android, & 웹)

설치가 필요 없습니다—Pear Desktop이 없는 친구들이나 iPhone, iPad, 또는 Android의 청취자들은 브라우저에서 직접 공개 또는 비공개 방에 참여하거나 StreamSync를 앱으로 설치할 수 있습니다:

- **웹 앱 열기:** [https://streamsync-web.streamsync-app.workers.dev](https://streamsync-web.streamsync-app.workers.dev)
- **iOS(Safari)에 설치:** 위 링크를 열고 **Share**를 탭한 다음 **Add to Home Screen**을 선택합니다. *(참고: iOS Safari는 한 번에 하나의 활성 오디오 소스만 허용하므로 iOS에서는 스트림 임베드가 자동으로 음소거됩니다—음성과 음악을 함께 사용하려면 **Join Discord ↗**를 눌러 네이티브 Discord 앱을 여세요.)*
- **Android(Chrome / Firefox)에 설치:** 위 링크를 열고 **⋮**를 탭한 다음 **Install app**을 선택합니다(Firefox에서는 **More → Add app to Home screen**—Android의 Firefox는 단일 탭 내에서 이중 오디오 동시 출력을 기본 지원하며, Samsung Sound Assistant / Multi sound 또는 분할 화면을 사용하면 다른 Android 브라우저도 스트림이나 Discord 오디오를 혼합할 수 있습니다).
- **데스크톱 브라우저 (Firefox / Chrome / Edge / Brave):** 모든 데스크톱 브라우저는 전체 이중 오디오 동시 재생(스트림 임베드 + 동기화된 음악 + Discord)을 네이티브로 지원합니다. **Firefox**는 게임 중 백그라운드 동기화에 가장 적합합니다. 백그라운드 타이머를 공격적으로 제한하지 않기 때문입니다(탭 우클릭 → **Pin Tab**, 또는 선택적으로 [PWAsForFirefox](https://github.com/filips123/PWAsForFirefox) 확장을 사용해 독립 창으로 사용). **Chrome, Edge, 또는 Brave**에서는 주소 표시줄의 **Install** 아이콘을 클릭해 독립 창으로 사용하고 최소화하지 않거나 **Keep Screen Awake**를 활성화하여 백그라운드 탭 제한을 피하세요.
- **기능:** 장르 필터링과 **Join Random**이 있는 공유 공개 디렉터리, 방 ID & 초대 링크 직접 참여 자동 지원, RTT 시계 동기화 + 3단계 드리보정, 잠금 화면 Media Session 메타데이터, **Keep Screen Awake** 토글, 라이브 **Emoji Reactions**, **Up-Next Queue** 투표, **Track Suggestions**, **Notify when live** 알림, **Copy for Discord** 초대, 복사 가능한 트랙리스트가 있는 **Session Track History**, **Open in Pear Desktop ↗** 딥링크, 오디오 상태 복구 필, **VOD Soundtrack Replay**(`vod.html`), 그리고 아래 v2.0 추가 기능.

## 자체 Cloudflare 릴레이 호스팅 (초보자도 따라할 수 있는 가이드)

기본적으로 StreamSync는 공유 커뮤니티 릴레이(`https://streamsync-relay.streamsync-app.workers.dev`)를 사용합니다. 대규모 감상파티나 스트림을 호스트하는 경우, 자신만의 비공개 Cloudflare 릴레이를 설정하는 데 약 5–10분이 걸리며 공유 일일 제한을 피할 수 있습니다.

### Relay & Scaling Tiers

| 티어 | 비용 | 수용 능력 / 적합한 용도 | 비고 |
| --- | --- | --- | --- |
| **공유 커뮤니티 릴레이** (기본값) | $0 | 친구 그룹 & 소규모 스트림 | 공유 Cloudflare Workers 무료 할당량 — 하루 최대 95K 요청; `state.json`은 엣지 캐시됨(`max-age=2, stale-while-revalidate=3`); Supporter Pass는 상한을 우회함. 일상적인 청취에는 충분하지만, 매우 혼잡한 공개 이벤트는 이를 소진시킬 수 있음 |
| **무료 자체 호스팅 사이드카 + Cloudflare Tunnel** | $0/월 | 동시 청중 1,500–5,000+ 명, 24/7 | 직접 릴레이 사이드카를 실행하고 `cloudflared` 터널로 노출 |
| **Workers Free를 사용한 자체 릴레이** | $0 | 중규모 스트림 & 정기 감상파티 | 본인 계정에서 하루 100,000 요청 + SQLite Durable Objects (방이 혼잡해지면 자동으로 HTTP 폴링 사용) |
| **Workers Paid** (`RELAY_TIER=paid`) | 월 $5 | 대규모 공개 스트림 & 상시 오픈 방 | 월 10M 요청 — 모든 사용자를 실시간 WebSocket으로 유지하고 소켓별 속도 제한을 상향합니다. 선택하려면 `RELAY_TIER=paid`를 설정하세요(아래 배포 단계 참조) |
| **대형 스트리머 티어** | $5/월 (Workers Paid) 또는 $5–$10/월 (VPS) | 동시 청중 10K–50K+ 명 | Workers Paid는 무료 티어 요청 상한을 제거; 엣지 캐시된 `state.json`이 폴링 트래픽을 흡수 |

### 옵션 A: 1-클릭 브라우저 배포 (코딩이나 터미널 불필요)

누구나 웹 브라우저만 사용해 약 5–10분 만에 자신만의 비공개 릴레이를 설정할 수 있습니다:

1. **먼저 두 개의 무료 계정에 가입하세요:**
   - [github.com](https://github.com)에서 무료 GitHub 계정을 만드세요(Cloudflare가 릴레이 사본을 저장하는 데 사용됩니다).
   - [cloudflare.com](https://cloudflare.com)에서 무료 Cloudflare 계정을 만들고, 요청 시 무료 `*.workers.dev` 이름을 선택하세요.
2. **아래 배포 버튼을 클릭하세요:**

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/MarijuanJii/streamsync/tree/main/relay)

3. **프롬프트를 따라가세요:** 요청 시 GitHub를 승인하고, 모든 기본 설정은 그대로 둔 채 **Deploy**를 클릭하세요.
   - *(Cloudflare에 월 $5를 지불해 Workers Paid 플랜을 사용하는 경우에만 해당)*: 배포 후 Cloudflare에서 `streamsync-relay` 프로젝트를 열고 → **Settings → Variables and Secrets**로 이동하여 `RELAY_TIER` 옆의 **Edit**를 클릭한 후 `free`를 `paid`로 변경하세요.
4. **링크를 StreamSync에 붙여넣기:** Cloudflare 작업이 완료되면 `https://streamsync-relay.<your-name>.workers.dev` 링크를 복사하여 StreamSync 내의 **Relay origin**(및 **Directory relay**)에 붙여넣으세요.

### 옵션 B: 터미널 배포 (Windows, macOS, & Linux)

#### 1. 사전 요구 사항 설치
- **Node.js (필수):** [nodejs.org](https://nodejs.org)에서 LTS 버전을 다운로드하여 설치하세요.
- **Git (선택):** [git-scm.com](https://git-scm.com)에서 설치하거나, 이 GitHub 페이지에서 **Code -> Download ZIP**을 클릭하고 압축을 풀면 됩니다.

#### 2. 무료 Cloudflare 계정 만들기
- [https://cloudflare.com](https://cloudflare.com)에서 가입하세요. 무료 `*.workers.dev` 하위 도메인이 자동으로 포함됩니다—도메인을 구매할 필요가 없습니다.

#### 3. 릴레이 폴더에서 터미널 열기
- **Windows:** 압축을 푼 `streamsync` 폴더를 열고 상단 주소 표시줄을 클릭한 후 `powershell`을 입력하고 **Enter**를 누르세요.
- **macOS / Linux:** Terminal을 열고 다운로드한 `streamsync` 폴더로 `cd` 하세요.

`relay` 폴더로 이동:
```bash
cd relay
```

#### 4. 로그인 및 배포
먼저 Cloudflare에 로그인하세요(브라우저가 열립니다—**Allow**를 클릭):
```bash
npx -y wrangler login
```
그 다음 Cloudflare 플랜에 맞는 **한 명령**으로 배포하세요:
- **무료 플랜 ($0/월):**
  ```bash
  npx -y wrangler deploy
  ```
- **유료 플랜 ($5/월):**
  ```bash
  npx -y wrangler deploy --var RELAY_TIER:paid
  ```

Wrangler는 SQLite Durable Objects(`RoomDurableObject` 및 `DirectoryDurableObject`)를 자동으로 프로비저닝하고 개인 URL을 출력합니다(예: `https://streamsync-relay.<your-name>.workers.dev`).

#### 5. StreamSync 연결
새 `*.workers.dev` URL을 복사하여 StreamSync 패널 내의 **Relay origin**(및 **Directory relay**)에 붙여넣으세요. 이제 복사하는 모든 초대 링크가 자동으로 비공개 릴레이를 사용하게 됩니다!

## 스트리머 통합 (Discord, 채팅 봇 & Streamer.bot / SAMMI)

### 비공개 Discord 웹훅

호스트는 **Host Settings → Discord Webhook URL (optional)**에 Discord 웹훅 URL을 붙여넣을 수 있습니다(서버에서 *Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL*로 생성). 라이브 호스트가 트랙을 변경하면 StreamSync가 Discord에 **🎵 Now Playing** 임베드를 게시하며 다음 내용이 포함됩니다:

- 트랙 제목과 아티스트
- YouTube 앨범 썸네일
- 방의 강조 색상을 임베드 색상으로 사용
- 웹 앱으로 바로 연결되는 **Listen in Sync** 링크(`?room=<id>`)

개인정보 및 안전 가드레일:

- **방당 10초에 한 번 게시** — 급속한 트랙 변경이 채널을 도배할 수 없습니다.
- **멘션 불가** — 임베드는 `allowed_mentions: { parse: [] }`로 전송되며 모든 트랙 텍스트에서 `@` 기호가 제거되므로, `@everyone remix` 같은 곡 제목으로도 누군가를 멘션할 수 없습니다.
- **웹훅 URL은 릴레이의 비공개 저장소를 절대 벗어나지 않습니다** — 방 상태 패킷, `state.json`, WebSocket 브로드캐스트의 일부가 아니며, 청취자가 읽을 수 없습니다.
- **엄격한 URL 검증 (SSRF 방지)** — `https://discord.com/api/webhooks/...` 및 `https://discordapp.com/api/webhooks/...` URL만 허용되며 그 외 모든 것은 거부됩니다. 필드를 비우면 웹훅 게시가 즉시 비활성화됩니다.

### 채팅 봇 엔드포인트: `!song` / `!next`

릴레이는 채팅 봇(Nightbot, StreamElements, Fossabot, Carl-bot 또는 URL을 가져올 수 있는 기타 도구)용 공개 읽기 전용 엔드포인트를 노출합니다:

```
GET https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next
```

- **기본값 (JSON):** `{ live, room, now_playing, up_next, queue_count, suggestion_count, join_url }` — 엣지에서 3초간 캐시되며 CORS가 활성화되어 있습니다.
- **`?format=text`:** `Now Playing: Song by Artist | Up Next: Another Song | Join: https://...`와 같은 단일 평문 줄(개행, 제어 문자 및 `@` 기호 제거) — 명령 출력에 완벽합니다.

봇 명령 예시:

| 봇 | 명령 |
| --- | --- |
| **Nightbot** | `$(urlfetch https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next?format=text)` |
| **StreamElements** | 동일한 URL을 가리키는 커스텀 API 명령(`!song`, `!next`) |
| **Fossabot / Carl-bot** | `$customapi[...]` / 텍스트 엔드포인트를 사용하는 커스텀 명령 |

### 호스트 인증 큐 API (Streamer.bot / SAMMI)

WebSocket을 유지할 수 없는 도구—Streamer.bot 액션, SAMMI 덱, 커스텀 스크립트—는 방의 릴레이 키(`sha256(<master secret>:relay)`, 플러그인이 인증에 사용하는 것과 동일한 키)를 사용해 일반 HTTP로 큐 항목을 추가할 수 있습니다:

```
POST https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/queue
Authorization: Bearer <relay-key>
Content-Type: application/json

{ "video_id": "dQw4w9WgXcQ", "title": "Track name", "artist": "Artist", "duration_s": 212 }
```

릴레이는 비디오 ID를 검증하고, 25개 큐 상한과 호스트의 최대 트랙 길이 설정을 적용한 후(앱 내 큐 추가와 동일한 규칙), 업데이트된 큐를 모든 청취자에게 다시 브로드캐스트합니다. 유효하지 않거나 누락된 키는 `401`/`403`으로 거부됩니다.

## 브라우저 확장 프로그램 (Chromium & Firefox MV3)

두 확장 프로그램은 `extension/`에서 하나의 MV3 소스 트리를 공유하며 의존성이 없는 Node 스크립트로 빌드됩니다:

- **Firefox (`dist-firefox/`):** `node scripts/build-firefox.mjs`를 실행하세요. `extension/`을 그대로 복사하고(`browser_specific_settings`와 Firefox Sidebar 유지), 매니페스트를 검증하며, `dist-firefox/`에 압축 해제된 빌드를 출력하고, `.zip`과 설치 가능한 `.xpi`를 `dist-releases/`에 패키징합니다.
  - **압축 해제하여 로드:** `about:debugging#/runtime/this-firefox`를 열고 **Load Temporary Add-on…**을 클릭한 후 `extension/manifest.json`(또는 `dist-firefox/` 내 매니페스트)을 선택하세요. 영구 로컬 설치를 하려면 `about:config`에서 `xpinstall.signatures.required`를 `false`로 설정하고 `.xpi`를 사이드로드하세요.
- **Chromium (`dist-chromium/`):** `node scripts/build-chromium.mjs`를 실행하세요. Firefox 매니페스트를 Chromium MV3 매니페스트로 변환하고(service-worker background, sidebar 대신 side panel), `dist-chromium/`에 압축 해제된 빌드를 출력하며, `.zip`을 `dist-releases/`에 패키징합니다.
  - **압축 해제하여 로드:** `chrome://extensions`를 열고 **Developer mode**를 활성화한 후 **Load unpacked**를 클릭하고 `dist-chromium/` 폴더를 선택하세요.

두 빌드 모두 gitignore된 출력 디렉터리입니다; `dist-releases/`의 패키징된 릴리스(예: `streamsync-firefox-extension-v2.2.2.zip` / `.xpi`, `streamsync-chromium-extension-v2.2.2.zip`)가 사용자에게 전달하는 대상입니다.

## v2.2.2 하이라이트

- **완벽한 Pear Desktop 패리티 (`plugin/stream-sync/`):** YouTube & YouTube Music 재생목록 URL 가져오기(`…?list=PL…` / `OLAK…`), **Host → Off → Host** 토글 간 지속되는 호스트 큐 스냅샷, **Clear Queue**, 공유 활성 재생목록 배지, 접을 수 있는 **Played this session** 트랙리스트, 그리고 Pear Desktop으로의 스테일 미러 재시도 포함 HTTP 페이싱 큐 디스패치를 제공합니다.
- **시작 패널 & 웰컴 오버레이 컨트롤:** **Open Panel on Startup**(패널 & 메뉴) 및 **Don't show welcome overlay on startup**(실행 간 지속됨) 추가.
- **확장 프로그램 PWA 핸드오프:** 호스트 모드와 청취자 모드 모두에서 항상 보이는 **Open Web PWA ↗** 버튼을 추가하여 웹/모바일 PWA로 즉시 전환할 수 있습니다.

## v2.2.1 하이라이트

- **YouTube & YouTube Music 재생목록 URL 가져오기:** 재생목록 링크(`…?list=PL…` / `OLAK…`)를 붙여넣으면 StreamSync가 라이브 로딩 진행률, **Clear Queue** 버튼, 자동 큐 지속과 함께 모든 트랙을 해석합니다—가져온 큐는 호스트 **Off → On** 토글 시에도 위치를 잃지 않고 유지됩니다.
- **공유 활성 재생목록 배지:** 방 UI의 배지가 Chromium, Firefox, 웹 PWA 전반에서 호스트의 현재 활성 재생목록을 표시하므로, 청취자들은 YouTube / YouTube Music에서 이를 열거나 한 번의 클릭으로 자신의 라이브러리에 저장할 수 있습니다.
- **세션 기록 ("Copy Tracklist"):** 두 브라우저 확장 프로그램과 웹 PWA는 방에서 재생된 모든 것의 실행 중 기록을 유지하며, **Copy Tracklist** 버튼은 전체 세션을 텍스트로 복사하여 Discord 게시글, VOD 메모 또는 세트리스트로 사용할 수 있게 합니다.
- **매끄러운 웹 PWA → 확장 프로그램 자동 핸드오프:** 트랙에 연령 제한이 있거나 임베드가 차단된 경우, 웹 PWA에서 열면 설치된 확장 프로그램으로 자동으로 핸드오프됩니다—동일한 방에서 청취자 모드를 구성하고 트랙 종료 시 웹 PWA로 자동 복귀합니다. 핸드오프는 YouTube Autoplay도 자동으로 비활성화하여(호스트가 계속 제어권을 가짐) 청취자 닉네임을 지원하고, 라이브 호스트 토글을 즉시 미러하며, 패널에서 토글할 수 있는 시작 가이드 오버레이를 추가합니다.

## v2.2 하이라이트

- **비공개 Discord 웹훅:** 호스트는 Host Settings에서 선택적 Discord 웹훅 URL(`type="password"`, SSRF 검증됨, 릴레이에 비공개로 저장)을 추가하여 트랙 변경 시 앨범 아트와 `Listen in Sync` 링크가 있는 `🎵 Now Playing` 임베드를 게시할 수 있습니다(방당 10초 쿨다운, `@` 멘션 제거).
- **채팅 봇 엔드포인트 (`!song` / `!next`):** Nightbot, StreamElements, Fossabot, Carl-bot용 JSON 또는 `?format=text` 평문을 반환하는 공개 `GET /room/<room-id>/next` 엔드포인트.
- **호스트 인증 큐 API:** Bearer 인증된 `POST /room/<room-id>/queue` 엔드포인트로 Streamer.bot, SAMMI, Twitch Channel Point 리워드가 일반 HTTP로 트랙을 큐에 추가할 수 있습니다.

## v2.0 하이라이트

- **동기화된 가사 (LRCLIB):** 호스트가 트랙을 변경하면 청취자들은 [lrclib.net](https://lrclib.net)에서 타임스탬프가 있는 가사를 가져오고, 접을 수 있는 **Lyrics** 카드가 재생에 맞춰 활성 줄을 강조합니다. 트랙에 가사가 없으면 카드는 스스로 숨겨집니다; 결과는 트랙별로 캐시됩니다. OBS 오버레이는 오버레이 URL에 `&lyrics=1`을 추가하여 같은 것을 표시할 수 있습니다.
- **포커스 모드:** **Focus** 버튼(방 액션 행에 있음)은 큐, 제안, 스트림 임베드, 세션 기록, 볼륨 컨트롤을 숨기고—Now Playing, 상태 필, Mute/Snap, 그리고 플로팅 리액션만 남깁니다. 선택은 기기에 기억됩니다.
- **키보드 단축키** (청취자 측, 입력 필드에 타이핑하는 동안에는 무시됨):
  - `M` — 재생 음소거/해제
  - `S` — 호스트 위치로 스냅백
  - `1`–`9` — 아홉 개의 이모지 리액션 전송(`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`, 순서대로)
- **방 강조 색상:** 호스트는 큐 설정에서 선택적 16진수 강조 색상을 설정할 수 있습니다(예: `#ff6b6b`); 모든 청취자와 OBS 오버레이의 방 UI에 색이 입혀집니다. 필드를 비우면 기본 테마로 복원됩니다.
- **보낸 사람 음소거:** 큐 항목의 "added by" 배지를 클릭하여 해당 보낸 사람을 로컬에서 음소거할 수 있습니다—그들의 플로팅 리액션이 더 이상 사용자에게 표시되지 않습니다(기기별로 저장되며 절대 브로드캐스트되지 않음).
- **일괄 큐 가져오기 (호스트):** Host Queue Settings에서 **Bulk import**를 열고 최대 25개의 YouTube / YouTube Music URL 또는 `Artist - Title` 줄을 붙여넣으세요; 각 줄은 해석되어 큐에 추가됩니다. Spotify 재생목록은 [TuneMyMusic](https://www.tunemymusic.com) 또는 [Soundiiz](https://soundiiz.com) 같은 무료 도구로 먼저 YouTube 링크로 변환할 수 있습니다.
- **재생목록 가져오기 (호스트):** Queue 탭에서 **Import a YouTube playlist**를 열고 공개 또는 비공개 재생목록 링크(`…?list=PL…` / `OLAK…`)를 붙여넣으세요—최대 100개 트랙이 재생목록 페이지에서 바로 파싱되며, 선택적으로 현재 큐를 대체하고, 아무것도 재생 중이 아닐 때 첫 트랙이 즉시 재생됩니다. 개인화 믹스 / 라디오 목록(`RD…`)은 거부됩니다.

## 저장소 레이아웃

| 경로 | 내용 |
| --- | --- |
| `plugin/stream-sync/` | Pear Desktop 플러그인(패널 UI, 메뉴 액션, 설정, 연결 수명주기) |
| `extension/` | 공유 MV3 브라우저 확장 프로그램 소스(Firefox 스타일; 빌드 시 Chromium용으로 변환됨) |
| `scripts/build-chromium.mjs` / `scripts/build-firefox.mjs` | `dist-chromium/`, `dist-firefox/`, 그리고 `dist-releases/`의 패키징된 릴리스를 출력하는 무 의존성 빌드 스크립트 |
| `relay/` | Cloudflare Worker 릴레이 + Durable Object 방 및 디렉터리(`wrangler.jsonc`) |
| `wrangler.web.jsonc` | 웹 PWA 배포용 Cloudflare Workers 설정(`wrangler deploy -c wrangler.web.jsonc`로 배포) |
| `bridge/src/index.ts` | Pear Desktop의 로컬 API 서버와 통신하는 헤드리스 CLI 브리지 |
| `shared/protocol.ts` | 플러그인, 릴레이, 브리지가 공유하는 와이어 프로토콜(SPEC.md §4A) |
| `web/` | 설치 가능한 iOS, Android, 데스크톱 웹 청취자 PWA(`https://streamsync-web.streamsync-app.workers.dev`) |
| `docs/index.html` | GitHub Pages 초대 랜딩 페이지(`?room=<id>&relay=<origin>`) |

## Pear Desktop Plugin

1. `plugin/stream-sync`를 복사하거나 심볼릭 링크로 Pear Desktop 플러그인 디렉터리에 넣으세요.
2. 플러그인 메뉴에서 **StreamSync**를 활성화하세요.
3. 패널에서:
   - **Host** 또는 **Listener** 모드와 방 ID(`a–z`, `0–9`, `-`, `_`; 3–32자)를 선택하세요.
   - 릴레이는 기본적으로 커뮤니티 인스턴스인 `https://streamsync-relay.streamsync-app.workers.dev`를 사용합니다. 필요한 경우 Settings에서 자체 릴레이(또는 로컬 개발용 `http://127.0.0.1:8787`)를 지정하세요.
   - 호스트는 **Stream Mode**(−2.5초 오프셋을 적용하여 청취자가 호스트의 라이브 위치보다 2.5초 뒤처지도록 함으로써 Discord/Twitch 스트림 지연에 맞춤)와 장르 태그가 있는 **List in public directory**를 토글할 수 있습니다. 호스트는 선택적 **Discord invite link**(`https://discord.gg/...`)도 붙여넣을 수 있으며, 웹 청취자는 이를 **Join Discord ↗** 버튼으로 봅니다.
4. **Copy Invite Link**로 다른 사람을 초대하세요—`https://marijuanjii.github.io/streamsync/?room=<id>&relay=<origin>`를 생성하며, 이는 `pear://` 딥링크를 통해 Pear Desktop으로 핸드오프하는 참여 페이지(`docs/index.html`)를 열고, 수동 설정을 위한 클립보드 복사 대체 수단을 제공합니다.
5. **Join Random Room**(패널 버튼 또는 메뉴 액션)은 공개 디렉터리에서 활성 장르 필터를 존중하여 무작위 라이브 방을 선택하고 청취자로 참여합니다.
6. **Live Now Playing & Controls** — 활성 트랙 커버, 진행률 바, 청취자 수 배지(`🎧 N listening`), **Play/Pause**, **Mute**, **Invite**, 그리고 일시정지 또는 동기화 불일치 시 자동으로 사라지는 **Snap back to Host** 복구 버튼을 표시합니다.
7. **Listener Track Suggestions & Collaborative Queue** — 호스트는 1:1 트랙 제안을 위해 **Allow Listener Suggestions**를, 라이브 투표 큐를 위해 **Allow Up-Next Queue (Listener Voting)** + **Auto-play Top Queued Track**를 토글할 수 있습니다.
8. **Live Reactions & VOD Setlist Recorder** — 플로팅 이모지 리액션(`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`)을 보내고, 타임스탬프가 있는 VOD 세트리스트(`setlist.json` + YouTube 챕터)를 기록하며, 공유 커뮤니티 릴레이가 일일 무료 한도에 도달하면 자동 안내를 받습니다.
9. **1-클릭 딥링크** — `pear://join?...` 또는 `youtubemusic://join?...` URI를 열면 Pear Desktop이 해당 방의 청취자 모드로 직접 시작됩니다.

## 브리지 CLI (헤드리스 / 고급)

브리지는 `127.0.0.1:26538`에서 Pear Desktop의 내장 API 서버와 통신합니다:

```sh
npx tsx bridge/src/index.ts --mode host --room <id> [--relay <origin>] [--key <master_secret>] [--offset 0]
npx tsx bridge/src/index.ts --mode listener --room <id> [--relay <origin>] [--key <master_secret>] [--offset -2.5]
```

`--relay`의 기본값은 위 커뮤니티 릴레이입니다; `http://127.0.0.1[:port]`와 `http://localhost[:port]`는 로컬 개발에서만 허용됩니다. Pear API 토큰은 `--pear-token` 또는 `PEAR_API_TOKEN` / `PEAR_TOKEN` 환경 변수로 전달할 수 있습니다.

## 아키텍처 요약

- **릴레이** — 방 클레임과 상태 패킷을 검증하는 Cloudflare Worker로, WebSocket(`/ws`)으로 서빙하고 HTTP 폴링 폴백을 제공하며, 공개 디렉터리 Durable Object(태그별 방 목록/해제)를 유지합니다.
- **방** — 각 방은 최신 호스트 클레임과 상태 패킷을 보관하는 Durable Object입니다; 호스트는 이벤트 기반(트랙 변경 / 재생 / 일시정지 시 즉시, 디바운스된 탐색, 45초 keepalive)으로 게시하고, 청취자는 WS로 업데이트를 수신합니다.
- **인증** — 방별 키는 `sha256(master_secret + ":relay")`로 파생되므로, 방의 마스터 시크릿은 평문 상태로 릴레이에 전송되지 않고 서로 다른 방은 독립적인 키를 가집니다.
- **청취자 동기화** — RTT 기반 시계 오프셋 추정 및 히스테리시스가 있는 3단계 드리보정: 1.5초 미만은 무시, 1.5–4.0초는 0.3초 이내가 될 때까지 부드러운 속도 조정(0.95×/1.05×) 적용, 그 이상의 큰 점프는 하드 씍.
- **스트림 모드** — 호스트는 −2.5초 오프셋을 적용하여 청취자가 호스트보다 2.5초 뒤처지도록 함으로써 오디오를 Discord/Twitch 스트림 지연에 맞춥니다.

- **iOS 이중 오디오 보호** — iPhone/iPad에서 스트림 임베드는 자동으로 음소거되어 iOS Safari가 동기화된 사운드트랙 오디오를 중단 없이 재생합니다(모바일에서 음성 + 음악 동시 사용은 **Join Discord ↗** 사용).

## 보안 & 개인정보

- **노출 제로 방 키** — 방 시크릿은 네트워크를 통해 전송되지 않습니다; 클라이언트는 릴레이와 인증하기 전에 방별 SHA-256 토큰(`sha256(master_secret + ":relay")`)을 파생합니다.
- **암호화된 원격 연결** — 원격 릴레이는 엄격하게 `https://` / `wss://`를 요구합니다(평문 `http://`는 로컬 개발용 `localhost` / `127.0.0.1`로 제한됨).
- **엄격한 임베드 & 페이로드 검증** — 라이브 스트림 임베드는 공식 HTTPS 도메인(`twitch.tv`, `youtube.com`, `youtu.be`, `kick.com`)으로 제한되며, 모든 WebSocket/VOD JSON 입력은 스키마 검증됩니다.
- **남용 & 할당량 보호** — 연결별 속도 제한과 호스트 인증 모더레이션이 공개 방을 보호하고 무료 티어 릴레이를 일일 요청 한도 내에 유지합니다.
- **비공개 웹훅, 절대 브로드캐스트 안 함 (v2.2)** — Discord 웹훅 URL은 오직 방 Durable Object의 비공개 저장소에만 존재합니다: 상태 패킷, `state.json`, WebSocket 브로드캐스트에 포함되지 않습니다. 수신 URL은 엄격한 `https://discord.com/api/webhooks/...` 허용 목록과 일치해야 하며(SSRF 방지), 발신 임베드는 멘션 파싱을 비활성화하고(`allowed_mentions: { parse: [] }`) `@`가 제거된 트랙 텍스트를 사용하며, 공개 `/room/:id/next` 엔드포인트는 now-playing 메타데이터만 노출—절대 자격 증명은 아닙니다.
- **v2.3–v2.4 강화** — 적대적 break-it 테스트 스위트가 모든 릴리스를 지킵니다; 과도한 JSON 요청 본문은 엣지에서 상한이 적용되며, 디렉터리 체크인은 IP별 & 방별로 속도 제한되고, 일회성 방 채팅은 @멘션/제어 문자를 제거하며 절대 저장되지 않고, 강화된 CSP가 BTTV/7TV 이모트 CDN을 관리합니다.

## 초대 페이지 / 커스텀 도메인

`docs/index.html`은 GitHub Pages(또는 임의의 정적 호스트)용으로 설계된 자체 포함 정적 페이지입니다. `?room=`과 `?relay=`를 읽고 플러그인이 사용하는 것과 동일한 규칙으로 둘을 검증하며, 한 번의 탭으로 **Listen in Web / PWA** 버튼을 제공하고 Pear Desktop으로 가는 `pear://join?...` 딥링크와 함께, 수동 설정 안내가 있는 Copy Room ID / Copy Relay Origin 버튼으로 대체합니다.

초대 링크는 [`https://marijuanjii.github.io/streamsync`](https://marijuanjii.github.io/streamsync)의 라이브 GitHub Pages 사이트를 가리키며, 이 `docs/` 디렉터리에서 직접 서빙됩니다.