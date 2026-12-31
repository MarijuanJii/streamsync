/* StreamSync — app-studio.js (v2.3 P6: Studio & Mobile UX)
 * Two pieces of room-view wiring that live outside the 350-LOC-capped
 * app-core/app-controls modules:
 *   1. The <768px Chat/Queue bottom tab bar — toggles body classes
 *      (mob-panel-chat / mob-panel-queue); visibility itself is pure CSS so
 *      each card keeps its own `hidden` bookkeeping untouched.
 *   2. The collapsible stream-chat sidebar button (desktop studio) — adds
 *      .chat-collapsed to #stream-chat-wrap; the grid falls back to a single
 *      column via a later :has() rule in style.css.
 * Loaded after app-embed.js (plain classic script sharing globals). */
"use strict";

/* ------------------------------------------- mobile Chat/Queue tabs (P6) */

function setMobilePanel(panel) {
  const queue = panel === "queue";
  document.body.classList.toggle("mob-panel-queue", queue);
  document.body.classList.toggle("mob-panel-chat", !queue);
  const chatTab = document.getElementById("mobile-tab-chat");
  const queueTab = document.getElementById("mobile-tab-queue");
  if (chatTab) chatTab.setAttribute("aria-selected", queue ? "false" : "true");
  if (queueTab) queueTab.setAttribute("aria-selected", queue ? "true" : "false");
}

const mobChatTab = document.getElementById("mobile-tab-chat");
const mobQueueTab = document.getElementById("mobile-tab-queue");
if (mobChatTab) mobChatTab.addEventListener("click", () => setMobilePanel("chat"));
if (mobQueueTab) mobQueueTab.addEventListener("click", () => setMobilePanel("queue"));
setMobilePanel("chat"); // default panel on load

/* ------------------------------------- collapsible chat sidebar (P6) */

const chatCollapseBtn = document.getElementById("stream-chat-collapse");
if (chatCollapseBtn) {
  chatCollapseBtn.addEventListener("click", () => {
    const wrap = document.getElementById("stream-chat-wrap");
    if (!wrap) return;
    const collapsed = wrap.classList.toggle("chat-collapsed");
    chatCollapseBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
    chatCollapseBtn.textContent = collapsed ? "\u27E8" : "\u27E9"; // ⟨ / ⟩
  });
}
