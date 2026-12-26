import * as path from 'node:path';
import * as chokidar from 'chokidar';
import { consola } from 'consola';
import {
  type DiagnosticsOption,
  GasnukiValidationError,
} from './modules/diagnostics';
import { generateAppsScriptTypes } from './modules/generate';

export { defineConfig, type UserConfig } from './modules/config';
export {
  type DiagnosticRuleId,
  type DiagnosticSerializerKind,
  type DiagnosticSeverity,
  type DiagnosticsConfig,
  type DiagnosticsOption,
  GasnukiValidationError,
  type RpcDiagnostic,
} from './modules/diagnostics';

export interface GenerateOptions {
  project: string;
  srcDir: string;
  outDir: string;
  outputFile: string;
  watch: boolean;
  cache?: boolean;
  diagnostics?: DiagnosticsOption;
  strict?: boolean;
  /**
   * When `true`, omits the legacy `[key: string]` index signature from `_AppsScriptRun`
   * so calling undefined server functions is caught at compile time.
   * Defaults to `false` in `v0.x` (deprecated) and will become the default in `v1.0.0`.
   * @default false
   */
  strictRunTypes?: boolean;
  check?: boolean;
}

export const generateTypes = async ({
  project,
  srcDir,
  outDir,
  outputFile,
  watch,
  cache,
  diagnostics,
  strict,
  strictRunTypes,
  check,
}: GenerateOptions) => {
  if (watch && check) {
    consola.error("Options '--watch' and '--check' cannot be used together.");
    process.exit(1);
    return;
  }

  if (cache === false) {
    consola.info('Generation cache is disabled');
  }

  let hasValidationError = false;

  const runGeneration = async (triggeredBy?: string) => {
    const reason = triggeredBy ? ` (${triggeredBy})` : '';
    if (!watch) {
      consola.info(
        check
          ? `Checking AppsScript types${reason}...`
          : `Generating AppsScript types${reason}...`,
      );
    }
    try {
      await generateAppsScriptTypes({
        project,
        srcDir,
        outDir,
        outputFile,
        cache,
        diagnostics,
        strict,
        strictRunTypes,
        check,
        quiet: watch,
      });
      if (watch) {
        consola.success(`Generated AppsScript types${reason}.`);
      } else {
        consola.info(
          check ? 'Type check complete.' : 'Type generation complete.',
        );
      }
    } catch (e) {
      if (e instanceof GasnukiValidationError) {
        hasValidationError = true;
        return;
      }
      consola.error(`Type generation failed: ${(e as Error).message}`, e);
      if (check) {
        hasValidationError = true;
      }
    }
  };

  await runGeneration();

  if (watch) {
    const sourcePathToWatch = path.resolve(project, srcDir).replace(/\\/g, '/');
    consola.info(
      `Watching for changes in ${sourcePathToWatch}... (Press Ctrl+C to stop)`,
    );

    const watcher = chokidar.watch(sourcePathToWatch, {
      ignored: ['node_modules', 'dist'],
      persistent: true,
      ignoreInitial: true,
    });

    const eventHandler = async (filePath: string, eventName: string) => {
      consola.info(`Watcher is called triggered on ${eventName}`);
      const relativePath = path.relative(project, filePath);
      await runGeneration(relativePath);
    };

    watcher.on('ready', async () => {
      console.log('...waiting...');
      watcher.on('all', async (event, path) => {
        consola.info(`Watcher is called triggered on ${event}: ${path}`);
        await eventHandler(path, event);
      });
    });

    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.on(signal, async () => {
        await watcher.close();
        consola.info('Watcher is closed.');
        process.exit(0);
      });
    }
  } else {
    process.exit(hasValidationError ? 1 : 0);
  }
};
