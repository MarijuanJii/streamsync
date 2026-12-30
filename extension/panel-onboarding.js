/* StreamSync panel — onboarding (Modularization Pass 4): first-run setup overlay + music-tab bootstrap. Extracted from
 * panel.js; loaded before it, shares its global scope. */
'use strict';


/* ---------- Quick Setup overlay (Fix 1) + music tab (Fix 4) ---------- */

async function ensureMusicTab() {
  try {
    const tabs = await ext.tabs.query({
      url: ['https://music.youtube.com/*', 'https://www.youtube.com/*'],
    });
    if (!tabs || tabs.length === 0) {
      await ext.tabs.create({ url: 'https://music.youtube.com' });
    }
  } catch { /* tabs API unavailable — nothing to do */ }
}

async function bindSetupOverlay() {
  const overlay = $('setup-overlay');
  $('setup-dismiss').addEventListener('click', async () => {
    overlay.classList.add('hidden');
    document.body.classList.remove('setup-open');
    await ensureMusicTab();
  });

  // hideSetupOverlay: skip the modal entirely (the panel behind stays usable,
  // so still make sure a music tab exists). The setting is only in background
  // storage at init time, so read it before deciding — the overlay ships
  // hidden in the HTML, so there is no flash while this resolves.
  let hide = false;
  try {
    const stored = await ext.storage.local.get('settings');
    hide = Boolean(stored && stored.settings && stored.settings.hideSetupOverlay);
  } catch { /* storage unavailable — show the overlay */ }
  if (hide) {
    await ensureMusicTab();
    return;
  }

  // Shown on every panel open; the panel behind it is blurred via body.setup-open.
  document.body.classList.add('setup-open');
  overlay.classList.remove('hidden');
  const dismiss = $('setup-dismiss');
  if (typeof dismiss.focus === 'function') dismiss.focus();
}
