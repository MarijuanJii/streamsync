/* StreamSync — mod-studio.js (v2.4.4: cryptographically scoped :mod keys)
 *   - Captures ?room=<id>&mod=<key>, stores it in sessionStorage ONLY, then
 *     strips both params from the URL history (replaceState).
 *   - Host side: derives mod_key = sha256(master + ":mod" + salt), publishes
 *     its hash via HostStatePublish; "Rotate Mod Key" increments the salt so
 *     every older link stops validating instantly.
 *   - Listener side: with a valid stored :mod key, unlocks Host Studio in
 *     🛡️ Mod Studio mode (hides ⚡ Live Controls and ⚙️ Room / OBS / Keys) and
 *     renders the moderation controls wired to POST /room/:id/mod.
 * Plain classic script; shares app-core globals + hsPublish/hsSha256Hex. */
"use strict";

const MS_SALT_KEY = "streamsync-mod-salt-v1";
const MS_SESSION_KEY = "ss_mod_key_v1";
const MOD_LOG_MAX = 15;

/** sessionStorage-only mod key capture from ?room=&mod=, then URL scrub. */
function msCaptureUrlParams() {
  try {
    const url = new URL(location.href);
    const room = (url.searchParams.get("room") || "").trim();
    const mod = (url.searchParams.get("mod") || "").trim();
    if (room && /^[0-9a-f]{64}$/i.test(mod)) {
      sessionStorage.setItem(MS_SESSION_KEY, JSON.stringify({ room: room.toLowerCase(), key: mod.toLowerCase() }));
    }
    if (room || mod) {
      url.searchParams.delete("room");
      url.searchParams.delete("mod");
      history.replaceState(null, "", url.toString());
    }
  } catch { /* private mode / odd URL — mod capture simply skipped */ }
}

/** The stored :mod key for the current room (or null). */
function msStoredKey() {
  try {
    const raw = sessionStorage.getItem(MS_SESSION_KEY);
    if (!raw) return null;
    const entry = JSON.parse(raw);
    if (entry && app.room === entry.room && /^[0-9a-f]{64}$/.test(entry.key)) return entry.key;
  } catch { /* ignore */ }
  return null;
}

const msIsMod = () => msStoredKey() !== null;

/** POST /room/:id/mod with the stored mod key (or host relay key). */
async function msPost(action, extra) {
  const key = msStoredKey();
  if (!app.room || !key) return false;
  let res;
  try {
    res = await fetch(app.relayOrigin + "/room/" + encodeURIComponent(app.room) + "/mod", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + key },
      body: JSON.stringify(Object.assign({ action }, extra || {})),
    });
  } catch { return false; }
  if (res.ok) msLog(action, "ok");
  else msLog(action, "HTTP " + res.status);
  return res.ok;
}

/** Append one entry to the on-screen last-15 Mod Log (safe DOM only). */
function msLog(action, detail) {
  const list = document.getElementById("ms-log-list");
  if (!list) return;
  const row = document.createElement("li");
  row.textContent = new Date().toLocaleTimeString() + " · " + action + " · " + detail;
  list.insertBefore(row, list.firstChild);
  while (list.children.length > MOD_LOG_MAX) list.removeChild(list.lastChild);
}

/* ------------------------------------------------- host-side key lifecycle */

const msSalt = () => {
  let salt = 1;
  try { salt = Math.max(1, parseInt(localStorage.getItem(MS_SALT_KEY) || "1", 10) || 1); } catch { /* default */ }
  return salt;
};

/** Derive the current mod key from the saved master secret (host only). */
async function msDeriveKey() {
  const guard = globalThis.StreamSyncHostKeyGuard;
  if (!guard || typeof guard.readSavedKey !== "function") return null;
  let secret = null;
  try { secret = await guard.readSavedKey(); } catch { /* no key */ }
  if (typeof secret !== "string" || !secret.trim()) return null;
  return hsSha256Hex(secret.trim() + ":mod" + msSalt());
}

/** Publish the current mod key hash so listener links validate. */
async function msPublishHash() {
  const key = await msDeriveKey();
  if (!key) return false;
  const ok = await hsPublish({ mod_key_hash: key }, "Mod key published.");
  if (ok) {
    try { localStorage.setItem(MS_SALT_KEY, String(msSalt())); } catch { /* storage blocked */ }
  }
  return ok;
}

const msCreateBtn = document.getElementById("ms-create-link");
const msRotateBtn = document.getElementById("ms-rotate-key");
const msLinkOut = document.getElementById("ms-mod-link");

if (msCreateBtn) {
  msCreateBtn.addEventListener("click", async () => {
    if (!app.room) return;
    const key = await msDeriveKey();
    if (!key) return;
    await hsPublish({ mod_key_hash: key }, "Mod link ready.");
    if (msLinkOut) msLinkOut.textContent = location.origin + "/?room=" + app.room + "&mod=" + key;
  });
}

if (msRotateBtn) {
  msRotateBtn.addEventListener("click", async () => {
    try { localStorage.setItem(MS_SALT_KEY, String(msSalt() + 1)); } catch { /* storage blocked */ }
    await msPublishHash(); // new salt → new hash → old links revoked
    if (msLinkOut) msLinkOut.textContent = "Rotated — all previous mod links are revoked.";
  });
}

/* ------------------------------------------------------ 🛡️ Mod Studio mode */

/** Unlock the moderation panel + hide host-only sections when joined :mod. */
function msUnlockModStudio() {
  if (!msIsMod()) return;
  const studio = document.getElementById("mod-studio-panel");
  if (studio) studio.hidden = false;
  // Hide ⚡ Live Controls and ⚙️ Room / OBS / Keys (pills + panes); keep the
  // 🛡️ Queue & Listeners sub-tab visible for queue/listener moderation.
  for (const id of ["hs-subtab-live", "hs-pane-live", "hs-subtab-room", "hs-pane-room"]) {
    const node = document.getElementById(id);
    if (node) node.hidden = true;
  }
}

/** Wire the moderation buttons declared in index.html. */
function msWireControls() {
  const on = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("click", () => fn());
  };
  on("ms-ban-btn", () => msPost("ban", { chatter_id: msTargetId() }));
  on("ms-shadow-btn", () => msPost("shadow_ban", { chatter_id: msTargetId() }));
  on("ms-timeout-btn", () => msPost("timeout_10m", { chatter_id: msTargetId() }));
  on("ms-unban-btn", () => msPost("unban", { chatter_id: msTargetId() }));
  on("ms-blur-btn", () => msPost("blur"));
  on("ms-unblur-btn", () => msPost("unblur"));
  on("ms-clear-chat-btn", () => msPost("clear_chat"));
  on("ms-reactions-btn", () => msPost("toggle_reactions", { enabled: false }));
  on("ms-shield-60-btn", () => msPost("raid_shield", { level: "60s" }));
  on("ms-shield-120-btn", () => msPost("raid_shield", { level: "2m" }));
  on("ms-shield-off-btn", () => msPost("raid_shield", { level: "off" }));
  const banner = document.getElementById("ms-banner-input");
  on("ms-pin-banner-btn", () => msPost("pin_banner", { text: banner ? banner.value : "" }));
}

/** The chatter_id the mod picked from the chat log (data-chatter attr). */
function msTargetId() {
  const input = document.getElementById("ms-target-input");
  return input ? input.value.trim().slice(0, 64) : "";
}

msCaptureUrlParams();
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => { msUnlockModStudio(); msWireControls(); });
else { msUnlockModStudio(); msWireControls(); }

globalThis.StreamSyncMod = { isMod: msIsMod, storedKey: msStoredKey, post: msPost, log: msLog };
