import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { generateAppsScriptTypes } from '../../src/modules/generate';

const createdDirs: string[] = [];

const createTempProject = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gasnuki-fs-test-'));
  createdDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('generateAppsScriptTypes (real filesystem)', () => {
  it('srcDir が存在しない場合はエラーをスローし既存の出力ファイルを上書きしないこと', async () => {
    const root = createTempProject();
    const outDir = path.join(root, 'types');
    const outFile = path.join(outDir, 'appsscript.ts');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(outFile, '// existing types\n');

    await expect(
      generateAppsScriptTypes({
        project: root,
        srcDir: 'non-existent-server',
        outDir: 'types',
        outputFile: 'appsscript.ts',
        cache: false,
        quiet: true,
      }),
    ).rejects.toThrow(/does not exist/);

    expect(fs.readFileSync(outFile, 'utf-8')).toBe('// existing types\n');
  });

  it('srcDir に対象の .ts ファイルが 0 件の場合はエラーをスローし既存の出力ファイルを上書きしないこと', async () => {
    const root = createTempProject();
    fs.mkdirSync(path.join(root, 'server'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { target: 'ES2022', strict: true } }),
    );
    const outDir = path.join(root, 'types');
    const outFile = path.join(outDir, 'appsscript.ts');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(outFile, '// keep me\n');

    await expect(
      generateAppsScriptTypes({
        project: root,
        srcDir: 'server',
        outDir: 'types',
        outputFile: 'appsscript.ts',
        cache: false,
        quiet: true,
      }),
    ).rejects.toThrow(/No TypeScript source files/);

    expect(fs.readFileSync(outFile, 'utf-8')).toBe('// keep me\n');
  });

  it('外部共有型ファイルまたは tsconfig.json の変更時に cache: true でも再生成されること', async () => {
    const root = createTempProject();
    fs.mkdirSync(path.join(root, 'server'), { recursive: true });
    fs.mkdirSync(path.join(root, 'shared'), { recursive: true });

    const tsconfigPath = path.join(root, 'tsconfig.json');
    const sharedPath = path.join(root, 'shared', 'dto.ts');
    const serverPath = path.join(root, 'server', 'api.ts');
    const outFile = path.join(root, 'types', 'appsscript.ts');

    fs.writeFileSync(
      tsconfigPath,
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'Bundler',
          strict: true,
        },
      }),
    );
    fs.writeFileSync(sharedPath, 'export type Item = { id: string };\n');
    fs.writeFileSync(
      serverPath,
      `import type { Item } from '../shared/dto';\nexport function getItem(): Pick<Item, 'id'> {\n  return { id: '1' };\n}\n`,
    );

    const resolvedDeps: string[][] = [];
    await generateAppsScriptTypes({
      project: root,
      srcDir: 'server',
      outDir: 'types',
      outputFile: 'appsscript.ts',
      cache: true,
      quiet: true,
      onDependenciesResolved: (deps) => resolvedDeps.push(deps),
    });

    const firstOutput = fs.readFileSync(outFile, 'utf-8');
    expect(firstOutput).toContain('getItem(): { id: string };');
    expect(resolvedDeps[0]).toContain(path.resolve(sharedPath));
    expect(resolvedDeps[0]).toContain(path.resolve(tsconfigPath));

    // Modify external shared type file without touching server/api.ts
    fs.writeFileSync(sharedPath, 'export type Item = { id: number };\n');

    await generateAppsScriptTypes({
      project: root,
      srcDir: 'server',
      outDir: 'types',
      outputFile: 'appsscript.ts',
      cache: true,
      quiet: true,
    });

    const secondOutput = fs.readFileSync(outFile, 'utf-8');
    expect(secondOutput).toContain('getItem(): { id: number };');

    // Modify tsconfig.json without touching server/api.ts or shared/dto.ts
    fs.writeFileSync(outFile, '// marker to detect regeneration\n');
    fs.writeFileSync(
      tsconfigPath,
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'Bundler',
          strict: true,
          noImplicitAny: true,
        },
      }),
    );

    await generateAppsScriptTypes({
      project: root,
      srcDir: 'server',
      outDir: 'types',
      outputFile: 'appsscript.ts',
      cache: true,
      quiet: true,
    });

    const thirdOutput = fs.readFileSync(outFile, 'utf-8');
    expect(thirdOutput).toContain('getItem(): { id: number };');
  });
});
