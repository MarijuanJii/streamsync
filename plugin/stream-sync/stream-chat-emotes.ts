// StreamSync plugin — emote-catalog mirror (v2.4.4): BTTV/7TV allowlist
// shared with web/emote-catalog.js so the Room Chat drawer renders exactly
// the same verified global emotes and nothing else. Unknown codes stay plain
// text, so arbitrary remote images can never load. DOM nodes only.

/** code -> [source, emoteId]; sources are keys of EMOTE_CDN below. */
const EMOTE_CATALOG: Record<string, ['bttv' | '7tv', string]> = {
  monkaS: ['bttv', '56e9f494fff3cc5c35e5287e'],
  RarePepe: ['bttv', '555015b77676617e17dd2e8e'],
  FeelsBadMan: ['bttv', '566c9fc265dbbdab32ec053b'],
  FeelsGoodMan: ['bttv', '566c9fde65dbbdab32ec053e'],
  SaltyCorn: ['bttv', '56901914991f200c34ffa656'],
  DuckerZ: ['bttv', '573d38b50ffbf6cc5cc38dc9'],
  AngelThump: ['bttv', '566ca1a365dbbdab32ec055b'],
  KaRappa: ['bttv', '550b344bff8ecee922d2a3c1'],
  TaxiBro: ['bttv', '54fbefeb01abde735115de5b'],
  BroBalt: ['bttv', '54fbf00a01abde735115de5c'],
  CandianRage: ['bttv', '54fbf09c01abde735115de61'],
  FireSpeed: ['bttv', '566c9ff365dbbdab32ec0541'],
  NaM: ['bttv', '566ca06065dbbdab32ec054e'],
  SourPls: ['bttv', '566ca38765dbbdab32ec0560'],
  ConcernDoge: ['bttv', '566c9f6365dbbdab32ec0532'],
  LuL: ['bttv', '567b00c61ddbe1786688a633'],
  ShoopDaWhoop: ['bttv', '54fa932201e468494b85b555'],
  KKona: ['bttv', '566ca04265dbbdab32ec054a'],
  CruW: ['bttv', '55471c2789d53f2d12781713'],
  FishMoley: ['bttv', '566ca00f65dbbdab32ec0544'],
  DatSauce: ['bttv', '54fa903b01e468494b85b53f'],
  HailHelix: ['bttv', '54fa90f201e468494b85b545'],
  GabeN: ['bttv', '54fa90ba01e468494b85b543'],
  bttvNice: ['bttv', '54fab7d2633595ca4c713abf'],
  AYAYA: ['7tv', '01FA841T9R000F2KCFA5ASYWAG'],
  peepoHappy: ['7tv', '01GCW60HF80003A7ECGBKF859Y'],
  EZ: ['7tv', '01GCVYNF0G000D8RDSXFWM2E0J'],
  Clap: ['7tv', '01GHE0JD4G000AV9TSJ0TJ6D67'],
  gachiGASM: ['7tv', '01FAKVAFMR0002EV4FV3363QF2'],
  FeelsDankMan: ['7tv', '01GCVYQFF00002V2TK95VWTGZJ'],
  PartyParrot: ['7tv', '01FKXHN0JR0008TM5NY9QEGD84'],
  BibleThump: ['7tv', '01JDPVJQV0FSGYTB7TRRHW9HTZ'],
  SteerR: ['7tv', '01FHPDFPMG000DWASEV07BSCYM'],
  BasedGod: ['7tv', '01GF45RANR000BJ4F8N4T65B56'],
  peepoSad: ['7tv', '01KBFPZS043H70H5DQ7W1PA6XQ'],
  SnowTime: ['7tv', '01GHV49NXG00005FMK0N2AHBQM'],
};

/** CDN URL builders — the only two hosts allowed for chat emotes. */
const EMOTE_CDN = {
  bttv: (id: string): string => `https://cdn.betterttv.net/emote/${id}/3x`,
  '7tv': (id: string): string => `https://cdn.7tv.app/emote/${id}/2x.webp`,
};

/** Resolve an allowlisted emote code to its CDN URL, or null if unknown. */
function resolveEmote(code: string): string | null {
  const entry = Object.hasOwn(EMOTE_CATALOG, code) ? EMOTE_CATALOG[code] : null;
  return entry ? EMOTE_CDN[entry[0]](entry[1]) : null;
}

/** Split text into emote tokens and known codes (case-insensitive lookup). */
export function ssSplitEmoteTokens(text: string): Array<{ code: string; url: string | null }> {
  const out: Array<{ code: string; url: string | null }> = [];
  const re = /[A-Za-z][A-Za-z0-9_]{1,31}/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const url = resolveEmote(m[0]);
    if (url === null) continue;
    if (m.index > last) out.push({ code: text.slice(last, m.index), url: null });
    out.push({ code: m[0], url });
    last = re.lastIndex;
  }
  if (last < text.length) out.push({ code: text.slice(last), url: null });
  return out;
}

/** Build a DocumentFragment of plain-text + allowlisted emote <img> nodes. */
export function ssRenderChatText(text: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  for (const tok of ssSplitEmoteTokens(String(text ?? ''))) {
    if (tok.url === null) {
      frag.append(tok.code);
      continue;
    }
    const img = document.createElement('img');
    img.className = 'ss-chat-emote';
    img.src = tok.url;
    img.alt = tok.code;
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    frag.append(img);
  }
  return frag;
}
