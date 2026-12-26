import * as fs from 'node:fs/promises';

const LOOSE_RUN_BLOCK_RE =
  /\/\* __GASNUKI_LOOSE_RUN_START__ \*\/[\s\S]*?\/\* __GASNUKI_LOOSE_RUN_END__ \*\//;

(async () => {
  const raw = await fs.readFile('./.bin/typedef/clientside.d.ts', 'utf-8');
  if (!LOOSE_RUN_BLOCK_RE.test(raw)) {
    throw new Error(
      'Missing __GASNUKI_LOOSE_RUN_START__ / __GASNUKI_LOOSE_RUN_END__ markers in .bin/typedef/clientside.d.ts',
    );
  }
  const text = raw
    .replace(/\/\* __GASNUKI_LOOSE_RUN_START__ \*\/\r?\n/, '')
    .replace(/\r?\n\/\* __GASNUKI_LOOSE_RUN_END__ \*\//, '');
  const strictText = raw.replace(
    LOOSE_RUN_BLOCK_RE,
    'type _AppsScriptRun = _AppsScriptRunMethods;',
  );
  await fs.writeFile(
    './src/modules/clientside.json',
    JSON.stringify({
      text,
      strictText,
    }),
  );
})();
