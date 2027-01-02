/**
 * StreamSync v2.4.2 regression tests (node:test, zero npm deps): the chat emote
 * picker drawer (EMOTE_CATALOG entries as <img> cells; click inserts `<code> `
 * into #chat-input + focuses it; Escape/outside-click closes), the auto-scroll
 * pause pill (↓ N new messages, snap-back on click) and the v2.4.2 SW pin.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

function fakeEl(extra = {}) {
  return {
    attrs: {}, handlers: {}, dataset: {}, hidden: true, value: "", focused: false,
    children: [], parentElement: null,
    setAttribute(k, v) { this.attrs[k] = String(v); },
    addEventListener(type, fn) { this.handlers[type] = fn; },
    appendChild(child) { child.parentElement = this; this.children.push(child); return child; },
    focus() { this.focused = true; }, ...extra,
  };
}

/* ---------------- emote drawer (web/chat-emote-picker.js) ---------------- */

function loadDrawer() {
  const btn = fakeEl({ hidden: false });
  btn.form = fakeEl();
  const drawer = fakeEl();
  const input = fakeEl({ hidden: false });
  const byId = { "chat-emote-btn": btn, "chat-emote-drawer": drawer, "chat-input": input };
  const doc = { handlers: {}, getElementById: (id) => byId[id] || null,
    createElement: (tag) => fakeEl({ hidden: false, tagName: tag }),
    addEventListener(type, fn) { this.handlers[type] = fn; } };
  const sandbox = { document: doc };
  vm.createContext(sandbox);
  vm.runInContext(read("web/emote-catalog.js") + "\n" + read("web/chat-emote-picker.js") +
    "\nglobalThis.api = { EMOTE_CATALOG, resolveEmote };", sandbox);
  return { btn, drawer, input, doc, api: sandbox.api };
}

test("drawer renders every catalog emote as an <img> cell with code title/alt/src", () => {
  const { drawer, api } = loadDrawer();
  const codes = Object.keys(api.EMOTE_CATALOG);
  assert.ok(codes.length >= 30, "catalog has the full emote set");
  assert.equal(drawer.children.length, codes.length, "one cell per catalog entry");
  for (const [i, code] of codes.entries()) {
    const img = drawer.children[i];
    assert.equal(img.tagName, "img", "cells are plain <img> nodes");
    assert.deepEqual([img.title, img.alt], [code, code]);
    assert.equal(img.src, api.resolveEmote(code));
  }
});

test("😀 toggle opens the drawer; Escape and outside clicks close it", () => {
  const { btn, drawer, doc } = loadDrawer();
  assert.equal(drawer.hidden, true, "drawer starts hidden");
  btn.handlers.click({ preventDefault() {} });
  assert.equal(drawer.hidden, false);
  assert.equal(btn.attrs["aria-expanded"], "true");
  doc.handlers.keydown({ key: "Escape" });
  assert.equal(drawer.hidden, true, "Escape closes the drawer");
  btn.handlers.click({ preventDefault() {} });
  doc.handlers.click({ target: { parentElement: null } }); // click outside
  assert.equal(drawer.hidden, true, "outside click closes the drawer");
});

test("clicking an emote inserts `<code> ` into #chat-input and focuses it", () => {
  const { btn, drawer, input } = loadDrawer();
  btn.handlers.click({ preventDefault() {} });
  drawer.children[0].handlers.click();
  assert.equal(input.value, `${drawer.children[0].title} `, "bare insert gets a trailing space");
  assert.equal(input.focused, true);
  assert.equal(drawer.hidden, true, "drawer closes after inserting");
  input.value = "lol"; // second pick appends to existing text
  btn.handlers.click({ preventDefault() {} });
  drawer.children[1].handlers.click();
  assert.equal(input.value, `lol ${drawer.children[1].title} `);
});

/* ---------------- auto-scroll pause pill (web/app-chat.js) ---------------- */

function loadChat() {
  const list = fakeEl({ hidden: false, scrollHeight: 1000, scrollTop: 0, clientHeight: 400 });
  const pill = fakeEl();
  const els = { "room-chat-form": fakeEl(), "chat-reply-cancel": fakeEl(), "room-chat-list": list, "chat-new-pill": pill };
  const sandbox = {
    document: { getElementById: (id) => els[id] || null, createElement: () => fakeEl({ hidden: false }) },
    chatIsMuted: () => false, chatIsBlurred: () => false, // chat-ux.js stubs
    buildPlatformDot: () => ({}), buildChatTime: () => ({}), t: (k) => k, maybeFloatChatEmote: () => {},
  };
  vm.createContext(sandbox);
  vm.runInContext(read("web/app-chat.js") + "\nglobalThis.api = { handleChatMsg };", sandbox);
  return { list, pill, api: sandbox.api };
}

test("scroll pill: scrolling up pauses auto-scroll and counts new messages", () => {
  const { list, pill, api } = loadChat();
  list.scrollTop = 600; list.handlers.scroll(); // pinned at bottom (1000-600-400 ≤ 32)
  list.scrollTop = 300; list.handlers.scroll(); // scrolled up: 300px from bottom > 32 → pause
  api.handleChatMsg({ text: "hey", sender: "bob" });
  assert.equal(list.children.length, 1, "message still renders while paused");
  assert.equal(list.scrollTop, 300, "auto-scroll is paused — position untouched");
  assert.equal(pill.hidden, false);
  assert.equal(pill.textContent, "↓ 1 new message");
  api.handleChatMsg({ text: "again", sender: "amy" });
  assert.equal(pill.textContent, "↓ 2 new messages");
});

test("pill click snaps back to the bottom and resumes auto-scroll", () => {
  const { list, pill, api } = loadChat();
  list.scrollTop = 300; list.handlers.scroll(); // scrolled up → paused
  api.handleChatMsg({ text: "hey", sender: "bob" });
  pill.handlers.click();
  assert.equal(list.scrollTop, list.scrollHeight, "pill snaps to the bottom");
  assert.equal(pill.hidden, true, "pill hides once caught up");
  api.handleChatMsg({ text: "resumed", sender: "bob" });
  assert.equal(list.scrollTop, list.scrollHeight, "auto-scroll follows new messages again");
});

/* ---------------- v2.4.2 shell wiring ---------------- */
test("service worker cache matches the manifest version and precaches the emote picker", () => {
  const sw = read("web/sw.js");
  const ver = JSON.parse(read("extension/manifest.json")).version; // single source of truth
  assert.ok(sw.includes(`CACHE_NAME = "streamsync-v${ver}"`), "sw cache matches the manifest version");
  assert.ok(sw.includes('"/chat-emote-picker.js"'), "sw precaches /chat-emote-picker.js");
});

test("index.html wires the picker button, drawer and pill; module stays lean", () => {
  const html = read("web/index.html");
  assert.match(html, /<script src="\/chat-emote-picker\.js" defer><\/script>/);
  assert.match(html, /<button id="chat-emote-btn"[^>]*type="button"/s);
  assert.ok(html.includes('id="chat-emote-drawer"') && html.includes('id="chat-new-pill"'));
  const src = read("web/chat-emote-picker.js");
  assert.ok(src.trimEnd().split("\n").length <= 120, "picker respects its 120 LOC budget");
  assert.doesNotMatch(src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*/g, ""),
    /\.innerHTML|\.outerHTML|insertAdjacentHTML|new Function|\beval\(/, "picker renders DOM nodes only");
});