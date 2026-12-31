/* StreamSync panel — fields (Modularization Pass 4): setting field tables (TEXT_SETTINGS/CHECK_SETTINGS) + debounced setters. Extracted from
 * panel.js; loaded before it, shares its global scope. */
'use strict';


/* ---------- Host / Listener / Interface settings ---------- */

const TEXT_SETTINGS = [
  ['set-discord', 'discordUrl'],
  ['set-stream-youtube', 'streamYoutube'],
  ['set-stream-twitch', 'streamTwitch'],
  ['set-stream-kick', 'streamKick'],
  ['set-webhook', 'webhookUrl'],
  ['set-nickname', 'nickname'],
];

const CHECK_SETTINGS = [
  ['stream-mode', 'streamMode'],
  ['set-saverelay', 'saveRelay'],
  ['set-listed', 'listed'],
  ['set-allow-suggestions', 'allowSuggestions'],
  ['set-allow-queue', 'allowQueue'],
  ['set-spicy', 'allowSpicyEmotes'],
  ['set-syncvol', 'syncHostVolume'],
  ['set-vod', 'recordVod'],
  ['set-followvol', 'followHostVolume'],
  ['q-autoplay', 'autoPlayQueue'],
  ['set-hide-setup', 'hideSetupOverlay'],
];

const debounceTimers = new Map(); // key -> timer

function setSettingDebounced(key, value) {
  clearTimeout(debounceTimers.get(key));
  debounceTimers.set(
    key,
    setTimeout(async () => {
      const res = await send('streamsync:setSetting', { key, value });
      if (res && res.error) flashStatus($('status-line'), String(res.error), true);
      else await refresh();
    }, 600),
  );
}

async function setSettingNow(key, value) {
  const res = await send('streamsync:setSetting', { key, value });
  if (res && res.error) flashStatus($('status-line'), String(res.error), true);
  else await refresh();
}
