/* StreamSync — app-lyrics.js (Modularization Pass 4)
 * Extracted verbatim from app.js: room accent color, the LRCLIB synced-
 * lyrics pipeline, Focus Mode (+ button wiring), keyboard shortcuts and
 * per-user sender mute. Loaded after app-core.js; load-time wiring uses
 * bindings defined in app-core.js or earlier modules (handler bodies run at
 * event time).
 */
"use strict";

/* --------------------------------------------------- v2.0 features */

/* ---- room accent color ---- */

/** Apply the host's optional accent color as CSS variables on #room-view. */
function applyAccentColor(p) {
  if (typeof themeOwnActive === "function" && themeOwnActive()) return; // listener override wins
  const c = typeof p.accent_color === "string" && ACCENT_COLOR_RE.test(p.accent_color)
    ? p.accent_color
    : null;
  if (c) {
    el.roomView.style.setProperty("--accent", c);
    el.roomView.style.setProperty("--accent-strong", c);
    el.roomView.classList.add("room-accented");
  } else {
    el.roomView.style.removeProperty("--accent");
    el.roomView.style.removeProperty("--accent-strong");
    el.roomView.classList.remove("room-accented");
  }
}

/* ---- synced lyrics (LRCLIB, v2.0) ---- */

/** Parse LRC text into [{ t, text }] sorted by timestamp; null when empty. */
function parseLrc(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const lines = [];
  const timeRe = /\[(\d{1,3}):(\d{1,2}(?:\.\d{1,3})?)\]/g;
  for (const rawLine of raw.split(/\r?\n/)) {
    timeRe.lastIndex = 0;
    let m;
    let lastT = null;
    let textStart = -1;
    while ((m = timeRe.exec(rawLine)) !== null) {
      lastT = parseInt(m[1], 10) * 60 + parseFloat(m[2]);
      textStart = m.index + m[0].length;
    }
    if (lastT === null) continue; // metadata tag like [ar:Artist] or plain text
    lines.push({ t: lastT, text: rawLine.slice(textStart).trim() });
  }
  if (!lines.length) return null;
  lines.sort((a, b) => a.t - b.t);
  return lines;
}

/* v2.0 audit fix: YouTube titles/artists are often cluttered ("Song (Official Video)",
   "Artist - Topic"), which breaks LRCLIB exact-match lookups. Strip the common
   noise before querying; fall back to the raw string if cleanup empties it. */
function cleanTitleForLrclib(raw) {
  const cleaned = String(raw || "")
    .replace(/\s*[([][^)\]]*\b(?:official|video|audio|lyrics?|visuali[sz]er|mv|remaster(?:ed)?|explicit|hd|hq|4k|feat\.?|ft\.)\b[^)\]]*[)\]]/gi, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  return cleaned || String(raw || "").trim();
}

function cleanArtistForLrclib(raw) {
  return String(raw || "").replace(/\s*[-–—]\s*Topic\s*$/i, "").trim();
}

/** Fetch synced lyrics for a track from LRCLIB (exact get, then search). */
async function fetchLyricsFromLrclib(p) {
  const title = cleanTitleForLrclib(p && p.title);
  if (!title) return null;
  const artist = cleanArtistForLrclib(p && p.artist);
  try {
    const getUrl = new URL(LRCLIB_ORIGIN + "/api/get");
    getUrl.searchParams.set("track_name", title);
    if (artist) getUrl.searchParams.set("artist_name", artist);
    let res = await fetch(getUrl.toString());
    if (res.ok) {
      const data = await res.json();
      const lines = parseLrc(data && data.syncedLyrics);
      if (lines) return lines;
    }
    // Fallback: free-text search — take the first result with synced lyrics.
    const searchUrl = new URL(LRCLIB_ORIGIN + "/api/search");
    searchUrl.searchParams.set("q", artist ? artist + " " + title : title);
    res = await fetch(searchUrl.toString());
    if (!res.ok) return null;
    const results = await res.json();
    if (Array.isArray(results)) {
      for (const r of results) {
        const lines = parseLrc(r && r.syncedLyrics);
        if (lines) return lines;
      }
    }
  } catch { /* network or parse failure — this track just has no lyrics */ }
  return null;
}

/** Load + render lyrics for the current track, cached in memory per video_id. */
function loadLyricsFor(p) {
  const videoId = p && p.video_id;
  if (!videoId || !VIDEO_ID_RE.test(videoId)) return;
  const cached = app.lyricsCache.get(videoId);
  if (cached !== undefined) {
    renderLyrics(cached); // cache hit — including a previous "no lyrics" miss
    return;
  }
  app.lyricsCache.set(videoId, null); // placeholder while the fetch is in flight
  fetchLyricsFromLrclib(p).then((lines) => {
    app.lyricsCache.set(videoId, lines);
    if (app.currentVideoId === videoId) renderLyrics(lines); // discard stale results
  });
}

/** Render parsed lyrics into the collapsible card; hide only the body when empty. */
function renderLyrics(lines) {
  app.lyricsLines = Array.isArray(lines) ? lines : [];
  app.activeLyricsIdx = -1;
  el.lyricsBody.textContent = ""; // textContent-only rendering (no innerHTML)
  if (!app.lyricsLines.length) {
    el.lyricsBody.hidden = true; // no synced .lrc lines — keep the card + search row visible
    return;
  }
  for (const line of app.lyricsLines) {
    const div = document.createElement("div");
    div.className = "lyric-line";
    div.textContent = line.text || "\u00A0"; // keep height for instrumental gaps
    el.lyricsBody.appendChild(div);
  }
  el.lyricsBody.hidden = false;
}

/** Point the "Find Lyrics" fallback links at the current track. */
function updateLyricsSearchLinks(p) {
  const query = encodeURIComponent(
    [p && p.artist, p && p.title].filter(Boolean).join(" "),
  );
  if (!query) return;
  el.lyricsGenius.href = `https://genius.com/search?q=${query}`;
  el.lyricsWeb.href = `https://duckduckgo.com/?q=${query}%20lyrics`;
}

/** Highlight the lyrics line matching playback position `pos` (seconds). */
function updateLyricHighlight(pos) {
  const lines = app.lyricsLines;
  if (!lines.length || typeof pos !== "number") return;
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].t <= pos + 0.25) idx = i;
    else break;
  }
  if (idx === app.activeLyricsIdx) return;
  const kids = el.lyricsBody.children;
  if (app.activeLyricsIdx >= 0 && kids[app.activeLyricsIdx]) {
    kids[app.activeLyricsIdx].classList.remove("active");
  }
  app.activeLyricsIdx = idx;
  if (idx < 0 || !kids[idx]) return;
  const lineEl = kids[idx];
  lineEl.classList.add("active");
  // Keep the active line in view inside the scrollable lyrics body.
  const body = el.lyricsBody;
  const top = lineEl.offsetTop - body.offsetTop;
  if (top < body.scrollTop || top > body.scrollTop + body.clientHeight - 28) {
    body.scrollTop = Math.max(0, top - body.clientHeight / 2);
  }
}

/* ---- Focus Mode (v2.0) ---- */

/** Toggle Focus Mode: hides queue/suggestions/stream/history/volume controls. */
function applyFocusMode(on) {
  el.roomView.classList.toggle("focus-mode", on);
  el.btnFocus.setAttribute("aria-pressed", on ? "true" : "false");
  el.btnFocus.classList.toggle("active", on);
  try { localStorage.setItem(FOCUS_MODE_KEY, on ? "1" : "0"); } catch { /* ignore */ }
}

el.btnFocus.addEventListener("click", () => {
  applyFocusMode(!el.roomView.classList.contains("focus-mode"));
});

/* ---- keyboard shortcuts (v2.0) ---- */

// M = Mute, S = Snap to Host, 1-9 = the nine emoji reactions. Ignored while
// typing in a form field or when modifier keys are held.
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const ae = document.activeElement;
  if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return;
  if (el.roomView.hidden) return; // shortcuts only apply inside a room
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (key === "m") {
    el.btnMute.click();
  } else if (key === "s") {
    el.btnSnap.click();
  } else if (key >= "1" && key <= "9") {
    const idx = Number(key) - 1;
    if (idx < ALLOWED_REACTIONS.length) sendReaction(ALLOWED_REACTIONS[idx]);
  }
});

/* ---- per-user sender mute (v2.0) ---- */

/** Load the locally-muted nicknames from localStorage. */
function loadMutedUsers() {
  try {
    const raw = JSON.parse(localStorage.getItem(MUTED_USERS_KEY) || "[]");
    return new Set(
      Array.isArray(raw)
        ? raw.filter((n) => typeof n === "string" && n.trim()).map((n) => n.trim().toLowerCase())
        : []
    );
  } catch { return new Set(); }
}

app.mutedUsers = loadMutedUsers();

/** True when `name` has been locally muted by this listener. */
function isUserMuted(name) {
  return typeof name === "string" && name.trim() !== "" && app.mutedUsers.has(name.trim().toLowerCase());
}

/** Mute/unmute a nickname locally and persist the list. */
function toggleUserMute(name) {
  if (typeof name !== "string" || !name.trim()) return;
  const key = name.trim().toLowerCase();
  if (app.mutedUsers.has(key)) app.mutedUsers.delete(key);
  else app.mutedUsers.add(key);
  try { localStorage.setItem(MUTED_USERS_KEY, JSON.stringify([...app.mutedUsers])); } catch { /* ignore */ }
}
