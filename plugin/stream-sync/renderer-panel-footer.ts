// ---------------------------------------------------------------------------
// Panel DOM: status section and footer (renderer slices)
// ---------------------------------------------------------------------------

export function buildStatusSection(parent: HTMLElement): void {
  const e251 = document.createElement("div");
  e251.className = "ss-section ss-compact-hide";
  e251.append("\n        ");
  const e252 = document.createElement("div");
  e252.className = "ss-label";
  e252.append("Status");
  e251.appendChild(e252);
  e251.append("\n        ");
  const e253 = document.createElement("div");
  e253.className = "ss-details";
  e253.dataset.el = "statusDetails";
  e251.appendChild(e253);
  e251.append("\n        ");
  const e254 = document.createElement("div");
  e254.className = "ss-error";
  e254.dataset.el = "errorLine";
  e254.setAttribute("style", "display:none");
  e251.appendChild(e254);
  e251.append("\n      ");
  parent.appendChild(e251);
}

export function buildFooter(parent: HTMLElement): void {
  const e255 = document.createElement("div");
  e255.className = "ss-footer ss-compact-hide";
  e255.append("\n        ");
  const e256 = document.createElement("button");
  e256.type = "button";
  e256.className = "ss-button ss-small";
  e256.dataset.el = "copyDebug";
  e256.append("Copy Debug Info");
  e255.appendChild(e256);
  e255.append("\n        ");
  const e257 = document.createElement("span");
  e257.className = "ss-feedback";
  e257.dataset.el = "feedback";
  e255.appendChild(e257);
  e255.append("\n      ");
  parent.appendChild(e255);
}
