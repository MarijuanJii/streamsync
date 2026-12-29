/* StreamSync — Reactions + suggestions (Modularization Pass 3): reaction tiers,
 * renderReactions, liveHostAllow, suggestion list/render/submit. Extracted
 * verbatim from panel.js; loaded as a classic script before panel.js. */
'use strict';

/* ---------- reaction tiers ---------- */

const CORE_REACTIONS = ['🔥', '❤️', '💀', '😭', '😂', '🫡', '🤯', '💃', '🎶'];
const DESKTOP_REACTIONS = ['🎧', '💿', '⚡'];
const MEME_REACTIONS = ['🐸', '🤡', '🗿', '👀', '🧢', '🗑️', '🐐'];
const SPICY_REACTIONS = ['🍆', '🍑', '💦'];

/* ---------- reactions ---------- */

function renderReactions() {
  const row = $('react-row');
  clearEl(row);
  const mode = activeMode();
  const spicyOn = Boolean(state && state.settings && state.settings.allowSpicyEmotes);
  const tiers = [CORE_REACTIONS];
  if (mode === 'host') tiers.push(DESKTOP_REACTIONS);
  tiers.push(MEME_REACTIONS);
  if (spicyOn) tiers.push(SPICY_REACTIONS);
  for (const tier of tiers) {
    for (const emoji of tier) {
      const btn = make('button', 'react-btn', emoji);
      btn.type = 'button';
      btn.title = `React ${emoji}`;
      btn.addEventListener('click', () => {
        send('streamsync:react', { emoji }).then((res) => {
          if (res && res.error) flashStatus($('np-feedback'), String(res.error), true);
        });
      });
      row.appendChild(btn);
    }
  }
}

/* ---------- Suggestions ---------- */

/**
 * Live host-toggle mirroring: in listener mode the relay packet carries the
 * host's current allow_suggestions / allow_queue flags, so gate the UI on
 * those (they update as the host flips the switches). Fall back to our own
 * settings when no packet is available yet (host mode, or pre-connect).
 */
function liveHostAllow(key, fallback) {
  const pk = state && state.lastPacket;
  if (pk && typeof pk[key] === 'boolean') return pk[key];
  return Boolean(fallback);
}

function renderSuggestions() {
  // Listener view: show the suggest input only when the host allows it,
  // otherwise explain why the card is inert. (Host-only list visibility is
  // handled by the .host-only / .listener-only classes in renderModeUI.)
  const s = (state && state.settings) || {};
  const allowed = liveHostAllow('allow_suggestions', s.allowSuggestions);
  const note = $('sug-disabled-note');
  const formRow = $('sug-form-row');
  if (note) note.classList.toggle('hidden', allowed);
  if (formRow) formRow.classList.toggle('hidden', !allowed);

  const list = $('sug-list');
  const empty = $('sug-empty');
  clearEl(list);
  const rows = (state && state.suggestions) || [];
  empty.classList.toggle('hidden', rows.length > 0);
  for (const s of rows) {
    const li = make('li', 'sug-item');
    const main = make('div', 'room-main');
    main.appendChild(make('span', 'room-name', s.title || s.video_id));
    const bits = [];
    if (s.sender) bits.push(`from ${s.sender}`);
    main.appendChild(make('span', 'room-sub', bits.join(' · ') || '—'));
    li.appendChild(main);

    const okBtn = make('button', 'secondary small', '✓ Play');
    okBtn.type = 'button';
    okBtn.title = 'Approve and play now';
    okBtn.addEventListener('click', async () => {
      const res = await send('streamsync:resolveSuggestion', { id: s.id });
      if (res && res.error) flashStatus($('q-feedback'), String(res.error), true);
    });
    li.appendChild(okBtn);

    const noBtn = make('button', 'danger small', '✕');
    noBtn.type = 'button';
    noBtn.title = 'Dismiss';
    noBtn.addEventListener('click', () => send('streamsync:dismissSuggestion', { id: s.id }));
    li.appendChild(noBtn);

    list.appendChild(li);
  }
}

async function sendSuggestion() {
  // Mirror the live host toggle as a belt-and-braces guard (the form row is
  // hidden when disallowed, but Enter-key races could still slip through).
  const s = (state && state.settings) || {};
  if (!liveHostAllow('allow_suggestions', s.allowSuggestions)) return;
  const input = $('sug-input');
  const query = input.value.trim();
  if (!query) return;
  const res = await send('streamsync:suggest', { query });
  if (res && res.error) {
    flashStatus($('sug-feedback'), String(res.error), true);
    return;
  }
  input.value = '';
  lastEditAt.set(input, Date.now());
  flashStatus($('sug-feedback'), 'Suggestion sent to the host.');
}
