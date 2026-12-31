/* StreamSync background — normalize (Modularization Pass 4): settings normalization (clamping durations/duck levels, defaults). Extracted
 * verbatim from background.js; loaded via importScripts. */
'use strict';

/* ---------- settings (user config — written ONLY by explicit user actions) ---------- */

const MAX_QUEUE_DURATIONS = [0, 300, 480, 720];
const DUCK_LEVELS = [0.1, 0.2, 0.3];

function normalizeSetting(key, value) {
  switch (key) {
    case 'mode':
      return ['off', 'host', 'listener'].includes(value) ? value : DEFAULT_SETTINGS.mode;
    case 'room':
      return typeof value === 'string' ? value.trim().toLowerCase() : '';
    case 'masterSecret':
      return typeof value === 'string' ? value : '';
    case 'relayOrigin': {
      const origin = validateRelayOrigin(value, true);
      if (!origin) throw new Error('Invalid relay origin.');
      return origin;
    }
    case 'streamMode':
    case 'listed':
    case 'allowSuggestions':
    case 'allowQueue':
    case 'allowSpicyEmotes':
    case 'autoPlayQueue':
    case 'syncHostVolume':
    case 'recordVod':
    case 'followHostVolume':
    case 'saveRelay':
    case 'hideSetupOverlay':
      return Boolean(value);
    case 'nickname':
      return String(value || '').trim().slice(0, 32);
    case 'directoryRelay': {
      const raw = String(value || '').trim();
      if (!raw) return '';
      const origin = validateRelayOrigin(raw, true);
      if (!origin) throw new Error('Invalid directory relay origin.');
      return origin;
    }
    case 'tag': {
      const tag = String(value || '').trim().toLowerCase();
      return DIRECTORY_TAGS.includes(tag) ? tag : 'variety';
    }
    case 'discordUrl':
      return String(value || '').trim().slice(0, 120);
    case 'streamUrl':
      return String(value || '').trim().slice(0, 256);
    case 'streamYoutube':
    case 'streamTwitch':
    case 'streamKick':
      return String(value || '').trim().slice(0, 256);
    case 'webhookUrl':
      return String(value || '').trim().slice(0, 256);
    case 'accentColor': {
      const color = String(value || '').trim();
      if (!color) return '';
      return HEX_COLOR_RE.test(color) ? color.toLowerCase() : '';
    }
    case 'maxQueueDurationS': {
      const n = Number(value);
      return MAX_QUEUE_DURATIONS.includes(n) ? n : 0;
    }
    case 'duckLevel': {
      const n = Number(value);
      return DUCK_LEVELS.includes(n) ? n : 0.2;
    }
    case 'duckShortcut':
      return String(value || '').trim().slice(0, 64) || DEFAULT_SETTINGS.duckShortcut;
    case 'hintsMode':
      return ['on', 'hover', 'off'].includes(value) ? value : 'on';
    default:
      throw new Error(`Unknown setting: ${key}`);
  }
}

