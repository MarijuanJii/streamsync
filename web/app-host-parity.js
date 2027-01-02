/* StreamSync — app-host-parity.js (v2.3.3: Host Studio extension parity)
 * Additive controls that bring the web Host Studio to full extension parity:
 *   - Generate Host Key (crypto.getRandomValues → localStorage master secret,
 *     reveal/copy) — same key shared/host-key-guard.js reads.
 *   - Custom Relay Origin input (validateRelayOrigin: https anywhere, http only
 *     for localhost/127.0.0.1) + "deploy your own free Cloudflare relay" link.
 *   - Room Accent Color picker (#8b5cf6 default) → published as accent_color.
 *   - Discord Invite URL + private Webhook URL (strict discord.com/api/webhooks
 *     shape, persisted locally, never echoed back to listeners by the relay).
 *   - Listener toggles (suggestions / queue / spicy emotes), Max queue track
 *     length seconds (0 = no cap), Sync-my-volume toggle.
 *   - Duck level slider (%) — host-local preference — and 🦆 Ctrl+Shift+D.
 * Reuses hsPublish/hsAction/hsRelayKey/hsStatus/hsLoadState/hsSaveState from
 * app-host-studio.js (partial publishes merge relay-side). Plain classic
 * script; loaded after app-host-studio.js. */
"use strict";

const HSP_KEY_LS = "streamsync-master-secret"; // same key shared/host-key-guard.js reads
const HSP_RELAY_LS = "streamsync-relay-preferred";
const HSP_WEBHOOK_LS = "streamsync-discord-webhook";
const HSP_DUCK_LEVEL_LS = "streamsync-duck-level"; // percent, host-local only
const HSP_DISCORD_URL_RE = /^https?:\/\/[^\s]+$/i;
const HSP_WEBHOOK_RE = /^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/;

function hspEl(id) { return document.getElementById(id); }
function hspLsGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function hspLsSet(key, value) { try { localStorage.setItem(key, value); } catch { /* blocked */ } }

/* ------------------------------------------------------- master key gen */

const hspKeyOut = hspEl("hs-key-out");
let hspKeyRevealed = false;

function hspRenderKey() {
  if (!hspKeyOut) return;
  const saved = hspLsGet(HSP_KEY_LS) || "";
  hspKeyOut.value = saved;
  hspKeyOut.placeholder = saved ? "" : "No master key saved yet — generate one";
  hspKeyOut.type = hspKeyRevealed ? "text" : "password";
}

const hspKeyGenBtn = hspEl("hs-key-gen");
if (hspKeyGenBtn) {
  hspKeyGenBtn.addEventListener("click", async () => {
    const existing = hspLsGet(HSP_KEY_LS);
    if (existing && !window.confirm("A master key is already saved. Generate a new one and overwrite it? Rooms claimed with the old key will stop working.")) return;
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    const key = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    hspLsSet(HSP_KEY_LS, key);
    hspKeyRevealed = true; // show the fresh key once so it can be backed up
    hspRenderKey();
    hsStatus("Master key generated — back it up! Host Studio publishing now works.");
    // v2.3.8: first-time setup complete — hide the callout, return to ⚡ Live Controls.
    const tabs = globalThis.StreamSyncTabs;
    if (tabs && typeof tabs.firstRunDone === "function") tabs.firstRunDone();
    const guard = globalThis.StreamSyncHostKeyGuard;
    if (guard && typeof guard.mount === "function") {
      guard.mount(hspEl("key-guard-slot")).catch(() => {});
    }
  });
}

const hspKeyRevealBtn = hspEl("hs-key-reveal");
if (hspKeyRevealBtn) {
  hspKeyRevealBtn.addEventListener("click", () => {
    hspKeyRevealed = !hspKeyRevealed;
    hspKeyRevealBtn.setAttribute("aria-pressed", String(hspKeyRevealed));
    hspRenderKey();
  });
}

const hspKeyCopyBtn = hspEl("hs-key-copy");
if (hspKeyCopyBtn) {
  hspKeyCopyBtn.addEventListener("click", () => {
    const saved = hspLsGet(HSP_KEY_LS);
    if (!saved) { hsStatus("No master key saved yet.", true); return; }
    copyWithFeedback(hspKeyCopyBtn, "📋 Copy Key", saved, "Copy failed");
  });
}

hspRenderKey();

/* --------------------------------------------------- custom relay origin */

const hspRelayInput = hspEl("hs-relay-origin");
const hspRelaySaveBtn = hspEl("hs-relay-save");

if (hspRelaySaveBtn && hspRelayInput) {
  hspRelaySaveBtn.addEventListener("click", () => {
    const value = hspRelayInput.value.trim();
    if (!value) { hsStatus("Enter a relay origin (or leave blank for the default).", true); return; }
    const origin = validateRelayOrigin(value);
    if (!origin) {
      hsStatus("Invalid relay origin — https:// anywhere, http:// only for localhost / 127.0.0.1.", true);
      return;
    }
    hspLsSet(HSP_RELAY_LS, origin);
    const lobbyRelay = hspEl("relay-input");
    if (lobbyRelay) lobbyRelay.value = origin; // prefills the next join
    hsStatus(app.room && origin !== app.relayOrigin
      ? "Saved — rejoin the room to switch relays."
      : "Relay origin saved for your next join.");
  });
}

/* ------------------------------------------------- accent + discord rows */

const hspAccent = hspEl("hs-accent");
if (hspAccent) {
  hspAccent.addEventListener("change", async () => {
    const color = /^#[0-9a-f]{6}$/i.test(hspAccent.value) ? hspAccent.value : "#8b5cf6";
    const ok = await hsPublish({ accent_color: color }, "Room accent color published.");
    if (ok) hsSaveState({ accent: color });
  });
}

// v2.3.9: room backdrop preset — closed allowlist mirrored from the relay's
// BACKDROP_PRESETS; listeners render it locally when following the host theme.
const HSP_BACKDROPS = ["none", "obsidian-studio", "synthwave-grid", "matrix-pulse", "midnight-glass",
  "crimson-ember", "cyber-aurora", "tokyo-rain", "solarized-amber", "deep-ocean",
  "velvet-noir", "retro-crt", "frost-minimal"];
const hspBackdrop = hspEl("hs-backdrop");
if (hspBackdrop) {
  hspBackdrop.addEventListener("change", async () => {
    const preset = HSP_BACKDROPS.includes(hspBackdrop.value) ? hspBackdrop.value : "none";
    const ok = await hsPublish({ backdrop_preset: preset }, "Room backdrop published.");
    if (ok) hsSaveState({ backdrop: preset });
  });
}

const hspDiscordUrl = hspEl("hs-discord-url");
const hspDiscordWebhook = hspEl("hs-discord-webhook");
const hspDiscordSaveBtn = hspEl("hs-discord-save");

if (hspDiscordSaveBtn) {
  hspDiscordSaveBtn.addEventListener("click", async () => {
    const invite = (hspDiscordUrl && hspDiscordUrl.value.trim()) || "";
    const webhook = (hspDiscordWebhook && hspDiscordWebhook.value.trim()) || "";
    if (invite && !HSP_DISCORD_URL_RE.test(invite)) {
      hsStatus("Discord invite must be an http(s) URL.", true);
      return;
    }
    if (webhook && !HSP_WEBHOOK_RE.test(webhook)) {
      hsStatus("Webhook must look like https://discord.com/api/webhooks/<id>/<token>.", true);
      return;
    }
    const body = {};
    if (hspDiscordUrl) body.discord_url = invite; // empty string clears it relay-side
    if (hspDiscordWebhook) body.discord_webhook_url = webhook.slice(0, 256);
    const ok = await hsPublish(body, "Discord settings published.");
    if (ok) {
      hspLsSet(HSP_WEBHOOK_LS, webhook); // local copy for this browser only
      hsSaveState({ discordUrl: invite });
    }
  });
}

/* ---------------------------------------------------- listener controls */

const HSP_TOGGLE_FIELDS = [
  ["hs-allow-suggestions", "allow_suggestions", "Listener suggestions"],
  ["hs-allow-queue", "allow_queue", "Listener queueing"],
  ["hs-spicy-emotes", "allow_spicy_emotes", "🌶️ Spicy emotes"],
];

for (const [id, field, label] of HSP_TOGGLE_FIELDS) {
  const box = hspEl(id);
  if (!box) continue;
  box.addEventListener("change", async () => {
    const ok = await hsPublish({ [field]: Boolean(box.checked) }, label + (box.checked ? " allowed." : " disabled."));
    if (ok) hsSaveState({ [id]: Boolean(box.checked) });
  });
}

const hspMaxQueueDur = hspEl("hs-max-queue-dur");
if (hspMaxQueueDur) {
  hspMaxQueueDur.addEventListener("change", async () => {
    const raw = Number(hspMaxQueueDur.value);
    const seconds = Number.isFinite(raw) && raw > 0 ? Math.min(86400, Math.round(raw)) : 0; // 0 = no cap
    hspMaxQueueDur.value = String(seconds);
    const ok = await hsPublish({ max_queue_duration_s: seconds },
      seconds ? "Max track length set to " + seconds + "s." : "Track length cap removed.");
    if (ok) hsSaveState({ maxQueueDur: seconds });
  });
}

const hspSyncVolume = hspEl("hs-sync-volume");
if (hspSyncVolume) {
  hspSyncVolume.addEventListener("change", async () => {
    // Publish this host's own volume so listeners following the host scale to it.
    let volume = 1;
    try {
      if (app.player && typeof app.player.getVolume === "function") {
        volume = Math.min(1, Math.max(0, app.player.getVolume() / 100));
      }
    } catch { /* player not ready — publish full volume */ }
    const ok = await hsPublish({ host_volume: hspSyncVolume.checked ? volume : 1 },
      hspSyncVolume.checked ? "Listeners will follow your volume." : "Volume sync off.");
    if (ok) hsSaveState({ syncVolume: Boolean(hspSyncVolume.checked) });
  });
}

/* ------------------------------------------------ duck level + shortcut */

const hspDuckLevel = hspEl("hs-duck-level");
const hspDuckLevelLabel = hspEl("hs-duck-level-label");

function hspRenderDuckLevel() {
  if (!hspDuckLevel || !hspDuckLevelLabel) return;
  hspDuckLevelLabel.textContent = hspDuckLevel.value + "%";
}

if (hspDuckLevel) {
  hspDuckLevel.addEventListener("input", () => {
    hspRenderDuckLevel();
    hspLsSet(HSP_DUCK_LEVEL_LS, hspDuckLevel.value); // host-local preference only
  });
}

// 🦆 Ctrl+Shift+D toggles Auto-Duck from anywhere in the room view.
document.addEventListener("keydown", (ev) => {
  if (!ev.ctrlKey || !ev.shiftKey || ev.altKey || ev.metaKey) return;
  if (ev.key !== "D" && ev.key !== "d") return;
  const target = ev.target;
  const tag = target && target.tagName ? target.tagName.toLowerCase() : "";
  if (tag === "input" || tag === "textarea" || tag === "select") return;
  const duckToggle = hspEl("hs-duck-toggle");
  if (!duckToggle) return;
  ev.preventDefault();
  duckToggle.checked = !duckToggle.checked;
  duckToggle.dispatchEvent(new Event("change")); // app-host-studio.js publishes it
});

/* ------------------------------------------------------ restore state */

(function hspRestore() {
  const saved = hsLoadState();
  if (hspAccent && typeof saved.accent === "string" && /^#[0-9a-f]{6}$/i.test(saved.accent)) hspAccent.value = saved.accent;
  if (hspBackdrop && typeof saved.backdrop === "string" && HSP_BACKDROPS.includes(saved.backdrop)) hspBackdrop.value = saved.backdrop;
  if (hspDiscordUrl && typeof saved.discordUrl === "string") hspDiscordUrl.value = saved.discordUrl;
  for (const [id] of HSP_TOGGLE_FIELDS) {
    const box = hspEl(id);
    if (box && typeof saved[id] === "boolean") box.checked = saved[id];
  }
  if (hspMaxQueueDur && Number.isFinite(saved.maxQueueDur)) hspMaxQueueDur.value = String(saved.maxQueueDur);
  if (hspSyncVolume && typeof saved.syncVolume === "boolean") hspSyncVolume.checked = saved.syncVolume;

  const webhook = hspLsGet(HSP_WEBHOOK_LS);
  if (hspDiscordWebhook && webhook) hspDiscordWebhook.value = webhook; // password-masked input
  const relay = hspLsGet(HSP_RELAY_LS);
  if (relay) {
    if (hspRelayInput) hspRelayInput.value = relay;
    const lobbyRelay = hspEl("relay-input");
    if (lobbyRelay && !lobbyRelay.value) lobbyRelay.value = relay;
  }
  const rawDuck = hspLsGet(HSP_DUCK_LEVEL_LS); // null on fresh browsers — keep the HTML default
  const duckLevel = rawDuck === null ? NaN : Number(rawDuck);
  if (hspDuckLevel && Number.isFinite(duckLevel) && duckLevel >= 0 && duckLevel <= 100) {
    hspDuckLevel.value = String(Math.round(duckLevel));
  }
  hspRenderDuckLevel();
})();
