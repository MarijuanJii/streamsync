// ---------------------------------------------------------------------------
// Panel DOM: settings section (basics) (renderer slices)
// ---------------------------------------------------------------------------

export function buildSettingsBasics(parent: HTMLElement): HTMLElement {
  const e125 = document.createElement("div");
  e125.className = "ss-section ss-compact-hide";
  e125.append("\n        ");
  const e126 = document.createElement("label");
  e126.className = "ss-check";
  e126.append("\n          ");
  const e127 = document.createElement("input");
  e127.type = "checkbox";
  e127.dataset.el = "streamMode";
  e126.appendChild(e127);
  e126.append("\n          ");
  const e128 = document.createElement("span");
  const e129 = document.createElement("strong");
  e129.append("Stream Mode");
  e128.appendChild(e129);
  e128.append(" (-2.5s offset)");
  e126.appendChild(e128);
  e126.append("\n        ");
  e125.appendChild(e126);
  e125.append("\n        ");
  const e130 = document.createElement("label");
  e130.className = "ss-check";
  e130.append("\n          ");
  const e131 = document.createElement("input");
  e131.type = "checkbox";
  e131.dataset.el = "openPanelOnStartup";
  e130.appendChild(e131);
  e130.append("\n          ");
  const e132 = document.createElement("span");
  e132.append("Open Panel on Startup");
  e130.appendChild(e132);
  e130.append("\n        ");
  e125.appendChild(e130);
  e125.append("\n        ");
  const e133 = document.createElement("label");
  e133.className = "ss-check";
  e133.append("\n          ");
  const e134 = document.createElement("input");
  e134.type = "checkbox";
  e134.dataset.el = "hideOnboardOverlay";
  e133.appendChild(e134);
  e133.append("\n          ");
  const e135 = document.createElement("span");
  e135.append("Don't show welcome overlay on startup");
  e133.appendChild(e135);
  e133.append("\n        ");
  e125.appendChild(e133);
  return e125;
}