/* StreamSync v2.3.0 — P6 studio & mobile UX regression tests:
 * Chat/Queue bottom tab bar, collapsible chat sidebar, sticky player,
 * 44px tap targets, safe-area inset and the sync-and-unmute unlock copy. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

function fakeEl() {
  const classes = new Set();
  const handlers = {};
  return {
    textContent: "",
    attrs: {},
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !classes.has(c) : Boolean(force);
        if (on) classes.add(c); else classes.delete(c);
        return on;
      },
    },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    addEventListener(type, fn) { handlers[type] = fn; },
    click() { if (handlers.click) handlers.click(); },
  };
}

/** Run app-studio.js verbatim against a fake document. */
function loadStudio() {
  const els = {
    "mobile-tab-chat": fakeEl(),
    "mobile-tab-queue": fakeEl(),
    "stream-chat-collapse": fakeEl(),
    "stream-chat-wrap": fakeEl(),
  };
  const body = fakeEl();
  const sandbox = {
    document: { body, getElementById: (id) => els[id] || null },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read("web/app-studio.js"), sandbox);
  return { els, body };
}

test("mobile tabs: chat is the default panel; Queue click swaps classes + aria", () => {
  const { els, body } = loadStudio();
  assert.ok(body.classList.contains("mob-panel-chat"), "chat panel active on load");
  assert.equal(els["mobile-tab-chat"].attrs["aria-selected"], "true");
  assert.equal(els["mobile-tab-queue"].attrs["aria-selected"], "false");

  els["mobile-tab-queue"].click();
  assert.ok(body.classList.contains("mob-panel-queue"));
  assert.ok(!body.classList.contains("mob-panel-chat"), "exactly one panel class at a time");
  assert.equal(els["mobile-tab-queue"].attrs["aria-selected"], "true");
  assert.equal(els["mobile-tab-chat"].attrs["aria-selected"], "false");

  els["mobile-tab-chat"].click();
  assert.ok(body.classList.contains("mob-panel-chat"));
  assert.ok(!body.classList.contains("mob-panel-queue"));
});

test("chat sidebar collapse: toggles class, aria-expanded and the arrow glyph", () => {
  const { els } = loadStudio();
  const btn = els["stream-chat-collapse"];
  const wrap = els["stream-chat-wrap"];

  btn.click();
  assert.ok(wrap.classList.contains("chat-collapsed"), "first click collapses the sidebar");
  assert.equal(btn.attrs["aria-expanded"], "false");
  assert.equal(btn.textContent, "\u27E8");

  btn.click();
  assert.ok(!wrap.classList.contains("chat-collapsed"), "second click restores it");
  assert.equal(btn.attrs["aria-expanded"], "true");
  assert.equal(btn.textContent, "\u27E9");
});

test("P6 markup: tab bar inside room-view, unlock copy spans, collapse button, script order", () => {
  const html = read("web/index.html");
  assert.match(html, /<nav id="mobile-tabs"[\s\S]*?role="tablist"/);
  assert.ok(
    html.indexOf('id="room-view"') < html.indexOf('id="mobile-tabs"'),
    "the tab bar lives inside the room view",
  );
  assert.match(html, /id="mobile-tab-chat"[^>]*role="tab"/);
  assert.match(html, /id="mobile-tab-queue"[^>]*role="tab"/);

  // One-tap "Tap to Sync & Unmute" copy (mobile) alongside the desktop label.
  assert.match(html, /class="unlock-desktop">Tap to Join &amp; Sync</);
  assert.match(html, /class="unlock-mobile">🔊 Tap to Sync &amp; Unmute</);

  // Collapsible sidebar button sits inside the chat embed.
  assert.ok(
    html.indexOf('id="stream-chat-wrap"') < html.indexOf('id="stream-chat-collapse"'),
    "collapse button lives inside the chat wrap",
  );
  assert.match(html, /id="stream-chat-collapse"[^>]*aria-expanded="true"/);

  // app-studio.js loads after app-embed.js and is precached by the service worker.
  assert.ok(html.includes('<script src="/app-studio.js" defer></script>'));
  assert.ok(
    html.indexOf("/app-embed.js") < html.indexOf("/app-studio.js"),
    "studio wiring loads with the rest of the app",
  );
  const sw = read("web/sw.js");
  assert.match(sw, /"\/app-studio\.js"/, "service worker precaches app-studio.js");
  assert.doesNotMatch(sw, /streamsync-pwa-v62/, "cache name must be bumped for P6");
});

test("P6 styles: sticky player, fixed tab bar with safe-area, 44px targets, grid fallback", () => {
  const css = read("web/style.css");

  assert.match(css, /\.unlock-mobile \{ display: none; \}/, "desktop hides the mobile copy");
  assert.match(css, /\.unlock-desktop \{ display: none; \}/);

  // Desktop studio: collapsing the sidebar drops the theater grid to one column.
  assert.match(css, /\.stream-chat-wrap\.chat-collapsed \{ display: none; \}/);
  assert.match(
    css,
    /body\.theater-mode \.stream-embed-wrap:has\(\.stream-chat-wrap\.chat-collapsed\) \{[\s\S]*?grid-template-columns: minmax\(0, 1fr\);/,
    "collapsed sidebar collapses the two-column studio grid",
  );

  const sticky = css.match(/\.player-shell \{[\s\S]*?\n\}/g).find((b) => /position: sticky;/.test(b));
  assert.ok(sticky && /top: 52px;/.test(sticky), "stacked sticky player pinned under the header");

  const tabBar = css.match(/\.mobile-tabs \{[\s\S]*?\n\}/g).find((b) => /position: fixed;/.test(b));
  assert.ok(tabBar, "tab bar docks to the bottom on mobile");
  assert.match(tabBar, /bottom: 0;/);
  assert.match(tabBar, /env\(safe-area-inset-bottom/, "safe-area inset padding");

  const tabBtn = css.match(/\.mobile-tab \{[\s\S]*?\n\}/)[0];
  assert.match(tabBtn, /min-height: 44px;/, "≥44px tab targets");

  assert.match(css, /body\.mob-panel-chat #queue-card,[\s\S]*?display: none;/, "panel switching rules");
  assert.match(css, /body\.mob-panel-queue #stream-card \{ display: none; \}/);
  assert.match(css, /#room-view \{ padding-bottom: calc\(72px \+ env\(safe-area-inset-bottom/,
    "tab bar never covers the last card");
  assert.match(css, /\.btn,[\s\S]*?min-height: 44px; \}/, "≥44px targets for main controls");
  assert.match(css, /body\.theater-mode \.mobile-tabs \{ display: none !important; \}/,
    "no tab bar inside theater mode");
});
