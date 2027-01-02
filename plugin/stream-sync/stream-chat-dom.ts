// StreamSync plugin — v2.4.4 Room Chat container DOM builder (helper for
// stream-chat.ts). Pure createElement/textContent — no HTML sinks. Returns
// every element the chat module needs to wire up, pre-assembled under a fixed
// bottom-right root with its own injected stylesheet.

export interface StreamChatDom {
  root: HTMLDivElement;
  jumpRow: HTMLDivElement;
  followBox: HTMLInputElement;
  themeSel: HTMLSelectElement;
  toggle: HTMLButtonElement;
  body: HTMLDivElement;
  list: HTMLUListElement;
  status: HTMLParagraphElement;
  studio: HTMLAnchorElement;
}

const CSS = [
  '.ss-stream-chat{position:fixed;right:12px;bottom:12px;z-index:9999;font:13px system-ui;color:#eee}',
  '.ss-jump-row{display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px}',
  'a.ss-jump-pill{padding:4px 9px;border-radius:7px;border:1px solid #555;background:#222;color:#eee;text-decoration:none;font-size:12px}',
  '.ss-appearance{display:flex;gap:8px;align-items:center;margin-bottom:6px;font-size:12px}',
  '.ss-chat-card{background:#1b1b1f;border:1px solid #444;border-radius:9px;padding:8px;width:280px}',
  'button.ss-chat-toggle{width:100%;text-align:left;background:none;border:none;color:inherit;font:inherit;cursor:pointer}',
  '.ss-chat-list{list-style:none;margin:6px 0;padding:0;max-height:220px;overflow-y:auto}',
  '.ss-chat-msg{margin-bottom:6px}.ss-chat-head{display:flex;gap:6px;font-size:11px;color:#999}',
  '.ss-chat-text{word-break:break-word}img.ss-chat-emote{height:20px;vertical-align:middle;border-radius:3px}',
  '.ss-chat-modbtns{display:flex;gap:4px;margin-top:2px}',
  'button.ss-mod-btn{font-size:11px;padding:2px 7px;border-radius:5px;border:1px solid #a44;background:transparent;color:#e88;cursor:pointer}',
  'a.ss-studio-link{display:inline-block;margin-top:6px;font-size:12px;color:#8cf;text-decoration:none}',
  '.ss-stream-chat .hidden{display:none!important}',
].join('\n');

export function buildStreamChatDom(): StreamChatDom {
  const root = document.createElement('div');
  root.id = 'ss-stream-chat';
  root.className = 'ss-stream-chat hidden';
  const style = document.createElement('style');
  style.textContent = CSS;
  const jumpRow = document.createElement('div');
  jumpRow.className = 'ss-jump-row hidden';
  const appearance = document.createElement('div');
  appearance.className = 'ss-appearance';
  const follow = document.createElement('label');
  const followBox = document.createElement('input');
  followBox.type = 'checkbox';
  follow.append(followBox, ' Follow Host Accent Color ');
  const themeSel = document.createElement('select');
  const themes: Array<[string, string]> = [['default', 'Default'], ['dark', 'Dark'], ['light', 'Light']];
  for (const [v, label] of themes) {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = label;
    themeSel.append(o);
  }
  appearance.append(follow, themeSel);
  const card = document.createElement('div');
  card.className = 'ss-chat-card';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'ss-chat-toggle';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.textContent = '💬 Room Chat';
  const body = document.createElement('div');
  body.className = 'hidden';
  const list = document.createElement('ul');
  list.className = 'ss-chat-list';
  const status = document.createElement('p');
  const studio = document.createElement('a');
  studio.className = 'ss-studio-link hidden';
  studio.target = '_blank';
  studio.rel = 'noopener noreferrer';
  studio.textContent = '🛡️ Open Full Mod Studio ↗';
  body.append(list, status, studio);
  card.append(toggle, body);
  root.append(style, jumpRow, appearance, card);
  return { root, jumpRow, followBox, themeSel, toggle, body, list, status, studio };
}
