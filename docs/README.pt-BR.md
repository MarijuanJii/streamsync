# StreamSync

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Install_Now-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) [![Firefox Add-ons](https://img.shields.io/badge/Firefox_Add--ons-Install_Now-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

> **Listagens oficiais nas lojas:** [Chrome Web Store](https://chromewebstore.google.com/detail/streamsync/nmfhkbamadeikoijhinjpopedfpfbagp) · [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/streamsync-yt/)

**Idioma:** [English](../README.md) · [Deutsch](README.de.md) · [Español](README.es.md) · [Français](README.fr.md) · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · **Português (BR)** · [Русский](README.ru.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

Reprodução sincronizada em **Firefox (YouTube & YouTube Music)**, **Pear Desktop**, **PWA Web/Móvel (iOS & Android)** e **OBS Studio**: uma pessoa hospeda, todos os demais seguem por meio de um relay leve do Cloudflare Workers com correção automática de desvio de relógio. O StreamSync atende a dois casos de uso logo de saída: sessões de escuta puramente sincronizadas do YouTube / YouTube Music e salas multi-stream ao vivo que incorporam streams da Twitch / YouTube Live / Kick junto com a música.

[![StreamSync — Phase-Locked Waveform](https://raw.githubusercontent.com/MarijuanJii/streamsync/main/web/hero-waveform.svg)](https://streamsync-web.streamsync-app.workers.dev/)

*StreamSync is an independent open-source project and is not affiliated with, endorsed by, or sponsored by YouTube, Google, YouTube Music, Twitch, Kick, Discord, BetterTTV, or 7TV.*

## Downloads Rápidos & Configuração (Windows, macOS, Linux & Móvel)

- **1. Web & PWA Móvel — Sem Instalação (iOS, Android, Chrome, Edge, Brave):**
  - Abra [**https://streamsync-web.streamsync-app.workers.dev**](https://streamsync-web.streamsync-app.workers.dev) em qualquer navegador e entre imediatamente em qualquer sala.
- **2. Chrome Web Store & Firefox Add-ons:**
  - **Firefox (Desktop & Android):** baixe `streamsync-firefox-extension-v2.2.2.zip` / `.xpi` da [**página de Releases**](https://github.com) (ou carregue `extension/manifest.json` via `about:debugging`). Funciona diretamente em `https://music.youtube.com` e `https://www.youtube.com` em Windows, macOS, Linux e Firefox para Android, com sincronização completa Host/Ouvinte, Salas Salvas (lista de amigos com badges de status ao vivo), Fila Colaborativa, Reações ao Vivo e uma barra lateral do Firefox acoplável.
  - **Chromium (Chrome, Edge, Brave, Opera — MV3):** baixe `streamsync-chromium-extension-v2.2.2.zip` da [**página de Releases**](https://github.com), extraia-o e depois em `chrome://extensions` ative o **modo de desenvolvedor** e clique em **Carregar sem compactação** na pasta extraída (veja [Extensões de Navegador](#browser-extensions-chromium--firefox-mv3) abaixo para compilar a partir do código-fonte). Mesma sincronização Host/Ouvinte, importador de playlists, badge de playlist ativa e histórico de sessão da versão para Firefox.
- **3. Plugin para Pear Desktop (Windows, macOS & Linux):**
  - Baixe `stream-sync-pear-plugin-v2.2.2.zip` da [**página de Releases**](https://github.com), extraia a pasta `stream-sync/` para o diretório `src/plugins/` do Pear Desktop e compile o Pear Desktop (`pnpm dist`).
- **4. Bridge CLI (Headless):**
  - Execute a sincronização sem qualquer interface gráfica contra a API local do Pear Desktop — veja [Bridge CLI](#bridge-cli-headless--avançado) abaixo.

## v2.3.x – v2.4.0 Highlights

- **v2.4.0 — Limite de taxa no check-in do diretório:** o relay agora limita os check-ins do diretório (por IP e por sala), reforçando a descoberta de salas públicas contra abusos.
- **v2.4.0 — Mensagens efêmeras da sala controladas pelo host:** modos aberto / lento / desligado além de palavras bloqueadas, sem nenhuma persistência — as mensagens da sala nunca são armazenadas.
- **v2.4.0 — Emotes BTTV/7TV compartilhados:** renderizados inline no chat e como reações flutuantes sobre o palco Agora Tocando e a sobreposição do OBS, atrás de um CSP reforçado para os CDNs de emotes.
- **v2.4.0 — Bloqueio da caixa de stream em salas offline:** salas offline agora mostram "Hospede esta sala para carregar um multi-stream sincronizado" em vez de embeds desatualizados.
- **v2.4.0 — Primeiro carregamento mais rápido:** pré-cache de ícones e da arte principal pelo service worker.
- **v2.3.x — Personalização com o Theme Studio:** controles deslizantes de Brilho / Desfoque / Opacidade do Vidro, 4 predefinições com um toque, predefinições de Plano de Fundo da Sala e Tema da Sala seguindo o Host.
- **v2.3.x — Multi-Stream Links:** pílulas seletoras de YouTube / Twitch / Kick ao lado da música sincronizada.
- **v2.3.x — VOD Replay, Salas Salvas, fila paga com tip obrigatório & federação de diretório.**

## Aplicativo Companheiro PWA Web & Móvel (iOS, Android & Web)

Sem necessidade de instalação — amigos sem Pear Desktop ou ouvintes em iPhone, iPad ou Android podem entrar em qualquer sala pública ou privada diretamente no navegador ou instalar o StreamSync como um aplicativo:

- **Abra o Aplicativo Web:** [https://streamsync-web.streamsync-app.workers.dev](https://streamsync-web.streamsync-app.workers.dev)
- **Instalar no iOS (Safari):** abra o link acima, toque em **Compartilhar** e escolha **Adicionar à Tela de Início**. *(Nota: o Safari no iOS permite apenas uma fonte de áudio ativa por vez, então os players incorporados são automaticamente silenciados no iOS — use **Join Discord ↗** para abrir o aplicativo nativo do Discord com voz + música juntos.)*
- **Instalar no Android (Chrome / Firefox):** abra o link acima, toque em **⋮** e escolha **Instalar app** (ou **Mais → Adicionar app à tela inicial** no Firefox — o Firefox no Android suporta áudio duplo simultâneo de forma nativa dentro de uma única aba, enquanto o Samsung Sound Assistant / Multi sound ou a tela dividida também permitem que outros navegadores Android misturem áudio do stream ou do Discord).
- **Navegadores Desktop (Firefox / Chrome / Edge / Brave):** todos os navegadores desktop suportam áudio duplo simultâneo completo (player incorporado + música sincronizada + Discord) nativamente. O **Firefox** é o melhor para sincronização em segundo plano enquanto joga, porque não limita agressivamente os temporizadores em segundo plano (clique com o botão direito na aba → **Fixar Aba**, ou opcionalmente use a extensão [PWAsForFirefox](https://github.com/filips123/PWAsForFirefox) para uma janela independente). No **Chrome, Edge ou Brave**, clique no ícone **Instalar** na barra de endereços para obter uma janela independente e mantenha-a não minimizada ou ative **Keep Screen Awake** para evitar a limitação de abas em segundo plano.
- **Recursos:** Diretório Público Compartilhado com filtragem por gênero e **Join Random**, entrada direta por ID da sala e link de convite com auto-entrada, sincronização de relógio por RTT + correção de desvio em três níveis, metadados de Media Session na tela bloqueada, alternância **Keep Screen Awake**, **Reações de Emoji** ao vivo, votação na **Fila Próximas**, **Sugestões de Faixas**, alertas de **Notify when live**, convites **Copy for Discord**, **Histórico de Faixas da Sessão** com lista copiável, link profundo **Open in Pear Desktop ↗**, pílula de retomada de saúde do áudio, **VOD Soundtrack Replay** (`vod.html`) e os extras da v2.0 abaixo.

## Auto-Hospedar Seu Próprio Relay no Cloudflare (Guia para Iniciantes)

Por padrão, o StreamSync usa um relay comunitário compartilhado (`https://streamsync-relay.streamsync-app.workers.dev`). Se você hospeda watch-parties ou transmissões grandes, configurar seu próprio relay privado no Cloudflare leva cerca de 5–10 minutos e evita os limites diários compartilhados.

### Relay & Níveis de Escalonamento

| Nível | Custo | Capacidade / Ideal para | Observações |
| --- | --- | --- | --- |
| **Relay comunitário compartilhado** (o padrão) | $0 | Grupos de amigos & transmissões pequenas | Cota compartilhada do Cloudflare Workers Free — até 95 mil requisições/dia; `state.json` fica em cache na borda (`max-age=2, stale-while-revalidate=3`); o Supporter Pass ignora esse limite. Suficiente para escuta cotidiana, mas um evento público muito concorrido pode esgotá-la |
| **Sidecar auto-hospedado gratuito + Cloudflare Tunnel** | $0/mês | 1.500–5.000+ espectadores simultâneos, 24/7 | Execute seu próprio sidecar de relay e o exponha por meio de um túnel `cloudflared` |
| **Seu próprio relay no Workers Free** | $0 | Transmissões de médio porte & watch-parties regulares | 100.000 requisições/dia na sua própria conta + SQLite Durable Objects (usa automaticamente polling HTTP se uma sala ficar movimentada) |
| **Workers Paid** (`RELAY_TIER=paid`) | $5/mês | Transmissões públicas grandes & salas sempre ativas | 10 milhões de requisições/mês — mantém todos em WebSockets em tempo real e eleva os limites de taxa por socket. Defina `RELAY_TIER=paid` (veja os passos de implantação abaixo) para optar por ele |
| **Nível Big Streamer** | $5/mês (Workers Paid) ou $5–$10/mês (VPS) | 10 mil–50 mil+ espectadores simultâneos | O Workers Paid elimina o teto de requisições do nível gratuito; o `state.json` em cache na borda absorve o tráfego de polling |

### Opção A: Implantação no Navegador com 1 Clique (Sem Programação ou Terminal)

Qualquer pessoa pode configurar seu próprio relay privado em cerca de 5–10 minutos usando apenas um navegador:

1. **Crie primeiro duas contas gratuitas:**
   - Crie uma conta gratuita no GitHub em [github.com](https://github.com) (o Cloudflare usa isso para salvar sua cópia do relay).
   - Crie uma conta gratuita no Cloudflare em [cloudflare.com](https://cloudflare.com) e escolha seu nome gratuito `*.workers.dev` quando solicitado.
2. **Clique no botão de implantação abaixo:**

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/MarijuanJii/streamsync/tree/main/relay)

3. **Siga as instruções exibidas:** autorize o GitHub quando solicitado, deixe todas as configurações padrão como estão e clique em **Deploy**.
   - *(Somente se você pagar $5/mês ao Cloudflare pelo plano Workers Paid)*: após implantar, abra seu projeto `streamsync-relay` no Cloudflare → **Settings → Variables and Secrets**, clique em **Edit** ao lado de `RELAY_TIER` e mude `free` para `paid`.
4. **Cole seu link no StreamSync:** quando o Cloudflare terminar, copie seu link `https://streamsync-relay.<your-name>.workers.dev` e cole-o em **Relay origin** (e **Directory relay**) dentro do StreamSync.

### Opção B: Implantação pelo Terminal (Windows, macOS & Linux)

#### 1. Instale os Pré-Requisitos
- **Node.js (Obrigatório):** baixe e instale a versão LTS em [nodejs.org](https://nodejs.org).
- **Git (Opcional):** instale em [git-scm.com](https://git-scm.com), ou simplesmente clique em **Code -> Download ZIP** nesta página do GitHub e extraia-o.

#### 2. Crie uma Conta Gratuita no Cloudflare
- Cadastre-se em [https://cloudflare.com](https://cloudflare.com). Um subdomínio gratuito `*.workers.dev` é incluído automaticamente — você não precisa comprar um domínio.

#### 3. Abra Seu Terminal na Pasta do Relay
- **Windows:** abra a pasta `streamsync` extraída, clique na barra de endereços no topo, digite `powershell` e pressione **Enter**.
- **macOS / Linux:** abra o Terminal e use `cd` para entrar na sua pasta `streamsync` baixada.

Entre na pasta `relay`:
```bash
cd relay
```

#### 4. Faça Login e Implante
Primeiro, faça login no Cloudflare (abre seu navegador — clique em **Allow**):
```bash
npx -y wrangler login
```
Depois implante com **um único comando** compatível com seu plano do Cloudflare:
- **Plano gratuito ($0/mês):**
  ```bash
  npx -y wrangler deploy
  ```
- **Plano pago ($5/mês):**
  ```bash
  npx -y wrangler deploy --var RELAY_TIER:paid
  ```

O Wrangler provisiona automaticamente os SQLite Durable Objects (`RoomDurableObject` e `DirectoryDurableObject`) e imprime sua URL pessoal (por exemplo, `https://streamsync-relay.<your-name>.workers.dev`).

#### 5. Conecte o StreamSync
Copie sua nova URL `*.workers.dev` e cole-a em **Relay origin** (e **Directory relay**) dentro do painel do StreamSync. Qualquer link de convite que você copiar agora usará automaticamente seu relay privado!

## Integrações Para Streamers (Discord, Bots de Chat & Streamer.bot / SAMMI)

### Webhooks Privados do Discord

Hosts podem colar uma URL de webhook do Discord em **Host Settings → Discord Webhook URL (optional)** (crie uma no seu servidor via *Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL*). Quando o host ao vivo muda de faixa, o StreamSync publica um embed **🎵 Now Playing** no seu Discord com:

- O título e o artista da faixa
- A miniatura do álbum do YouTube
- A cor de destaque da sua sala como cor do embed
- Um link **Listen in Sync** direto para o aplicativo web (`?room=<id>`)

Proteções de privacidade & segurança:

- **Uma publicação a cada 10 segundos por sala** — mudanças rápidas de faixa não podem encher seu canal de spam.
- **Menções são impossíveis** — os embeds são enviados com `allowed_mentions: { parse: [] }` e todo o texto da faixa tem os símbolos `@` removidos, então um título de música como `@everyone remix` nunca pode notificar ninguém.
- **A URL do webhook nunca sai do armazenamento privado do relay** — ela não faz parte dos pacotes de estado da sala, do `state.json` ou das transmissões WebSocket, e os ouvintes não podem lê-la.
- **Validação estrita de URL (prevenção de SSRF)** — apenas URLs `https://discord.com/api/webhooks/...` e `https://discordapp.com/api/webhooks/...` são aceitas; qualquer outra é rejeitada. Limpar o campo desativa imediatamente as publicações via webhook.

### Endpoint para Bots de Chat: `!song` / `!next`

O relay expõe um endpoint público e somente leitura para bots de chat (Nightbot, StreamElements, Fossabot, Carl-bot ou qualquer outra coisa que possa buscar uma URL):

```
GET https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next
```

- **Padrão (JSON):** `{ live, room, now_playing, up_next, queue_count, suggestion_count, join_url }` — armazenado em cache por 3 segundos na borda, com CORS habilitado.
- **`?format=text`:** uma única linha de texto simples como `Now Playing: Song by Artist | Up Next: Another Song | Join: https://...` (quebras de linha, caracteres de controle e símbolos `@` removidos) — perfeito para saídas de comandos.

Exemplos de comandos para bots:

| Bot | Comando |
| --- | --- |
| **Nightbot** | `$(urlfetch https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/next?format=text)` |
| **StreamElements** | Comando de API personalizado apontando para a mesma URL (`!song`, `!next`) |
| **Fossabot / Carl-bot** | `$customapi[...]` / comando personalizado com o endpoint de texto |

### API de Fila Autenticada pelo Host (Streamer.bot / SAMMI)

Ferramentas que não podem manter um WebSocket — ações do Streamer.bot, decks do SAMMI, scripts personalizados — podem adicionar itens à fila via HTTP simples usando a chave de relay da sala (`sha256(<master secret>:relay)`, a mesma chave com a qual o plugin se autentica):

```
POST https://streamsync-relay.streamsync-app.workers.dev/room/<room-id>/queue
Authorization: Bearer <relay-key>
Content-Type: application/json

{ "video_id": "dQw4w9WgXcQ", "title": "Track name", "artist": "Artist", "duration_s": 212 }
```

O relay valida o id do vídeo, aplica o limite de 25 itens da fila e a configuração de duração máxima de faixa do host (as mesmas regras das adições à fila no aplicativo), e depois retransmite a fila atualizada para todos os ouvintes. Chaves inválidas ou ausentes são rejeitadas com `401`/`403`.

## Extensões de Navegador (Chromium & Firefox MV3)

Ambas as extensões compartilham uma única árvore de código-fonte MV3 em `extension/` e são compiladas com scripts Node sem dependências:

- **Firefox (`dist-firefox/`):** execute `node scripts/build-firefox.mjs`. Ele copia `extension/` como está (mantendo `browser_specific_settings` e a barra lateral do Firefox), valida o manifest, gera uma versão sem compactação em `dist-firefox/` e empacota um `.zip` e um `.xpi` instalável em `dist-releases/`.
  - **Carregar sem compactação:** abra `about:debugging#/runtime/this-firefox`, clique em **Load Temporary Add-on…** e escolha `extension/manifest.json` (ou o manifest dentro de `dist-firefox/`). Para uma instalação local permanente, defina `xpinstall.signatures.required` como `false` em `about:config` e instale o `.xpi` manualmente.
- **Chromium (`dist-chromium/`):** execute `node scripts/build-chromium.mjs`. Ele transforma o manifest do Firefox em um manifest MV3 do Chromium (service-worker em segundo plano, painel lateral em vez de barra lateral), gera uma versão sem compactação em `dist-chromium/` e empacota um `.zip` em `dist-releases/`.
  - **Carregar sem compactação:** abra `chrome://extensions`, ative o **modo de desenvolvedor**, clique em **Load unpacked** e selecione a pasta `dist-chromium/`.

Ambas as versões são diretórios de saída ignorados pelo git; os lançamentos empacotados em `dist-releases/` (por exemplo, `streamsync-firefox-extension-v2.2.2.zip` / `.xpi`, `streamsync-chromium-extension-v2.2.2.zip`) são o que você entrega aos usuários.

## Destaques da v2.2.2

- **Paridade Total com o Pear Desktop (`plugin/stream-sync/`):** traz o Importador de URLs de Playlist do YouTube & YouTube Music (`…?list=PL…` / `OLAK…`), snapshots persistentes da fila do host entre alternâncias **Host → Off → Host**, **Clear Queue**, badge compartilhado de playlist ativa, lista de faixas **Played this session** recolhível e despacho de fila com ritmo HTTP e nova tentativa de espelho desatualizado no Pear Desktop.
- **Controles do Painel de Inicialização & Overlay de Boas-Vindas:** adicionados **Open Panel on Startup** (painel e menu) e **Don't show welcome overlay on startup** (persistido entre inicializações).
- **Transbordo para a PWA da Extensão:** adicionado um botão sempre visível **Open Web PWA ↗** nos modos Host e Ouvinte para transbordo instantâneo para a PWA Web/Móvel.

## Destaques da v2.2.1

- **Importador de URLs de Playlist do YouTube & YouTube Music:** cole um link de playlist (`…?list=PL…` / `OLAK…`) e o StreamSync resolve cada faixa com progresso de carregamento ao vivo, um botão **Clear Queue** e persistência automática da fila — sua fila importada sobrevive a alternar o host **Off → On** sem perder o ponto onde estava.
- **Badge Compartilhado de Playlist Ativa:** um badge na interface da sala mostra a playlist atualmente ativa do host em Chromium, Firefox e na PWA Web, para que os ouvintes possam abri-la no YouTube / YouTube Music ou salvá-la em sua própria biblioteca com um clique.
- **Histórico de Sessão ("Copy Tracklist"):** ambas as extensões de navegador e a PWA Web mantêm um histórico contínuo de tudo que tocou na sala, com um botão **Copy Tracklist** que copia a sessão completa como texto para publicações no Discord, notas de VOD ou setlists.
- **Transbordo Automático Perfeito PWA Web → Extensão:** quando uma faixa tem restrição de idade ou está bloqueada para incorporação, abri-la pela PWA Web transfere automaticamente para a extensão instalada — configurando o modo Ouvinte na mesma sala e retornando automaticamente à PWA Web quando a faixa termina. O transbordo também desativa automaticamente o Autoplay do YouTube (para que o host mantenha o controle), suporta apelidos de ouvintes, espelha instantaneamente as alternâncias do host ao vivo e adiciona um overlay de guia de inicialização que pode ser ativado pelo painel.

## Destaques da v2.2

- **Webhooks Privados do Discord:** hosts podem adicionar uma URL de webhook opcional do Discord nas Configurações do Host (`type="password"`, validado contra SSRF, armazenado privadamente no relay) para publicar embeds `🎵 Now Playing` com a capa do álbum e um link `Listen in Sync` em mudanças de faixa (cooldown de 10 s por sala, menções com `@` removidas).
- **Endpoint para Bots de Chat (`!song` / `!next`):** endpoint público `GET /room/<room-id>/next` que retorna JSON ou texto simples com `?format=text` para Nightbot, StreamElements, Fossabot e Carl-bot.
- **API de Fila Autenticada pelo Host:** endpoint `POST /room/<room-id>/queue` autenticado por Bearer permitindo que Streamer.bot, SAMMI e recompensas de Channel Points da Twitch adicionem faixas à fila via HTTP simples.

## Destaques da v2.0

- **Letras Sincronizadas (LRCLIB):** quando o host muda de faixa, os ouvintes buscam letras com marcações de tempo em [lrclib.net](https://lrclib.net) e um cartão recolhível **Lyrics** destaca a linha ativa em sincronia com a reprodução. O cartão se oculta quando uma faixa não tem letra; os resultados são armazenados em cache por faixa. Overlays do OBS podem mostrar o mesmo adicionando `&lyrics=1` à URL do overlay.
- **Modo Foco:** o botão **Focus** (na linha de ações da sala) oculta a fila, as sugestões, o player incorporado do stream, o histórico de sessão e os controles de volume — deixando apenas Now Playing, pílulas de status, Mute/Snap e reações flutuantes. Sua escolha é lembrada no dispositivo.
- **Atalhos de Teclado** (lado do ouvinte, ignorados enquanto se digita em um campo):
  - `M` — silenciar/reativar o áudio da reprodução
  - `S` — voltar à posição do host
  - `1`–`9` — enviam as nove reações de emoji (`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`, nesta ordem)
- **Cor de Destaque da Sala:** hosts podem definir uma cor de destaque hexadecimal opcional (por exemplo, `#ff6b6b`) nas configurações da fila; ela tinge a interface da sala para todos os ouvintes e o overlay do OBS. Limpar o campo restaura o tema padrão.
- **Silenciar Remetente:** clique no badge "added by" de um item da fila para silenciar localmente esse remetente — as reações flutuantes dele param de aparecer para você (armazenado por dispositivo, nunca transmitido).
- **Importação em Massa na Fila (host):** nas Configurações da Fila do Host, abra **Bulk import** e cole até 25 URLs do YouTube / YouTube Music ou linhas `Artist - Title`; cada linha é resolvida e adicionada à fila. Playlists do Spotify podem ser convertidas em links do YouTube primeiro com ferramentas gratuitas como [TuneMyMusic](https://www.tunemymusic.com) ou [Soundiiz](https://soundiiz.com).
- **Importação de Playlist (host):** abra **Import a YouTube playlist** na aba Queue e cole um link de playlist pública ou não listada (`…?list=PL…` / `OLAK…`) — até 100 faixas são analisadas diretamente da página da playlist, opcionalmente substituindo a fila atual, e a primeira faixa começa a tocar imediatamente quando nada estiver tocando. Mixes personalizados / listas de rádio (`RD…`) são rejeitados.

## Estrutura do Repositório

| Caminho | O que é |
| --- | --- |
| `plugin/stream-sync/` | Plugin do Pear Desktop (interface do painel, ações do menu, configuração, ciclo de vida da conexão) |
| `extension/` | Código-fonte compartilhado da extensão de navegador MV3 (sabor Firefox; transformado para Chromium na compilação) |
| `scripts/build-chromium.mjs` / `scripts/build-firefox.mjs` | Scripts de compilação sem dependências que geram `dist-chromium/`, `dist-firefox/` e os lançamentos empacotados em `dist-releases/` |
| `relay/` | Relay Cloudflare Worker + salas e diretório Durable Object (`wrangler.jsonc`) |
| `wrangler.web.jsonc` | Configuração do Cloudflare Workers para a implantação do PWA web (implantado via `wrangler deploy -c wrangler.web.jsonc`) |
| `bridge/src/index.ts` | Bridge CLI headless que conversa com o servidor de API local do Pear Desktop |
| `shared/protocol.ts` | Protocolo de comunicação compartilhado pelo plugin, relay e bridge (SPEC.md §4A) |
| `web/` | PWA de ouvinte instalável para iOS, Android e desktop (`https://streamsync-web.streamsync-app.workers.dev`) |
| `docs/index.html` | Página de convite do GitHub Pages (`?room=<id>&relay=<origin>`) |

## Pear Desktop Plugin

1. Copie ou crie um link simbólico de `plugin/stream-sync` para o diretório de plugins do seu Pear Desktop.
2. Ative o **StreamSync** no menu de plugins.
3. No painel:
   - Escolha o modo **Host** ou **Listener** e um ID de sala (`a–z`, `0–9`, `-`, `_`; 3–32 caracteres).
   - O relay aponta por padrão para a instância comunitária em
     `https://streamsync-relay.streamsync-app.workers.dev`. Aponte-o para o seu próprio
     relay (ou `http://127.0.0.1:8787` para desenvolvimento local) nas Configurações, se necessário.
   - Hosts podem alternar o **Stream Mode** (aplica um offset de −2,5 s para que os ouvintes fiquem
     2,5 s atrás da posição ao vivo do host, a fim de combinar com o atraso de stream do Discord/Twitch) e **List in public directory**
     com uma etiqueta de gênero. Hosts também podem colar um **link de convite do Discord** opcional
     (`https://discord.gg/...`), que ouvintes na web veem como um botão **Join Discord ↗**.
4. Convide outras pessoas com **Copy Invite Link** — ele gera
   `https://marijuanjii.github.io/streamsync/?room=<id>&relay=<origin>`, que abre a página de entrada
   (`docs/index.html`) que transfere para o Pear Desktop via um link profundo `pear://`,
   com alternativas de copiar para a área de transferência para configuração manual.
5. **Join Random Room** (botão do painel ou ação do menu) escolhe uma sala ao vivo aleatória do
   diretório público, respeitando o filtro de gênero ativo, e entra nela como ouvinte.
6. **Now Playing & Controles ao Vivo** — mostra a capa da faixa ativa, barra de progresso, badge com contagem de ouvintes (`🎧 N listening`), **Play/Pause**, **Mute**, **Invite** e um botão de recuperação **Snap back to Host** que se oculta automaticamente sempre que pausado ou dessincronizado.
7. **Sugestões de Faixas do Ouvinte & Fila Colaborativa** — hosts podem ativar **Allow Listener Suggestions** para sugestões de faixa uma a uma ou **Allow Up-Next Queue (Listener Voting)** + **Auto-play Top Queued Track** para uma fila votada ao vivo.
8. **Reações ao Vivo & Gravador de Setlist de VOD** — envie reações flutuantes de emoji (`🔥 ❤️ 💀 😭 😂 🫡 🤯 💃 🎶`), grave setlists de VOD com marcações de tempo (`setlist.json` + capítulos do YouTube) e receba orientação automática se o relay comunitário compartilhado atingir seu limite diário gratuito.
9. **Links Profundos com 1 Clique** — abrir uma URI `pear://join?...` ou `youtubemusic://join?...` inicia o Pear Desktop diretamente no modo Ouvinte naquela sala.

## Bridge CLI (Headless / Avançado)

O bridge conversa com o servidor de API integrado do Pear Desktop em `127.0.0.1:26538`:

```sh
npx tsx bridge/src/index.ts --mode host --room <id> [--relay <origin>] [--key <master_secret>] [--offset 0]
npx tsx bridge/src/index.ts --mode listener --room <id> [--relay <origin>] [--key <master_secret>] [--offset -2.5]
```

`--relay` aponta por padrão para o relay comunitário acima; `http://127.0.0.1[:port]` e
`http://localhost[:port]` são aceitos apenas para desenvolvimento local. Um token de API do Pear pode ser
passado com `--pear-token` ou as variáveis de ambiente `PEAR_API_TOKEN` / `PEAR_TOKEN`.

## Resumo da Arquitetura

- **Relay** — um Cloudflare Worker que valida reivindicações de sala e pacotes de estado,
  os serve via WebSocket (`/ws`) com fallback de polling HTTP e mantém um Durable Object
  de diretório público (listar/deslistar salas por etiqueta).
- **Salas** — cada sala é um Durable Object que mantém a última reivindicação do host e o
  pacote de estado; hosts publicam orientado a eventos (imediato em mudança de faixa / play /
  pause, seek com debounce, keepalive de 45 s), ouvintes recebem atualizações via WS.
- **Autenticação** — as chaves por sala são derivadas como `sha256(master_secret + ":relay")`, portanto o
  segredo mestre de uma sala nunca chega ao relay em forma pura e salas diferentes
  obtêm chaves independentes.
- **Sincronização do ouvinte** — estimativa de offset de relógio baseada em RTT mais correção de desvio
  em três níveis com histerese: abaixo de 1,5 s é ignorado, 1,5–4,0 s aplica um ajuste suave
  de taxa (0,95×/1,05×) até ficar dentro de 0,3 s, e saltos maiores fazem hard-seek.
- **Stream Mode** — hosts aplicam um offset de −2,5 s para que os ouvintes fiquem 2,5 s atrás do host,
  alinhando o áudio com o atraso de stream do Discord/Twitch.

- **Proteção de Áudio Duplo no iOS** — players incorporados de stream são silenciados automaticamente em iPhone/iPad para que o Safari no iOS mantenha o áudio da trilha sonora sincronizada tocando sem interrupção (use **Join Discord ↗** para voz + música simultâneas no celular).

## Segurança & Privacidade

- **Chaves de Sala com Exposição Zero** — os segredos das salas nunca trafegam pela rede; o cliente deriva um token SHA-256 por sala (`sha256(master_secret + ":relay")`) antes de autenticar com o relay.
- **Conexões Remotas Criptografadas** — relays remotos exigem estritamente `https://` / `wss://` (`http://` simples é restrito a `localhost` / `127.0.0.1` para desenvolvimento local).
- **Validação Estrita de Embeds & Payloads** — players incorporados de transmissões ao vivo são restritos a domínios oficiais HTTPS (`twitch.tv`, `youtube.com`, `youtu.be`, `kick.com`), e todas as entradas JSON de WebSocket/VOD são validadas por schema.
- **Proteção Contra Abuso & Cotas** — limitação de taxa por conexão e moderação autenticada pelo host protegem salas públicas e mantêm os relays do nível gratuito dentro dos limites diários de requisições.
- **Webhooks Privados, Nunca Transmitidos (v2.2)** — URLs de webhook do Discord existem apenas no armazenamento privado do Durable Object da sala: elas nunca são incluídas em pacotes de estado, `state.json` ou transmissões WebSocket. URLs recebidas devem corresponder a uma lista de permissões estrita `https://discord.com/api/webhooks/...` (prevenção de SSRF), embeds enviados desativam a análise de menções (`allowed_mentions: { parse: [] }`) com texto de faixa sem `@`, e o endpoint público `/room/:id/next` expõe apenas metadados do que está tocando — nunca credenciais.
- **Reforço de segurança v2.3–v2.4** — uma suíte de testes adversariais do tipo «quebre-o» protege cada lançamento; corpos de requisição JSON excessivamente grandes são limitados na borda; os check-ins do diretório têm limite de taxa por IP e por sala; o chat efêmero da sala remove menções com @ e caracteres de controle e nunca é armazenado; e um CSP reforçado governa os CDNs de emotes BTTV/7TV.

## Página de Convite / Domínio Personalizado

`docs/index.html` é uma página estática autocontida destinada ao GitHub Pages (ou a qualquer
hospedeiro estático). Ela lê `?room=` e `?relay=`, valida ambos conforme as mesmas regras
usadas pelo plugin, oferece um botão **Listen in Web / PWA** de 1 toque ao lado de um link profundo `pear://join?...` para o Pear Desktop, e recorre
a botões Copiar ID da Sala / Copiar Origem do Relay com instruções de configuração manual.

Os links de convite apontam para o site ativo do GitHub Pages em [`https://marijuanjii.github.io/streamsync`](https://marijuanjii.github.io/streamsync), que é servido diretamente deste diretório `docs/`.
