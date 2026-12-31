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
  type ValidationErrorKind,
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
   * When `true` (default in `v1.0.0`), omits the legacy `[key: string]` index signature
   * from `_AppsScriptRun` so calling undefined server functions is caught at compile time.
   * Set to `false` only if you need the legacy index signature for compatibility.
   * @default true
   */
  strictRunTypes?: boolean;
  check?: boolean;
  /**
   * Optional callback invoked if closing the file watcher fails during `watch: true` shutdown.
   * Used by the CLI layer to set a non-zero exit code without calling `process.exit()` in the library.
   */
  onWatchCloseError?: (error: unknown) => void | Promise<void>;
  /**
   * Optional `AbortSignal` to programmatically stop `watch: true` mode and close the file watcher.
   */
  signal?: AbortSignal;
}

/**
 * Generates or validates Google Apps Script client-side type definitions.
 *
 * - Non-watch mode (`watch: false`): resolves as `Promise<void>` on success and rejects on generation/validation failure.
 * - Watch mode (`watch: true`): rejects on invalid options (e.g. `watch` + `check`) or synchronous watcher startup errors; initial/subsequent generation errors and asynchronous watcher `error` events are logged while watching continues, resolving once watchers and signal listeners are registered.
 * - Never calls `process.exit()`; exit code handling is left to the caller (or the CLI layer, including via `onWatchCloseError`).
 */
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
  onWatchCloseError,
  signal,
}: GenerateOptions): Promise<void> => {
  if (watch && check) {
    const message = "Options '--watch' and '--check' cannot be used together.";
    consola.error(message);
    throw new Error(message);
  }

  if (cache === false) {
    consola.info('Generation cache is disabled');
  }

  let watcher: ReturnType<typeof chokidar.watch> | null = null;
  const watchedDependencyFiles = new Set<string>();
  let latestDependencyFiles: string[] = [];

  const syncWatchedDependencies = (dependencyFiles?: readonly string[]) => {
    if (dependencyFiles) {
      latestDependencyFiles = [...dependencyFiles];
    }
    if (!watcher || latestDependencyFiles.length === 0) {
      return;
    }
    const newFiles: string[] = [];
    for (const depFile of latestDependencyFiles) {
      const normalized = depFile.replace(/\\/g, '/');
      if (!watchedDependencyFiles.has(normalized)) {
        watchedDependencyFiles.add(normalized);
        newFiles.push(normalized);
      }
    }
    if (newFiles.length > 0 && typeof watcher.add === 'function') {
      watcher.add(newFiles);
    }
  };

  let isRunning = false;
  let pendingTrigger: { triggeredBy?: string } | null = null;

  const executeGeneration = async (triggeredBy?: string) => {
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
        ...(watch ? { onDependenciesResolved: syncWatchedDependencies } : {}),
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
        if (!watch) {
          throw e;
        }
        return;
      }
      const message = e instanceof Error ? e.message : String(e);
      consola.error(`Type generation failed: ${message}`, e);
      if (!watch) {
        throw e;
      }
    }
  };

  const runGeneration = async (triggeredBy?: string) => {
    if (isRunning) {
      pendingTrigger = { triggeredBy };
      return;
    }
    isRunning = true;
    try {
      await executeGeneration(triggeredBy);
      while (pendingTrigger) {
        const next = pendingTrigger;
        pendingTrigger = null;
        await executeGeneration(next.triggeredBy);
      }
    } finally {
      isRunning = false;
    }
  };

  await runGeneration();

  if (watch) {
    if (signal?.aborted) {
      return;
    }

    const sourcePathToWatch = path.resolve(project, srcDir).replace(/\\/g, '/');
    consola.info(
      `Watching for changes in ${sourcePathToWatch}... (Press Ctrl+C to stop)`,
    );

    const activeWatcher = chokidar.watch(sourcePathToWatch, {
      ignored: ['node_modules', 'dist'],
      persistent: true,
      ignoreInitial: true,
    });
    watcher = activeWatcher;
    syncWatchedDependencies();

    activeWatcher.on('error', (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      consola.error(`Watcher error: ${message}`, error);
    });

    const eventHandler = async (filePath: string, eventName: string) => {
      consola.info(`Watcher is called triggered on ${eventName}`);
      const relativePath = path.relative(project, filePath);
      await runGeneration(relativePath);
    };

    activeWatcher.on('ready', async () => {
      console.log('...waiting...');
      activeWatcher.on('all', async (event, filePath) => {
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
      signal?.removeEventListener('abort', handleSignal);
      for (const s of signals) {
        process.off(s, handleSignal);
        process.on(s, ignoreSignal);
      }
      let hasCloseError = false;
      let closeError: unknown;
      try {
        await activeWatcher.close();
        consola.info('Watcher is closed.');
      } catch (error) {
        hasCloseError = true;
        closeError = error;
        const message = error instanceof Error ? error.message : String(error);
        consola.error(`Failed to close watcher: ${message}`, error);
      } finally {
        for (const s of signals) {
          process.off(s, ignoreSignal);
        }
      }
      if (hasCloseError) {
        try {
          await onWatchCloseError?.(closeError);
        } catch (callbackError) {
          const callbackMessage =
            callbackError instanceof Error
              ? callbackError.message
              : String(callbackError);
          consola.error(
            `onWatchCloseError callback failed: ${callbackMessage}`,
            callbackError,
          );
        }
      }
    };

    for (const sig of signals) {
      process.once(sig, handleSignal);
    }
    signal?.addEventListener('abort', handleSignal, { once: true });
  }
};
