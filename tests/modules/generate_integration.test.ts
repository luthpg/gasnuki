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
  strictText: '// clientside strict types',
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

  it('Shadowed type-param value/namespace refs, unrenamed inferred external typeof, and ambient/declare-global declarations compile cleanly with zero diagnostics', async () => {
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
      `${projectPath}/ambient/globals.d.ts`,
      `declare const APP_REV: number;
declare const GLOBAL_BRAND: unique symbol;
interface GlobalConfig { env: string; }`,
    );
    project.createSourceFile(
      `${projectPath}/ambient/augment.d.ts`,
      `export {};
declare global {
  const AUG_REV: number;
  interface AugConfig { enabled: boolean; }
  namespace AugNS {
    const VERSION: string;
    interface Info { name: string; }
  }
}`,
    );
    project.createSourceFile(
      `${projectPath}/shared/values.ts`,
      `export function value(n: number): string { return String(n); }
export default function defaultValue(n: number): string { return String(n); }`,
    );
    project.createSourceFile(
      `${projectPath}/shared/ns.ts`,
      `export interface Item { id: string; }`,
    );
    project.createSourceFile(
      `${projectPath}/shared/brand.ts`,
      `export declare const brand: unique symbol;`,
    );
    project.createSourceFile(
      `${projectPath}/shared/ext.ts`,
      `export function extFn(x: string): number { return x.length; }
export function viaBarrelFn(x: string): number { return x.length; }
export function S(x: string): number { return x.length; }`,
    );
    project.createSourceFile(
      `${projectPath}/shared/mixed.ts`,
      `export interface ExportedCfg { ok: boolean; }
export function exportedFn(): number { return 1; }
declare global {
  const MIXED_GLOBAL: number;
}`,
    );
    project.createSourceFile(
      `${projectPath}/node_modules/ext-fn-pkg/index.d.ts`,
      `export declare function pkgFn(v: string): number;`,
    );
    project.createSourceFile(
      `${projectPath}/server/reexport.ts`,
      `export { viaBarrelFn } from '../shared/ext';`,
    );
    project.createSourceFile(
      `${projectPath}/server/shadowed-unrenamed.ts`,
      `import { S } from '../shared/ext';

export function shadowedUnrenamed<S>(x: S) {
  return { x, fn: S };
}`,
    );
    project.createSourceFile(
      `${projectPath}/server/api.ts`,
      `import { value as T } from '../shared/values';
import U from '../shared/values';
import * as V from '../shared/values';
import type * as N from '../shared/ns';
import { brand as B } from '../shared/brand';
import { extFn, S as AliasedExtFn } from '../shared/ext';
import { viaBarrelFn } from './reexport';
import { exportedFn, type ExportedCfg } from '../shared/mixed';
import { pkgFn } from 'ext-fn-pkg';

export function shadowedAliased<T>(x: T, cb = T) {
  return { x, cb };
}

export function shadowedDefault<U>(x: U) {
  return { x, fn: U };
}

export function shadowedNamespace<V>(x: V) {
  return { x, ns: V };
}

export function shadowedComputed<B>(x: B) {
  return { [B]: x };
}

export function shadowedQualified<N>(x: N) {
  const item: N.Item = { id: '1' };
  return { x, item };
}

export function inferredUnrenamed(cb = extFn) {
  void cb;
  return extFn;
}

export function inferredInternalBarrel() {
  return viaBarrelFn;
}

export function inferredNodeModuleFn() {
  return pkgFn;
}

export function inferredAliasedValue() {
  return AliasedExtFn;
}

export function useAmbientAndMixed(
  cfg: GlobalConfig,
  aug: AugConfig,
  info: AugNS.Info,
  exp: ExportedCfg,
): {
  rev: typeof APP_REV;
  augRev: typeof AUG_REV;
  nsVer: typeof AugNS.VERSION;
  brand: { [GLOBAL_BRAND]: true };
  mixedRev: typeof MIXED_GLOBAL;
  fn: typeof exportedFn;
} {
  void cfg;
  void aug;
  void info;
  void exp;
  return {
    rev: APP_REV,
    augRev: AUG_REV,
    nsVer: AugNS.VERSION,
    brand: { [GLOBAL_BRAND]: true },
    mixedRev: MIXED_GLOBAL,
    fn: exportedFn,
  };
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

  it('Internal barrel renamed/default exports and lexically bound inner type parameters compile cleanly under strict + noUnusedLocals + verbatimModuleSyntax', async () => {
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
      `${projectPath}/shared/ext.ts`,
      `interface Priv { id: string; }
function privFn(s: string): number { return s.length; }
function defFn(n: number): string { return String(n); }
export type { Priv as Pub };
export { privFn as pubFn };
export default defFn;
export interface Item { id: string; }
export interface ConstraintItem { tag: string; }
export interface U { name: string; }
export interface V { count: number; }
export function extHelper(s: string): number { return s.length; }`,
    );
    project.createSourceFile(
      `${projectPath}/server/barrel.ts`,
      `export type { Pub } from '../shared/ext';
export { pubFn, default as myDef } from '../shared/ext';`,
    );
    project.createSourceFile(
      `${projectPath}/server/api.ts`,
      `import type { Pub, Pub as L } from './barrel';
import { myDef, pubFn } from './barrel';
import {
  extHelper as ShadowedFn,
  type ConstraintItem,
  type Item,
  type U,
  type V,
} from '../shared/ext';

export function useAnnotatedAlias(x: L): L {
  return x;
}

export function useAnnotatedPub(x: Pub): Pub {
  return x;
}

export function useInferredAlias() {
  const x: L = { id: '1' };
  return x;
}

export function useInferredBarrelValues() {
  return { pubFn, myDef };
}

export function useInnerGenericShadow() {
  const sample: Item = { id: 'x' };
  void sample;
  return <Item>(x: Item) => x;
}

export function useInnerGenericConstraint() {
  return <T extends ConstraintItem>(x: T) => x;
}

export function useInnerGenericTypeof() {
  return <ShadowedFn>(x: ShadowedFn) => ({ x, fn: ShadowedFn });
}

export function useInnerConditionalInfer() {
  const sample: U = { name: 'a' };
  void sample;
  return {} as <T>(v: T) => T extends Array<infer U> ? U : never;
}

export function useInnerConditionalOuterFalse() {
  return {} as <T>(v: T) => T extends Array<infer V> ? V : V;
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

  it('Internal barrel default re-exports and quoted non-identifier export names compile cleanly under strict + noUnusedLocals + verbatimModuleSyntax', async () => {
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
      `${projectPath}/shared/default-class.ts`,
      `export default class DefaultRecord {
  id = '1';
}`,
    );
    project.createSourceFile(
      `${projectPath}/shared/default-fn.ts`,
      `export default function defaultHelper(s: string): number {
  return s.length;
}`,
    );
    project.createSourceFile(
      `${projectPath}/shared/with-ident.ts`,
      `export type { Model as "foo-bar" };
export interface Model { id: string; }`,
    );
    project.createSourceFile(
      `${projectPath}/shared/str-only.ts`,
      `interface Priv { code: number; }
export type { Priv as "baz-qux" };`,
    );
    project.createSourceFile(
      `${projectPath}/shared/direct-str.ts`,
      `interface DirectPriv { ok: boolean; }
export type { DirectPriv as "a as \\"b\\"" };`,
    );
    project.createSourceFile(
      `${projectPath}/server/barrel.ts`,
      `export type { Model as PublicModel } from '../shared/with-ident';
export type { "baz-qux" as PublicStrOnly } from '../shared/str-only';`,
    );
    project.createSourceFile(
      `${projectPath}/server/barrel-default-type.ts`,
      `export { default } from '../shared/default-class';`,
    );
    project.createSourceFile(
      `${projectPath}/server/barrel-default-fn.ts`,
      `export { default } from '../shared/default-fn';`,
    );
    project.createSourceFile(
      `${projectPath}/server/api.ts`,
      `import DefaultX from './barrel-default-type';
import defaultFnAlias from './barrel-default-fn';
import type { PublicModel as LocalModel, PublicStrOnly as LocalStrOnly } from './barrel';
import type { "a as \\"b\\"" as LocalDirect } from '../shared/direct-str';

export function useDefaultAnnotated(x: DefaultX): DefaultX {
  return x;
}

export function useDefaultInferred() {
  const value: DefaultX = { id: '1' };
  return value;
}

export function useDefaultFnInferred() {
  return defaultFnAlias;
}

export function usePreferIdent(x: LocalModel): LocalModel {
  return x;
}

export function useStrOnly(x: LocalStrOnly): LocalStrOnly {
  return x;
}

export function useDirectStrInferred() {
  const value: LocalDirect = { ok: true };
  return value;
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

  it('Default-only and renamed-only external/node_modules exports matching local declaration names compile cleanly under strict + noUnusedLocals + verbatimModuleSyntax', async () => {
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
      `${projectPath}/shared/default-only.ts`,
      `export default class Foo {
  id = '1';
}`,
    );
    project.createSourceFile(
      `${projectPath}/shared/default-type-only.ts`,
      `type FooType = { id: string };
export default FooType;`,
    );
    project.createSourceFile(
      `${projectPath}/shared/renamed-only.ts`,
      `interface Bar { id: string; }
export type { Bar as Pub };`,
    );
    project.createSourceFile(
      `${projectPath}/node_modules/def-pkg/index.d.ts`,
      `declare class PkgFoo { id: string; }
export default PkgFoo;`,
    );
    project.createSourceFile(
      `${projectPath}/node_modules/ren-pkg/index.d.ts`,
      `interface InternalBar { id: string; }
export type { InternalBar as PublicBar };`,
    );
    project.createSourceFile(
      `${projectPath}/server/api.ts`,
      `import Foo from '../shared/default-only';
import type FooType from '../shared/default-type-only';
import type { Pub as Bar } from '../shared/renamed-only';
import PkgFoo from 'def-pkg';
import type { PublicBar as InternalBar } from 'ren-pkg';

export function useAll(
  a: Foo,
  b: FooType,
  c: Bar,
  d: PkgFoo,
  e: InternalBar,
): [Foo, FooType, Bar, PkgFoo, InternalBar] {
  return [a, b, c, d, e];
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

  it('node_modules package entry re-exports (default->named, named->default, default-only entry) compile cleanly under strict + noUnusedLocals + verbatimModuleSyntax', async () => {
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
      `${projectPath}/node_modules/reexport-named-pkg/impl.d.ts`,
      `declare class NamedFoo { id: string; }\nexport default NamedFoo;`,
    );
    project.createSourceFile(
      `${projectPath}/node_modules/reexport-named-pkg/index.d.ts`,
      `export { default as NamedFoo } from './impl';`,
    );
    project.createSourceFile(
      `${projectPath}/node_modules/reexport-default-pkg/impl.d.ts`,
      `export interface AsDefaultFoo { id: string; }`,
    );
    project.createSourceFile(
      `${projectPath}/node_modules/reexport-default-pkg/index.d.ts`,
      `export { AsDefaultFoo as default } from './impl';`,
    );
    project.createSourceFile(
      `${projectPath}/node_modules/entry-default-pkg/index.d.ts`,
      `declare class EntryDefaultFoo { id: string; }\nexport default EntryDefaultFoo;`,
    );
    project.createSourceFile(
      `${projectPath}/server/api.ts`,
      `import type { NamedFoo } from 'reexport-named-pkg';
import type AsDefaultFoo from 'reexport-default-pkg';
import EntryDefaultFoo from 'entry-default-pkg';

export function useEntries(
  a: NamedFoo,
  b: AsDefaultFoo,
  c: EntryDefaultFoo,
): [NamedFoo, AsDefaultFoo, EntryDefaultFoo] {
  return [a, b, c];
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

  it('node_modules packages shipping both JS and .d.ts/.d.mts declarations prefer declaration files under allowJs + strict + noUnusedLocals + verbatimModuleSyntax', async () => {
    // @ts-expect-error RealProject is exposed by mock
    const RealProject = (await import('ts-morph')).RealProject;
    const { ModuleKind, ModuleResolutionKind } = await import('ts-morph');
    const project: Project = new RealProject({
      useInMemoryFileSystem: true,
      compilerOptions: {
        module: ModuleKind.Node16,
        moduleResolution: ModuleResolutionKind.Node16,
        strict: true,
        noUnusedLocals: true,
        verbatimModuleSyntax: true,
        allowJs: true,
        noEmit: true,
        types: [],
      },
    });

    const { readFileSync, existsSync } = await import('node:fs');
    const pkgContents = new Map<string, string>([
      [
        `${projectPath}/node_modules/dual-js-pkg/package.json`,
        JSON.stringify({
          name: 'dual-js-pkg',
          type: 'module',
          exports: { '.': './index.js' },
        }),
      ],
      [
        `${projectPath}/node_modules/dual-mjs-pkg/package.json`,
        JSON.stringify({
          name: 'dual-mjs-pkg',
          exports: { '.': './index.mjs' },
        }),
      ],
      [
        `${projectPath}/node_modules/js-only-pkg/package.json`,
        JSON.stringify({
          name: 'js-only-pkg',
          type: 'module',
          exports: { '.': './index.js' },
        }),
      ],
    ]);
    (existsSync as Mock).mockImplementation((p: string) => {
      const np = p.replace(/\\/g, '/');
      if (np.endsWith('package.json')) {
        return pkgContents.has(np);
      }
      return true;
    });
    (readFileSync as Mock).mockImplementation((p: string) => {
      const np = p.replace(/\\/g, '/');
      return pkgContents.get(np) ?? JSON.stringify({ name: 'mock' });
    });

    for (const [pkgJsonPath, content] of pkgContents) {
      project.getFileSystem().writeFileSync(pkgJsonPath, content);
    }

    project
      .getFileSystem()
      .writeFileSync(
        `${projectPath}/package.json`,
        JSON.stringify({ type: 'module' }),
      );
    project.createSourceFile(
      `${projectPath}/node_modules/dual-js-pkg/index.d.ts`,
      `declare class JsFoo { id: string }\nexport default JsFoo;`,
    );
    project.createSourceFile(
      `${projectPath}/node_modules/dual-js-pkg/index.js`,
      `export default class JsFoo { id = 'x' }`,
    );
    project.createSourceFile(
      `${projectPath}/node_modules/dual-mjs-pkg/index.d.mts`,
      `declare class MjsBar { id: string }\nexport default MjsBar;`,
    );
    project.createSourceFile(
      `${projectPath}/node_modules/dual-mjs-pkg/index.mjs`,
      `export default class MjsBar { id = 'x' }`,
    );
    project.createSourceFile(
      `${projectPath}/node_modules/js-only-pkg/index.js`,
      `export default class JsOnlyQux { id = 'x' }`,
    );
    project.createSourceFile(
      `${projectPath}/server/api.ts`,
      `import JsFoo from 'dual-js-pkg';
import MjsBar from 'dual-mjs-pkg';
import JsOnlyQux from 'js-only-pkg';

export function useDual(
  a: JsFoo,
  b: MjsBar,
  c: JsOnlyQux,
): [JsFoo, MjsBar, JsOnlyQux] {
  return [a, b, c];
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

  it('clientside.json (host API, any-free, strictRunTypes false/true) compiles cleanly and catches typos in strict mode', async () => {
    const { RealProject } = (await import('ts-morph')) as unknown as {
      RealProject: typeof Project;
    };
    const actualClientside = await vi.importActual<{
      text: string;
      strictText: string;
    }>('../../src/modules/clientside.json');

    // No explicit `any` in either loose or strict client-side templates
    for (const template of [
      actualClientside.text,
      actualClientside.strictText,
    ]) {
      expect(template).not.toMatch(/:\s*any\b|=\s*any\b|=>\s*any\b|\bany\[\]/);
    }

    const createCheckProject = (
      clientsideCode: string,
      clientUsage: string,
    ) => {
      const project = new RealProject({
        useInMemoryFileSystem: true,
        compilerOptions: {
          strict: true,
          noUnusedLocals: true,
          target: 99,
          module: 99,
          lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
        },
      });
      project.createSourceFile(
        `${projectPath}/types/appsscript.ts`,
        `export type ServerScripts = {\n  getUser(id: string): { id: string; name: string };\n};\n\n${clientsideCode}`,
      );
      project.createSourceFile(
        `${projectPath}/client/usage.ts`,
        `import '../types/appsscript';\n${clientUsage}`,
      );
      return project;
    };

    const validUsage = `
interface HistoryParams {
  tab: string;
}

export function runAll(): void {
  google.script.run
    .withSuccessHandler((val) => {
      void val?.toString();
    })
    .withSuccessHandler<{ id: string; name: string }>((val) => {
      void val.name;
    })
    .withFailureHandler((err) => {
      void err.message;
    })
    .withUserObject({ tag: 'ok' })
    .getUser('u_1');

  const origin: string = google.script.host.origin;
  void origin;
  google.script.host.close();
  google.script.host.editor.focus();
  google.script.host.setHeight(300);
  google.script.host.setWidth(450);

  google.script.url.getLocation((loc) => {
    void loc.hash;
    void loc.parameter;
    void loc.parameters;
  });
  const historyParams: HistoryParams = { tab: 'home' };
  google.script.history.push({ page: 1 }, historyParams, 'top');
  google.script.history.replace({ page: 2 }, historyParams, 'bottom');
  google.script.history.replace(null, null, null);
  google.script.history.setChangeHandler((e) => {
    void e.state;
    void e.location.hash;
  });
}
`;

    // Both loose and strict templates (including types/appsscript.ts itself) compile cleanly
    expect(
      createCheckProject(
        actualClientside.text,
        validUsage,
      ).getPreEmitDiagnostics(),
    ).toEqual([]);
    expect(
      createCheckProject(
        actualClientside.strictText,
        validUsage,
      ).getPreEmitDiagnostics(),
    ).toEqual([]);

    const typoUsage = `
export function callTypo(): void {
  google.script.run.getUsre('u_1');
}
`;

    // Loose mode (v0.8 default, deprecated) allows unknown method names for backward compatibility
    expect(
      createCheckProject(
        actualClientside.text,
        typoUsage,
      ).getPreEmitDiagnostics(),
    ).toEqual([]);

    // Strict mode catches typos at compile time (TS2551 "Did you mean" / TS2339 "Property does not exist")
    const strictDiagnostics = createCheckProject(
      actualClientside.strictText,
      typoUsage,
    )
      .getPreEmitDiagnostics()
      .map((d: { getCode: () => number }) => d.getCode());
    expect(
      strictDiagnostics.some((code: number) => code === 2339 || code === 2551),
    ).toBe(true);
  }, 45000);
});
