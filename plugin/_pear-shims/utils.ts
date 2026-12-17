/**
 * Minimal stand-in for Pear Desktop's `@/utils` during standalone
 * `tsc --noEmit` checks. The real helpers are identity wrappers too; they
 * only add generic typing for the plugin definition object.
 */

import type { BackendContext, RendererContext } from "./contexts";
import type { PluginConfig, PluginDef } from "./plugins";
import type { MusicPlayer } from "./music-player";

export function createPlugin<
  BackendProperties,
  PreloadProperties,
  RendererProperties,
  Config extends PluginConfig = PluginConfig,
>(
  definition: PluginDef<
    BackendProperties,
    PreloadProperties,
    RendererProperties,
    Config
  > & {
    config?: Omit<Config, "enabled"> & { enabled: boolean };
  },
): typeof definition {
  return definition;
}

export function createBackend<
  BackendProperties,
  Config extends PluginConfig = PluginConfig,
>(
  definition: {
    [Key in keyof BackendProperties]: BackendProperties[Key];
  } & {
    start?: (ctx: BackendContext<Config>) => void | Promise<void>;
    stop?: (ctx: BackendContext<Config>) => void | Promise<void>;
    onConfigChange?: (newConfig: Config) => void | Promise<void>;
  },
): typeof definition {
  return definition;
}

export function createRenderer<
  RendererProperties,
  Config extends PluginConfig = PluginConfig,
>(
  definition: {
    [Key in keyof RendererProperties]: RendererProperties[Key];
  } & {
    start?: (ctx: RendererContext<Config>) => void | Promise<void>;
    stop?: (ctx: RendererContext<Config>) => void | Promise<void>;
    onConfigChange?: (newConfig: Config) => void | Promise<void>;
    onPlayerApiReady?: (
      playerApi: MusicPlayer,
      ctx: RendererContext<Config>,
    ) => void | Promise<void>;
  },
): typeof definition {
  return definition;
}
