// ---------------------------------------------------------------------------
// Panel DOM: header section (renderer slices)
// ---------------------------------------------------------------------------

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
  e7.title = "Show or hide helper descriptions";
  e7.append("? Hints");
  e1.appendChild(e7);
  e1.append("\n      ");
  const e8 = document.createElement("button");
  e8.type = "button";
  e8.className = "ss-button ss-small";
  e8.dataset.el = "compactToggle";
  e8.setAttribute("aria-label", "Toggle compact gaming view");
  e8.setAttribute("aria-pressed", "false");
  e8.title = "Compact gaming view — hide extra sections while keeping Now Playing, reactions, queue and suggestions";
  e8.append("▫ Compact");
  e1.appendChild(e8);
  e1.append("\n      ");
  const e9 = document.createElement("button");
  e9.type = "button";
  e9.className = "ss-icon-button";
  e9.dataset.el = "collapse";
  e9.setAttribute("aria-label", "Collapse StreamSync panel");
  e9.title = "Collapse panel";
  e9.append("−");
  e1.appendChild(e9);
  e1.append("\n    ");
  parent.appendChild(e1);
}