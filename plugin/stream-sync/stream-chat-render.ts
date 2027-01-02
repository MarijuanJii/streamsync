// StreamSync plugin — v2.4.4 chat message row builder (helper for
// stream-chat.ts). One <li> per relay chat frame: sender + HH:MM head,
// allowlisted-emote text body, and Ban/Delete buttons ONLY when the host has
// a master key in config (canMod). DOM nodes only — no HTML sinks.

import { ssRenderChatText } from './stream-chat-emotes';

export type ModActionFn = (action: string, extra: Record<string, unknown>) => void;

export function renderStreamChatMessage(
  msg: Record<string, unknown>,
  canMod: boolean,
  onMod: ModActionFn,
): HTMLElement {
  const li = document.createElement('li');
  li.className = 'ss-chat-msg';
  const head = document.createElement('div');
  head.className = 'ss-chat-head';
  const sender = document.createElement('span');
  sender.textContent = String(msg.sender ?? 'anon');
  const ts = new Date(Number(msg.ts) || Date.now());
  const when = document.createElement('span');
  when.textContent = `${String(ts.getHours()).padStart(2, '0')}:${String(ts.getMinutes()).padStart(2, '0')}`;
  head.append(sender, when);
  const text = document.createElement('div');
  text.className = 'ss-chat-text';
  text.append(ssRenderChatText(String(msg.text ?? '')));
  li.append(head, text);
  if (canMod) {
    const btns = document.createElement('div');
    btns.className = 'ss-chat-modbtns';
    const actions: Array<[string, string, Record<string, unknown>]> = [
      ['Ban', 'ban', { chatter_id: msg.chatter_id ?? msg.sender }],
      ['Delete', 'delete_msg', { id: msg.id }],
    ];
    for (const [label, action, extra] of actions) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ss-mod-btn';
      b.textContent = label;
      b.addEventListener('click', () => onMod(action, extra));
      btns.append(b);
    }
    li.append(btns);
  }
  return li;
}
