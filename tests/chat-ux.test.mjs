/* StreamSync v2.3.0 — P4 chat UX regression tests:
 * cookie-hint pill (top-docked, × dismiss persisted, 12s auto-fade) and the
 * neon-green Kick popout card (380×650 popup). */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

function fakeHint() {
  const classes = new Set();
  return {
    hidden: true,
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
    },
  };
}

/** Load the pill logic from app-embed.js into a sandbox with fake timers. */
function loadPillLogic(store) {
  const src = read("web/app-embed.js");
  const parts = [
    src.match(/const COOKIE_HINT_DISMISS_KEY = [^\n]+/)[0],
    src.match(/let cookieHintFadeTimer = 0;/)[0],
    src.match(/function dismissCookieHint\(\) \{[\s\S]*?\n\}/)[0],
    src.match(/function armCookieHintPill\(\) \{[\s\S]*?\n\}/)[0],
  ];
  const timers = [];
  const sandbox = {
    el: { streamChatCookieHint: fakeHint() },
    localStorage: store,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(parts.join("\n") + "\nglobalThis.arm = armCookieHintPill; globalThis.dismiss = dismissCookieHint;", sandbox);
  return { sandbox, timers };
}

const memStore = (initial) => {
  const map = new Map(initial ? [["ss_cookie_hint_dismissed", initial]] : []);
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
};

test("cookie pill: shows on arm, fades at 12s, hides after the fade", () => {
  const store = memStore();
  const { sandbox, timers } = loadPillLogic(store);
  const hint = sandbox.el.streamChatCookieHint;
  sandbox.arm();
  assert.equal(hint.hidden, false, "arming shows the pill");
  assert.equal(hint.classList.contains("fading"), false);
  const fade = timers.find((t) => t.ms === 12000);
  assert.ok(fade, "a 12s auto-fade timer must be scheduled");
  fade.fn();
  assert.equal(hint.classList.contains("fading"), true, "12s in, the pill fades");
  const hide = timers.find((t) => t.ms === 1000);
  assert.ok(hide, "the fade-out transition needs a follow-up hide");
  hide.fn();
  assert.equal(hint.hidden, true);
});

test("cookie pill: dismissal persists and suppresses future arms; re-arm revives", () => {
  const store = memStore();
  const first = loadPillLogic(store);
  first.sandbox.dismiss();
  assert.equal(store.getItem("ss_cookie_hint_dismissed"), "1", "dismissal must persist");
  assert.equal(first.sandbox.el.streamChatCookieHint.hidden, true);

  // A fresh page load with the persisted flag never shows the pill.
  const second = loadPillLogic(store);
  second.sandbox.arm();
  assert.equal(second.sandbox.el.streamChatCookieHint.hidden, true, "dismissed pill stays hidden");
  assert.equal(second.timers.length, 0, "no fade timer once dismissed");

  // Clearing the flag (e.g. another device profile) revives it, fading removed.
  store.removeItem("ss_cookie_hint_dismissed");
  const hint = second.sandbox.el.streamChatCookieHint;
  hint.classList.add("fading");
  second.sandbox.arm();
  assert.equal(hint.hidden, false);
  assert.equal(hint.classList.contains("fading"), false, "re-arm clears a stale fade");
});

test("cookie pill + Kick card: markup, styles and wiring", () => {
  const html = read("web/index.html");
  assert.match(html, /id="stream-chat-cookie-hint"[\s\S]*?id="stream-chat-cookie-dismiss"/,
    "the hint must carry its × dismiss button");
  assert.ok(
    html.indexOf('id="stream-chat-wrap"') < html.indexOf('id="stream-chat-cookie-hint"'),
    "the pill lives inside the chat container",
  );
  assert.match(html, /class="stream-kick-card"[^>]*hidden><span class="kick-live-dot"/, "Kick card markup");
  assert.ok(html.includes("Open Kick Popout Chat ↗"), "Kick CTA text");

  const css = read("web/style.css");
  const hintCss = css.match(/\.stream-chat-cookie-hint \{[\s\S]*?\n\}/)[0];
  assert.match(hintCss, /position: absolute;/);
  assert.match(hintCss, /top: 8px;/, "pill docks at the TOP of the chat");
  assert.doesNotMatch(hintCss, /bottom: 0;/, "old bottom-docked note must be gone");
  assert.doesNotMatch(hintCss, /pointer-events: none;/, "the × button must stay clickable");
  assert.match(css, /\.stream-chat-cookie-hint\.fading \{ opacity: 0; \}/);
  assert.match(css, /\.stream-kick-card \{[\s\S]*?#39ff14[\s\S]*?\n\}/, "neon-green Kick card");

  const core = read("web/app-core.js");
  assert.ok(core.includes('streamChatCookieHint: $("stream-chat-cookie-hint")'), "el map: hint");
  assert.ok(core.includes('streamChatCookieDismiss: $("stream-chat-cookie-dismiss")'), "el map: dismiss");

  const embed = read("web/app-embed.js");
  assert.match(embed, /el\.streamChatCookieDismiss\.addEventListener\("click", dismissCookieHint\)/);
  assert.match(embed, /attributeFilter: \["hidden"\]/, "pill re-arms when the chat wrap reopens");
  assert.match(embed, /window\.open\(href, "ss-kick-chat", "width=380,height=650"\)/, "Kick popout size");
  assert.match(embed, /if \(!window\.open\([^)]*\)\) location\.href = href;/, "popup-blocked fallback");
});
