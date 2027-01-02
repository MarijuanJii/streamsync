/* StreamSync v2.4.2 — clickable chat emote picker drawer.
 * The 😀 toggle opens a popover grid of every EMOTE_CATALOG entry (plain <img>
 * nodes, no dynamic HTML sinks); clicking an emote inserts `<code> ` into
 * #chat-input and focuses it. Escape or an outside click closes the drawer. */

const CHAT_EMOTE_DRAWER_ID = "chat-emote-drawer";

function initChatEmotePicker(doc) {
  const btn = doc.getElementById("chat-emote-btn");
  const drawer = doc.getElementById(CHAT_EMOTE_DRAWER_ID);
  const input = doc.getElementById("chat-input");
  if (!btn || !drawer || !input) return;
  const form = btn.form;

  const open = () => { btn.setAttribute("aria-expanded", "true"); drawer.hidden = false; };
  const close = () => { btn.setAttribute("aria-expanded", "false"); drawer.hidden = true; };
  const toggle = () => (drawer.hidden ? open() : close());

  for (const code of Object.keys(EMOTE_CATALOG)) {
    const img = doc.createElement("img");
    img.src = resolveEmote(code);
    img.title = code;
    img.alt = code;
    img.className = "chat-emote-cell";
    img.addEventListener("click", () => {
      const rest = input.value.trim();
      input.value = (rest ? rest + " " : "") + code + " ";
      close();
      input.focus();
    });
    drawer.appendChild(img);
  }

  btn.addEventListener("click", (e) => { e.preventDefault(); toggle(); });
  if (form) form.addEventListener("submit", () => close());
  doc.addEventListener("keydown", (e) => { if (e.key === "Escape" && !drawer.hidden) close(); });
  doc.addEventListener("click", (e) => {
    const t = e.target;
    if (!drawer.hidden && t !== btn && !(t && t.parentElement === drawer)) close();
  });
}

if (typeof document !== "undefined") initChatEmotePicker(document);