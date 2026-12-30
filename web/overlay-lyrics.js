/* StreamSync — overlay-lyrics.js (Modularization Pass 4)
 * Extracted verbatim from overlay.js: room accent color and the LRCLIB
 * synced-lyrics pipeline (parseLrc, title/artist cleaning, fetch, load,
 * render, highlight). Loaded before overlay.js; every reference to an
 * overlay.js global happens inside a function invoked at runtime.
 */
"use strict";

/* ------------------------------------------------- v2.0: accent + lyrics */

/** Apply the host's optional accent color as CSS variables on the page. */
function applyAccentColor(p) {
  const c = typeof p.accent_color === "string" && ACCENT_COLOR_RE.test(p.accent_color)
    ? p.accent_color
    : null;
  if (c) {
    document.documentElement.style.setProperty("--accent", c);
    // Tint the card border with the accent (~35% alpha) as a highlight.
    document.documentElement.style.setProperty("--card-border", c + "59");
  } else {
    document.documentElement.style.removeProperty("--accent");
    document.documentElement.style.removeProperty("--card-border");
  }
}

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
  if (!showLyrics) return;
  const videoId = p && p.video_id;
  if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return;
  const cached = ov.lyricsCache.get(videoId);
  if (cached !== undefined) {
    renderLyrics(cached); // cache hit — including a previous "no lyrics" miss
    return;
  }
  ov.lyricsCache.set(videoId, null); // placeholder while the fetch is in flight
  fetchLyricsFromLrclib(p).then((lines) => {
    ov.lyricsCache.set(videoId, lines);
    if (ov.currentVideoId === videoId) renderLyrics(lines); // discard stale results
  });
}

/** Render parsed lyrics into the overlay card; hide it when empty. */
function renderLyrics(lines) {
  ov.lyricsLines = Array.isArray(lines) ? lines : [];
  ov.activeLyricsIdx = -1;
  el.lyricsCard.textContent = ""; // textContent-only rendering (no innerHTML)
  if (!ov.lyricsLines.length) {
    el.lyricsCard.hidden = true;
    return;
  }
  for (const line of ov.lyricsLines) {
    const div = document.createElement("div");
    div.className = "lyric-line";
    div.textContent = line.text || "\u00A0"; // keep height for instrumental gaps
    el.lyricsCard.appendChild(div);
  }
  el.lyricsCard.hidden = false;
}

/** Highlight the lyrics line matching playback position `pos` (seconds). */
function updateLyricHighlight(pos) {
  const lines = ov.lyricsLines;
  if (!lines.length || typeof pos !== "number") return;
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].t <= pos + 0.25) idx = i;
    else break;
  }
  if (idx === ov.activeLyricsIdx) return;
  const kids = el.lyricsCard.children;
  if (ov.activeLyricsIdx >= 0 && kids[ov.activeLyricsIdx]) {
    kids[ov.activeLyricsIdx].classList.remove("active");
  }
  ov.activeLyricsIdx = idx;
  if (idx < 0 || !kids[idx]) return;
  const lineEl = kids[idx];
  lineEl.classList.add("active");
  // Keep the active line in view inside the clipped lyrics card.
  const card = el.lyricsCard;
  const top = lineEl.offsetTop - card.offsetTop;
  if (top < card.scrollTop || top > card.scrollTop + card.clientHeight - 24) {
    card.scrollTop = Math.max(0, top - card.clientHeight / 2);
  }
}
