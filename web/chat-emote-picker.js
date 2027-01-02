/* StreamSync v2.4.2 — clickable chat emote picker drawer.
 * The 😀 toggle opens a popover grid of every EMOTE_CATALOG entry (plain <img>
 * nodes, no dynamic HTML sinks); clicking an emote inserts `<code> ` into
 * #chat-input and focuses it. Escape or an outside click closes the drawer.
 * v2.4.4: visual autocomplete — while typing ≥2 chars that prefix-match an
 * allowlisted code, a mini preview strip (#emote-predict-bar) floats above
 * the composer; clicking a suggestion completes the trailing word. */

const CHAT_EMOTE_DRAWER_ID = "chat-emote-drawer";
const CHAT_PREDICT_MAX = 6; // suggestions shown in the strip

function initChatEmotePicker(doc) {
  const btn = doc.getElementById("chat-emote-btn");
  const drawer = doc.getElementById(CHAT_EMOTE_DRAWER_ID);
  const input = doc.getElementById("chat-input");
  if (!btn || !drawer || !input) return;
  const form = btn.form;
  const predictBar = doc.getElementById("emote-predict-bar");

  const open = () => { btn.setAttribute("aria-expanded", "true"); drawer.hidden = false; };
  const close = () => { btn.setAttribute("aria-expanded", "false"); drawer.hidden = true; };
  const toggle = () => (drawer.hidden ? open() : close());

  /* ------------------------------------------- v2.4.4 predict strip */

  const predictHide = () => {
    if (!predictBar) return;
    predictBar.textContent = ""; // DOM-API clear (no innerHTML sink)
    predictBar.hidden = true;
    predictBar.setAttribute("aria-hidden", "true");
  };

  const predictUpdate = () => {
    if (!predictBar) return;
    const value = String(input.value || "");
    const m = /([A-Za-z0-9]+)$/.exec(value);
    const frag = m && m[1].length >= 2 ? m[1].toLowerCase() : "";
    predictHide();
    if (!frag || typeof EMOTE_CATALOG === "undefined") return;
    const matches = Object.keys(EMOTE_CATALOG)
      .filter((code) => code.toLowerCase().startsWith(frag))
      .slice(0, CHAT_PREDICT_MAX);
    if (!matches.length) return;
    for (const code of matches) {
      const item = doc.createElement("button");
      item.type = "button";
      item.className = "emote-predict-item";
      const img = doc.createElement("img");
      img.src = resolveEmote(code);
      img.alt = "";
      img.loading = "lazy";
      const label = doc.createElement("span");
      label.textContent = code;
      item.appendChild(img);
      item.appendChild(label);
      item.addEventListener("click", () => {
        input.value = value.slice(0, value.length - m[1].length) + code + " ";
        input.focus();
        predictUpdate();
      });
      predictBar.appendChild(item);
    }
    predictBar.hidden = false;
    predictBar.setAttribute("aria-hidden", "false");
  };

  input.addEventListener("input", predictUpdate);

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
  if (form) form.addEventListener("submit", () => { close(); predictHide(); });
  doc.addEventListener("keydown", (e) => { if (e.key === "Escape" && !drawer.hidden) close(); });
  doc.addEventListener("click", (e) => {
    const t = e.target;
    if (!drawer.hidden && t !== btn && !(t && t.parentElement === drawer)) close();
  });
}

if (typeof document !== "undefined") initChatEmotePicker(document);