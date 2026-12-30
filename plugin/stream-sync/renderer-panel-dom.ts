// ---------------------------------------------------------------------------
// Panel DOM assembly: full panel tree (renderer slices)
// ---------------------------------------------------------------------------


import { buildHeader } from './renderer-panel-header';
import { buildOnboardOverlay } from './renderer-panel-onboard';
import { buildNowCard } from './renderer-panel-now';
import { buildReactionBar } from './renderer-panel-reactions';
import { buildSuggestionsCard, buildSuggestCard, buildQueueCard, buildHistoryCard, buildModeSection } from './renderer-panel-cards';
import { buildRelaySection } from './renderer-panel-relay';
import { buildSettingsBasics } from './renderer-panel-settings';
import { buildHostOptions } from './renderer-panel-host-options';
import { buildHostOptionsAdvanced } from './renderer-panel-host-advanced';
import { buildListenerOptions, buildVodSection } from './renderer-panel-vod';
import { buildDirectorySection } from './renderer-panel-directory';
import { buildStatusSection, buildFooter } from './renderer-panel-footer';

export function buildPanelDom(root: HTMLElement): void {
  root.append("\n    ");
  buildHeader(root);
  root.append("\n    ");
  buildOnboardOverlay(root);
  root.append("\n    ");
  const body = document.createElement("div");
  body.className = "ss-body";
  body.dataset.el = "body";
  body.append("\n      ");
  buildNowCard(body);
  body.append("\n\n      ");
  buildReactionBar(body);
  body.append("\n\n      ");
  buildSuggestionsCard(body);
  body.append("\n\n      ");
  buildSuggestCard(body);
  body.append("\n\n      ");
  buildQueueCard(body);
  body.append("\n\n      ");
  buildHistoryCard(body);
  body.append("\n\n      ");
  buildModeSection(body);
  body.append("\n\n      ");
  buildRelaySection(body);
  body.append("\n\n      ");
  const settings = buildSettingsBasics(body);
  const hostOptions = buildHostOptions(settings);
  buildHostOptionsAdvanced(settings, hostOptions);
  body.appendChild(settings);
  body.append("\n\n      ");
  buildListenerOptions(body);
  body.append("\n\n      ");
  buildVodSection(body);
  body.append("\n\n      ");
  buildDirectorySection(body);
  body.append("\n\n      ");
  buildStatusSection(body);
  body.append("\n\n      ");
  buildFooter(body);
  body.append("\n    ");
  root.appendChild(body);
  root.append("\n  ");
}