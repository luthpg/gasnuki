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
   *
   * Deprecation notice (`v1.0.0`): Leaving `strictRunTypes` as `false` (the `v0.x` default)
   * is deprecated and will change to `true` by default in `v1.0.0`.
   * @default false
   */
  strictRunTypes?: boolean;
  check?: boolean;
}

const executeGenerateTypes = async ({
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
}: GenerateOptions): Promise<0 | 1 | null> => {
  if (watch && check) {
    consola.error("Options '--watch' and '--check' cannot be used together.");
    return 1;
  }

  if (cache === false) {
    consola.info('Generation cache is disabled');
  }

  let hasError = false;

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
        hasError = true;
        return;
      }
      const message = e instanceof Error ? e.message : String(e);
      consola.error(`Type generation failed: ${message}`, e);
      if (!watch) {
        hasError = true;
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
      watcher.on('all', async (event, filePath) => {
        consola.info(`Watcher is called triggered on ${event}: ${filePath}`);
        await eventHandler(filePath, event);
      });
    });

    const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM'];
    let isClosing = false;
    const ignoreSignal = () => {};
    const handleSignal = async () => {
      if (isClosing) {
        return;
      }
      isClosing = true;
      for (const s of signals) {
        process.off(s, handleSignal);
        process.on(s, ignoreSignal);
      }
      try {
        await watcher.close();
        consola.info('Watcher is closed.');
        for (const s of signals) {
          process.off(s, ignoreSignal);
        }
        process.exit(0);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        consola.error(`Failed to close watcher: ${message}`, error);
        for (const s of signals) {
          process.off(s, ignoreSignal);
        }
        process.exit(1);
      }
    };

    for (const signal of signals) {
      process.once(signal, handleSignal);
    }

    return null;
  }

  return hasError ? 1 : 0;
};

/**
 * Generates or validates Google Apps Script client-side type definitions.
 *
 * @remarks
 * Deprecation notice (`v1.0.0`): Implicit `process.exit()` calls inside `generateTypes()`
 * are deprecated in `v0.x` and will be removed in `v1.0.0`, where this function will
 * resolve cleanly as `Promise<void>` on success and reject on failure (leaving exit code
 * handling exclusively to the CLI layer).
 */
export const generateTypes = async (options: GenerateOptions) => {
  const exitCode = await executeGenerateTypes(options);
  if (exitCode !== null) {
    process.exit(exitCode);
  }
};
