/**
 * Minimal stand-in for Pear Desktop's `@/types/plugins` during standalone
 * `tsc --noEmit` checks.
 */

import type {
  BackendContext,
  MenuContext,
  RendererContext,
} from "./contexts";
import type { MusicPlayer } from "./music-player";
import type { MenuItemConstructorOptions } from "./electron";

export interface PluginConfig {
  enabled: boolean;
}

export interface PluginDef<
  BackendProperties,
  PreloadProperties,
  RendererProperties,
  Config extends PluginConfig = PluginConfig,
> {
  name: () => string;
  authors?: string[];
  description?: () => string;
  addedVersion?: string;
  config?: Omit<Config, "enabled"> & { enabled: boolean };
  platform?: number;
  menu?: (
    ctx: MenuContext<Config>,
  ) =>
    | Promise<MenuItemConstructorOptions[]>
    | MenuItemConstructorOptions[];
  stylesheets?: string[];
  restartNeeded?: boolean;
  backend?: {
    [Key in keyof BackendProperties]: BackendProperties[Key];
  } & {
    start?: (ctx: BackendContext<Config>) => void | Promise<void>;
    stop?: (ctx: BackendContext<Config>) => void | Promise<void>;
    onConfigChange?: (newConfig: Config) => void | Promise<void>;
  };
  preload?: {
    [Key in keyof PreloadProperties]: PreloadProperties[Key];
  };
  renderer?: {
    [Key in keyof RendererProperties]: RendererProperties[Key];
  } & {
    start?: (ctx: RendererContext<Config>) => void | Promise<void>;
    stop?: (ctx: RendererContext<Config>) => void | Promise<void>;
    onConfigChange?: (newConfig: Config) => void | Promise<void>;
    onPlayerApiReady?: (
      playerApi: MusicPlayer,
      ctx: RendererContext<Config>,
    ) => void | Promise<void>;
  };
}
