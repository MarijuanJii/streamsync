/* StreamSync background — message router: the single runtime.onMessage listener
 * dispatching every streamsync:* message from the panel / content scripts.
 * Extracted verbatim from background.js; loaded via importScripts after
 * bg-storage.js. `ext` is already initialised (background.js declares it before
 * the importScripts call). */
'use strict';

ext.runtime.onMessage.addListener(async (msg, sender) => {
  if (!msg || typeof msg.type !== 'string') return undefined;
  switch (msg.type) {
    case 'streamsync:getState':
      return Promise.resolve(getStatePayload());

    case 'streamsync:configure':
      return configure(msg.patch || {}).catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:setSetting':
      return configure({ [msg.key]: msg.value }).catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:stop':
      return stopEngine().then(() => getStatePayload());

    case 'streamsync:snapshot': {
      // content.js pushes a player snapshot.
      lastSnapshot = msg.snapshot ? { ...msg.snapshot, at: Date.now() } : null;
      if (msg.snapshot && typeof msg.snapshot.manualPause === 'boolean') {
        // The local user paused/played — stop drift-correction fights.
        manualPause = msg.snapshot.manualPause;
      }
      if (settings.mode === 'host' && status.running) {
        recordVodTransition();
        maybeAutoPlayQueue().catch(() => {});
        schedulePublish();
      }
      return undefined;
    }

    case 'streamsync:snapshotResponse': {
      if (snapshotResolve) {
        const resolve = snapshotResolve;
        snapshotResolve = null;
        if (snapshotTimer) { clearTimeout(snapshotTimer); snapshotTimer = null; }
        resolve(msg.snapshot ? { ...msg.snapshot, at: Date.now() } : null);
      }
      return undefined;
    }

    case 'streamsync:saveRoom':
      return saveCurrentRoom().then(() => getStatePayload()).catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:openMusicTab':
      // Panel button: hosting without a YouTube Music tab to read from.
      return openMusicTab();

    case 'streamsync:focusMusicTab':
      // Panel banner button: bring the existing music tab forward so the user
      // can press Play once and lift the browser's autoplay block.
      return focusMusicTab();

    case 'streamsync:removeRoom':
      return removeSavedRoom(msg.room, msg.relayOrigin).then(() => getStatePayload());

    case 'streamsync:refreshRooms':
      return refreshSavedRoomsStatus().then(() => getStatePayload());

    case 'streamsync:spaNavigate': {
      const tabId = sender && sender.tab && sender.tab.id;
      const videoId = typeof msg.videoId === 'string' && VIDEO_ID_RE.test(msg.videoId) ? msg.videoId : null;
      if (!tabId || !videoId || !ext.scripting || typeof ext.scripting.executeScript !== 'function') {
        return Promise.resolve({ ok: false });
      }
      return ext.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: (vid) => {
          try {
            const app = document.querySelector('ytmusic-app');
            if (app && typeof app.navigate_ === 'function') {
              app.navigate_('/watch?v=' + encodeURIComponent(vid));
              return true;
            }
          } catch {}
          return false;
        },
        args: [videoId],
      }).then((res) => ({ ok: Boolean(res && res[0] && res[0].result) })).catch(() => ({ ok: false }));
    }

    case 'streamsync:loadFailed': {
      // content.js found the current video unplayable on music.youtube.com
      // (error screen / MediaError). Move this tab to the www.youtube.com
      // copy; the videoId is remembered so later navigations skip music too.
      const vid = typeof msg.videoId === 'string' && VIDEO_ID_RE.test(msg.videoId) ? msg.videoId : null;
      if (vid) {
        useWwwFallback(vid, sender && sender.tab && sender.tab.id, sender && sender.tab && sender.tab.url)
          .catch(() => {});
      }
      return undefined;
    }

    case 'streamsync:clearBeforeUnload': {
      // content.js is about to hard-navigate away from YouTube Music and asks
      // us to neutralise the page's beforeunload handler first (Firefox shows
      // a "Leave site?" prompt otherwise). Runs in the page's MAIN world; on
      // Firefox <128 `world` is unsupported — the caller navigates regardless.
      const tabId = sender && sender.tab && sender.tab.id;
      if (typeof tabId === 'number') {
        try {
          await ext.scripting.executeScript({
            target: { tabId },
            world: 'MAIN',
            func: () => {
              try { window.onbeforeunload = null; } catch { /* ignore */ }
              // Drop future beforeunload registrations.
              const origAdd = EventTarget.prototype.addEventListener;
              if (typeof origAdd === 'function' && !origAdd.__streamsyncPatched) {
                const patched = function (type, listener, opts) {
                  if (type === 'beforeunload' && typeof listener === 'function') return;
                  return origAdd.call(this, type, listener, opts);
                };
                patched.__streamsyncPatched = true;
                EventTarget.prototype.addEventListener = patched;
              }
              // Block already-registered handlers: a capture-phase listener on
              // window runs first, and stopImmediatePropagation prevents the
              // page's bubble-phase handlers from setting returnValue.
              window.addEventListener('beforeunload', (ev) => {
                ev.stopImmediatePropagation();
              }, true);
            },
          });
        } catch { /* world unsupported or tab gone — navigate anyway */ }
      }
      return { ok: true };
    }

    case 'streamsync:panelRemote': {
      // Panel Now-Playing controls: forward whitelisted actions to the player tab.
      const allowed = new Set(['seek', 'rate', 'play', 'pause', 'mute', 'unmute', 'volume']);
      const actions = Array.isArray(msg.actions)
        ? msg.actions.filter((a) => a && typeof a === 'object' && allowed.has(a.type))
        : [];
      if (!actions.length) return { error: 'No valid action.' };
      dispatchRemote({ actions });
      return { ok: true };
    }

    case 'streamsync:snapToHost': {
      // Listener: hard-seek to the host position immediately. When the host
      // is playing, also resume playback so Snap always lands in sync AND
      // running — a listener stranded paused at 0:00 snaps back cleanly.
      if (settings.mode !== 'listener' || !lastPacket) return { error: 'Not listening.' };
      const packet = lastPacket;
      const target = targetPosFor(packet, Date.now());
      const actions = [{ type: 'seek', seconds: Math.max(0, target) }, { type: 'rate', rate: 1 }];
      if (packet.is_playing !== false) actions.push({ type: 'play' });
      dispatchRemote({ actions });
      resetNudge();
      return { ok: true };
    }

    case 'streamsync:generateSecret': {
      const bytes = new Uint8Array(24);
      crypto.getRandomValues(bytes);
      const secret = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
      return { secret };
    }

    case 'streamsync:validateRelay': {
      const origin = validateRelayOrigin(msg.origin, true);
      return { ok: Boolean(origin), origin: origin || null };
    }

    case 'streamsync:suggest':
      return suggestTrack(msg.query).catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:resolveSuggestion': {
      const resolved = await resolveSuggestion(msg.id);
      return resolved ? { ok: true } : { error: 'Suggestion not found.' };
    }

    case 'streamsync:dismissSuggestion':
      return dismissSuggestion(msg.id) ? { ok: true } : { error: 'Suggestion not found.' };

    case 'streamsync:react':
      return sendReaction(msg.emoji).catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:queueAdd':
      return sendQueueAdd(msg.videoId, msg.title, msg.artist, msg.durationS, msg.sender)
        .then(() => ({ ok: true }))
        .catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:queueAddText': {
      // Panel "add to queue": resolve a URL / video id / "Artist - Title".
      const cfg = await getSettings();
      if (!cfg.room) return { error: 'Join a room first.' };
      const meta = await resolveTrackMeta(msg.text);
      if (!meta) return { error: 'Could not resolve that track.' };
      // Pass the configured nickname so listener adds are attributed in the queue.
      await sendQueueAdd(meta.video_id, meta.title, meta.artist, null, cfg.nickname || undefined);
      return { ok: true, videoId: meta.video_id, title: meta.title };
    }

    case 'streamsync:clearQueue':
      // Host-only: remove every queued track + drop this room's saved snapshot.
      return clearHostQueue().catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:queueVote':
      return sendQueueVote(msg.id).then(() => ({ ok: true }));

    case 'streamsync:queueRemove':
      return removeQueueItem(msg.id).then(() => ({ ok: true }));

    case 'streamsync:queuePlay':
      return playQueueItem(msg.id).then(() => ({ ok: true })).catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:queueBulkImport':
      return bulkImportQueue(msg.text).catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:importPlaylistUrl':
      return importPlaylistUrl(msg.url, msg.replace).catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:toggleDuck':
      return toggleDuck().then(() => ({ ok: true, ducking }));

    case 'streamsync:fetchDirectory':
      return fetchDirectory().then((rooms) => ({ rooms }));

    case 'streamsync:vodExport':
      return { json: exportVodSetlist(), chapters: buildVodChapters() };

    case 'streamsync:vodClear':
      clearVodSetlist();
      return { ok: true };

    case 'streamsync:sessionHistoryClear':
      // v2.3: panel "Clear" button — wipe the session history + pending track.
      clearSessionHistory();
      return { ok: true, sessionHistory: [] };

    case 'streamsync:handoffToExtension': {
      // Web PWA (workers.dev) hit an embed-blocked video (error 101/150):
      // configure Listener mode for the room the PWA stamped on its banner,
      // remember the Now Playing tab preference, start the listener sync engine
      // so it connects immediately, then play the same track in a real YouTube
      // Music tab so the extension can play it in sync.
      const videoId = String(msg.videoId || '').trim();
      if (!VIDEO_ID_RE.test(videoId)) return { error: 'Invalid video id.' };
      const patch = { mode: 'listener', panelTab: 'now' };
      const room = String(msg.room || '').trim().toLowerCase();
      if (ROOM_ID_RE.test(room)) patch.room = room;
      const relay = validateRelayOrigin(String(msg.relayOrigin || '').trim(), true);
      if (relay && relay !== DEFAULT_RELAY_ORIGIN) {
        patch.relayOrigin = relay;
        patch.saveRelay = true; // keep a custom relay across restarts (init() resets it otherwise)
      }
      settings = await saveSettings(patch); // explicit user action — safe settings write

      // v2.4: resolve the target tab BEFORE startEngine(), then start the
      // engine with skipEnsureTab so it never calls ensureMusicTabs(): that
      // fires un-awaited and opens a bare music.youtube.com tab when tabs.query
      // doesn't see the one created/navigated just above (its URL may still be
      // pending). Reuse an existing YouTube tab when there is one; only create
      // a watch tab when there isn't — exactly one music tab per handoff.
      const watchOrigin = usesWwwFallback(videoId) ? 'https://www.youtube.com' : 'https://music.youtube.com';
      const watchUrl = watchUrlFor(videoId, watchOrigin);
      let handoffTabId = null;
      let createdTab = false;
      try {
        const existing = await findMusicTabs();
        if (existing.length > 0) {
          // Prefer a tab already sitting on a music.youtube.com watch page.
          const target = existing.find((t) => typeof t.url === 'string' && t.url.includes('music.youtube.com/watch')) || existing[0];
          await ext.tabs.update(target.id, { url: watchUrl, active: true });
          handoffTabId = target.id;
        }
      } catch { /* fall through to create */ }
      if (handoffTabId === null) {
        try {
          const created = await ext.tabs.create({ url: watchUrl, active: true });
          handoffTabId = typeof created?.id === 'number' ? created.id : null;
          createdTab = handoffTabId !== null;
        } catch { /* engine still starts; listenerTick's repair path takes over */ }
      }

      // Connect the WebSocket + start listener polling right away. skipEnsureTab:
      // handoffTabId above is already the music tab for this handoff (created or
      // reused), so ensureMusicTabs() must not open another one.
      await startEngine({ skipEnsureTab: true });
      // v2.4: remember the handoff so listenerTick can end it when the blocked
      // track finishes (close our tab, return control to the PWA). pwaTabId is
      // the page that sent this message — the one to resume later.
      const pwaTabId = sender && sender.tab && typeof sender.tab.id === 'number' ? sender.tab.id : null;
      handoffState = { videoId, tabId: handoffTabId, created: createdTab, pwaTabId };
      return { ok: true };
    }

    default:
      return undefined;
  }
});
