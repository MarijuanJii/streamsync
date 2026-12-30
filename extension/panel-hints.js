/* StreamSync panel — hints (Modularization Pass 4): tooltip hints: hint modes, custom tooltips, hints toggle. Extracted from
 * panel.js; loaded before it, shares its global scope. */
'use strict';


/* ---------- hints: 3-state toggle + title tooltips (Fix 2) ---------- */

const HINT_MODES = ['on', 'hover', 'off'];

/**
 * In "off" mode, suppress the native title tooltips on setting hints too
 * (On/Hover keep them). Original titles are stashed and restored.
 *
 * Additionally, mirror every .ss-hint's textContent as a native title on its
 * control wrapper (.field / .check / .row, else the parent element) whenever
 * hintsMode is 'on' or 'hover', so hovering ANY field, label, input, or
 * checkbox shows the full explanation tooltip. Titles we set are marked with
 * data-ss-hint-title and removed again in 'off' mode (pre-existing titles on
 * unrelated elements are never touched).
 */
function applyHintTitles(mode) {
  for (const el of document.querySelectorAll(".hint[title], .hint[data-title-stash], .hint[data-ss-tooltip]")) {
    if (!el.hasAttribute("data-title-stash") && el.hasAttribute("title")) {
      el.setAttribute("data-title-stash", el.getAttribute("title"));
    }
    if (mode === "on" && el.hasAttribute("data-title-stash")) {
      el.setAttribute("title", el.getAttribute("data-title-stash"));
    } else {
      el.removeAttribute("title");
    }
    if (mode === "hover" && el.hasAttribute("data-title-stash")) {
      el.setAttribute("data-ss-tooltip", el.getAttribute("data-title-stash"));
    } else {
      el.removeAttribute("data-ss-tooltip");
    }
  }

  const wantsHoverTip = mode === "hover";
  for (const hint of document.querySelectorAll(".ss-hint")) {
    const target = hint.closest(".setting-group, .field, .check, .row");
    if (!target || target.classList.contains("card")) continue;
    target.removeAttribute("title");
    target.removeAttribute("data-ss-hint-title");
    const text = (hint.textContent || "").trim();
    if (wantsHoverTip && text) {
      target.setAttribute("data-ss-tooltip", text);
    } else {
      target.removeAttribute("data-ss-tooltip");
    }
  }

  const tip = $("ss-tooltip");
  if (tip && mode !== "hover") tip.classList.add("hidden");
}

function bindCustomTooltips() {
  const tip = $("ss-tooltip");
  if (!tip) return;
  let activeEl = null;

  const positionTip = (ev) => {
    if (tip.classList.contains("hidden")) return;
    const pad = 10;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = tip.getBoundingClientRect();
    let x = ev.clientX + 12;
    let y = ev.clientY + 14;
    if (x + rect.width + pad > vw) x = Math.max(pad, vw - rect.width - pad);
    if (y + rect.height + pad > vh) y = Math.max(pad, ev.clientY - rect.height - 10);
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  };

  document.addEventListener("pointerover", (ev) => {
    if (document.body.dataset.hints !== "hover") return;
    const el = ev.target && ev.target.closest ? ev.target.closest("[data-ss-tooltip]") : null;
    if (!el) return;
    const text = el.getAttribute("data-ss-tooltip");
    if (!text) return;
    activeEl = el;
    tip.textContent = text;
    tip.classList.remove("hidden");
    positionTip(ev);
  });

  document.addEventListener("pointermove", positionTip);

  document.addEventListener("pointerout", (ev) => {
    if (!activeEl) return;
    const next = ev.relatedTarget && ev.relatedTarget.closest ? ev.relatedTarget.closest("[data-ss-tooltip]") : null;
    if (next !== activeEl) {
      activeEl = null;
      tip.classList.add("hidden");
    }
  });
}

function bindHintsButton() {
  $('hints-btn').addEventListener('click', () => {
    const cur = (state && state.settings && state.settings.hintsMode)
      || document.body.dataset.hints || 'on';
    const idx = HINT_MODES.indexOf(cur);
    const next = HINT_MODES[(idx + 1) % HINT_MODES.length];
    setSettingNow('hintsMode', next);
  });
}
