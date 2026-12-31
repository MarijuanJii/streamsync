/* StreamSync — app-host.js (v2.3.1: Host Room controls card)
 * Local UI for the paid / tip-gated request mode (!sr / !play):
 *   - #host-paid-toggle  → paid_queue on/off
 *   - #host-min-tip      → minimum tip in dollars (relay stores cents)
 *   - #host-copy-bot-btn → copies the bot action line to the clipboard
 * The web app is listener-only: enforcement lives relay-side (the extension
 * publishes paid_queue/min_tip with the master key). This card keeps its own
 * state in localStorage and hands bots an exact command via "Copy Bot Action".
 * Loaded after app-embed.js so copyWithFeedback() is already defined. */
"use strict";

const HOST_STATE_KEY = "streamsync-host-card-v1";

function loadHostState() {
  try {
    const raw = localStorage.getItem(HOST_STATE_KEY);
    if (!raw) return { paid: false, minTipDollars: "" };
    const parsed = JSON.parse(raw);
    return {
      paid: parsed && parsed.paid === true,
      minTipDollars: parsed && typeof parsed.minTipDollars === "string" ? parsed.minTipDollars : "",
    };
  } catch {
    return { paid: false, minTipDollars: "" };
  }
}

function saveHostState(state) {
  try {
    localStorage.setItem(HOST_STATE_KEY, JSON.stringify(state));
  } catch { /* storage full/blocked — the card still works for this session */ }
}

/** Dollars string → integer cents (relay's min_tip unit); 0 when invalid. */
function dollarsToCents(dollars) {
  const n = Number.parseFloat(dollars);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
}

const hostPaidToggle = document.getElementById("host-paid-toggle");
const hostMinTip = document.getElementById("host-min-tip");
const hostCopyBotBtn = document.getElementById("host-copy-bot-btn");
const hostStatusMsg = document.getElementById("host-status-msg");

function currentHostState() {
  return {
    paid: hostPaidToggle ? hostPaidToggle.checked : false,
    minTipDollars: hostMinTip ? hostMinTip.value.trim() : "",
  };
}

/** Status line under the controls; mirrors what bots will see. */
function renderHostStatus(state) {
  if (!hostStatusMsg) return;
  if (!state.paid) {
    hostStatusMsg.textContent = "Requests are open — !sr / !play work for everyone.";
    return;
  }
  const cents = dollarsToCents(state.minTipDollars);
  hostStatusMsg.textContent = cents > 0
    ? "Paid mode ON — requests need a tip of at least $" + (cents / 100).toFixed(2) + "."
    : "Paid mode ON — set a Min Tip ($) so tippers know the floor.";
}

if (hostPaidToggle && hostMinTip) {
  const saved = loadHostState();
  hostPaidToggle.checked = saved.paid;
  hostMinTip.value = saved.minTipDollars;
  renderHostStatus(saved);

  hostPaidToggle.addEventListener("change", () => {
    const state = currentHostState();
    saveHostState(state);
    renderHostStatus(state);
  });
  hostMinTip.addEventListener("input", () => {
    const state = currentHostState();
    saveHostState(state);
    renderHostStatus(state);
  });
}

if (hostCopyBotBtn) {
  hostCopyBotBtn.addEventListener("click", () => {
    const state = currentHostState();
    const cents = dollarsToCents(state.minTipDollars);
    // Bot action line: mirrors the relay's paid_queue/min_tip fields (cents).
    const text = state.paid
      ? "!queue paid on min_tip_cents=" + cents
      : "!queue paid off";
    copyWithFeedback(hostCopyBotBtn, "Copy Bot Action", text, "Copy failed");
  });
}
