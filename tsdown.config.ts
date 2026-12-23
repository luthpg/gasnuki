import { copyFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: [
    'src/cli.ts',
    'src/index.ts',
    'src/promise.ts',
    'src/vite.ts',
    'src/json.ts',
  ],
  outDir: 'dist',
  format: ['esm', 'cjs'],
  fixedExtension: true,
  dts: true,
  clean: true,
  shims: true,
  publint: true,
  onSuccess() {
    const dmts = resolve('dist', 'index.d.mts');
    const dts = resolve('dist', 'index.d.ts');
    if (existsSync(dmts) && !existsSync(dts)) {
      copyFileSync(dmts, dts);
    }
  },
});
