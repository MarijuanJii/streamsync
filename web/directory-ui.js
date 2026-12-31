/* StreamSync — directory-ui.js (Modularization Pass 3)
 * Extracted verbatim from app.js: room-directory tag tables + normalization,
 * directory loading/rendering with tag chips, and random-room joining.
 * Loaded before app.js; every reference to an app.js global happens inside a
 * function invoked at runtime.
 */
"use strict";

// Mirrors DIRECTORY_TAGS in shared/protocol.ts.
const DIRECTORY_TAGS = ["chill", "lofi", "synthwave", "hiphop", "pop", "rock", "metal", "electronic", "indie", "jazz", "classical", "gaming", "phonk", "variety"];

// Mirrors tagLabel() in plugin/stream-sync/types.ts: clean labels with a subtle icon.
const TAG_LABELS = new Map([
  ["chill", "🎧 Chill"],
  ["lofi", "📚 Lo-fi / Study"],
  ["synthwave", "🌆 Synthwave"],
  ["hiphop", "🎤 Hip-Hop"],
  ["pop", "✨ Pop"],
  ["rock", "🎸 Rock"],
  ["metal", "🤘 Metal"],
  ["electronic", "🎛️ Electronic"],
  ["indie", "🌿 Indie"],
  ["jazz", "🎷 Jazz / Soul"],
  ["classical", "🎻 Classical"],
  ["gaming", "🎮 Gaming / OST"],
  ["phonk", "🔊 Phonk / Bass"],
  ["variety", "🎲 Variety"],
]);

// Legacy directory slugs from before the tag expansion. Rooms listed with an
// old tag keep it in directory.json until their host re-checks in, so map
// them onto the current tags for filtering and display.
const LEGACY_DIRECTORY_TAGS = new Map([
  ["study", "lofi"],
  ["hip-hop", "hiphop"],
  ["hip hop", "hiphop"],
  ["hip_hop", "hiphop"],
]);

function normalizeDirectoryTag(tag) {
  return typeof tag === "string" ? (LEGACY_DIRECTORY_TAGS.get(tag) ?? tag) : tag;
}

function tagLabelFor(tag) {
  const normalized = normalizeDirectoryTag(tag);
  const label = typeof normalized === "string" ? TAG_LABELS.get(normalized) : undefined;
  if (label) return label;
  const spaced = String(normalized ?? "").replace(/-/g, " ");
  return spaced.length > 0 ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : spaced;
}

/* ------------------------------------------------------------- directory */

async function loadDirectory() {
  el.directoryMsg.textContent = "Loading…";
  try {
    const res = await fetch(app.relayOrigin + "/directory.json?t=" + Date.now(), { cache: "no-store" });
    if (!res.ok) {
      const bodyText = await res.text().catch(() => "");
      if (app.relayOrigin === DEFAULT_RELAY_ORIGIN && isDailyQuotaExceeded429(res.status, bodyText)) {
        showQuotaWarning();
      }
      throw new Error("HTTP " + res.status);
    }
    const data = await res.json();
    app.directoryRooms = Array.isArray(data.rooms) ? data.rooms : [];
    el.directoryMsg.textContent = "";
    renderDirectory();
  } catch {
    el.directoryMsg.textContent = "Could not load the directory.";
    renderDirectory();
  }
}

function renderDirectory() {
  let rooms = app.directoryRooms.slice();
  if (app.activeTag) rooms = rooms.filter((r) => normalizeDirectoryTag(r.tag) === app.activeTag);
  const q = (app.searchQuery || "").trim().toLowerCase();
  if (q) rooms = rooms.filter((r) => [r.room, r.title, r.artist, tagLabelFor(r.tag)].some((v) => String(v || "").toLowerCase().includes(q)));
  if (app.sortBy === "popular") {
    rooms.sort((a, b) => (b.listeners || 0) - (a.listeners || 0));
  } else {
    rooms.sort((a, b) => (b.started_at || 0) - (a.started_at || 0));
  }

  el.roomList.textContent = "";
  if (!rooms.length) {
    const p = document.createElement("p");
    p.className = "hint";
    p.textContent = "No rooms right now — be the first to start one from Pear Desktop!";
    el.roomList.appendChild(p);
    return;
  }

  for (const room of rooms) {
    const card = document.createElement("div");
    card.className = "room-card";

    const top = document.createElement("div");
    top.className = "room-card-top";
    const name = document.createElement("span");
    name.className = "room-card-name";
    name.textContent = room.room;
    top.appendChild(name);
    if (room.verified) {
      const v = document.createElement("span");
      v.className = "verified";
      v.textContent = "✓";
      v.title = "Verified host";
      top.appendChild(v);
    }
    card.appendChild(top);

    const meta = document.createElement("div");
    meta.className = "room-card-meta";
    if (room.tag) {
      const tag = document.createElement("span");
      tag.className = "tag-chip";
      tag.textContent = tagLabelFor(room.tag);
      meta.appendChild(tag);
    }
    const status = document.createElement("span");
    const dot = document.createElement("span");
    dot.className = "status-dot status-" + (room.status === "live" || room.status === "ad_break" ? room.status : "idle");
    status.appendChild(dot);
    status.appendChild(document.createTextNode(room.status === "ad_break" ? "ad break" : (room.status || "idle")));
    meta.appendChild(status);
    if (typeof room.listeners === "number") {
      const lis = document.createElement("span");
      lis.textContent = room.listeners + " listening";
      meta.appendChild(lis);
    }
    card.appendChild(meta);

    if (room.now_playing) {
      const now = document.createElement("div");
      now.className = "room-card-now";
      now.textContent = "♪ " + room.now_playing;
      card.appendChild(now);
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn";
    btn.textContent = "Join";
    btn.addEventListener("click", () => {
      // Directory entries may point at another relay (multi-relay setups).
      const origin = room.relay_url ? validateRelayOrigin(room.relay_url) : null;
      enterRoom(room.room, origin || app.relayOrigin);
    });
    card.appendChild(btn);

    el.roomList.appendChild(card);
  }
}

function renderTagChips() {
  el.tagChips.textContent = "";
  const all = document.createElement("button");
  all.type = "button";
  all.className = "chip" + (app.activeTag === null ? " active" : "");
  all.textContent = "All";
  all.addEventListener("click", () => { app.activeTag = null; renderTagChips(); renderDirectory(); });
  el.tagChips.appendChild(all);

  for (const tag of DIRECTORY_TAGS) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip" + (app.activeTag === tag ? " active" : "");
    chip.textContent = tagLabelFor(tag);
    chip.addEventListener("click", () => { app.activeTag = tag; renderTagChips(); renderDirectory(); });
    el.tagChips.appendChild(chip);
  }
}

async function joinRandomRoom(excludeCurrent = false) {
  if (!app.directoryRooms.length) await loadDirectory();
  const live = app.directoryRooms.filter((r) => r.status === "live" && (!excludeCurrent || r.room !== app.room));
  const fallback = app.directoryRooms.filter((r) => !excludeCurrent || r.room !== app.room);
  const pool = live.length ? live : fallback;
  if (!pool.length) {
    if (excludeCurrent) alert("No other public rooms live right now.");
    else el.directoryMsg.textContent = "No rooms to join right now.";
    return;
  }
  const pick = pool[Math.floor(Math.random() * pool.length)];
  const origin = pick.relay_url ? validateRelayOrigin(pick.relay_url) : null;
  enterRoom(pick.room, origin || app.relayOrigin);
}
