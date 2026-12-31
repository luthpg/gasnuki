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
  }, 30_000);

  it('tsconfig.json の extends（絶対パス・パッケージ指定子）が依存ファイルとして追跡されること', async () => {
    const root = createTempProject();
    fs.mkdirSync(path.join(root, 'server'), { recursive: true });
    fs.mkdirSync(path.join(root, 'node_modules', 'fake-tsconfig-pkg'), {
      recursive: true,
    });

    const absBasePath = path.join(root, 'tsconfig.abs-base.json');
    const pkgBasePath = path.join(
      root,
      'node_modules',
      'fake-tsconfig-pkg',
      'tsconfig.json',
    );
    const tsconfigPath = path.join(root, 'tsconfig.json');
    const serverPath = path.join(root, 'server', 'api.ts');

    fs.writeFileSync(
      absBasePath,
      JSON.stringify({ compilerOptions: { target: 'ES2022' } }),
    );
    fs.writeFileSync(
      pkgBasePath,
      JSON.stringify({ compilerOptions: { strict: true } }),
    );
    fs.writeFileSync(
      tsconfigPath,
      JSON.stringify({
        extends: [absBasePath, 'fake-tsconfig-pkg'],
      }),
    );
    fs.writeFileSync(
      serverPath,
      'export function ping(): string { return "ok"; }\n',
    );

    const resolvedDeps: string[][] = [];
    await generateAppsScriptTypes({
      project: root,
      srcDir: 'server',
      outDir: 'types',
      outputFile: 'appsscript.ts',
      cache: false,
      quiet: true,
      onDependenciesResolved: (deps) => resolvedDeps.push(deps),
    });

    expect(resolvedDeps[0]).toContain(path.resolve(tsconfigPath));
    expect(resolvedDeps[0]).toContain(path.resolve(absBasePath));
    expect(resolvedDeps[0]).toContain(path.resolve(pkgBasePath));
  });

  it('tsconfig.app.json が後から追加された場合も cache: true でキャッシュが無効化され再生成されること', async () => {
    const root = createTempProject();
    fs.mkdirSync(path.join(root, 'server'), { recursive: true });

    const tsconfigPath = path.join(root, 'tsconfig.json');
    const tsconfigAppPath = path.join(root, 'tsconfig.app.json');
    const serverPath = path.join(root, 'server', 'api.ts');
    const outFile = path.join(root, 'types', 'appsscript.ts');

    fs.writeFileSync(
      tsconfigPath,
      JSON.stringify({ compilerOptions: { target: 'ES2022', strict: true } }),
    );
    fs.writeFileSync(
      serverPath,
      'export function hello(): string { return "hi"; }\n',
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

    expect(resolvedDeps[0]).toContain(path.resolve(tsconfigPath));

    // Add tsconfig.app.json and write a marker to verify regeneration runs
    fs.writeFileSync(outFile, '// stale marker\n');
    fs.writeFileSync(
      tsconfigAppPath,
      JSON.stringify({
        extends: './tsconfig.json',
        compilerOptions: { strict: true },
      }),
    );

    await generateAppsScriptTypes({
      project: root,
      srcDir: 'server',
      outDir: 'types',
      outputFile: 'appsscript.ts',
      cache: true,
      quiet: true,
      onDependenciesResolved: (deps) => resolvedDeps.push(deps),
    });

    expect(fs.readFileSync(outFile, 'utf-8')).toContain('hello(): string;');
    expect(resolvedDeps[1]).toContain(path.resolve(tsconfigAppPath));
  });

  it('サーバーコードが出力先の appsscript.ts を import type しても dependencyFiles に出力ファイル自身が含まれないこと', async () => {
    const root = createTempProject();
    fs.mkdirSync(path.join(root, 'server'), { recursive: true });
    fs.mkdirSync(path.join(root, 'types'), { recursive: true });

    const tsconfigPath = path.join(root, 'tsconfig.json');
    const outFile = path.join(root, 'types', 'appsscript.ts');
    const serverPath = path.join(root, 'server', 'api.ts');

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
    fs.writeFileSync(outFile, 'export interface ServerScript {}\n');
    fs.writeFileSync(
      serverPath,
      `import type { ServerScript } from '../types/appsscript';\nexport type Ref = ServerScript;\nexport function ping(): string { return 'ok'; }\n`,
    );

    const resolvedDeps: string[][] = [];
    await generateAppsScriptTypes({
      project: root,
      srcDir: 'server',
      outDir: 'types',
      outputFile: 'appsscript.ts',
      cache: false,
      quiet: true,
      onDependenciesResolved: (deps) => resolvedDeps.push(deps),
    });

    expect(resolvedDeps[0]).not.toContain(path.resolve(outFile));
  });

  it('strict: true で GasnukiValidationError が発生した場合でも onDependenciesResolved が外部依存ファイルを通知すること', async () => {
    const root = createTempProject();
    fs.mkdirSync(path.join(root, 'server'), { recursive: true });
    fs.mkdirSync(path.join(root, 'shared'), { recursive: true });

    const tsconfigPath = path.join(root, 'tsconfig.json');
    const sharedPath = path.join(root, 'shared', 'bad.ts');
    const serverPath = path.join(root, 'server', 'api.ts');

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
    fs.writeFileSync(sharedPath, 'export type BadId = bigint;\n');
    fs.writeFileSync(
      serverPath,
      `import type { BadId } from '../shared/bad';\nexport function getBadId(): BadId { return 1n; }\n`,
    );

    const resolvedDeps: string[][] = [];
    await expect(
      generateAppsScriptTypes({
        project: root,
        srcDir: 'server',
        outDir: 'types',
        outputFile: 'appsscript.ts',
        cache: false,
        strict: true,
        quiet: true,
        onDependenciesResolved: (deps) => resolvedDeps.push(deps),
      }),
    ).rejects.toThrow(/RPC boundary diagnostics failed/);

    expect(resolvedDeps).toHaveLength(1);
    expect(resolvedDeps[0]).toContain(path.resolve(sharedPath));
    expect(resolvedDeps[0]).toContain(path.resolve(tsconfigPath));
  });

  it('生成中に外部依存ファイルが更新された場合も古い出力を新しいハッシュでキャッシュしないこと', async () => {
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
    fs.writeFileSync(sharedPath, 'export type Payload = { v: string };\n');
    fs.writeFileSync(
      serverPath,
      `import type { Payload } from '../shared/dto';\nexport function getPayload(): Pick<Payload, 'v'> { return { v: 'a' }; }\n`,
    );

    // Simulate external dependency file being saved on disk mid-generation
    // (after TS program read it, before finalHash is written to cache).
    let mutatedMidRun = false;
    await generateAppsScriptTypes({
      project: root,
      srcDir: 'server',
      outDir: 'types',
      outputFile: 'appsscript.ts',
      cache: true,
      quiet: true,
      onDependenciesResolved: () => {
        if (!mutatedMidRun) {
          mutatedMidRun = true;
          fs.writeFileSync(
            sharedPath,
            'export type Payload = { v: number };\n',
          );
        }
      },
    });

    expect(fs.readFileSync(outFile, 'utf-8')).toContain(
      'getPayload(): { v: string };',
    );

    // Next watch rerun must detect the newer disk content and regenerate
    await generateAppsScriptTypes({
      project: root,
      srcDir: 'server',
      outDir: 'types',
      outputFile: 'appsscript.ts',
      cache: true,
      quiet: true,
    });

    expect(fs.readFileSync(outFile, 'utf-8')).toContain(
      'getPayload(): { v: number };',
    );
  });

  it('外部共有型ファイルを削除して再生成した後、同じパスへ再作成してもキャッシュが誤一致せず再生成されること', async () => {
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
    fs.writeFileSync(sharedPath, 'export type Payload = { v: string };\n');
    fs.writeFileSync(
      serverPath,
      `import type { Payload } from '../shared/dto';\nexport function getPayload(): Pick<Payload, 'v'> { return { v: 'a' }; }\n`,
    );

    const runOpts = {
      project: root,
      srcDir: 'server',
      outDir: 'types',
      outputFile: 'appsscript.ts',
      cache: true,
      quiet: true,
    };

    // 1. Initial generation tracks shared/dto.ts
    await generateAppsScriptTypes(runOpts);
    expect(fs.readFileSync(outFile, 'utf-8')).toContain(
      'getPayload(): { v: string };',
    );

    // 2. Delete shared/dto.ts and regenerate (caches missing-file state)
    fs.unlinkSync(sharedPath);
    let depsWhileMissing: string[] = [];
    await generateAppsScriptTypes({
      ...runOpts,
      onDependenciesResolved: (deps) => {
        depsWhileMissing = deps;
      },
    });
    expect(depsWhileMissing).toContain(path.resolve(sharedPath));

    // 3. Recreate shared/dto.ts with a new type and regenerate
    fs.writeFileSync(sharedPath, 'export type Payload = { v: number };\n');
    await generateAppsScriptTypes(runOpts);
    expect(fs.readFileSync(outFile, 'utf-8')).toContain(
      'getPayload(): { v: number };',
    );
  }, 30_000);
});
