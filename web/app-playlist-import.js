/* StreamSync — app-playlist-import.js (v2.3.3: YouTube / YT Music playlist importer)
 * Web parity for extension/bg-playlist.js: parse a public YouTube or YouTube
 * Music playlist URL and append its tracks to the room's Up-Next Queue.
 *   - extractPlaylistId rejects RD… personalized mixes (public/unlisted only).
 *   - Fetches the playlist page HTML (credentials omit → include) and pulls
 *     ytInitialData via brace-balanced extraction, then recursively collects
 *     playlistVideoRenderer / playlistPanelVideoRenderer / musicResponsive-
 *     ListItemRenderer entries, with a raw-HTML scan fallback.
 *   - Upgrades the live socket to host role first ({type:"hello",role:"host",
 *     key}) so queue_add bypasses the listener rate limit (relay room-ws.ts).
 *   - Advertises the playlist via playlist_title / playlist_url publishes.
 * Plain classic script sharing app-core globals; loaded after app-host-parity.js. */
"use strict";

const HPL_IMPORT_MAX = 100; // mirrors PLAYLIST_IMPORT_MAX in extension/bg-protocol.js
const HPL_FETCH_TIMEOUT_MS = 15_000;

/** Parses the playlist id from a YouTube / YT Music playlist URL (RD mixes rejected). */
function hplExtractPlaylistId(raw) {
  if (typeof raw !== "string") throw new Error("Paste a YouTube playlist link.");
  const text = raw.trim();
  if (!text) throw new Error("Paste a YouTube playlist link.");
  let url;
  try { url = new URL(text); } catch { throw new Error("That does not look like a playlist link."); }
  const host = url.hostname.replace(/^www\./, "").replace(/^m\./, "");
  if (!/^(music\.)?youtube\.com$/.test(host)) {
    throw new Error("Only YouTube and YouTube Music playlist links are supported.");
  }
  const list = url.searchParams.get("list");
  if (!list) throw new Error("That link has no playlist — use a URL with ?list=… (public or unlisted).");
  if (/^RD/.test(list)) {
    throw new Error("Personalized mixes and radio playlists (RD…) cannot be imported — only public or unlisted playlists (PL… / OLAK…).");
  }
  return list;
}

/** Brace-balanced extraction of the JSON object starting at the first `{` after `marker`. */
function hplExtractBracedJson(html, marker) {
  const idx = html.indexOf(marker);
  if (idx < 0) return null;
  const start = html.indexOf("{", idx + marker.length);
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < html.length; i += 1) {
    const ch = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return html.slice(start, i + 1);
    }
  }
  return null;
}

/** Recursively collects playlist video renderers into `out` ({videoId,title,artist}). */
function hplCollectTracks(node, out, seen) {
  if (!node || typeof node !== "object" || out.length >= HPL_IMPORT_MAX) return;
  if (Array.isArray(node)) {
    for (const item of node) hplCollectTracks(item, out, seen);
    return;
  }
  const mr = node.musicResponsiveListItemRenderer;
  if (mr) {
    const vid = mr.playlistItemData && mr.playlistItemData.videoId;
    if (typeof vid === "string" && VIDEO_ID_RE.test(vid) && !seen.has(vid)) {
      seen.add(vid);
      const cols = Array.isArray(mr.flexColumns) ? mr.flexColumns : [];
      const runs = (c) => c && c.musicResponsiveListItemFlexColumnRenderer && c.musicResponsiveListItemFlexColumnRenderer.text && c.musicResponsiveListItemFlexColumnRenderer.text.runs;
      const col0 = runs(cols[0]);
      const col1 = runs(cols[1]);
      out.push({
        videoId: vid,
        title: String((col0 && col0[0] && col0[0].text) || vid).slice(0, 200),
        artist: String((col1 && col1[0] && col1[0].text) || "").slice(0, 200),
      });
    }
  }
  const r = node.playlistVideoRenderer || node.playlistPanelVideoRenderer;
  if (r && typeof r.videoId === "string" && VIDEO_ID_RE.test(r.videoId) && !seen.has(r.videoId)) {
    seen.add(r.videoId);
    const titleRuns = r.title && Array.isArray(r.title.runs) ? r.title.runs : null;
    const title = (titleRuns && titleRuns[0] && typeof titleRuns[0].text === "string" && titleRuns[0].text)
      || (r.title && typeof r.title.simpleText === "string" ? r.title.simpleText : "");
    const byline = r.shortBylineText || r.longBylineText || r.ownerText;
    const artist = byline && Array.isArray(byline.runs) && byline.runs[0] && typeof byline.runs[0].text === "string" ? byline.runs[0].text : "";
    out.push({ videoId: r.videoId, title: String(title).slice(0, 200), artist: String(artist).slice(0, 200) });
  }
  for (const key of Object.keys(node)) hplCollectTracks(node[key], out, seen);
}

/** Best-effort playlist title: ytInitialData metadata first, <title> tag fallback. */
function hplExtractPlaylistTitle(html) {
  const m = html.match(/"playlistMetadataRenderer"\s*:\s*\{\s*"title"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (m) {
    try {
      const title = JSON.parse('"' + m[1] + '"').trim();
      if (title) return title.slice(0, 120);
    } catch { /* malformed escape */ }
  }
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (t) {
    let title = t[1]
      .replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"')
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
    title = title.replace(/\s*-\s*YouTube Music\s*$/, "").replace(/\s*-\s*YouTube\s*$/, "").trim();
    if (title) return title.slice(0, 120);
  }
  return "";
}

/** Fetches a playlist page and returns { tracks, title } (empty tracks on failure). */
async function hplFetchPlaylistTracks(listId) {
  const u = new URL("/playlist", "https://www." + "youtube.com");
  u.searchParams.set("list", listId);
  for (const cred of ["omit", "include"]) {
    let html;
    try {
      const ac = new AbortController();
      const tid = setTimeout(() => ac.abort(), HPL_FETCH_TIMEOUT_MS);
      const res = await fetch(u.toString(), { credentials: cred, headers: { accept: "text/html" }, signal: ac.signal });
      clearTimeout(tid);
      if (!res.ok) {
        if (cred === "omit") continue;
        throw new Error("YouTube responded with HTTP " + res.status + ".");
      }
      html = await res.text();
    } catch (err) {
      if (cred === "omit") continue;
      throw new Error("Could not fetch the playlist page (" + (err.message || err) + ").");
    }
    let raw = null;
    for (const marker of ["var ytInitialData = ", "var ytInitialData=", "window['ytInitialData'] = ", "window['ytInitialData']="]) {
      raw = hplExtractBracedJson(html, marker);
      if (raw) break;
    }
    const out = [];
    const seen = new Set();
    if (raw) {
      try { hplCollectTracks(JSON.parse(raw), out, seen); } catch { /* not JSON */ }
    }
    if (!out.length) {
      // Raw-HTML fallback: scan for "playlistId":"<list>" occurrences.
      const needle = '"playlistId":"' + listId + '"';
      let idx = 0;
      while ((idx = html.indexOf(needle, idx)) !== -1 && out.length < HPL_IMPORT_MAX) {
        const chunk = html.slice(Math.max(0, idx - 120), idx + 120);
        const vm = chunk.match(/"videoId":"([A-Za-z0-9_-]{11})"/);
        if (vm && !seen.has(vm[1])) {
          seen.add(vm[1]);
          const around = html.slice(Math.max(0, idx - 500), idx + 1800);
          const tm = around.match(/"title"\s*:\s*\{\s*"runs"\s*:\s*\[\s*\{\s*"text"\s*:\s*"([^"]{1,160})"/);
          const am = around.match(/"(?:shortBylineText|longBylineText|ownerText)"\s*:\s*\{\s*"runs"\s*:\s*\[\s*\{\s*"text"\s*:\s*"([^"]{1,120})"/);
          out.push({ videoId: vm[1], title: tm ? tm[1] : vm[1], artist: am ? am[1] : "" });
        }
        idx += needle.length;
      }
    }
    if (out.length) return { tracks: out.slice(0, HPL_IMPORT_MAX), title: hplExtractPlaylistTitle(html) };
  }
  return { tracks: [], title: "" };
}

/** oEmbed metadata fallback so the queue shows titles, not raw video ids. */
async function hplResolveMeta(videoId) {
  try {
    const ac = new AbortController();
    const tid = setTimeout(() => ac.abort(), 1800);
    const res = await fetch("https://www.youtube." + "com/oembed?format=json&url=" +
      encodeURIComponent("https://www.youtube." + "com/watch?v=" + videoId), { signal: ac.signal });
    clearTimeout(tid);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || typeof data.title !== "string") return null;
    return {
      title: data.title.trim().slice(0, 140),
      artist: typeof data.author_name === "string" ? data.author_name.replace(/\s*-\s*Topic$/i, "").trim().slice(0, 100) : "",
    };
  } catch { return null; }
}

/* ------------------------------------------------------------ import UI */

const hplUrlInput = document.getElementById("hs-playlist-url");
const hplImportBtn = document.getElementById("hs-playlist-import");
const hplMsg = document.getElementById("hs-playlist-msg");

function hplSetMsg(text, isError) {
  if (!hplMsg) return;
  hplMsg.textContent = text || "";
  hplMsg.className = isError ? "error" : "hint";
}

if (hplImportBtn) {
  hplImportBtn.addEventListener("click", async () => {
    if (!app.room) { hplSetMsg("Join a room first.", true); return; }
    let listId;
    try { listId = hplExtractPlaylistId(hplUrlInput ? hplUrlInput.value : ""); }
    catch (err) { hplSetMsg(err.message, true); return; }

    hplImportBtn.disabled = true;
    hplSetMsg("Fetching playlist…");
    let tracks, playlistTitle;
    try {
      ({ tracks, title: playlistTitle } = await hplFetchPlaylistTracks(listId));
    } catch (err) {
      hplImportBtn.disabled = false;
      hplSetMsg(err.message || "Import failed.", true);
      return;
    }
    if (!tracks.length) {
      hplImportBtn.disabled = false;
      hplSetMsg("That playlist has no playable videos (or the page blocked fetching).", true);
      return;
    }

    // Upgrade the live socket to host role so queue_add skips the listener
    // rate limit (relay/src/room-ws.ts handleHostHello).
    const key = await hsRelayKey();
    if (!key) {
      hplImportBtn.disabled = false;
      hplSetMsg("No master key saved — playlist import is host-only.", true);
      return;
    }
    if (app.ws && app.ws.readyState === WebSocket.OPEN) {
      app.ws.send(JSON.stringify({ type: "hello", role: "host", key }));
      await new Promise((r) => setTimeout(r, 150)); // let the upgrade land first
    }

    hplSetMsg("Queueing " + tracks.length + " track" + (tracks.length === 1 ? "" : "s") + "…");
    let added = 0;
    for (const track of tracks) {
      if (!app.ws || app.ws.readyState !== WebSocket.OPEN) break;
      let title = track.title, artist = track.artist;
      if (!title || title === track.videoId) {
        const meta = await hplResolveMeta(track.videoId);
        if (meta && meta.title) title = meta.title;
        if (meta && meta.artist) artist = meta.artist;
      }
      try {
        app.ws.send(JSON.stringify({ type: "queue_add", video_id: track.videoId, title: title || undefined, artist: artist || undefined, sender: "Host" }));
        added += 1;
      } catch { break; }
      await new Promise((r) => setTimeout(r, 60));
    }

    // Advertise the playlist to listeners (Now Playing badge), like bg-claim.
    if (added > 0) {
      await hsPublish({
        playlist_title: playlistTitle || "",
        playlist_url: "https://music.youtube.com/playlist?list=" + encodeURIComponent(listId),
      }, null);
    }
    hplImportBtn.disabled = false;
    hplSetMsg(added ? "Added " + added + " of " + tracks.length + " tracks to the Up-Next Queue." : "Nothing was queued — not connected?", !added);
    if (hplUrlInput) hplUrlInput.value = "";
  });
}
