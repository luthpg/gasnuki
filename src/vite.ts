import * as path from 'node:path';
import { consola } from 'consola';
import type { Plugin, ResolvedConfig, ViteDevServer } from 'vite';
import type { GenerateOptions } from './index';
import { loadConfig, type UserConfig } from './modules/config';
import { generateAppsScriptTypes } from './modules/generate';

export type GasnukiViteBuildMode = boolean | 'generate' | 'check';

export interface GasnukiViteOptions extends UserConfig {
  /**
   * Controls behavior during `vite build`.
   * - `true` / `'generate'` (default): generates types once in `buildStart`.
   * - `'check'`: verifies existing types without writing files and fails the build on drift.
   * - `false`: disables the plugin during `vite build` (`apply: 'serve'`).
   */
  build?: GasnukiViteBuildMode;
}

/**
 * A factory function to create the gasnuki Vite plugin.
 * @param options - The user-defined configuration for gasnuki.
 * @returns The Vite plugin object.
 */
export function gasnuki(options?: GasnukiViteOptions): Plugin {
  const buildMode: GasnukiViteBuildMode = options?.build ?? true;
  let projectRoot: string;
  let isBuildCommand = false;
  let gasnukiOptions: Omit<GenerateOptions, 'watch' | 'project' | 'check'>;

  // Debounce mechanism to prevent rapid-fire regeneration
  let debounceTimer: NodeJS.Timeout | null = null;
  const debounce = (func: () => void, timeout = 300) => {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(func, timeout);
  };

  const runGeneration = (triggeredBy?: string) => {
    debounce(async () => {
      const reason = triggeredBy ? ` (triggered by: ${triggeredBy})` : '';
      console.log('');
      try {
        await generateAppsScriptTypes({
          ...gasnukiOptions,
          project: projectRoot,
          quiet: true,
        });
        consola.success(`[gasnuki] Generated AppsScript types${reason}.`);
      } catch (e) {
        consola.error(
          `[gasnuki] Type generation failed: ${(e as Error).message}`,
        );
      }
    });
  };

  const plugin: Plugin = {
    name: 'vite-plugin-gasnuki',

    async configResolved(config: ResolvedConfig) {
      projectRoot = config.root;
      isBuildCommand = config.command === 'build';
      await reloadOptions();
    },

    async buildStart() {
      if (!isBuildCommand || buildMode === false) {
        return;
      }
      const isCheck = buildMode === 'check';
      try {
        await generateAppsScriptTypes({
          ...gasnukiOptions,
          project: projectRoot,
          check: isCheck,
          quiet: true,
        });
        consola.success(
          isCheck
            ? '[gasnuki] AppsScript types are up to date.'
            : '[gasnuki] Generated AppsScript types (build start).',
        );
      } catch (e) {
        consola.error(
          `[gasnuki] ${isCheck ? 'Type check' : 'Type generation'} failed during build: ${(e as Error).message}`,
        );
        throw e;
      }
    },

    async configureServer(server: ViteDevServer) {
      // Watch for config file changes to reload options
      server.watcher.on('all', async (_event, filePath) => {
        const fileName = path.basename(filePath);
        if (fileName.startsWith('gasnuki.config.')) {
          consola.info('[gasnuki] Config file changed, reloading...');
          const reloaded = await reloadOptions({ preserveOnError: true });
          if (reloaded) {
            runGeneration('config change');
          }
          return;
        }

        const targetDir = path.resolve(projectRoot, gasnukiOptions.srcDir);
        const relativePath = path.relative(targetDir, filePath);

        if (!relativePath.startsWith('..') && relativePath !== '..') {
          runGeneration(path.relative(projectRoot, filePath));
        }
      });

      // Initial generation on server startup
      runGeneration('server startup');
    },
  };

  if (buildMode === false) {
    plugin.apply = 'serve';
  }

  return plugin;

  async function reloadOptions(reloadOpts?: {
    preserveOnError?: boolean;
  }): Promise<boolean> {
    let fileConfig: UserConfig;
    if (isBuildCommand && buildMode !== false) {
      fileConfig = await loadConfig(projectRoot, { throwOnError: true });
    } else if (reloadOpts?.preserveOnError) {
      try {
        fileConfig = await loadConfig(projectRoot, { throwOnError: true });
      } catch {
        consola.error(
          '[gasnuki] Keeping previous configuration until config error is fixed.',
        );
        return false;
      }
    } else {
      fileConfig = await loadConfig(projectRoot);
    }
    const { build: _build, ...pluginOptions } = options ?? {};
    const defaultOptions: Omit<GenerateOptions, 'watch' | 'project' | 'check'> =
      {
        srcDir: 'server',
        outDir: 'types',
        outputFile: 'appsscript.ts',
      };
    gasnukiOptions = {
      ...defaultOptions,
      ...fileConfig,
      ...pluginOptions,
    };
    return true;
  }
}
