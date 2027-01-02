// ---------------------------------------------------------------------------
// Panel DOM: header section (renderer slices)
// ---------------------------------------------------------------------------

import { PLUGIN_LANGS, loadPluginLang, setPluginLang, t } from './i18n';

export function buildHeader(parent: HTMLElement): void {
  const e1 = document.createElement("div");
  e1.className = "ss-header";
  e1.append("\n      ");
  const e2 = document.createElement("div");
  e2.className = "ss-title-wrap";
  e2.append("\n        ");
  const e3 = document.createElement("span");
  e3.className = "ss-dot ss-dot-idle";
  e3.dataset.el = "dot";
  e2.appendChild(e3);
  e2.append("\n        ");
  const e4 = document.createElement("div");
  e4.append("\n          ");
  const e5 = document.createElement("div");
  e5.className = "ss-title";
  e5.append("StreamSync");
  e4.appendChild(e5);
  e4.append("\n          ");
  const e6 = document.createElement("div");
  e6.className = "ss-summary";
  e6.dataset.el = "statusSummary";
  e6.append("Initializing…");
  e4.appendChild(e6);
  e4.append("\n        ");
  e2.appendChild(e4);
  e2.append("\n      ");
  e1.appendChild(e2);
  e1.append("\n      ");
  const e7 = document.createElement("button");
  e7.type = "button";
  e7.className = "ss-button ss-small";
  e7.dataset.el = "hintsToggle";
  e7.setAttribute("aria-label", "Toggle helper descriptions");
  e7.setAttribute("aria-pressed", "true");
  e7.title = t("hintsTitle");
  e7.append("? Hints");
  e1.appendChild(e7);
  e1.append("\n      ");
  const e8 = document.createElement("button");
  e8.type = "button";
  e8.className = "ss-button ss-small";
  e8.dataset.el = "compactToggle";
  e8.setAttribute("aria-label", "Toggle compact gaming view");
  e8.setAttribute("aria-pressed", "false");
  e8.title = t("compactTitle");
  e8.append("▫ Compact");
  e1.appendChild(e8);
  e1.append("\n      ");
  const e9 = document.createElement("button");
  e9.type = "button";
  e9.className = "ss-icon-button";
  e9.dataset.el = "collapse";
  e9.setAttribute("aria-label", "Collapse StreamSync panel");
  e9.title = t("collapseTitle");
  e9.append("−");
  e1.appendChild(e9);
  // v2.4.3: visible language selector (options built from PLUGIN_LANGS).
  const langSel = document.createElement("select");
  langSel.className = "ss-select ss-small";
  langSel.dataset.el = "langSelect";
  langSel.setAttribute("aria-label", t("langAria"));
  for (const [code, name] of PLUGIN_LANGS) {
    const opt = document.createElement("option");
    opt.value = code;
    opt.textContent = name;
    langSel.appendChild(opt);
  }
  loadPluginLang();
  langSel.value = "en";
  try {
    const stored = localStorage.getItem("streamsync-plugin-lang");
    if (stored) langSel.value = stored;
  } catch { /* storage unavailable */ }
  langSel.addEventListener("change", () => {
    setPluginLang(langSel.value);
    e7.title = t("hintsTitle");
    e8.title = t("compactTitle");
    e9.title = t("collapseTitle");
    langSel.setAttribute("aria-label", t("langAria"));
  });
  e1.appendChild(langSel);
  e1.append("\n    ");
  parent.appendChild(e1);
}