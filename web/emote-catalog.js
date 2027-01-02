/* StreamSync — emote-catalog.js (v2.4.0)
 * Shared BTTV/7TV emote allowlist for ephemeral room chat and floating
 * reactions. Every id below was verified against the live global emote sets
 * (api.betterttv.net/3/cached/emotes/global and 7tv.io/v3/emote-sets/global);
 * unknown codes resolve to null so arbitrary remote images can never load.
 * Rendering is DOM-node based only — no innerHTML anywhere.
 */
"use strict";

/** code -> [source, emoteId]; sources are keys of EMOTE_CDN below. */
const EMOTE_CATALOG = {
  monkaS: ["bttv", "56e9f494fff3cc5c35e5287e"],
  RarePepe: ["bttv", "555015b77676617e17dd2e8e"],
  FeelsBadMan: ["bttv", "566c9fc265dbbdab32ec053b"],
  FeelsGoodMan: ["bttv", "566c9fde65dbbdab32ec053e"],
  SaltyCorn: ["bttv", "56901914991f200c34ffa656"],
  DuckerZ: ["bttv", "573d38b50ffbf6cc5cc38dc9"],
  AngelThump: ["bttv", "566ca1a365dbbdab32ec055b"],
  KaRappa: ["bttv", "550b344bff8ecee922d2a3c1"],
  TaxiBro: ["bttv", "54fbefeb01abde735115de5b"],
  BroBalt: ["bttv", "54fbf00a01abde735115de5c"],
  CandianRage: ["bttv", "54fbf09c01abde735115de61"],
  FireSpeed: ["bttv", "566c9ff365dbbdab32ec0541"],
  NaM: ["bttv", "566ca06065dbbdab32ec054e"],
  SourPls: ["bttv", "566ca38765dbbdab32ec0560"],
  ConcernDoge: ["bttv", "566c9f6365dbbdab32ec0532"],
  LuL: ["bttv", "567b00c61ddbe1786688a633"],
  ShoopDaWhoop: ["bttv", "54fa932201e468494b85b555"],
  KKona: ["bttv", "566ca04265dbbdab32ec054a"],
  CruW: ["bttv", "55471c2789d53f2d12781713"],
  FishMoley: ["bttv", "566ca00f65dbbdab32ec0544"],
  DatSauce: ["bttv", "54fa903b01e468494b85b53f"],
  HailHelix: ["bttv", "54fa90f201e468494b85b545"],
  GabeN: ["bttv", "54fa90ba01e468494b85b543"],
  bttvNice: ["bttv", "54fab7d2633595ca4c713abf"],
  AYAYA: ["7tv", "01FA841T9R000F2KCFA5ASYWAG"],
  peepoHappy: ["7tv", "01GCW60HF80003A7ECGBKF859Y"],
  EZ: ["7tv", "01GCVYNF0G000D8RDSXFWM2E0J"],
  Clap: ["7tv", "01GHE0JD4G000AV9TSJ0TJ6D67"],
  gachiGASM: ["7tv", "01FAKVAFMR0002EV4FV3363QF2"],
  FeelsDankMan: ["7tv", "01GCVYQFF00002V2TK95VWTGZJ"],
  PartyParrot: ["7tv", "01FKXHN0JR0008TM5NY9QEGD84"],
  BibleThump: ["7tv", "01JDPVJQV0FSGYTB7TRRHW9HTZ"],
  SteerR: ["7tv", "01FHPDFPMG000DWASEV07BSCYM"],
  BasedGod: ["7tv", "01GF45RANR000BJ4F8N4T65B56"],
  peepoSad: ["7tv", "01KBFPZS043H70H5DQ7W1PA6XQ"],
  SnowTime: ["7tv", "01GHV49NXG00005FMK0N2AHBQM"],
};

/** CDN URL builders — the only two hosts allowed for chat/reaction emotes. */
const EMOTE_CDN = {
  bttv: (id) => `https://cdn.betterttv.net/emote/${id}/3x`,
  "7tv": (id) => `https://cdn.7tv.app/emote/${id}/2x.webp`,
};

/** Resolve an allowlisted emote code to its CDN URL, or null if unknown. */
function resolveEmote(code) {
  const entry = Object.hasOwn(EMOTE_CATALOG, code) ? EMOTE_CATALOG[code] : null;
  return entry ? EMOTE_CDN[entry[0]](entry[1]) : null;
}

/* Word-boundary matcher over the catalog keys (codes are alphanumeric). */
const EMOTE_TOKEN_RE = new RegExp(`\\b(${Object.keys(EMOTE_CATALOG).join("|")})\\b`, "g");

/** Split chat text into `{ text }` / `{ emote: true, code }` segments. */
function splitEmoteTokens(text) {
  const segments = [];
  let last = 0;
  EMOTE_TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = EMOTE_TOKEN_RE.exec(text)) !== null) {
    if (m.index > last) segments.push({ text: text.slice(last, m.index) });
    segments.push({ emote: true, code: m[1] });
    last = m.index + m[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last) });
  return segments;
}

/**
 * Build a DocumentFragment for one chat message: plain runs become text nodes,
 * allowlisted codes become inline `<img>` elements. Never uses innerHTML.
 * v2.4.1: at most CHAT_EMOTE_MAX emotes render per message — any further
 * emote tokens stay plain text so spam can't flood the DOM with images.
 */
const CHAT_EMOTE_MAX = 5;

function renderChatText(text) {
  const frag = document.createDocumentFragment();
  let rendered = 0;
  for (const seg of splitEmoteTokens(String(text))) {
    if (seg.emote && rendered < CHAT_EMOTE_MAX) {
      const img = document.createElement("img");
      img.className = "chat-emote";
      img.src = resolveEmote(seg.code);
      img.alt = seg.code;
      img.loading = "lazy";
      frag.appendChild(img);
      rendered += 1;
    } else if (seg.emote) {
      frag.appendChild(document.createTextNode(seg.code)); // over cap → plain text
    } else if (seg.text) {
      frag.appendChild(document.createTextNode(seg.text));
    }
  }
  return frag;
}
