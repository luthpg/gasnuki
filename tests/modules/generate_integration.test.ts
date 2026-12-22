import { Project } from 'ts-morph';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { generateAppsScriptTypes } from '../../src/modules/generate';

// Mock node:fs
vi.mock('node:fs', () => ({
  existsSync: vi.fn(() => true),
  mkdirSync: vi.fn(),
  writeFileSync: vi.fn(),
  readFileSync: vi.fn((path: string) => {
    if (path.endsWith('package.json')) {
      const normalizedPath = path.replace(/\\/g, '/');
      const parts = normalizedPath.split('/');
      const nodeModulesIndex = parts.lastIndexOf('node_modules');
      let name = 'mock-package';
      if (nodeModulesIndex !== -1 && parts.length > nodeModulesIndex + 1) {
        if (parts[nodeModulesIndex + 1].startsWith('@')) {
          name = `${parts[nodeModulesIndex + 1]}/${parts[nodeModulesIndex + 2]}`;
        } else {
          name = parts[nodeModulesIndex + 1];
        }
      }
      return JSON.stringify({ name });
    }
    return '';
  }),
}));

// Mock consola
vi.mock('consola', () => ({ consola: { info: vi.fn(), error: vi.fn() } }));

// Use actual node:path
vi.mock('node:path', () => vi.importActual('node:path'));

// Mock ts-morph Project
const _mockProject = new Project({ useInMemoryFileSystem: true });
vi.mock('ts-morph', async () => {
  const original = await vi.importActual<typeof import('ts-morph')>('ts-morph');
  return {
    ...original,
    Project: vi.fn(),
    RealProject: original.Project,
  };
});

// Mock clientside.json
vi.mock('../../src/modules/clientside.json', () => ({
  text: '// clientside types',
}));

describe('generateAppsScriptTypes Integration', () => {
  const projectPath = process.platform === 'win32' ? 'C:/project' : '/project';
  const opts = {
    project: projectPath,
    srcDir: 'src',
    outDir: 'types',
    outputFile: 'appsscript.ts',
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('Complex scenario: External types, node_modules, and scoped packages', async () => {
    // @ts-expect-error RealProject is exposed by mock
    const RealProject = (await import('ts-morph')).RealProject;
    const project = new RealProject({
      useInMemoryFileSystem: true,
      compilerOptions: { strict: true },
    });

    // ... setup ...

    // 1. Setup External Type Definitions (outside srcDir)
    project.createSourceFile(
      `${projectPath}/external/models.ts`,
      'export interface ExternalModel { id: number; data: string; }',
    );

    // 2. Setup node_modules package (normal)
    project.createSourceFile(
      `${projectPath}/node_modules/my-utils/index.d.ts`,
      'export interface MyUtilType { label: string; }',
    );

    // 3. Setup @types package
    project.createSourceFile(
      `${projectPath}/node_modules/@types/lodash/index.d.ts`,
      'export interface LodashDict<T> { [key: string]: T; }',
    );

    // 4. Setup Scoped package
    project.createSourceFile(
      `${projectPath}/node_modules/@scope/ui/index.d.ts`,
      'export interface UIComponent { render(): void; }',
    );

    // 5. Main Source File using all above
    project.createSourceFile(
      `${projectPath}/src/main.ts`,
      `
      import { ExternalModel } from '../external/models';
      import { MyUtilType } from 'my-utils';
      import { LodashDict } from 'lodash';
      import { UIComponent } from '@scope/ui';

      export function processData(model: ExternalModel, dict: LodashDict<string>, util: MyUtilType): void {
        console.log(util.label);
      }

      export function renderUI(component: UIComponent): void {
        component.render();
      }
      `,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];
    console.log('--- GENERATED CONTENT START ---');
    console.log(writtenContent);
    console.log('--- GENERATED CONTENT END ---');

    // Assertions

    // 1. External Models should be imported via relative path
    expect(writtenContent).toContain(
      "import type { ExternalModel } from '../external/models';",
    );
    expect(writtenContent).not.toContain('export interface ExternalModel'); // Should NOT be inlined

    // 2. Normal package should be imported by package name
    expect(writtenContent).toContain(
      "import type { MyUtilType } from 'my-utils';",
    );

    // 3. @types package should be imported by actual package name (lodash), not @types/lodash
    expect(writtenContent).toContain(
      "import type { LodashDict } from 'lodash';",
    );
    expect(writtenContent).not.toContain('@types/lodash');

    // 4. Scoped package should be imported by scope name
    expect(writtenContent).toContain(
      "import type { UIComponent } from '@scope/ui';",
    );

    // 5. Check generated functions in ServerScripts
    expect(writtenContent).toContain(
      'processData(model: ExternalModel, dict: LodashDict<string>, util: MyUtilType): void;',
    );
    expect(writtenContent).toContain('renderUI(component: UIComponent): void;');
  });

  it('Type aliases across external modules compile cleanly with zero TypeScript diagnostics (TS2552/TS2304/TS2300)', async () => {
    // @ts-expect-error RealProject is exposed by mock
    const RealProject = (await import('ts-morph')).RealProject;
    const project: Project = new RealProject({
      useInMemoryFileSystem: true,
      compilerOptions: { strict: true, types: [] },
    });

    project.createSourceFile(
      `${projectPath}/shared/schema.ts`,
      `export interface AssetRecord {
  id: string;
  name: string;
}
export type AssetViewRecord = AssetRecord;
export type UserId = string;
export type ReadonlyAsset = Readonly<AssetRecord>;
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string };
export const AssetStatus = { ACTIVE: 'active', DELETED: 'deleted' } as const;
export type AssetStatus = (typeof AssetStatus)[keyof typeof AssetStatus];`,
    );

    project.createSourceFile(
      `${projectPath}/shared/barrel.ts`,
      `export type { ApiResult, AssetViewRecord, AssetRecord as RenamedRecord } from './schema';`,
    );

    project.createSourceFile(
      `${projectPath}/shared/default-asset.ts`,
      `import type { AssetRecord } from './schema';
type DefaultAsset = AssetRecord;
export default DefaultAsset;`,
    );

    project.createSourceFile(
      `${projectPath}/node_modules/ext-lib/index.d.ts`,
      `export interface ExtBase { code: number; }
export type ExtAlias = ExtBase;`,
    );

    project.createSourceFile(
      `${projectPath}/server/api/ledger-api.ts`,
      `import type {
  AssetRecord,
  AssetStatus,
  AssetViewRecord as LocalAssetView,
  ReadonlyAsset,
  UserId,
} from '../../shared/schema';
import type * as SchemaNS from '../../shared/schema';
import type { ApiResult, AssetViewRecord, RenamedRecord } from '../../shared/barrel';
import type DefaultAsset from '../../shared/default-asset';
import type { ExtAlias } from 'ext-lib';

export interface LedgerSummary {
  items: AssetViewRecord[];
  ownerId: UserId;
}

export interface ExtendedAssetView extends AssetViewRecord {
  archived: boolean;
}

type InternalView_ = AssetViewRecord;

export function listAssets(includeDeleted: boolean): ApiResult<AssetViewRecord[]> {
  return { ok: true, data: includeDeleted ? [] : [] };
}

export function getAssetDetails(
  id: UserId,
  status: AssetStatus,
  readonlyAsset: ReadonlyAsset,
  localView: LocalAssetView,
  renamed: RenamedRecord,
  def: DefaultAsset,
  nsView: SchemaNS.AssetViewRecord,
  ext: ExtAlias,
): LedgerSummary {
  return { items: [readonlyAsset, localView, renamed, def, nsView], ownerId: id };
}

export function getExtendedView(): ExtendedAssetView {
  return { id: '1', name: 'x', archived: false };
}

export function getInternalView(): InternalView_ {
  return { id: '1', name: 'x' };
}

export function getRawAsset(): AssetRecord {
  return { id: '1', name: 'raw' };
}`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({
      project: projectPath,
      srcDir: 'server',
      outDir: 'types/appsscript',
      outputFile: 'client.ts',
      projectInstance: project,
      cache: false,
      quiet: true,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1] as string;

    expect(writtenContent).toContain(
      "import type { ExtAlias } from 'ext-lib';",
    );
    expect(writtenContent).toContain(
      "import type { RenamedRecord } from '../../shared/barrel';",
    );
    expect(writtenContent).toContain(
      "import type { default as DefaultAsset } from '../../shared/default-asset';",
    );
    expect(writtenContent).toContain(
      "import type * as SchemaNS from '../../shared/schema';",
    );
    expect(writtenContent).toContain('AssetViewRecord');
    expect(writtenContent).toContain(
      'listAssets(includeDeleted: boolean): ApiResult<AssetViewRecord[]>;',
    );

    // Feed generated client.ts back into the same TypeScript project and verify zero diagnostics
    const generatedFile = project.createSourceFile(
      `${projectPath}/types/appsscript/client.ts`,
      writtenContent,
      { overwrite: true },
    );
    const diagnostics = generatedFile
      .getPreEmitDiagnostics()
      .map((d) => `TS${d.getCode()}: ${d.getMessageText()}`);

    expect(diagnostics).toEqual([]);
  });

  it('Computed properties, canonical-symbol alias deduplication, shadowed type params, and external typeof compile cleanly under strict + noUnusedLocals + verbatimModuleSyntax', async () => {
    // @ts-expect-error RealProject is exposed by mock
    const RealProject = (await import('ts-morph')).RealProject;
    const project: Project = new RealProject({
      useInMemoryFileSystem: true,
      compilerOptions: {
        strict: true,
        noUnusedLocals: true,
        verbatimModuleSyntax: true,
        types: [],
      },
    });

    project.createSourceFile(
      `${projectPath}/shared/brand.ts`,
      `export declare const brand: unique symbol;`,
    );
    project.createSourceFile(
      `${projectPath}/shared/model.ts`,
      `export interface Model { id: string; }`,
    );
    project.createSourceFile(
      `${projectPath}/shared/barrelA.ts`,
      `export type { Model } from './model';`,
    );
    project.createSourceFile(
      `${projectPath}/shared/barrelB.ts`,
      `export type { Model } from './model';`,
    );
    project.createSourceFile(
      `${projectPath}/shared/config.ts`,
      `export const extConfig = { mode: 'prod', nested: { retries: 3 } } as const;
export function extHelper(v: string): number { return v.length; }
const defaultConfig = { debug: false } as const;
export default defaultConfig;`,
    );

    project.createSourceFile(
      `${projectPath}/server/a.ts`,
      `import { brand as Brand } from '../shared/brand';
import type { Model as LocalModel } from '../shared/barrelA';
import type { Model as T } from '../shared/model';
import defaultConfig, { extConfig, extHelper } from '../shared/config';
import * as ConfigNS from '../shared/config';

declare const raw: unknown;

export function getToken() {
  return { [Brand]: true as const };
}

export function useModelA(m: LocalModel): LocalModel {
  return m;
}

export function identity<T>(x = raw as T) {
  return x;
}

export function useConfig(
  a: typeof extConfig,
  b: typeof extConfig.nested,
  c: typeof defaultConfig,
  d: typeof ConfigNS.extConfig,
): typeof extHelper {
  return extHelper;
}`,
    );

    project.createSourceFile(
      `${projectPath}/server/b.ts`,
      `import type { Model as LocalModel } from '../shared/barrelB';

export function useModelB(m: LocalModel): LocalModel {
  return m;
}`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({
      project: projectPath,
      srcDir: 'server',
      outDir: 'types/appsscript',
      outputFile: 'client.ts',
      projectInstance: project,
      cache: false,
      quiet: true,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1] as string;

    const generatedFile = project.createSourceFile(
      `${projectPath}/types/appsscript/client.ts`,
      writtenContent,
      { overwrite: true },
    );
    const diagnostics = generatedFile
      .getPreEmitDiagnostics()
      .map((d) => `TS${d.getCode()}: ${d.getMessageText()}`);

    expect(diagnostics).toEqual([]);
  });
});
