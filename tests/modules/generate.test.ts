import { Project } from 'ts-morph';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { generateAppsScriptTypes } from '../../src/modules/generate';

// fs, consolaは引き続きモックする
vi.mock('node:fs', () => ({
  existsSync: vi.fn(() => true), // 出力先ディレクトリは存在すると仮定
  mkdirSync: vi.fn(),
  writeFileSync: vi.fn(),
  readFileSync: vi.fn((path: string) => {
    if (path.endsWith('package.json')) {
      // Mock package.json content
      // Extract package name from path if possible, or default
      // Path example: /node_modules/zod/package.json
      const parts = path.split(/[/\\]/);
      const nodeModulesIndex = parts.lastIndexOf('node_modules');
      if (nodeModulesIndex !== -1 && parts.length > nodeModulesIndex + 1) {
        if (parts[nodeModulesIndex + 1].startsWith('@')) {
          const scope = parts[nodeModulesIndex + 1];
          const pkg = parts[nodeModulesIndex + 2];
          // If accessing index.d.ts of scope package, name is still scope/pkg
          return JSON.stringify({
            name: `${scope}/${pkg}`,
            exports: { '.': './index.js' },
          });
        }
        return JSON.stringify({
          name: parts[nodeModulesIndex + 1],
          exports: { '.': './index.js' },
        });
      }
      return JSON.stringify({
        name: 'mock-package',
        exports: { '.': './index.js' },
      });
    }
    return '';
  }),
}));
vi.mock('consola', () => ({
  consola: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn() },
}));

// pathは実際のモジュールを利用する
vi.mock('node:path', async () => {
  const path = await vi.importActual<typeof import('node:path')>('node:path');
  return path.posix;
});

vi.mock('../../src/modules/clientside.json', () => ({
  text: '// clientside types',
  strictText: '// clientside strict types',
}));

describe('generateAppsScriptTypes', () => {
  const projectPath = '/';
  const opts = {
    project: projectPath,
    srcDir: 'src',
    outDir: 'types',
    outputFile: 'appsscript.ts',
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const { existsSync } = await import('node:fs');
    (existsSync as Mock).mockReturnValue(true);
  });

  it('テストファイルが解析対象から除外されること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    const addSourceFilesAtPathsSpy = vi.spyOn(project, 'addSourceFilesAtPaths');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    // Windows/UNIXパス差異に対応し、arrayContainingで柔軟に比較
    expect(addSourceFilesAtPathsSpy).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.stringContaining('src'),
        expect.stringContaining('!'),
      ]),
    );
  });

  it('依存関係にある外部の型を正しくインポートすること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/models.ts',
      'export interface User { id: number; name: string; }',
    );
    project.createSourceFile(
      '/src/main1.ts',
      `import { User } from './models';
export function getUser(user: User): User { return user; }
export interface Admin { role: string; user: User; }`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // 型定義がinline展開されていることを確認
    expect(writtenContent).toContain(
      'export interface User { id: number; name: string; }',
    );
    expect(writtenContent).toContain('export interface Admin');
    expect(writtenContent).toContain('user: User;');
    expect(writtenContent).toContain('getUser(user: User): User;');
  });

  it('ジェネリック型パラメータをインポートしようとしないこと', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/main2.ts',
      'export function identity<T>(arg: T): T { return arg; }',
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).not.toContain('import type { T } from');
    expect(writtenContent).toContain('identity<T>(arg: T): T;');
  });

  it('TypeScript内部の __type をインポートしないこと', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    // `__type` が現れうる複雑な型をシミュレート
    project.createSourceFile(
      '/src/main3.ts',
      "const complexObject = { key: 'value' };\nexport function getComplex() { return complexObject; }",
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];
    expect(writtenContent).not.toContain('import type { __type } from');
  });

  it('アンダースコアで終わる関数と型を除外すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/main4.ts',
      `
export function publicFunc() {}
function privateFunc_() {}
export interface PublicInterface {}
interface PrivateInterface_ {}
export type PublicType = string;
type PrivateType_ = number;
      `.trim(),
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain('publicFunc');
    expect(writtenContent).not.toContain('privateFunc_');
    expect(writtenContent).toContain('PublicInterface');
    expect(writtenContent).not.toContain('PrivateInterface_');
    expect(writtenContent).toContain('PublicType');
    expect(writtenContent).not.toContain('PrivateType_');
  });

  it('ローカルで定義された型はインポートしないこと', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/main5.ts',
      'export interface LocalType { id: string; }\nexport function processLocal(param: LocalType): LocalType { return param; }',
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).not.toContain('import type { LocalType }');
    expect(writtenContent).toContain('export interface LocalType');
    expect(writtenContent).toContain(
      'processLocal(param: LocalType): LocalType;',
    );
  });

  it('出力ディレクトリが存在しない場合に作成されること', async () => {
    const { existsSync, mkdirSync } = await import('node:fs');
    const { consola } = await import('consola');

    // 出力ディレクトリが存在しないと仮定
    (existsSync as Mock).mockReturnValue(false);

    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile('/src/test.ts', 'export function test() {}');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    expect(mkdirSync).toHaveBeenCalledWith(expect.stringContaining('types'), {
      recursive: true,
    });
    expect(consola.info).toHaveBeenCalledWith(
      expect.stringContaining('Created output directory:'),
    );
  });

  it('出力ディレクトリが既に存在する場合は作成されないこと', async () => {
    const { existsSync, mkdirSync } = await import('node:fs');

    // 出力ディレクトリが存在すると仮定
    (existsSync as Mock).mockReturnValue(true);

    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile('/src/test2.ts', 'export function test() {}');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    expect(mkdirSync).not.toHaveBeenCalled();
  });

  it('関数が見つからない場合の出力内容', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/test3.ts',
      'export interface Test { id: string; }',
    );

    const { writeFileSync } = await import('node:fs');
    const { consola } = await import('consola');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain('export type ServerScripts = {');
    expect(consola.info).toHaveBeenCalledWith(
      expect.stringContaining(
        "Interface 'ServerScript' type definitions written to",
      ),
    );
    expect(consola.info).toHaveBeenCalledWith(
      expect.stringContaining(
        "Interface 'ServerScript' type definitions written to",
      ),
    );
  });

  it('quietオプションが有効な場合、ログ出力が抑制されること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/quiet.ts',
      'export interface Quiet { id: string; }',
    );

    const { writeFileSync } = await import('node:fs');
    const { consola } = await import('consola');

    (consola.info as unknown as Mock).mockClear();

    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      quiet: true,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];
    expect(writtenContent).toContain('export interface Quiet');

    // consola.info should NOT be called
    expect(consola.info).not.toHaveBeenCalled();
  });

  it('関数と型の両方が存在する場合の出力内容', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/test4.ts',
      `export interface Test { id: string; }
export function processTest(test: Test): Test { return test; }`,
    );

    const { writeFileSync } = await import('node:fs');
    const { consola } = await import('consola');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain('export interface Test { id: string; }');
    expect(writtenContent).toContain('processTest(test: Test): Test;');
    expect(writtenContent).toContain('export type ServerScripts = {');
    expect(consola.info).toHaveBeenCalledWith(
      expect.stringContaining(
        "Interface 'ServerScript' type definitions written to",
      ),
    );
  });

  it('インポート文が正しくソートされること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/models/user.ts',
      'export interface User { id: number; }',
    );
    project.createSourceFile(
      '/src/models/admin.ts',
      'export interface Admin { role: string; }',
    );
    project.createSourceFile(
      '/src/main6.ts',
      `import { User } from './models/user';
import { Admin } from './models/admin';
export function processUser(user: User): User { return user; }
export function processAdmin(admin: Admin): Admin { return admin; }`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // インポート文が正しくソートされていることを確認
    const importLines = writtenContent
      .split('\n')
      .filter((line: string) => line.startsWith('import type'))
      .map((line: string) => line.trim());

    if (importLines.length >= 2) {
      expect(importLines[0]).toContain('./models/admin');
      expect(importLines[1]).toContain('./models/user');
    }
  });

  it('複雑な型参照が正しく処理されること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/types2.ts',
      `export interface Base { id: string; }
export interface Extended extends Base { name: string; }
export type ComplexType = Extended & { extra: boolean; }`,
    );
    project.createSourceFile(
      '/src/main7.ts',
      `import { ComplexType } from './types2';
export function processComplex(data: ComplexType): ComplexType { return data; }`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain('export interface Base { id: string; }');
    expect(writtenContent).toContain(
      'export interface Extended extends Base { name: string; }',
    );
    expect(writtenContent).toContain(
      'export type ComplexType = Extended & { extra: boolean; }',
    );
    expect(writtenContent).toContain(
      'processComplex(data: ComplexType): ComplexType;',
    );
  });

  it('配列型とジェネリック型が正しく処理されること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/types3.ts',
      `export interface Item { id: number; name: string; }
export type ItemArray = Item[];
export type OptionalItem = Item | null;`,
    );
    project.createSourceFile(
      '/src/main8.ts',
      `import { ItemArray, OptionalItem } from './types3';
export function processItems(items: ItemArray): ItemArray { return items; }
export function processOptional(item: OptionalItem): OptionalItem { return item; }`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      'export interface Item { id: number; name: string; }',
    );
    expect(writtenContent).toContain('export type ItemArray = Item[];');
    expect(writtenContent).toContain('export type OptionalItem = Item | null;');
    expect(writtenContent).toContain(
      'processItems(items: ItemArray): ItemArray;',
    );
    expect(writtenContent).toContain(
      'processOptional(item: OptionalItem): OptionalItem;',
    );
  });

  it('ネストしたオブジェクト型が正しく処理されること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/types4.ts',
      `export interface Address { street: string; city: string; }
export interface User { 
  id: number; 
  name: string; 
  address: Address;
  tags: string[];
}`,
    );
    project.createSourceFile(
      '/src/main9.ts',
      `import { User } from './types4';
export function processUser(user: User): User { return user; }`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      'export interface Address { street: string; city: string; }',
    );
    expect(writtenContent).toContain('export interface User {');
    expect(writtenContent).toContain('address: Address;');
    expect(writtenContent).toContain('tags: string[];');
    expect(writtenContent).toContain('processUser(user: User): User;');
  });

  it('Union型とIntersection型が正しく処理されること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/types5.ts',
      `export interface A { a: string; }
export interface B { b: number; }
export type Union = A | B;
export type Intersection = A & B;`,
    );
    project.createSourceFile(
      '/src/main10.ts',
      `import { Union, Intersection } from './types5';
export function processUnion(data: Union): Union { return data; }
export function processIntersection(data: Intersection): Intersection { return data; }`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain('export interface A { a: string; }');
    expect(writtenContent).toContain('export interface B { b: number; }');
    expect(writtenContent).toContain('export type Union = A | B;');
    expect(writtenContent).toContain('export type Intersection = A & B;');
    expect(writtenContent).toContain('processUnion(data: Union): Union;');
    expect(writtenContent).toContain(
      'processIntersection(data: Intersection): Intersection;',
    );
  });

  it('SIMPLE_TRIGGER_FUNCTION_NAMESに含まれる関数を除外すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/triggers.ts',
      `
export function onOpen(e) {}
export function doGet(e) {}
export function normalFunction() {}
      `.trim(),
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).not.toContain('onOpen');
    expect(writtenContent).not.toContain('doGet');
    expect(writtenContent).toContain('normalFunction');
  });

  it('JSDocコメントが正しく出力されること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/with-jsdoc.ts',
      `
/**
 * This is a test function.
 * @param name The name to greet.
 * @returns A greeting message.
 */
export function greet(name: string): string { return \`Hello, \${name}\`; }
      `.trim(),
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];
    const cleanedContent = writtenContent.replace(/\s+/g, ' ');

    expect(cleanedContent).toContain(
      '/** * This is a test function. * @param name The name to greet. * @returns A greeting message. */ greet(name: string): string;',
    );
  });

  it('clientside.jsonの内容が出力に含まれること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile('/src/main11.ts', 'export function noop() {}');

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];
    expect(writtenContent).toContain('// clientside strict types');
  });

  it('オプショナルな引数が正しく処理されること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/optional.ts',
      'export function optionalParam(name?: string): void {}',
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];
    expect(writtenContent).toContain('optionalParam(name?: string): void;');
  });

  it('暗黙的なvoidの返り値が正しく処理されること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/implicit-void.ts',
      'export function implicitVoid() {}',
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];
    expect(writtenContent).toContain('implicitVoid(): void;');
  });

  it('srcDirの外部で定義され、関数で利用されている型を正しくインポートすること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    // `srcDir` (src) の外部に型定義ファイルを作成
    project.createSourceFile(
      '/external/types.ts',
      'export interface ExternalType { id: string; }',
    );
    // `srcDir` 内のファイルで、外部の型をインポートして使用
    project.createSourceFile(
      '/src/main12.ts',
      `import { ExternalType } from '../external/types';
export function processExternal(data: ExternalType): ExternalType { return data; }`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // 1. 外部の型が正しくインポートされていることを確認
    // 出力先は /project/types なので、相対パスは ../external/types となる
    expect(writtenContent).toContain(
      "import type { ExternalType } from '../external/types';",
    );

    // 2. 外部の型がインライン展開されていないことを確認
    expect(writtenContent).not.toContain('export interface ExternalType');

    // 3. ServerScriptsで型が正しく使用されていることを確認
    expect(writtenContent).toContain(
      'processExternal(data: ExternalType): ExternalType;',
    );
    expect(writtenContent).not.toContain('import("');
  });

  it('関数の返り値で利用される外部の型を正しくインポートすること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    // `srcDir` (src) の外部に型定義ファイルを作成
    project.createSourceFile(
      '/types/external.ts',
      'export interface ExternalReturnValue { value: string; }',
    );
    // `srcDir` 内のファイルで、外部の型を返り値として使用
    project.createSourceFile(
      '/src/returnsExternal.ts',
      `import { ExternalReturnValue } from '../types/external';

// 1. 明示的な返り値の型
export function getExplicit(): ExternalReturnValue {
  return { value: 'explicit' };
}

// 2. 推論される返り値の型
const inferredValue: ExternalReturnValue = { value: 'inferred' };
export const getInferred = () => inferredValue;

// 3. 他の関数から推論される返り値の型
export const getInferredFromFunc = () => getExplicit();
`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // 1. 外部の型が正しくインポートされていることを確認
    expect(writtenContent).toContain(
      "import type { ExternalReturnValue } from './external';",
    );

    // 2. 外部の型がインライン展開されていないことを確認
    expect(writtenContent).not.toContain(
      'export interface ExternalReturnValue',
    );

    // 3. ServerScriptsで型が正しく使用されていることを確認
    expect(writtenContent).toContain('getExplicit(): ExternalReturnValue;');
    expect(writtenContent).toContain('getInferred(): ExternalReturnValue;');
    expect(writtenContent).toContain(
      'getInferredFromFunc(): ExternalReturnValue;',
    );
    expect(writtenContent).not.toContain('import("');
  });

  it('外部ライブラリ（node_modules）の型を正しくインポートすること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    // node_modules内の外部ライブラリの型定義をシミュレート
    project.createSourceFile(
      '/node_modules/zod/index.d.ts',
      `export interface ZodSchema { parse: (data: unknown) => unknown; }
export type ZodType = ZodSchema;`,
    );
    // srcDir内で外部ライブラリの型を使用
    project.createSourceFile(
      '/src/validation.ts',
      `import { ZodSchema } from 'zod';
export function validate(schema: ZodSchema): boolean { return true; }`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // 1. 外部ライブラリからのimport文が生成されていることを確認
    expect(writtenContent).toContain("import type { ZodSchema } from 'zod';");

    // 2. 外部ライブラリの型がインライン展開されていないことを確認
    expect(writtenContent).not.toContain('export interface ZodSchema');

    // 3. ServerScriptsで型が正しく使用されていることを確認
    expect(writtenContent).toContain('validate(schema: ZodSchema): boolean;');
  });

  it('スコープ付きパッケージ（@scope/package）の型を正しくインポートすること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    // スコープ付きパッケージの型定義をシミュレート
    project.createSourceFile(
      '/node_modules/@scope/mylib/index.d.ts',
      `export interface MyType { value: string; }`,
    );
    // srcDir内でスコープ付きパッケージの型を使用
    project.createSourceFile(
      '/src/files.ts',
      `import { MyType } from '@scope/mylib';
export function getMyValue(data: MyType): string { return data.value; }`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // 1. スコープ付きパッケージからのimport文が生成されていることを確認
    expect(writtenContent).toContain(
      "import type { MyType } from '@scope/mylib';",
    );

    // 2. 外部ライブラリの型がインライン展開されていないことを確認
    expect(writtenContent).not.toContain('export interface MyType');

    // 3. ServerScriptsで型が正しく使用されていることを確認
    expect(writtenContent).toContain('getMyValue(data: MyType): string;');
  });

  it('@typesパッケージの型を実際のパッケージ名でインポートすること', async () => {
    const project = new Project({
      useInMemoryFileSystem: true,
      compilerOptions: {
        types: [], // 自動型ディレクティブの検索を無効化
      },
    });
    // @types/lodash の型定義をシミュレート
    project.createSourceFile(
      '/node_modules/@types/lodash/index.d.ts',
      `export interface Dictionary<T> { [key: string]: T; }`,
    );
    // srcDir内で@typesパッケージの型を使用
    project.createSourceFile(
      '/src/utils.ts',
      `import type { Dictionary } from 'lodash';
export function getDict(d: Dictionary<string>): Dictionary<string> { return d; }`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // 1. @types/lodashではなく、lodashからインポートされていることを確認
    expect(writtenContent).toContain(
      "import type { Dictionary } from 'lodash';",
    );
    expect(writtenContent).not.toContain('@types/lodash');

    // 2. ServerScriptsで型が正しく使用されていることを確認
    expect(writtenContent).toContain(
      'getDict(d: Dictionary<string>): Dictionary<string>;',
    );
  });

  it('Recursive Type Aliasの無限再帰による無限ループが発生しないこと', async () => {
    const project = new Project({ useInMemoryFileSystem: true });

    // 再帰的な型エイリアスを定義
    project.createSourceFile(
      '/src/recursive-types.ts',
      `export type TreeNode = {
  value: number;
  children: TreeNode[];
};

export type LinkedListNode = {
  value: string;
  next: LinkedListNode | null;
};

export type MutualA = {
  b: MutualB;
};

export type MutualB = {
  a: MutualA;
};`,
    );

    // 再帰的な型を使用する関数を定義
    project.createSourceFile(
      '/src/recursive-funcs.ts',
      `import { TreeNode, LinkedListNode, MutualA } from './recursive-types';

export function processTree(node: TreeNode): TreeNode {
  return node;
}

export function processList(node: LinkedListNode): LinkedListNode {
  return node;
}

export function processMutual(a: MutualA): MutualA {
  return a;
}`,
    );

    const { writeFileSync } = await import('node:fs');

    // この関数が無限ループに陥らずに完了することを確認
    await expect(
      generateAppsScriptTypes({ ...opts, projectInstance: project }),
    ).resolves.not.toThrow();

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // 1. 再帰的な型が正しく出力されていることを確認
    expect(writtenContent).toContain('export type TreeNode =');
    expect(writtenContent).toContain('children: TreeNode[];');
    expect(writtenContent).toContain('export type LinkedListNode =');
    expect(writtenContent).toContain('next: LinkedListNode | null;');
    expect(writtenContent).toContain('export type MutualA =');
    expect(writtenContent).toContain('export type MutualB =');

    // 2. 関数シグネチャが正しく出力されていることを確認
    expect(writtenContent).toContain('processTree(node: TreeNode): TreeNode;');
    expect(writtenContent).toContain(
      'processList(node: LinkedListNode): LinkedListNode;',
    );
    expect(writtenContent).toContain('processMutual(a: MutualA): MutualA;');
  });

  it('Brand型（unique symbolを使った型）が正しく処理されること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });

    // Brand型の定義
    project.createSourceFile(
      '/src/brand-types.ts',
      `declare const __brand: unique symbol;

// T型の情報を持ったJSON文字列型
export type JsonString<T> = string & { [__brand]: T };

// ユーザーID型（brand型）
export type UserId = string & { [__brand]: 'UserId' };

// 日付文字列型（brand型）
export type DateString = string & { [__brand]: Date };`,
    );

    // Brand型を使用する関数
    project.createSourceFile(
      '/src/json-utils.ts',
      `import { JsonString, UserId, DateString } from './brand-types';

export interface User {
  id: UserId;
  name: string;
  createdAt: DateString;
}

export function serialize<T>(data: T): JsonString<T> {
  return JSON.stringify(data) as JsonString<T>;
}

export function deserialize<T>(json: JsonString<T>): T {
  return JSON.parse(json);
}

export function getUserId(id: UserId): UserId {
  return id;
}`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // 1. Brand型の定義が正しく出力されていることを確認
    // unique symbol の declare const が出力されることを確認
    expect(writtenContent).toContain('declare const __brand: unique symbol;');
    expect(writtenContent).toContain(
      'export type JsonString<T> = string & { [__brand]: T };',
    );
    expect(writtenContent).toContain(
      "export type UserId = string & { [__brand]: 'UserId' };",
    );
    expect(writtenContent).toContain(
      'export type DateString = string & { [__brand]: Date };',
    );

    // 2. Brand型を使った interface が正しく出力されていることを確認
    expect(writtenContent).toContain('export interface User {');
    expect(writtenContent).toContain('id: UserId;');
    expect(writtenContent).toContain('createdAt: DateString;');

    // 3. Brand型を使った関数シグネチャが正しく出力されていることを確認
    expect(writtenContent).toContain('serialize<T>(data: T): JsonString<T>;');
    expect(writtenContent).toContain('deserialize<T>(json: JsonString<T>): T;');
    expect(writtenContent).toContain('getUserId(id: UserId): UserId;');

    // 4. __brand シンボルがインポートされていないことを確認
    expect(writtenContent).not.toContain('import type { __brand }');
  });

  it('内部のオブジェクトリテラルを型としてインライン化しないこと', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/internal_result.ts',
      `
      const InternalResult = { success: true, data: "ok" };
      export type MyResult = typeof InternalResult;
      `,
    );
    project.createSourceFile(
      '/src/main_result.ts',
      `
      import { MyResult } from './internal_result';
      export function getResult(): MyResult {
        return { success: true, data: "ok" };
      }
      `,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // `{ success: true, data: "ok" }` がトップレベルの型定義として含まれていないことを確認
    expect(writtenContent).not.toMatch(/^\s*\{\s*success:\s*true/m);

    // ServerScriptsに正しく含まれていることを確認
    expect(writtenContent).toContain('getResult(): MyResult;');
  });

  it('オブジェクトリテラルのプロパティ（PropertyAssignment）を型としてインライン化しないこと', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/lib/json.ts',
      'export function serialize(data: any): any { return data; }',
    );
    project.createSourceFile(
      '/src/response.ts',
      `
      import { serialize } from './lib/json';
      export const response = {
        success: <T>(data: T) => serialize({ success: true, data }),
        error: (message: string) =>
          serialize({
            success: false,
            error: message,
          }),
      };
      
      export type SuccessFn = typeof response.success;
      `,
    );
    project.createSourceFile(
      '/src/main_user_response.ts',
      `
      import { SuccessFn } from './response';
      export function handleSuccess(f: SuccessFn): void {}
      `,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // `{ success: true, data }` などのリテラルがトップレベルに含まれていないことを確認
    expect(writtenContent).not.toMatch(/^\s*success:\s*<T>/m);
    expect(writtenContent).not.toMatch(/^\s*success:\s*true/m);
  });

  it('キャッシュが有効な場合、ソースファイルに変更がなければ生成をスキップすること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile('/src/test.ts', 'export function test() {}');

    const { writeFileSync, existsSync } = await import('node:fs');
    const { consola } = await import('consola');

    (existsSync as Mock).mockReturnValue(true);

    const testOpts = { ...opts, outputFile: 'appsscript_cache_1.ts' };

    // 1回目: 生成実行
    await generateAppsScriptTypes({
      ...testOpts,
      projectInstance: project,
      cache: true,
    });
    expect(writeFileSync).toHaveBeenCalledTimes(1);

    // 2回目: 同じソースで生成実行 -> スキップされるはず
    (writeFileSync as Mock).mockClear();
    await generateAppsScriptTypes({
      ...testOpts,
      projectInstance: project,
      cache: true,
    });

    expect(writeFileSync).not.toHaveBeenCalled();
    expect(consola.success).toHaveBeenCalledWith(
      expect.stringContaining('Skipping generation'),
    );
  });

  it('キャッシュが有効でも、ソースファイルに変更があれば再生成すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    const sourceFile = project.createSourceFile(
      '/src/test.ts',
      'export function test() {}',
    );

    const { writeFileSync, existsSync } = await import('node:fs');
    (existsSync as Mock).mockReturnValue(true);

    const testOpts = { ...opts, outputFile: 'appsscript_cache_2.ts' };

    // 1回目: 生成実行
    await generateAppsScriptTypes({
      ...testOpts,
      projectInstance: project,
      cache: true,
    });
    expect(writeFileSync).toHaveBeenCalledTimes(1);

    // ソースファイルを変更
    sourceFile.replaceWithText('export function test2() {}');

    // 2回目: 変更後のソースで生成実行 -> 再生成されるはず
    (writeFileSync as Mock).mockClear();
    await generateAppsScriptTypes({
      ...testOpts,
      projectInstance: project,
      cache: true,
    });

    expect(writeFileSync).toHaveBeenCalledTimes(1);
  });

  it('出力ファイルが存在しない場合はキャッシュがあっても再生成すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile('/src/test.ts', 'export function test() {}');

    const { writeFileSync, existsSync } = await import('node:fs');

    const testOpts = { ...opts, outputFile: 'appsscript_cache_3.ts' };

    // 1回目: 生成実行 (出力ファイルあり)
    (existsSync as Mock).mockReturnValue(true);
    await generateAppsScriptTypes({
      ...testOpts,
      projectInstance: project,
      cache: true,
    });
    expect(writeFileSync).toHaveBeenCalledTimes(1);

    // 2回目: 出力ファイルがない状態をシミュレート
    (existsSync as Mock).mockReturnValue(false);
    (writeFileSync as Mock).mockClear();

    await generateAppsScriptTypes({
      ...testOpts,
      projectInstance: project,
      cache: true,
    });

    expect(writeFileSync).toHaveBeenCalledTimes(1);
  });

  it('cache: false オプションでキャッシュを無効化できること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile('/src/test.ts', 'export function test() {}');

    const { writeFileSync, existsSync } = await import('node:fs');
    (existsSync as Mock).mockReturnValue(true);

    const testOpts = { ...opts, outputFile: 'appsscript_cache_4.ts' };

    // 1回目: 生成実行
    await generateAppsScriptTypes({
      ...testOpts,
      projectInstance: project,
      cache: true,
    });
    expect(writeFileSync).toHaveBeenCalledTimes(1);

    // 2回目: cache: false で実行 -> スキップされずに再生成されるはず
    (writeFileSync as Mock).mockClear();
    await generateAppsScriptTypes({
      ...testOpts,
      projectInstance: project,
      cache: false,
    });

    expect(writeFileSync).toHaveBeenCalledTimes(1);
  });

  it('@typesパッケージに含まれるグローバルな型定義（exportされていない）をインポートしないこと', async () => {
    const project = new Project({
      useInMemoryFileSystem: true,
      compilerOptions: {
        types: [],
      },
    });

    // @types/google-apps-script のようなグローバル型定義をシミュレート
    // 特徴: top-level exportを持たない
    project.createSourceFile(
      '/node_modules/@types/google-apps-script/index.d.ts',
      `declare namespace SpreadsheetApp {
        export interface Sheet {
          getName(): string;
        }
      }
      declare var SpreadsheetApp: {
        getActiveSpreadsheet(): any;
      };`,
    );

    // srcDir内でグローバル型を使用
    project.createSourceFile(
      '/src/gas-script.ts',
      `export function getSheet(): SpreadsheetApp.Sheet {
         return SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
      }`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // 1. google-apps-script からのインポートが生成されないことを確認
    expect(writtenContent).not.toContain("from 'google-apps-script'");

    // 2. SpreadsheetApp.Sheet がそのまま使われているか
    expect(writtenContent).toContain('getSheet(): SpreadsheetApp.Sheet;');
  });

  // ==============================
  // Edge Case Tests - Name Collision
  // ==============================

  it('異なるディレクトリにある同名の型（名前衝突）を正しく処理すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    // 異なるディレクトリに同名のUser型を定義
    project.createSourceFile(
      '/src/models/user.ts',
      'export interface User { id: number; name: string; }',
    );
    project.createSourceFile(
      '/src/entities/user.ts',
      'export interface User { userId: string; email: string; }',
    );
    // 両方のUser型を使用する関数
    project.createSourceFile(
      '/src/main.ts',
      `import { User as ModelUser } from './models/user';
import { User as EntityUser } from './entities/user';
export function processModelUser(user: ModelUser): ModelUser { return user; }
export function processEntityUser(user: EntityUser): EntityUser { return user; }`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // 両方の型が正しく処理されていることを確認
    expect(writtenContent).toContain('processModelUser');
    expect(writtenContent).toContain('processEntityUser');
    // import文が壊れていないことを確認
    expect(writtenContent).not.toContain('import("');
  });

  it('組み込み型名と同名の引数を持つ関数を正しく処理すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/builtin-names.ts',
      `export function processString(String: string): string { return String; }
export function processObject(Object: object): object { return Object; }
export function processNumber(Number: number): number { return Number; }`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // 組み込み型名と同名の引数が正しく処理されていることを確認
    expect(writtenContent).toContain('processString(String: string): string;');
    expect(writtenContent).toContain('processObject(Object: object): object;');
    expect(writtenContent).toContain('processNumber(Number: number): number;');
  });

  // ==============================
  // Edge Case Tests - Complex Generics
  // ==============================

  it('ネストしたジェネリック型（JsonString<{ a: JsonString<T> }>）を正しく処理すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/nested-generics.ts',
      `declare const __brand: unique symbol;
export type JsonString<T> = string & { [__brand]: T };

export interface NestedData {
  inner: JsonString<Date[]>;
}

export function processNested(data: JsonString<NestedData>): JsonString<NestedData> {
  return data;
}`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // ネストしたジェネリック型が正しく定義されていることを確認
    expect(writtenContent).toContain('export type JsonString<T>');
    expect(writtenContent).toContain('export interface NestedData');
    expect(writtenContent).toContain('inner: JsonString<Date[]>;');
    expect(writtenContent).toContain(
      'processNested(data: JsonString<NestedData>): JsonString<NestedData>;',
    );
  });

  it('条件付き型（Conditional Types）を含むインターフェースを正しく処理すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/conditional-types.ts',
      `export type IsString<T> = T extends string ? true : false;
export type ExtractValue<T> = T extends { value: infer V } ? V : never;

export interface Container<T> {
  data: T;
  isString: IsString<T>;
}

export function checkType<T>(container: Container<T>): IsString<T> {
  return container.isString;
}`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // 条件付き型が正しく出力されていることを確認
    expect(writtenContent).toContain(
      'export type IsString<T> = T extends string ? true : false;',
    );
    expect(writtenContent).toContain('export interface Container<T>');
  });

  it('マップ型（Mapped Types）を含むインターフェースを正しく処理すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/mapped-types.ts',
      `export type Readonly<T> = { readonly [K in keyof T]: T[K] };
export type Optional<T> = { [K in keyof T]?: T[K] };

export interface Person {
  name: string;
  age: number;
}

export function getReadonlyPerson(person: Person): Readonly<Person> {
  return person;
}`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // マップ型が正しく出力されていることを確認
    expect(writtenContent).toContain('export interface Person');
    expect(writtenContent).toContain(
      'getReadonlyPerson(person: Person): Readonly<Person>;',
    );
  });

  // ==============================
  // Edge Case Tests - GAS Constraints
  // ==============================

  it('アンダースコアで終わる型名は除外されないこと（関数とは異なる挙動）', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/underscore-types.ts',
      `export interface InternalType_ { value: string; }
export type PrivateAlias_ = { data: number };

export function useInternalType(data: InternalType_): InternalType_ {
  return data;
}`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // アンダースコアで終わる型は除外されないことを確認
    expect(writtenContent).toContain('export interface InternalType_');
    expect(writtenContent).toContain(
      'useInternalType(data: InternalType_): InternalType_;',
    );
  });

  it('export defaultされた関数がGASグローバル関数として認識されること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/default-export.ts',
      `export default function defaultHandler() {
  return 'default';
}

export function namedHandler() {
  return 'named';
}`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // export defaultされた関数もServerScriptsに含まれることを確認
    expect(writtenContent).toContain('defaultHandler(): string;');
    // 名前付きexportも含まれることを確認
    expect(writtenContent).toContain('namedHandler(): string;');
  });

  // ==============================
  // Edge Case Tests - Empty/Invalid Input
  // ==============================

  it('srcDirに.tsファイルがない場合でもエラーなく完了すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    // srcDirに非TypeScriptファイルのみ存在するシミュレーション
    // ts-morphでは.tsファイルのみがSourceFileとして認識される

    const { writeFileSync } = await import('node:fs');

    // エラーなく完了することを確認
    await expect(
      generateAppsScriptTypes({ ...opts, projectInstance: project }),
    ).resolves.not.toThrow();

    // 空のServerScriptsが生成されることを確認
    if ((writeFileSync as Mock).mock.calls.length > 0) {
      const writtenContent = (writeFileSync as Mock).mock.calls[0][1];
      expect(writtenContent).toContain('export type ServerScripts = {');
    }
  });

  it('.tsファイルにあるローカル定義の関数がServerScriptsを生成すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/no-exports.ts',
      `// ローカル関数のみ
function localFunction() {}
const localConst = 'value';

// 型のみexport
export interface OnlyType { id: string; }`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // ServerScriptsにlocalFunctionが含まれることを確認
    expect(writtenContent).toContain('export type ServerScripts = {');
    expect(writtenContent).toContain('localFunction(): void;');
  });

  it('構文エラーのあるソースファイルを適切にハンドリングすること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    // 構文エラーのあるファイル
    project.createSourceFile(
      '/src/syntax-error.ts',
      `export function broken( { // 閉じ括弧がない
  return 'broken';
}`,
    );
    // 正常なファイル
    project.createSourceFile(
      '/src/valid.ts',
      'export function validFunc(): string { return "valid"; }',
    );

    const { writeFileSync } = await import('node:fs');

    // エラーをthrowしないこと（グレースフルに処理される）
    await expect(
      generateAppsScriptTypes({ ...opts, projectInstance: project }),
    ).resolves.not.toThrow();

    // 正常なファイルの関数は処理されることを確認
    if ((writeFileSync as Mock).mock.calls.length > 0) {
      const writtenContent = (writeFileSync as Mock).mock.calls[0][1];
      expect(writtenContent).toContain('validFunc(): string;');
    }
  });

  // ==============================
  // Edge Case Tests - Import Patterns
  // ==============================

  it('複雑なexportsフィールドを持つpackage.jsonからの型インポートを正しく解決すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    const pkgPath = '/node_modules/complex-pkg/package.json';
    const pkgContent = JSON.stringify({
      name: 'complex-pkg',
      types: './dist/types/index.d.ts',
    });

    const { readFileSync, existsSync } = await import('node:fs');
    (existsSync as Mock).mockImplementation((p: string) => {
      const np = p.replace(/\\/g, '/');
      if (np.endsWith('package.json')) {
        return np === pkgPath;
      }
      return true;
    });
    (readFileSync as Mock).mockImplementation((p: string) => {
      const np = p.replace(/\\/g, '/');
      if (np === pkgPath) {
        return pkgContent;
      }
      return JSON.stringify({ name: 'mock' });
    });

    project.createSourceFile(pkgPath, pkgContent);
    project.createSourceFile(
      '/node_modules/complex-pkg/dist/types/index.d.ts',
      'export interface ComplexType { value: string; }',
    );
    project.createSourceFile(
      '/src/use-complex.ts',
      `import { ComplexType } from 'complex-pkg';
export function useComplex(data: ComplexType): ComplexType { return data; }`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // import文が生成されることを確認
    expect(writtenContent).toContain(
      "import type { ComplexType } from 'complex-pkg';",
    );
    expect(writtenContent).toContain('useComplex');
  });

  it('出力先ディレクトリからの複雑な相対パス計算を正しく行うこと', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    // 深いネストの外部型定義
    project.createSourceFile(
      '/shared/lib/utils/types/deep.ts',
      'export interface DeepType { nested: string; }',
    );
    project.createSourceFile(
      '/src/deep-import.ts',
      `import { DeepType } from '../shared/lib/utils/types/deep';
export function processDeep(data: DeepType): DeepType { return data; }`,
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({ ...opts, projectInstance: project });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // 正しい相対パスでインポートされていることを確認
    expect(writtenContent).toContain('processDeep(data: DeepType): DeepType;');
    // import文が相対パスであることを確認（インライン展開されていない場合）
    expect(writtenContent).not.toContain('import("');
  });

  it('異なるファイルで同名の型が定義されている場合、両方が出力に含まれること（名前衝突の検証）', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/a.ts',
      'export interface SameName { a: string; } export function funcA(x: SameName) {}',
    );
    project.createSourceFile(
      '/src/b.ts',
      'export interface SameName { b: number; } export function funcB(x: SameName) {}',
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({ ...opts, projectInstance: project });
    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // 両方の定義が含まれていること（TSのインターフェースマージとして機能する）
    expect(writtenContent).toContain(
      'export interface SameName { a: string; }',
    );
    expect(writtenContent).toContain(
      'export interface SameName { b: number; }',
    );
    expect(writtenContent).toContain('funcA(x: SameName): void;');
    expect(writtenContent).toContain('funcB(x: SameName): void;');
  });

  it('多重にネストされたJsonStringを正しく処理すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/deep-json.ts',
      `declare const __brand: unique symbol;
export type JsonString<T> = string & { [__brand]: T };
export function processDeepJson(data: JsonString<{ a: JsonString<Date[]> }>): void {}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({ ...opts, projectInstance: project });
    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      'processDeepJson(data: JsonString<{ a: JsonString<Date[]> }>): void;',
    );
  });

  it('node_modulesのpackage.jsonのexportsフィールドのサブパスを正しく解決すること', async () => {
    const { ModuleResolutionKind } = await import('ts-morph');
    // Node16以降の解像度を指定しないとexportsは認識されない
    const project = new Project({
      useInMemoryFileSystem: true,
      compilerOptions: {
        moduleResolution: ModuleResolutionKind.Node16,
        types: [],
      },
    });

    const { readFileSync, existsSync } = await import('node:fs');

    const pkgPath = '/node_modules/subpath-pkg/package.json';
    const pkgContent = JSON.stringify({
      name: 'subpath-pkg',
      exports: {
        './sub': './dist/sub.d.ts',
      },
    });

    // gasnuki内部のresolveNodeModuleSpecifier_が参照するfsの挙動
    (existsSync as Mock).mockImplementation((p: string) => {
      const np = p.replace(/\\/g, '/');
      if (np.endsWith('package.json')) {
        return np === pkgPath;
      }
      return true;
    });

    (readFileSync as Mock).mockImplementation((p: string) => {
      const np = p.replace(/\\/g, '/');
      if (np === pkgPath) {
        return pkgContent;
      }
      return JSON.stringify({ name: 'mock' });
    });

    // ts-morphが解決した際のパスをエミュレート
    // Symbolの宣言ファイルパスとしてこれが取得される
    // package.jsonがないとNode16 resolutionでは exports が解決されない
    project.createSourceFile(pkgPath, pkgContent);

    project.createSourceFile(
      '/node_modules/subpath-pkg/dist/sub.d.ts',
      'export interface SubType { v: number; }',
    );

    project.createSourceFile(
      '/src/use-sub.ts',
      `import { SubType } from 'subpath-pkg/sub';
export function callSub(s: SubType) {}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({ ...opts, projectInstance: project });
    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { SubType } from 'subpath-pkg/sub';",
    );
  });

  it('Windowsスタイルのバックスラッシュを含むパスが正しく正規化されること', async () => {
    const project = new Project({
      useInMemoryFileSystem: true,
      compilerOptions: { types: [] },
    });
    // Windows環境を想定したパスでSourceFileを追加
    project.createSourceFile(
      'C:/project/src/win.ts',
      'export function winFunc() {}',
    );

    const { writeFileSync } = await import('node:fs');

    await generateAppsScriptTypes({
      project: 'C:/project',
      srcDir: 'src',
      outDir: 'types',
      outputFile: 'appsscript.ts',
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];
    expect(writtenContent).toContain('winFunc(): void;');
  });

  it('@typesパッケージでパッケージ名と名前空間が異なるケース（例: lodash）を正しく処理すること', async () => {
    const project = new Project({
      useInMemoryFileSystem: true,
      compilerOptions: { types: [] }, // ディレクトリなしエラーを回避
    });

    project.createSourceFile(
      '/node_modules/@types/lodash/index.d.ts',
      `export interface LoDashStatic { version: string; }`,
    );

    const { readFileSync, existsSync } = await import('node:fs');
    (existsSync as Mock).mockImplementation((p: string) => {
      return p.includes('@types/lodash');
    });
    (readFileSync as Mock).mockImplementation((path: string) => {
      if (path.includes('@types/lodash') && path.endsWith('package.json')) {
        return JSON.stringify({ name: '@types/lodash' });
      }
      return JSON.stringify({ name: 'mock' });
    });

    project.createSourceFile(
      '/src/lodash-test.ts',
      `import { LoDashStatic } from 'lodash';
export function useLodash(ld: LoDashStatic) {}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({ ...opts, projectInstance: project });
    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { LoDashStatic } from 'lodash';",
    );
  });

  it('シンボリックリンク先のファイルが解析対象に含まれること', async () => {
    // 実際的なシンボリックリンクのテストはInMemoryFSでは難しいが、
    // project.addSourceFilesAtPaths がリンクを辿ることを期待する
    const project = new Project({ useInMemoryFileSystem: true });

    // 実体ファイル
    project.createSourceFile(
      '/external/real.ts',
      'export function realFunc() {}',
    );

    // シンボリックリンクをシミュレート（InMemoryFSでは単にパスとして追加）
    project.createSourceFile('/src/link.ts', 'export function realFunc() {}');

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({ ...opts, projectInstance: project });
    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain('realFunc(): void;');
  });

  it('絶対パスのsrcDirとoutDirを正しく処理すること', async () => {
    const project = new Project({
      useInMemoryFileSystem: true,
      compilerOptions: { types: [] },
    });
    project.createSourceFile(
      '/abs/src/main.ts',
      'export function absFunc() {}',
    );

    const { writeFileSync, existsSync } = await import('node:fs');
    (existsSync as Mock).mockReturnValue(true);

    await generateAppsScriptTypes({
      project: '/project',
      srcDir: '/abs/src',
      outDir: '/abs/out',
      outputFile: 'out.ts',
      projectInstance: project,
      cache: false,
    });

    expect(writeFileSync).toHaveBeenCalledWith(
      '/abs/out/out.ts',
      expect.stringContaining('absFunc(): void;'),
    );
  });

  // ==============================
  // Type Alias Import Tests
  // ==============================

  it('外部ファイルの直接型エイリアス（export type Alias = Base）をimport typeに含め、未使用の基底型を除外すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/schema.ts',
      `export interface AssetRecord {
  id: string;
  name: string;
}
export type AssetViewRecord = AssetRecord;
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string };`,
    );
    project.createSourceFile(
      '/src/api/ledger-api.ts',
      `import type { ApiResult, AssetViewRecord } from '../../shared/schema';

export function listAssets(includeDeleted: boolean): ApiResult<AssetViewRecord[]> {
  return { ok: true, data: [] };
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      outDir: 'types/appsscript',
      outputFile: 'client.ts',
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { ApiResult, AssetViewRecord } from '../../shared/schema';",
    );
    expect(writtenContent).not.toContain('AssetRecord');
    expect(writtenContent).toContain(
      'listAssets(includeDeleted: boolean): ApiResult<AssetViewRecord[]>;',
    );
  });

  it('外部ファイルの直接型エイリアスと基底型の両方が使われる場合、両方ともimport typeに含めること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/schema.ts',
      `export interface AssetRecord { id: string; }
export type AssetViewRecord = AssetRecord;
export type ApiResult<T> = { ok: true; data: T };`,
    );
    project.createSourceFile(
      '/src/api/ledger-api.ts',
      `import type { ApiResult, AssetRecord, AssetViewRecord } from '../../shared/schema';

export function getRawAsset(): AssetRecord {
  return { id: '1' };
}
export function listAssets(): ApiResult<AssetViewRecord[]> {
  return { ok: true, data: [] };
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { ApiResult, AssetRecord, AssetViewRecord } from '../shared/schema';",
    );
    expect(writtenContent).toContain('getRawAsset(): AssetRecord;');
    expect(writtenContent).toContain(
      'listAssets(): ApiResult<AssetViewRecord[]>;',
    );
  });

  it('連鎖・プリミティブ・ユーティリティラップ・インデックスアクセス型エイリアス、型述語、型パラメータ制約、アロー関数を正しくimportすること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/schema.ts',
      `export interface AssetRecord { id: string; name: string; }
export type AssetViewRecord = AssetRecord;
export type ChainedView = AssetViewRecord;
export type UserId = string;
export type ReadonlyAsset = Readonly<AssetRecord>;
export type AssetId = AssetRecord['id'];`,
    );
    project.createSourceFile(
      '/src/aliases.ts',
      `import type {
  AssetId,
  AssetViewRecord,
  ChainedView,
  ReadonlyAsset,
  UserId,
} from '../shared/schema';

export function checkAliases(
  a: ChainedView,
  b: UserId,
  c: ReadonlyAsset,
): AssetId {
  return a.id;
}

export function isAsset(value: unknown): value is AssetViewRecord {
  return value != null;
}

export function withConstraint<T extends AssetViewRecord = AssetViewRecord>(
  item: T,
): T {
  return item;
}

export const arrowWithAlias = (id: UserId): ChainedView => ({
  id,
  name: 'arrow',
});

export const exprWithAlias = function (item: ReadonlyAsset): AssetId {
  return item.id;
};`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { AssetId, AssetViewRecord, ChainedView, ReadonlyAsset, UserId } from '../shared/schema';",
    );
    expect(writtenContent).toContain(
      'checkAliases(a: ChainedView, b: UserId, c: ReadonlyAsset): AssetId;',
    );
    expect(writtenContent).toContain(
      'isAsset(value: unknown): value is AssetViewRecord;',
    );
    expect(writtenContent).toContain(
      'withConstraint<T extends AssetViewRecord = AssetViewRecord>(item: T): T;',
    );
    expect(writtenContent).toContain(
      'arrowWithAlias(id: UserId): ChainedView;',
    );
    expect(writtenContent).toContain(
      'exprWithAlias(item: ReadonlyAsset): AssetId;',
    );
  });

  it('srcDir内のinterface・extends・アンダースコア末尾内部型から参照される外部型エイリアスを正しくimportすること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/schema.ts',
      `export interface AssetRecord { id: string; }
export type AssetViewRecord = AssetRecord;
export type UserId = string;`,
    );
    project.createSourceFile(
      '/src/types.ts',
      `import type { AssetViewRecord, UserId } from '../shared/schema';

export interface LedgerResponse {
  items: AssetViewRecord[];
  ownerId: UserId;
}

export interface ExtendedView extends AssetViewRecord {
  extra: boolean;
}

type InternalView_ = AssetViewRecord;
type InternalBox_ = {
  view: InternalView_;
};

export function getLedger(): LedgerResponse {
  return { items: [], ownerId: 'u1' };
}

export function getExtended(): ExtendedView {
  return { id: '1', extra: true };
}

export function getBox(): InternalBox_ {
  return { view: { id: '1' } };
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { AssetViewRecord, UserId } from '../shared/schema';",
    );
    expect(writtenContent).toContain('type InternalView_ = AssetViewRecord;');
    expect(writtenContent).toContain('type InternalBox_ = {');
    expect(writtenContent).toContain(
      'export interface ExtendedView extends AssetViewRecord {',
    );
  });

  it('node_modulesの直接型エイリアス・プリミティブ型エイリアスを関数およびsrcDir内interfaceから正しくimportすること', async () => {
    const project = new Project({
      useInMemoryFileSystem: true,
      compilerOptions: { types: [] },
    });
    const pkgPath = '/node_modules/ext-alias-pkg/package.json';
    const pkgContent = JSON.stringify({
      name: 'ext-alias-pkg',
      exports: { '.': './index.js' },
    });

    const { readFileSync, existsSync } = await import('node:fs');
    (existsSync as Mock).mockImplementation((p: string) => {
      const np = p.replace(/\\/g, '/');
      if (np.endsWith('package.json')) {
        return np === pkgPath;
      }
      return true;
    });
    (readFileSync as Mock).mockImplementation((p: string) => {
      const np = p.replace(/\\/g, '/');
      if (np === pkgPath) {
        return pkgContent;
      }
      return JSON.stringify({ name: 'mock' });
    });

    project.createSourceFile(
      '/node_modules/ext-alias-pkg/index.d.ts',
      `export interface ExtBase { x: number; }
export type ExtAlias = ExtBase;
export type ExtPrimitive = string;`,
    );
    project.createSourceFile(
      '/src/use-ext-alias.ts',
      `import type { ExtAlias, ExtPrimitive } from 'ext-alias-pkg';

export interface LocalDto {
  code: ExtPrimitive;
}

export function processExt(item: ExtAlias): LocalDto {
  return { code: String(item.x) };
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { ExtAlias, ExtPrimitive } from 'ext-alias-pkg';",
    );
    expect(writtenContent).toContain('processExt(item: ExtAlias): LocalDto;');
  });

  it('値と型が同名マージされた外部宣言（export const X + export type X）を正しくimportすること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/status.ts',
      `export const AssetStatus = {
  ACTIVE: 'active',
  ARCHIVED: 'archived',
} as const;
export type AssetStatus = (typeof AssetStatus)[keyof typeof AssetStatus];`,
    );
    project.createSourceFile(
      '/src/status-api.ts',
      `import type { AssetStatus } from '../shared/status';

export function filterByStatus(status: AssetStatus): AssetStatus {
  return status;
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { AssetStatus } from '../shared/status';",
    );
    expect(writtenContent).toContain(
      'filterByStatus(status: AssetStatus): AssetStatus;',
    );
  });

  it('別名インポート・リネーム再エクスポート・同名バレル再エクスポート・default/namespaceインポートを重複なく処理すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/schema.ts',
      `export interface AssetRecord { id: string; }
export type AssetViewRecord = AssetRecord;
export type ApiResult<T> = { ok: true; data: T };
export namespace NestedNS {
  export type InnerView = AssetRecord;
}`,
    );
    project.createSourceFile(
      '/shared/barrel.ts',
      `export type { ApiResult, AssetViewRecord, AssetRecord as RenamedRecord } from './schema';`,
    );
    project.createSourceFile(
      '/shared/default-asset.ts',
      `import type { AssetRecord } from './schema';
type DefaultAsset = AssetRecord;
export default DefaultAsset;`,
    );
    project.createSourceFile(
      '/src/reexport.ts',
      `export type { AssetRecord as InternalRenamed } from '../shared/schema';`,
    );
    project.createSourceFile(
      '/src/special-imports.ts',
      `import type { AssetViewRecord as LocalView, NestedNS } from '../shared/schema';
import type * as SchemaNS from '../shared/schema';
import type { ApiResult, AssetViewRecord, RenamedRecord } from '../shared/barrel';
import type DefaultAsset from '../shared/default-asset';
import type { InternalRenamed } from './reexport';

export function useSpecial(
  a: LocalView,
  b: RenamedRecord,
  c: DefaultAsset,
  d: SchemaNS.AssetViewRecord,
  e: NestedNS.InnerView,
  f: InternalRenamed,
): ApiResult<AssetViewRecord[]> {
  return { ok: true, data: [a] };
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { RenamedRecord } from '../shared/barrel';",
    );
    expect(writtenContent).toContain(
      "import type { default as DefaultAsset } from '../shared/default-asset';",
    );
    expect(writtenContent).toContain(
      "import type * as SchemaNS from '../shared/schema';",
    );
    expect(writtenContent).toContain(
      "import type { ApiResult, AssetRecord as InternalRenamed, AssetViewRecord, AssetViewRecord as LocalView, NestedNS } from '../shared/schema';",
    );
    // ApiResult / AssetViewRecord が重複インポートされないこと
    expect(writtenContent.match(/\bApiResult\b/g)?.length).toBe(2);
  });

  it('推論戻り値（型注釈省略）やPick展開時にもimport typeとシグネチャが整合すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/schema.ts',
      `export interface AssetRecord { id: string; name: string; }
export type AssetViewRecord = AssetRecord;`,
    );
    project.createSourceFile(
      '/src/inferred-and-pick.ts',
      `import type { AssetViewRecord } from '../shared/schema';

export function getInferredAsset() {
  const record: AssetViewRecord = { id: '1', name: 'item' };
  return record;
}

export function getPickedAsset(): Pick<AssetViewRecord, 'id'> {
  return { id: '1' };
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    // 推論戻り値は AssetRecord に解決されるため AssetRecord を import し、
    // Pick 展開で消えた AssetViewRecord は未使用 import として除外されること
    expect(writtenContent).toContain(
      "import type { AssetRecord } from '../shared/schema';",
    );
    expect(writtenContent).not.toContain('AssetViewRecord');
    expect(writtenContent).toContain('getInferredAsset(): AssetRecord;');
    expect(writtenContent).toContain('getPickedAsset(): { id: string };');
  });

  it('別名インポートされた外部型を推論戻り値・推論引数で返す場合にもimport typeが補完されること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/schema.ts',
      `export interface AssetRecord { id: string; }`,
    );
    project.createSourceFile(
      '/src/inferred-aliased.ts',
      `import type { AssetRecord as LocalAsset } from '../shared/schema';

export function getAliasedInferred(x = ({ id: '1' } as LocalAsset)) {
  const item: LocalAsset = x;
  return item;
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { AssetRecord as LocalAsset } from '../shared/schema';",
    );
    expect(writtenContent).toContain(
      'getAliasedInferred(x?: LocalAsset): LocalAsset;',
    );
  });

  it('srcDirと前方一致する別ディレクトリ（例: src-shared）を外部ファイルとして正しくimportすること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src-shared/schema.ts',
      `export interface SharedBase { id: string; }
export type SharedAlias = SharedBase;`,
    );
    project.createSourceFile(
      '/src/api.ts',
      `import type { SharedAlias } from '../src-shared/schema';

export function getShared(): SharedAlias {
  return { id: '1' };
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { SharedAlias } from '../src-shared/schema';",
    );
    expect(writtenContent).not.toContain('export type SharedAlias');
    expect(writtenContent).toContain('getShared(): SharedAlias;');
  });

  it('interface経由で参照されるunique symbol付きBrand型エイリアスの__brand宣言を欠落させないこと', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/token.ts',
      `declare const __brand: unique symbol;
export type Token = { [__brand]: true };
export interface Holder { token: Token; }
export function echo(x: Holder): Holder { return x; }`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain('declare const __brand: unique symbol;');
    expect(writtenContent).toContain(
      'export type Token = { [__brand]: true };',
    );
    expect(writtenContent).toContain(
      'export interface Holder { token: Token; }',
    );
    expect(writtenContent).toContain('echo(x: Holder): Holder;');
  });

  it('推論戻り値のプロパティ名と同名の別名インポートを未使用importとして誤出力しないこと', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/schema.ts',
      `export interface AssetRecord { id: string; }`,
    );
    project.createSourceFile(
      '/src/label.ts',
      `import type { AssetRecord as LocalAsset } from '../shared/schema';

export function getLabel() {
  const item: LocalAsset = { id: 'a' };
  return { LocalAsset: item.id };
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).not.toContain('import type {');
    expect(writtenContent).toContain('getLabel(): { LocalAsset: string; };');
  });

  it('異なる外部モジュールから同名の型を取り込む場合は黙殺せず両方出力し警告すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/external/a.ts',
      'export interface Payload { a: string; }',
    );
    project.createSourceFile(
      '/external/b.ts',
      'export interface Payload { b: number; }',
    );
    project.createSourceFile(
      '/src/apiA.ts',
      `import type { Payload } from '../external/a';
export function fA(p: Payload): void {}`,
    );
    project.createSourceFile(
      '/src/apiB.ts',
      `import type { Payload } from '../external/b';
export function fB(p: Payload): void {}`,
    );

    const { writeFileSync } = await import('node:fs');
    const { consola } = await import('consola');

    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { Payload } from '../external/a';",
    );
    expect(writtenContent).toContain(
      "import type { Payload } from '../external/b';",
    );
    expect(consola.warn).toHaveBeenCalledWith(
      expect.stringContaining("Duplicate external type import 'Payload'"),
    );
  });

  it('計算プロパティ（unique symbol）で参照される外部importを別名・リネームなし双方で保持すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/brand.ts',
      `export declare const brand: unique symbol;
export declare const aliasedBrand: unique symbol;
export declare const explicitBrand: unique symbol;`,
    );
    project.createSourceFile(
      '/src/computed-prop.ts',
      `import { brand, aliasedBrand as AliasedBrand, explicitBrand as ExplicitBrand } from '../shared/brand';

export function getInferredBrand() {
  return { [brand]: true as const };
}

export function getInferredAliasedBrand() {
  return { [AliasedBrand]: true as const };
}

export function getExplicitBrand(): { [ExplicitBrand]: true } {
  return { [ExplicitBrand]: true };
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { aliasedBrand as AliasedBrand, brand, explicitBrand as ExplicitBrand } from '../shared/brand';",
    );
    expect(writtenContent).toContain('getInferredBrand(): { [brand]: true; };');
    expect(writtenContent).toContain(
      'getInferredAliasedBrand(): { [AliasedBrand]: true; };',
    );
    expect(writtenContent).toContain(
      'getExplicitBrand(): { [ExplicitBrand]: true };',
    );
  });

  it('異なるバレル経由で同一の型を指す同じ別名importを1つに統合し警告を出さないこと', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/model.ts',
      'export interface Model { id: string; }',
    );
    project.createSourceFile(
      '/shared/a.ts',
      "export type { Model } from './model';",
    );
    project.createSourceFile(
      '/shared/b.ts',
      "export type { Model } from './model';",
    );
    project.createSourceFile(
      '/src/apiA.ts',
      `import type { Model as LocalModel } from '../shared/a';
export function fA(m: LocalModel): void {}`,
    );
    project.createSourceFile(
      '/src/apiB.ts',
      `import type { Model as LocalModel } from '../shared/b';
export function fB(m: LocalModel): void {}`,
    );

    const { writeFileSync } = await import('node:fs');
    const { consola } = await import('consola');

    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { Model as LocalModel } from '../shared/a';",
    );
    expect(writtenContent).not.toContain(
      "import type { Model as LocalModel } from '../shared/b';",
    );
    expect(consola.warn).not.toHaveBeenCalled();
  });

  it('推論型テキストの照合で関数の型パラメータ名にシャドウされた別名importを誤出力しないこと', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/schema.ts',
      'export interface Foo { id: string; }',
    );
    project.createSourceFile(
      '/src/shadowed-type-param.ts',
      `import type { Foo as T } from '../shared/schema';
declare const y: unknown;
export function g<T>(x = y as T) {
  return x;
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).not.toContain('import type {');
    expect(writtenContent).toContain('g<T>(x?: T): T;');
  });

  it('typeof参照される外部値（const・関数・別名・default・namespace）をimport typeに含め、組み込み値や同関数引数は除外すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/config.ts',
      `export const extObj = { a: 1, nested: { b: 'ok' } } as const;
export function extFn(x: string): number { return x.length; }
const defaultCfg = { enabled: true } as const;
export default defaultCfg;`,
    );
    project.createSourceFile(
      '/src/use-typeof.ts',
      `import defaultCfg, { extObj, extFn, extObj as MyExtObj } from '../shared/config';
import * as CfgNS from '../shared/config';

export function useExternalValues(
  a: typeof extObj,
  b: typeof extObj.nested,
  c: typeof MyExtObj,
  d: typeof defaultCfg,
  e: typeof CfgNS.extObj,
  localArg: number,
  sameArg: typeof localArg,
  mathRef: typeof Math,
): typeof extFn {
  return extFn;
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type * as CfgNS from '../shared/config';",
    );
    expect(writtenContent).toContain(
      "import type { default as defaultCfg, extFn, extObj, extObj as MyExtObj } from '../shared/config';",
    );
    expect(writtenContent).not.toContain('import type { Math }');
    expect(writtenContent).not.toContain('import type { localArg }');
    expect(writtenContent).toContain('a: typeof extObj');
    expect(writtenContent).toContain('b: typeof extObj.nested');
    expect(writtenContent).toContain('): typeof extFn;');
  });

  it('型パラメータと同名でも推論型のtypeof・計算プロパティ・名前空間修飾が参照する外部importを保持すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/values.ts',
      `export function value(n: number): string { return String(n); }
export default function defaultFn(n: number): string { return String(n); }
export interface Item { id: string; }`,
    );
    project.createSourceFile(
      '/shared/ns.ts',
      `export interface Item { id: string; }`,
    );
    project.createSourceFile(
      '/shared/brand.ts',
      `export declare const brand: unique symbol;`,
    );
    project.createSourceFile(
      '/src/shadowed-value-ref.ts',
      `import { value as T } from '../shared/values';
import U from '../shared/values';
import * as V from '../shared/values';
import { brand as B } from '../shared/brand';
import type * as N from '../shared/ns';

export function retAliased<T>(x: T) {
  return { x, fn: T };
}

export function paramAliased<T>(x: T, cb = T) {
  return { x, cb };
}

export function retDefault<U>(x: U) {
  return { x, fn: U };
}

export function retNamespace<V>(x: V) {
  return { x, ns: V };
}

export function retComputed<B>(x: B) {
  return { [B]: x };
}

export function retQualifiedNs<N>(x: N) {
  const item: N.Item = { id: '1' };
  return { x, item };
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { brand as B } from '../shared/brand';",
    );
    expect(writtenContent).toContain("import type * as N from '../shared/ns';");
    expect(writtenContent).toContain(
      "import type * as V from '../shared/values';",
    );
    expect(writtenContent).toContain(
      "import type { default as U, value as T } from '../shared/values';",
    );
    expect(writtenContent).toContain(
      'retAliased<T>(x: T): { x: T; fn: typeof T; };',
    );
    expect(writtenContent).toContain(
      'paramAliased<T>(x: T, cb?: typeof T): { x: T; cb: typeof T; };',
    );
    expect(writtenContent).toContain(
      'retDefault<U>(x: U): { x: U; fn: typeof U; };',
    );
    expect(writtenContent).toContain(
      'retNamespace<V>(x: V): { x: V; ns: typeof V; };',
    );
    expect(writtenContent).toContain('retComputed<B>(x: B): { [B]: B; };');
    expect(writtenContent).toContain(
      'retQualifiedNs<N>(x: N): { x: N; item: N.Item; };',
    );
  });

  it('通常名の外部関数を推論戻り値・推論引数・内部/外部バレル経由・型パラメータ同名でtypeof参照する場合もimportを生成すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/ext.ts',
      `export function directFn(x: string): number { return x.length; }
export function viaInternalFn(x: string): number { return x.length; }
export function viaExtBarrelFn(x: string): number { return x.length; }
export function T(x: string): number { return x.length; }`,
    );
    project.createSourceFile(
      '/shared/barrel.ts',
      `export { viaExtBarrelFn } from './ext';`,
    );
    project.createSourceFile(
      '/src/reexport.ts',
      `export { viaInternalFn } from '../shared/ext';`,
    );
    project.createSourceFile(
      '/src/inferred-unrenamed.ts',
      `import { directFn, T } from '../shared/ext';
import { viaExtBarrelFn } from '../shared/barrel';
import { viaInternalFn } from './reexport';

export function getDirectFn() {
  return directFn;
}

export function useDirectFn(cb = directFn) {
  return cb('ok');
}

export function getViaInternal() {
  return viaInternalFn;
}

export function getViaExtBarrel() {
  return viaExtBarrelFn;
}

export function withShadowedUnrenamed<T>(x: T) {
  return { x, fn: T };
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { T, directFn, viaExtBarrelFn, viaInternalFn } from '../shared/ext';",
    );
    expect(writtenContent).toContain('getDirectFn(): typeof directFn;');
    expect(writtenContent).toContain(
      'useDirectFn(cb?: typeof directFn): number;',
    );
    expect(writtenContent).toContain('getViaInternal(): typeof viaInternalFn;');
    expect(writtenContent).toContain(
      'getViaExtBarrel(): typeof viaExtBarrelFn;',
    );
    expect(writtenContent).toContain(
      'withShadowedUnrenamed<T>(x: T): { x: T; fn: typeof T; };',
    );
  });

  it('srcDir外のグローバル宣言ファイルおよびモジュール内declare globalの型・値をimport対象から除外し、通常exportは保持すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/ambient/globals.d.ts',
      `declare const APP_REV: number;
declare const GLOBAL_BRAND: unique symbol;
interface GlobalConfig { env: string; }`,
    );
    project.createSourceFile(
      '/ambient/augment.d.ts',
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
      '/shared/mixed.ts',
      `export interface ExportedDto { id: string; }
export function exportedHelper(v: string): number { return v.length; }
declare global {
  const MIXED_GLOBAL: number;
  interface MixedGlobalType { flag: boolean; }
}`,
    );
    project.createSourceFile(
      '/src/use-globals.ts',
      `import { exportedHelper, type ExportedDto } from '../shared/mixed';

export function useGlobals(
  cfg: GlobalConfig,
  aug: AugConfig,
  info: AugNS.Info,
  dto: ExportedDto,
  mixed: MixedGlobalType,
): {
  rev: typeof APP_REV;
  augRev: typeof AUG_REV;
  nsVer: typeof AugNS.VERSION;
  brand: { [GLOBAL_BRAND]: true };
  mixedRev: typeof MIXED_GLOBAL;
  helper: typeof exportedHelper;
} {
  void cfg;
  void aug;
  void info;
  void dto;
  void mixed;
  return {
    rev: APP_REV,
    augRev: AUG_REV,
    nsVer: AugNS.VERSION,
    brand: { [GLOBAL_BRAND]: true },
    mixedRev: MIXED_GLOBAL,
    helper: exportedHelper,
  };
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { ExportedDto, exportedHelper } from '../shared/mixed';",
    );
    expect(writtenContent).not.toContain('../ambient/globals');
    expect(writtenContent).not.toContain('../ambient/augment');
    expect(writtenContent).not.toMatch(/import type[^;]*MIXED_GLOBAL/);
    expect(writtenContent).not.toMatch(/import type[^;]*MixedGlobalType/);
    expect(writtenContent).toContain('rev: typeof APP_REV;');
    expect(writtenContent).toContain('augRev: typeof AUG_REV;');
    expect(writtenContent).toContain('nsVer: typeof AugNS.VERSION;');
  });

  it('quiet: true（CLI watch / Vite相当）でも異なる外部モジュール間の同名型衝突警告を出力すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/external/a.ts',
      'export interface QuietCollision { a: string; }',
    );
    project.createSourceFile(
      '/external/b.ts',
      'export interface QuietCollision { b: number; }',
    );
    project.createSourceFile(
      '/src/qa.ts',
      `import type { QuietCollision } from '../external/a';
export function qA(p: QuietCollision): void { void p; }`,
    );
    project.createSourceFile(
      '/src/qb.ts',
      `import type { QuietCollision } from '../external/b';
export function qB(p: QuietCollision): void { void p; }`,
    );

    const { consola } = await import('consola');

    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
      quiet: true,
    });

    expect(consola.info).not.toHaveBeenCalled();
    expect(consola.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        "Duplicate external type import 'QuietCollision'",
      ),
    );
  });

  it('内部バレル経由で外部モジュールの別名export（export { Priv as Pub } / export default）を取り込む場合、非公開宣言名ではなく公開export名をimportすること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/ext.ts',
      `interface Priv { id: string; }
function privFn(s: string): number { return s.length; }
function defFn(n: number): string { return String(n); }
export type { Priv as Pub };
export { privFn as pubFn };
export default defFn;`,
    );
    project.createSourceFile(
      '/src/barrel.ts',
      `export type { Pub } from '../shared/ext';
export { pubFn, default as myDef } from '../shared/ext';`,
    );
    project.createSourceFile(
      '/src/use-internal-barrel.ts',
      `import type { Pub, Pub as L } from './barrel';
import { myDef, pubFn } from './barrel';

export function annotatedAlias(x: L): L {
  return x;
}

export function annotatedUnaliased(x: Pub): Pub {
  return x;
}

export function inferredAlias() {
  const x: L = { id: '1' };
  return x;
}

export function inferredValues() {
  return { pubFn, myDef };
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { Pub, Pub as L, default as myDef, pubFn } from '../shared/ext';",
    );
    expect(writtenContent).not.toContain('Priv');
    expect(writtenContent).not.toContain('privFn');
    expect(writtenContent).not.toContain('defFn');
  });

  it('推論された関数型・条件型inferの内側で束縛される型パラメータと同名の外部importを誤出力せず、制約・外側参照・内側typeofは保持すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/ext.ts',
      `export interface Item { id: string; }
export interface ConstraintItem { tag: string; }
export interface U { name: string; }
export interface V { count: number; }
export function fn(s: string): number { return s.length; }`,
    );
    project.createSourceFile(
      '/src/inner-scope.ts',
      `import {
  fn as ShadowedFn,
  type ConstraintItem,
  type Item,
  type U,
  type V,
} from '../shared/ext';

export function innerShadowOnly() {
  const sample: Item = { id: 'x' };
  void sample;
  return <Item>(x: Item) => x;
}

export function innerConstraintOuter() {
  return <T extends ConstraintItem>(x: T) => x;
}

export function innerShadowWithTypeof() {
  return <ShadowedFn>(x: ShadowedFn) => ({ x, fn: ShadowedFn });
}

export function innerInferOnly() {
  const sample: U = { name: 'a' };
  void sample;
  return {} as <T>(v: T) => T extends Array<infer U> ? U : never;
}

export function innerInferWithOuterFalse() {
  return {} as <T>(v: T) => T extends Array<infer V> ? V : V;
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { ConstraintItem, V, fn as ShadowedFn } from '../shared/ext';",
    );
    expect(writtenContent).not.toMatch(/import type[^;]*\bItem\b/);
    expect(writtenContent).not.toMatch(/import type[^;]*\bU\b/);
  });

  it('内部バレル経由のdefault再公開（export { default } / export type { default }）を型注釈・推論戻り値・関数typeofで正しくimportすること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/default-type.ts',
      `interface DefaultModel { id: string; }
export default DefaultModel;`,
    );
    project.createSourceFile(
      '/shared/default-fn.ts',
      `export default function defaultFn(s: string): number { return s.length; }`,
    );
    project.createSourceFile(
      '/src/barrel-default.ts',
      `export type { default } from '../shared/default-type';`,
    );
    project.createSourceFile(
      '/src/barrel-default-fn.ts',
      `export { default } from '../shared/default-fn';`,
    );
    project.createSourceFile(
      '/src/use-barrel-default.ts',
      `import type X from './barrel-default';
import defFnAlias from './barrel-default-fn';

export function useAnnotatedDefault(x: X): X {
  return x;
}

export function useInferredDefault() {
  const value: X = { id: '1' };
  return value;
}

export function useInferredDefaultFn() {
  return defFnAlias;
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { default as X } from '../shared/default-type';",
    );
    expect(writtenContent).toContain(
      "import type { default as defFnAlias } from '../shared/default-fn';",
    );
    expect(writtenContent).toContain('useAnnotatedDefault(x: X): X;');
    expect(writtenContent).toContain('useInferredDefault(): X;');
    expect(writtenContent).toContain(
      'useInferredDefaultFn(): typeof defFnAlias;',
    );
  });

  it('文字列リテラルexport名は通常識別子名と共存する場合に識別子名を優先し、非識別子名のみ・直接importでも引用符付きで出力すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/with-ident.ts',
      `export type { Model as "foo-bar" };
export interface Model { id: string; }`,
    );
    project.createSourceFile(
      '/shared/str-only.ts',
      `interface Priv { code: number; }
export type { Priv as "baz-qux" };`,
    );
    project.createSourceFile(
      '/shared/direct-str.ts',
      `interface DirectPriv { ok: boolean; }
export type { DirectPriv as "a as \\"b\\"" };`,
    );
    project.createSourceFile(
      '/src/barrel-str.ts',
      `export type { Model as PublicModel } from '../shared/with-ident';
export type { "baz-qux" as PublicStrOnly } from '../shared/str-only';`,
    );
    project.createSourceFile(
      '/src/use-str-exports.ts',
      `import type { PublicModel as LocalModel, PublicStrOnly as LocalStrOnly } from './barrel-str';
import type { "a as \\"b\\"" as LocalDirect } from '../shared/direct-str';

export function usePreferIdent(x: LocalModel): LocalModel {
  return x;
}

export function useStrOnly(x: LocalStrOnly): LocalStrOnly {
  return x;
}

export function useDirectInferred() {
  const value: LocalDirect = { ok: true };
  return value;
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { Model as LocalModel } from '../shared/with-ident';",
    );
    expect(writtenContent).toContain(
      `import type { "baz-qux" as LocalStrOnly } from '../shared/str-only';`,
    );
    expect(writtenContent).toContain(
      `import type { "a as \\"b\\"" as LocalDirect } from '../shared/direct-str';`,
    );
    expect(writtenContent).not.toContain('foo-bar');
  });

  it('既定exportのみ・別名exportのみの外部型やnode_modules型で、ローカル名が宣言名と同名でも正しい公開export名をimportすること', async () => {
    const project = new Project({
      useInMemoryFileSystem: true,
      compilerOptions: { types: [] },
    });
    const pkgContents = new Map<string, string>([
      [
        '/node_modules/def-pkg/package.json',
        JSON.stringify({ name: 'def-pkg', types: './index.d.ts' }),
      ],
      [
        '/node_modules/ren-pkg/package.json',
        JSON.stringify({ name: 'ren-pkg', types: './index.d.ts' }),
      ],
    ]);

    const { readFileSync, existsSync } = await import('node:fs');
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

    project.createSourceFile(
      '/shared/default-only.ts',
      `type Foo = { id: string };
export default Foo;`,
    );
    project.createSourceFile(
      '/shared/renamed-only.ts',
      `interface Bar { id: string; }
export type { Bar as Pub };`,
    );
    project.createSourceFile(
      '/node_modules/def-pkg/index.d.ts',
      `declare class PkgFoo { id: string; }
export default PkgFoo;`,
    );
    project.createSourceFile(
      '/node_modules/ren-pkg/index.d.ts',
      `interface InternalBar { id: string; }
export type { InternalBar as PublicBar };`,
    );
    project.createSourceFile(
      '/src/use-decl-name-collision.ts',
      `import type Foo from '../shared/default-only';
import type { Pub as Bar } from '../shared/renamed-only';
import PkgFoo from 'def-pkg';
import type { PublicBar as InternalBar } from 'ren-pkg';

export function useAll(
  a: Foo,
  b: Bar,
  c: PkgFoo,
  d: InternalBar,
): [Foo, Bar, PkgFoo, InternalBar] {
  return [a, b, c, d];
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { default as PkgFoo } from 'def-pkg';",
    );
    expect(writtenContent).toContain(
      "import type { PublicBar as InternalBar } from 'ren-pkg';",
    );
    expect(writtenContent).toContain(
      "import type { default as Foo } from '../shared/default-only';",
    );
    expect(writtenContent).toContain(
      "import type { Pub as Bar } from '../shared/renamed-only';",
    );
  });

  it('node_modulesパッケージ入口（index.d.ts / exports）が別ファイルのdefaultや名前付きexportを再公開する場合、入口ファイルの公開export名を解決すること', async () => {
    const { ModuleResolutionKind } = await import('ts-morph');
    const project = new Project({
      useInMemoryFileSystem: true,
      compilerOptions: {
        moduleResolution: ModuleResolutionKind.Node16,
        types: [],
      },
    });
    const pkgContents = new Map<string, string>([
      [
        '/node_modules/reexport-named-pkg/package.json',
        JSON.stringify({ name: 'reexport-named-pkg', types: './index.d.ts' }),
      ],
      [
        '/node_modules/reexport-default-pkg/package.json',
        JSON.stringify({
          name: 'reexport-default-pkg',
          types: './index.d.ts',
        }),
      ],
      [
        '/node_modules/entry-default-pkg/package.json',
        JSON.stringify({
          name: 'entry-default-pkg',
          types: './index.d.ts',
        }),
      ],
      [
        '/node_modules/subpath-reexport-pkg/package.json',
        JSON.stringify({
          name: 'subpath-reexport-pkg',
          exports: {
            './sub': { types: './dist/sub.d.ts' },
          },
        }),
      ],
    ]);

    const { readFileSync, existsSync } = await import('node:fs');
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
      project.createSourceFile(pkgJsonPath, content);
    }

    project.createSourceFile(
      '/node_modules/reexport-named-pkg/impl.d.ts',
      `declare class NamedFoo { id: string; }\nexport default NamedFoo;`,
    );
    project.createSourceFile(
      '/node_modules/reexport-named-pkg/index.d.ts',
      `export { default as NamedFoo } from './impl';`,
    );

    project.createSourceFile(
      '/node_modules/reexport-default-pkg/impl.d.ts',
      `export interface AsDefaultFoo { id: string; }`,
    );
    project.createSourceFile(
      '/node_modules/reexport-default-pkg/index.d.ts',
      `export { AsDefaultFoo as default } from './impl';`,
    );

    project.createSourceFile(
      '/node_modules/entry-default-pkg/index.d.ts',
      `declare class EntryDefaultFoo { id: string; }\nexport default EntryDefaultFoo;`,
    );

    project.createSourceFile(
      '/node_modules/subpath-reexport-pkg/dist/impl.d.ts',
      `declare class SubFoo { id: string; }\nexport default SubFoo;`,
    );
    project.createSourceFile(
      '/node_modules/subpath-reexport-pkg/dist/sub.d.ts',
      `export { default as SubFoo } from './impl';`,
    );

    project.createSourceFile(
      '/src/use-pkg-entries.ts',
      `import type { NamedFoo } from 'reexport-named-pkg';
import type AsDefaultFoo from 'reexport-default-pkg';
import EntryDefaultFoo from 'entry-default-pkg';
import type { SubFoo } from 'subpath-reexport-pkg/sub';

export function useEntries(
  a: NamedFoo,
  b: AsDefaultFoo,
  c: EntryDefaultFoo,
  d: SubFoo,
): [NamedFoo, AsDefaultFoo, EntryDefaultFoo, SubFoo] {
  return [a, b, c, d];
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { NamedFoo } from 'reexport-named-pkg';",
    );
    expect(writtenContent).toContain(
      "import type { default as AsDefaultFoo } from 'reexport-default-pkg';",
    );
    expect(writtenContent).toContain(
      "import type { default as EntryDefaultFoo } from 'entry-default-pkg';",
    );
    expect(writtenContent).toContain(
      "import type { SubFoo } from 'subpath-reexport-pkg/sub';",
    );
  });

  it('node_modulesパッケージのexportsが.js/.mjs/.cjsを指す場合、型宣言ファイル（.d.ts/.d.mts/.d.cts）を実装ファイルより先に探索し、無ければ実装へフォールバックすること', async () => {
    const { ModuleResolutionKind } = await import('ts-morph');
    const project = new Project({
      useInMemoryFileSystem: true,
      compilerOptions: {
        moduleResolution: ModuleResolutionKind.Node16,
        allowJs: true,
        noEmit: true,
        types: [],
      },
    });
    const pkgContents = new Map<string, string>([
      [
        '/node_modules/dual-js-pkg/package.json',
        JSON.stringify({ name: 'dual-js-pkg', exports: { '.': './index.js' } }),
      ],
      [
        '/node_modules/dual-mjs-pkg/package.json',
        JSON.stringify({
          name: 'dual-mjs-pkg',
          exports: { '.': './index.mjs' },
        }),
      ],
      [
        '/node_modules/dual-cjs-pkg/package.json',
        JSON.stringify({
          name: 'dual-cjs-pkg',
          exports: { '.': './index.cjs' },
        }),
      ],
      [
        '/node_modules/js-only-pkg/package.json',
        JSON.stringify({ name: 'js-only-pkg', exports: { '.': './index.js' } }),
      ],
    ]);

    const { readFileSync, existsSync } = await import('node:fs');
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
      project.createSourceFile(pkgJsonPath, content);
    }

    project.createSourceFile(
      '/node_modules/dual-js-pkg/index.d.ts',
      `declare class JsFoo { id: string }\nexport default JsFoo;`,
    );
    project.createSourceFile(
      '/node_modules/dual-js-pkg/index.js',
      `export default class JsFoo { id = 'x' }`,
    );

    project.createSourceFile(
      '/node_modules/dual-mjs-pkg/index.d.mts',
      `declare class MjsBar { id: string }\nexport default MjsBar;`,
    );
    project.createSourceFile(
      '/node_modules/dual-mjs-pkg/index.mjs',
      `export default class MjsBar { id = 'x' }`,
    );

    project.createSourceFile(
      '/node_modules/dual-cjs-pkg/index.d.cts',
      `declare class CjsBaz { id: string }\nexport default CjsBaz;`,
    );
    project.createSourceFile(
      '/node_modules/dual-cjs-pkg/index.cjs',
      `module.exports = class CjsBaz { id = 'x' };`,
    );

    project.createSourceFile(
      '/node_modules/js-only-pkg/index.js',
      `export default class JsOnlyQux { id = 'x' }`,
    );

    project.createSourceFile(
      '/src/use-dual-entries.ts',
      `import JsFoo from 'dual-js-pkg';
import MjsBar from 'dual-mjs-pkg';
import CjsBaz from 'dual-cjs-pkg';
import JsOnlyQux from 'js-only-pkg';

export function useDual(
  a: JsFoo,
  b: MjsBar,
  c: CjsBaz,
  d: JsOnlyQux,
): [JsFoo, MjsBar, CjsBaz, JsOnlyQux] {
  return [a, b, c, d];
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];

    expect(writtenContent).toContain(
      "import type { default as JsFoo } from 'dual-js-pkg';",
    );
    expect(writtenContent).toContain(
      "import type { default as MjsBar } from 'dual-mjs-pkg';",
    );
    expect(writtenContent).toContain(
      "import type { default as CjsBaz } from 'dual-cjs-pkg';",
    );
    expect(writtenContent).toContain(
      "import type { default as JsOnlyQux } from 'js-only-pkg';",
    );
  });

  it('GoogleAppsScript.Base.Date をクライアント向け出力で標準 Date に正規化すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/types/gas-date.d.ts',
      `declare namespace GoogleAppsScript {
  namespace Base {
    interface Date {
      toISOString(): string;
      getTime(): number;
    }
  }
}
declare const __brand: unique symbol;
type JsonString<T> = string & { [__brand]: T };`,
    );
    project.createSourceFile(
      '/src/date-normalize.ts',
      `export interface FileMeta {
  updatedAt: GoogleAppsScript.Base.Date;
}
export function getMeta(): JsonString<FileMeta> {
  return '' as JsonString<FileMeta>;
}
export function getDirectDate(): GoogleAppsScript.Base.Date {
  return {} as GoogleAppsScript.Base.Date;
}`,
    );

    const { writeFileSync } = await import('node:fs');
    const { consola } = await import('consola');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];
    expect(writtenContent).toContain('updatedAt: Date;');
    expect(writtenContent).toContain('getDirectDate(): Date;');
    expect(writtenContent).not.toContain('GoogleAppsScript.Base.Date');
    expect(consola.warn).toHaveBeenCalledWith(
      expect.stringContaining('[unserialized-type]'),
    );
    expect(consola.warn).not.toHaveBeenCalledWith(
      expect.stringContaining('[gas-native-object]'),
    );
  });

  it('check: true でファイル書き込みを行わず最新性チェック（一致・CRLF正規化・欠落・差分）を判定すること', async () => {
    const { existsSync, mkdirSync, readFileSync, writeFileSync } = await import(
      'node:fs'
    );
    const { GasnukiValidationError } = await import(
      '../../src/modules/diagnostics'
    );

    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/hello.ts',
      'export function hello(name: string): string { return name; }',
    );

    // 1. まず通常生成で出力内容を取得
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });
    const expectedOutput = (writeFileSync as Mock).mock.calls[0][1] as string;
    vi.clearAllMocks();

    // 2. 一致（CRLF 正規化込み）なら書き込みなしで通過
    (existsSync as Mock).mockReturnValue(true);
    (readFileSync as Mock).mockImplementation((p: string) =>
      p.endsWith('appsscript.ts') ? expectedOutput.replace(/\n/g, '\r\n') : '',
    );
    await expect(
      generateAppsScriptTypes({
        ...opts,
        projectInstance: project,
        check: true,
      }),
    ).resolves.toBeUndefined();
    expect(writeFileSync).not.toHaveBeenCalled();
    expect(mkdirSync).not.toHaveBeenCalled();

    // 3. 差分ありなら GasnukiValidationError(kind='check') をスロー
    (readFileSync as Mock).mockImplementation((p: string) =>
      p.endsWith('appsscript.ts') ? '// stale file' : '',
    );
    await expect(
      generateAppsScriptTypes({
        ...opts,
        projectInstance: project,
        check: true,
      }),
    ).rejects.toMatchObject({
      name: GasnukiValidationError.name,
      kind: 'check',
    });
    expect(writeFileSync).not.toHaveBeenCalled();

    // 4. ファイル欠落なら GasnukiValidationError(kind='check') をスロー
    (existsSync as Mock).mockReturnValue(false);
    await expect(
      generateAppsScriptTypes({
        ...opts,
        projectInstance: project,
        check: true,
      }),
    ).rejects.toMatchObject({
      name: GasnukiValidationError.name,
      kind: 'check',
    });
    expect(mkdirSync).not.toHaveBeenCalled();
  });

  it('strict: true で境界診断違反がある場合に既存ファイルを上書きせず GasnukiValidationError(kind=diagnostics) をスローすること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/strict-fail.ts',
      'export function badDate(): Date { return new Date(); }',
    );
    const { writeFileSync, mkdirSync } = await import('node:fs');
    const { GasnukiValidationError } = await import(
      '../../src/modules/diagnostics'
    );
    vi.clearAllMocks();

    await expect(
      generateAppsScriptTypes({
        ...opts,
        projectInstance: project,
        strict: true,
        cache: false,
      }),
    ).rejects.toMatchObject({
      name: GasnukiValidationError.name,
      kind: 'diagnostics',
    });
    expect(writeFileSync).not.toHaveBeenCalled();
    expect(mkdirSync).not.toHaveBeenCalled();
  });

  it('GoogleAppsScript.Base.Date を含む文字列リテラル型や別名前空間参照を誤置換しないこと', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/types/gas-stubs.d.ts',
      `
declare namespace GoogleAppsScript {
  namespace Base {
    interface Date { toISOString(): string; }
  }
}
declare namespace Custom {
  namespace GoogleAppsScript {
    namespace Base {
      interface Date { raw: string; }
    }
  }
}
`,
    );
    project.createSourceFile(
      '/src/literal-date.ts',
      `
export type Label = 'GoogleAppsScript.Base.Date';
export interface Payload {
  label: Label;
  at: GoogleAppsScript.Base.Date;
  custom: Custom.GoogleAppsScript.Base.Date;
}
export function getPayload(): Payload {
  return {} as Payload;
}
`,
    );

    const { writeFileSync } = await import('node:fs');
    vi.clearAllMocks();
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1] as string;
    expect(writtenContent).toContain(
      "export type Label = 'GoogleAppsScript.Base.Date';",
    );
    expect(writtenContent).toContain('at: Date;');
    expect(writtenContent).toContain(
      'custom: Custom.GoogleAppsScript.Base.Date;',
    );
  });

  it('カンマやオブジェクト型を含む引数型と型パラメーター制約・既定型の GoogleAppsScript.Base.Date を正規化すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/types/gas-stubs.d.ts',
      `
declare namespace GoogleAppsScript {
  namespace Base {
    interface Date { toISOString(): string; }
  }
}
declare const __brand: unique symbol;
type JsonString<T> = string & { [__brand]: T };
`,
    );
    project.createSourceFile(
      '/src/complex-params.ts',
      `
export function saveMap(
  data: JsonString<Record<string, GoogleAppsScript.Base.Date>>,
  opts: { label: 'GoogleAppsScript.Base.Date'; at: GoogleAppsScript.Base.Date },
): void {}

export function identityDate<
  T extends GoogleAppsScript.Base.Date = GoogleAppsScript.Base.Date,
>(value: T): T {
  return value;
}
`,
    );

    const { writeFileSync } = await import('node:fs');
    vi.clearAllMocks();
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1] as string;
    expect(writtenContent).toContain(
      "saveMap(data: JsonString<Record<string, Date>>, opts: { label: 'GoogleAppsScript.Base.Date'; at: Date }): void;",
    );
    expect(writtenContent).toContain(
      'identityDate<T extends Date = Date>(value: T): T;',
    );
    expect(writtenContent).not.toContain(
      'Record<string, GoogleAppsScript.Base.Date>',
    );
  });

  it('型パラメーターの制約・既定型に含まれる import() 型および文字列リテラルを破壊しないこと', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/node_modules/dto-package/index.d.ts',
      'export interface Payload { id: string; }',
    );
    project.createSourceFile(
      '/src/tp-import.ts',
      `
export function ping<
  T extends import("dto-package").Payload = import("dto-package").Payload,
  L extends 'import("dto-package").Payload' = 'import("dto-package").Payload',
>(label: L): void {}
`,
    );

    const { writeFileSync } = await import('node:fs');
    vi.clearAllMocks();
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1] as string;
    expect(writtenContent).toContain(
      'T extends import("dto-package").Payload = import("dto-package").Payload',
    );
    expect(writtenContent).toContain(
      'L extends \'import("dto-package").Payload\' = \'import("dto-package").Payload\'',
    );
  });

  it('check: true 単体では境界診断警告があっても差分がなければ成功し、--strict 併用時は失敗すること', async () => {
    const { existsSync, readFileSync, writeFileSync } = await import('node:fs');
    const { consola } = await import('consola');

    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/warn-only.ts',
      'export function getDate(): Date { return new Date(); }',
    );

    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });
    const expectedOutput = (writeFileSync as Mock).mock.calls[0][1] as string;
    vi.clearAllMocks();

    (existsSync as Mock).mockReturnValue(true);
    (readFileSync as Mock).mockImplementation((p: string) =>
      p.endsWith('appsscript.ts') ? expectedOutput : '',
    );

    await expect(
      generateAppsScriptTypes({
        ...opts,
        projectInstance: project,
        check: true,
      }),
    ).resolves.toBeUndefined();
    expect(consola.warn).toHaveBeenCalledWith(
      expect.stringContaining('[unserialized-type]'),
    );

    await expect(
      generateAppsScriptTypes({
        ...opts,
        projectInstance: project,
        check: true,
        strict: true,
      }),
    ).rejects.toMatchObject({ kind: 'diagnostics' });
  });

  it('生成ファイル冒頭に Linter/Formatter ignore 宣言を出力し、@ts-nocheck は含めないこと', async () => {
    const { writeFileSync } = await import('node:fs');

    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/header-check.ts',
      'export function ping(): string { return "pong"; }',
    );

    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1] as string;
    expect(
      writtenContent.startsWith(
        [
          '/** biome-ignore-all lint: generated file */',
          '/** biome-ignore-all format: generated file */',
          '/* eslint-disable */',
          '/* oxlint-disable */',
          '',
          '// Auto-generated by gasnuki',
          '// Do NOT edit this file manually.',
        ].join('\n'),
      ),
    ).toBe(true);
    expect(writtenContent).not.toContain('@ts-nocheck');
  });

  it('strictRunTypes の切り替えで clientside 型が切り替わり、キャッシュも分離されること', async () => {
    const { existsSync, writeFileSync } = await import('node:fs');

    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/strict-run.ts',
      'export function ping(): string { return "pong"; }',
    );

    const uniqueOpts = {
      ...opts,
      outputFile: 'appsscript-strict-run-test.ts',
    };

    await generateAppsScriptTypes({
      ...uniqueOpts,
      projectInstance: project,
      cache: true,
      strictRunTypes: false,
    });
    expect(writeFileSync).toHaveBeenCalledTimes(1);
    expect((writeFileSync as Mock).mock.calls[0][1]).toContain(
      '// clientside types',
    );

    (existsSync as Mock).mockReturnValue(true);

    // strictRunTypes が false → true に変わったらキャッシュヒットせず再生成されること
    await generateAppsScriptTypes({
      ...uniqueOpts,
      projectInstance: project,
      cache: true,
      strictRunTypes: true,
    });
    expect(writeFileSync).toHaveBeenCalledTimes(2);
    expect((writeFileSync as Mock).mock.calls[1][1]).toContain(
      '// clientside strict types',
    );

    // cache: false で通常版を上書きした場合、既存キャッシュが破棄され次の cache: true (strict) で再生成されること
    await generateAppsScriptTypes({
      ...uniqueOpts,
      projectInstance: project,
      cache: false,
      strictRunTypes: false,
    });
    expect(writeFileSync).toHaveBeenCalledTimes(3);
    expect((writeFileSync as Mock).mock.calls[2][1]).toContain(
      '// clientside types',
    );

    await generateAppsScriptTypes({
      ...uniqueOpts,
      projectInstance: project,
      cache: true,
      strictRunTypes: true,
    });
    expect(writeFileSync).toHaveBeenCalledTimes(4);
    expect((writeFileSync as Mock).mock.calls[3][1]).toContain(
      '// clientside strict types',
    );
  });

  it('残余引数・デフォルト引数・後続必須引数ありのデフォルト引数が正しく型生成されること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/params.ts',
      `const noop = () => {};
export function withRest(first: number, ...values: string[]): string {
  return first + values.join(',');
}
export function withDefault(limit = 10, label: string = 'all'): string {
  return \`\${label}:\${limit}\`;
}
export function withDefaultBeforeRequired(
  a = 10,
  b: string,
  c: number | undefined = 5,
  d: boolean,
): string {
  return \`\${a}-\${b}-\${c}-\${d}\`;
}
export function withFnDefaultBeforeRequired(
  cb: () => void = noop,
  tag: string,
): string {
  cb();
  return tag;
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];
    expect(writtenContent).toContain(
      'withRest(first: number, ...values: string[]): string;',
    );
    expect(writtenContent).toContain(
      'withDefault(limit?: number, label?: string): string;',
    );
    expect(writtenContent).toContain(
      'withDefaultBeforeRequired(a: number | undefined, b: string, c: number | undefined, d: boolean): string;',
    );
    expect(writtenContent).toContain(
      'withFnDefaultBeforeRequired(cb: (() => void) | undefined, tag: string): string;',
    );
  });

  it('cleanTypeが文字列リテラル型内のimport("...").表記を破壊しないこと', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/literal-import.ts',
      `export type ImportLikeLiteral = 'import("foo").Bar' | "import('baz').default.Qux";
export function getLiteral(): ImportLikeLiteral {
  return 'import("foo").Bar';
}
export function getDirectLiteral(
  input: 'import("foo").Bar' | "import('baz').default.Qux",
): 'import("foo").Bar' {
  return input === 'import("foo").Bar' ? input : 'import("foo").Bar';
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];
    expect(writtenContent).toContain(
      `export type ImportLikeLiteral = 'import("foo").Bar' | "import('baz').default.Qux";`,
    );
    expect(writtenContent).toContain('getLiteral(): ImportLikeLiteral;');
    expect(writtenContent).toContain(
      `getDirectLiteral(input: 'import("foo").Bar' | "import('baz').default.Qux"): 'import("foo").Bar';`,
    );
  });

  it('cleanTypeが型述語と修飾子付きtypeof import(...)の相対パスを正しく除去すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/schema.ts',
      `export interface Foo { id: string; }
export function extFn(x: number): string { return String(x); }`,
    );
    project.createSourceFile(
      '/src/predicate-and-typeof.ts',
      `import type { Foo } from '../shared/schema';
import { extFn } from '../shared/schema';
export function isFoo(value: unknown): value is import('../shared/schema').Foo {
  return Boolean(value);
}
export function copyFn(f: typeof extFn): typeof import('../shared/schema').extFn {
  return f;
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];
    expect(writtenContent).toContain(
      "import type { Foo, extFn } from '../shared/schema';",
    );
    expect(writtenContent).toContain('isFoo(value: unknown): value is Foo;');
    expect(writtenContent).toContain('copyFn(f: typeof extFn): typeof extFn;');
    expect(writtenContent).not.toContain('import("../shared/schema")');
    expect(writtenContent).not.toContain("import('../shared/schema')");
  });

  it('分割代入の引数に衝突しない通常識別子を割り当て、後続必須引数ありでも有効な型宣言を生成すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/src/destructuring-params.ts',
      `export function withObjectDestructuring(
  { x }: { x: number } = { x: 1 },
  tag: string,
): number {
  return x + tag.length;
}
export function withArrayDestructuringCollision(
  [a, b]: [number, string] = [1, 'a'],
  arg0: boolean,
): string {
  return arg0 ? b : String(a);
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];
    expect(writtenContent).toContain(
      'withObjectDestructuring(arg0: { x: number } | undefined, tag: string): number;',
    );
    expect(writtenContent).toContain(
      'withArrayDestructuringCollision(arg0_1: [number, string] | undefined, arg0: boolean): string;',
    );
  });

  it('保持出力される型エイリアスの import() 型だけを根拠に未使用のローカル import を出力しないこと', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/schema.ts',
      `export type Code = 'ok' | 'err';`,
    );
    project.createSourceFile(
      '/src/preserved-import-type.ts',
      `export type Response = import('../shared/schema').Code;
export function ping(): string {
  return 'pong';
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];
    expect(writtenContent).toContain(
      "export type Response = import('../shared/schema').Code;",
    );
    expect(writtenContent).not.toContain('import type { Code }');
  });

  it('分割代入引数の typeof 参照と外部値 arg0 との名前衝突を安全に処理すること', async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      '/shared/values.ts',
      `export const arg0 = 'external';`,
    );
    project.createSourceFile(
      '/src/destructuring-typeof.ts',
      `import { arg0 } from '../shared/values';
export function keepRequiredBinding(
  { x }: { x: number },
  y: typeof x,
): typeof x {
  return x + y;
}
export function resolveDroppedBinding(
  { x }: { x: number } = { x: 1 },
  y: typeof x = x,
): typeof x {
  return x + y;
}
export function avoidExternalTypeofCollision(
  { x }: { x: number } = { x: 1 },
  tag: string,
): typeof arg0 {
  void x;
  void tag;
  return arg0;
}`,
    );

    const { writeFileSync } = await import('node:fs');
    await generateAppsScriptTypes({
      ...opts,
      projectInstance: project,
      cache: false,
    });

    const writtenContent = (writeFileSync as Mock).mock.calls[0][1];
    expect(writtenContent).toContain(
      'keepRequiredBinding({ x }: { x: number }, y: typeof x): typeof x;',
    );
    expect(writtenContent).toContain(
      'resolveDroppedBinding(arg0?: { x: number }, y?: number): number;',
    );
    expect(writtenContent).toContain(
      'avoidExternalTypeofCollision(arg0_1: { x: number } | undefined, tag: string): typeof arg0;',
    );
  });
});
