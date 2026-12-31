import * as fs from 'node:fs';
import * as path from 'node:path';
import { consola } from 'consola';
import { createJiti } from 'jiti';
import type { GenerateOptions } from '..';

/**
 * User-defined configuration for gasnuki.
 * `project`, `watch`, and `check` options are excluded as they are runtime flags.
 *
 * @remarks
 * Starting in `v1.0.0`, `strictRunTypes` defaults to `true`.
 */
export type UserConfig = Partial<
  Omit<
    GenerateOptions,
    'watch' | 'project' | 'check' | 'onWatchCloseError' | 'signal'
  >
>;

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/**
 * A helper function to define the gasnuki configuration with type safety.
 * @param config The configuration object.
 * @returns The configuration object.
 */
export function defineConfig(config: UserConfig): UserConfig {
  return config;
}

export interface LoadConfigOptions {
  /**
   * When true, rethrows errors raised while evaluating an existing config file
   * instead of falling back to `{}`.
   * @default false
   */
  throwOnError?: boolean;
}

/**
 * Loads the gasnuki configuration file from the project root.
 * It looks for `gasnuki.config.[ts|js|mjs|cjs]` files.
 * @param projectRoot The root directory of the project.
 * @param options Optional loading behavior flags.
 * @returns A promise that resolves to the user configuration object.
 */
export async function loadConfig(
  projectRoot: string,
  options?: LoadConfigOptions,
): Promise<UserConfig> {
  const configFileExtensions = ['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs'];

  let foundConfigPath: string | undefined;
  let foundConfigFileName: string | undefined;

  for (const configFileExtension of configFileExtensions) {
    const configFile = `gasnuki.config${configFileExtension}`;
    const fullPath = path.resolve(projectRoot, configFile);
    if (fs.existsSync(fullPath)) {
      foundConfigPath = fullPath;
      foundConfigFileName = configFile;
      break;
    }
  }

  if (!foundConfigPath || !foundConfigFileName) {
    // No config file found, which is fine.
    return {};
  }

  try {
    // Use jiti to load the configuration file
    const jiti = createJiti(projectRoot, {
      fsCache: false,
      moduleCache: false,
      interopDefault: true,
    });
    const configModule: unknown = await jiti.import(foundConfigPath, {
      default: true,
    });
    if (!isPlainObject(configModule)) {
      consola.warn?.(
        `Configuration file ${foundConfigFileName} did not export a plain object. Falling back to default configuration.`,
      );
      return {};
    }
    consola.success(`Loaded configuration from ${foundConfigFileName}`);
    return configModule as UserConfig;
  } catch (error) {
    consola.error(`Error loading ${foundConfigFileName}:`, error);
    if (options?.throwOnError) {
      throw error;
    }
    return {};
  }
}
