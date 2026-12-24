/**
 * Minimal stand-in for Pear Desktop's `@/types/contexts` during standalone
 * `tsc --noEmit` checks. The real context objects expose the Electron
 * BrowserWindow / ipcMain / ipcRenderer instances; the plugin only relies on
 * the structural members declared here.
 */

import type { PluginConfig } from "./plugins";

export interface WebContentsLike {
  send(channel: string, ...args: unknown[]): void;
}

export interface BrowserWindowLike {
  webContents: WebContentsLike;
  isDestroyed: () => boolean;
  isMinimized: () => boolean;
  restore: () => void;
  show: () => void;
  focus: () => void;
}

export interface BaseContext<Config extends PluginConfig> {
  getConfig: () => Promise<Config> | Config;
  setConfig: (
    config: Partial<Omit<Config, "enabled">>,
  ) => Promise<void> | void;
}

export interface BackendContext<
  Config extends PluginConfig,
> extends BaseContext<Config> {
  ipc: {
    send: (channel: string, ...args: any[]) => void;
    handle: (channel: string, listener: (...args: any[]) => any) => void;
    on: (channel: string, listener: (...args: any[]) => any) => void;
    removeHandler: (channel: string) => void;
  };
  window: BrowserWindowLike;
}

export interface MenuContext<
  Config extends PluginConfig,
> extends BaseContext<Config> {
  window: BrowserWindowLike;
  refresh: () => Promise<void> | void;
}

export interface RendererContext<
  Config extends PluginConfig,
> extends BaseContext<Config> {
  ipc: {
    send: (channel: string, ...args: any[]) => void;
    invoke: <Result = unknown>(
      channel: string,
      ...args: any[]
    ) => Promise<Result>;
    on: (channel: string, listener: (...args: any[]) => any) => void;
    removeAllListeners: (channel: string) => void;
  };
}
