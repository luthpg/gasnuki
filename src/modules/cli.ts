import * as path from 'node:path';
import { Command } from 'commander';
import { consola } from 'consola';
import { version } from '../../package.json';
import { type GenerateOptions, generateTypes } from '../index';
import { loadConfig } from './config';
import { GasnukiValidationError } from './diagnostics';

export const parseArgs = async (command: Command) => {
  const cliOpts = command.opts<GenerateOptions>();

  const requireValidConfig = !cliOpts.watch;
  let fileConfig: Awaited<ReturnType<typeof loadConfig>>;
  try {
    fileConfig = requireValidConfig
      ? await loadConfig(path.resolve(cliOpts.project), { throwOnError: true })
      : await loadConfig(path.resolve(cliOpts.project));
  } catch {
    process.exit(1);
    return;
  }

  const defaultOpts: Partial<GenerateOptions> = {};
  for (const option of command.options) {
    const key = option.attributeName() as keyof GenerateOptions;
    defaultOpts[key] = option.defaultValue;
  }

  const explicitCliOpts: Partial<GenerateOptions> = {};
  for (const option of command.options) {
    const key = option.attributeName() as keyof GenerateOptions;
    if (command.getOptionValueSource(key) === 'cli') {
      // biome-ignore lint: use any for Partial object
      explicitCliOpts[key] = cliOpts[key] as any;
    }
  }

  const finalOptions: GenerateOptions = {
    ...(defaultOpts as GenerateOptions),
    ...fileConfig,
    ...explicitCliOpts,
    project: cliOpts.project,
    watch: cliOpts.watch,
    check: cliOpts.check ?? false,
    ...(cliOpts.watch
      ? {
          onWatchCloseError: () => {
            process.exitCode = 1;
          },
        }
      : {}),
  };

  await generateTypes(finalOptions);
};

export const runCli = async () => {
  const program = new Command();

  program
    .name('gasnuki')
    .description(
      'Generate type definitions and utilities for Google Apps Script client-side API',
    );

  program.version(version, '-v, --version');

  program
    .action(async (_param, command: Command) => await parseArgs(command))
    .option(
      '-p, --project <project>',
      'Project root directory path',
      process.cwd().replace(/\\/g, '/'),
    )
    .option(
      '-s, --srcDir <dir>',
      'Source directory name (relative to project root)',
      'server',
    )
    .option(
      '-o, --outDir <dir>',
      'Output directory name (relative to project root)',
      'types',
    )
    .option('-f, --outputFile <file>', 'Output file name', 'appsscript.ts')
    .option('-w, --watch', 'Watch for changes and re-generate types', false)
    .option('--cache', 'Enable checking generation cache', true)
    .option('--no-cache', 'Disable checking generation cache', true)
    .option(
      '--check',
      'Check if generated types are up-to-date without writing files',
      false,
    )
    .option(
      '--strict',
      'Treat RPC boundary diagnostic warnings as errors',
      false,
    )
    .option(
      '--strict-run-types',
      'Remove legacy index signature from google.script.run for strict method checking',
      true,
    )
    .option(
      '--no-strict-run-types',
      'Include legacy [key: string] index signature on google.script.run for compatibility',
      true,
    )
    .option('--diagnostics', 'Enable static RPC boundary diagnostics', true)
    .option(
      '--no-diagnostics',
      'Disable static RPC boundary diagnostics',
      true,
    );

  try {
    await program.parseAsync(process.argv);
  } catch (error) {
    if (!(error instanceof GasnukiValidationError)) {
      const message = error instanceof Error ? error.message : String(error);
      consola.error(`CLI execution failed: ${message}`, error);
    }
    process.exit(1);
  }
};
