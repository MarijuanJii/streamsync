/* StreamSync — web PWA handoff (workers.dev rooms).
 *
 * When the PWA's YouTube embed reports error 101/150 (embedding disabled by
 * the uploader), app.js unhides #embed-warning and stamps it with
 * data-video-id plus data-room / data-relay (v2.4). This content script
 * notices that state and injects a "Continue in Extension (Synced)" button:
 * clicking it asks the background service worker to configure Listener mode
 * for the stamped room/relay and open the same track in a real YouTube Music
 * tab, where the extension plays it in sync.
 *
 * v2.4: when the PWA's "Auto-handoff blocked tracks to extension" toggle is
 * on, app.js stamps data-auto-handoff with a unique `${videoId}:${timestamp}`
 * token instead of waiting for a click — the same handoff runs automatically.
 * Dedupe tracks the exact token value and resets when streamsync:handoffEnded
 * arrives, so the 2nd/3rd/4th blocked track in one session auto-hands-off too
 * without a page refresh.
 *
 * Registered dynamically via ext.scripting.registerContentScripts for
 * *://*.workers.dev/* (see background.js); manifest permissions untouched.
 */

(() => {
  const BUTTON_ID = "streamsync-handoff-btn";
  let injectedFor = null; // video id the current button was injected for
  let autoHandoffToken = null; // data-auto-handoff token already handled (this page)

  /* Room + relay come from the banner stamps app.js writes; fall back to the
   * PWA's URL (?room=…&relay=…) so a handoff still configures Listener mode
   * when the stamps are missing. */
  function roomRelay() {
    const banner = document.getElementById("embed-warning");
    let room = (banner && banner.dataset.room) || "";
    let relay = (banner && banner.dataset.relay) || "";
    if (!room || !relay) {
      try {
        const q = new URLSearchParams(window.location.search);
        if (!room) room = q.get("room") || "";
        if (!relay) relay = q.get("relay") || "";
      } catch { /* ignore */ }
    }
    return { room: room.trim(), relay: relay.trim() };
  }

  /* Best-effort: surface the extension panel next to the new YTM tab.
   * Chromium uses sidePanel.open (needs a user gesture — the click counts);
   * Firefox has sidebarAction. Both are wrapped so failures stay silent. */
  function openExtensionPanel() {
    try {
      if (globalThis.chrome?.sidePanel?.open) {
        const windowId = chrome.windows?.WINDOW_ID_CURRENT;
        Promise.resolve(chrome.sidePanel.open({ windowId })).catch(() => {});
        return;
      }
      if (globalThis.chrome?.sidebarAction?.open) {
        Promise.resolve(chrome.sidebarAction.open()).catch(() => {});
      }
    } catch { /* best effort */ }
  }

  function doHandoff(videoId, btn) {
    const { room, relay } = roomRelay();
    const msg = { type: "streamsync:handoffToExtension", videoId };
    if (room) msg.room = room;
    if (relay) msg.relayOrigin = relay;
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Opening…";
    }
    const done = (res) => {
      if (!btn) return;
      btn.disabled = false;
      btn.textContent = "▶ Continue in Extension (Synced)";
      if (res && res.error) {
        btn.title = res.error;
      } else {
        btn.textContent = "✓ Synced in Extension (Listener)";
      }
    };
    try {
      chrome.runtime.sendMessage(msg, done);
    } catch {
      // Extension reloaded mid-click: nothing to do.
      done(null);
    }
  }

  function ensureButton() {
    const banner = document.getElementById("embed-warning");
    if (!banner) return;
    const blocked = !banner.hidden && banner.dataset.videoId;
    let btn = document.getElementById(BUTTON_ID);

    // v2.4: automatic handoff — app.js stamped data-auto-handoff because the
    // PWA's toggle is on. The stamp is a unique `${videoId}:${timestamp}` token,
    // so dedupe on the exact token value instead of the video id: every fresh
    // trigger is a new value (and the observer sees the attribute change), while
    // later blocked tracks still hand off after a previous one ended.
    const autoToken = banner.dataset.autoHandoff;
    if (blocked && autoToken && autoHandoffToken !== autoToken) {
      autoHandoffToken = autoToken;
      doHandoff(banner.dataset.videoId, null);
    }

    if (!blocked) {
      if (btn) btn.remove();
      injectedFor = null;
      return;
    }
    if (injectedFor === banner.dataset.videoId && btn && btn.isConnected) return;
    if (btn) btn.remove();

    btn = document.createElement("button");
    btn.id = BUTTON_ID;
    btn.type = "button";
    btn.textContent = "▶ Continue in Extension (Synced)";
    btn.title = "Open this track in YouTube Music via the StreamSync extension";
    btn.style.cssText = [
      "margin-left:8px",
      "padding:2px 10px",
      "border:1px solid currentColor",
      "border-radius:6px",
      "background:transparent",
      "color:inherit",
      "font:inherit",
      "cursor:pointer",
    ].join(";");
    btn.addEventListener("click", () => {
      const videoId = banner.dataset.videoId;
      if (!videoId) return;
      doHandoff(videoId, btn);
      openExtensionPanel(); // manual click only — counts as a user gesture
    });
    banner.appendChild(document.createTextNode(" "));
    banner.appendChild(btn);
    injectedFor = banner.dataset.videoId;
  }

  function start() {
    const banner = document.getElementById("embed-warning");
    if (!banner) return false;
    // React to the banner being shown/hidden or re-stamped with a new video id.
    new MutationObserver(ensureButton).observe(banner, {
      attributes: true,
      attributeFilter: ["hidden", "data-video-id", "data-auto-handoff"],
    });
    ensureButton();
    return true;
  }

  // v2.4: when the auto-handed-off blocked track finishes, background closes
  // its music tab and sends streamsync:handoffEnded to this page. Reset the
  // auto-handoff dedupe token here so the next blocked track in this session
  // fires again without a page refresh, then forward the message into the page
  // world as a DOM event so app.js can unmute/unpause the web player and take
  // playback back (isolated-world scripts can't touch the page's YT.Player).
  try {
    chrome.runtime.onMessage.addListener((msg) => {
      if (!msg || msg.type !== "streamsync:handoffEnded") return;
      autoHandoffToken = null; // next data-auto-handoff stamp triggers a fresh handoff
      try {
        window.dispatchEvent(new CustomEvent("streamsync-handoff-ended", { detail: msg }));
      } catch { /* ignore */ }
    });
  } catch { /* runtime unavailable */ }

  if (!start()) {
    // Banner may not exist yet (slow DOM / SPA shell): watch for it.
    const mo = new MutationObserver(() => {
      if (start()) mo.disconnect();
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
  }
})();
