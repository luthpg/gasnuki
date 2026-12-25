import { Project } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import {
  analyzeRpcBoundaries,
  type PublicFunctionInfo,
  resolveDiagnosticsConfig,
} from '../../src/modules/diagnostics';

const collectPublicFunctions = (project: Project): PublicFunctionInfo[] => {
  const result: PublicFunctionInfo[] = [];
  const triggers = new Set([
    'onOpen',
    'onEdit',
    'onInstall',
    'onSelectionChange',
    'doGet',
    'doPost',
  ]);
  for (const sf of project.getSourceFiles()) {
    if (!sf.getFilePath().startsWith('/src/')) {
      continue;
    }
    for (const fn of sf.getFunctions()) {
      const name = fn.getName();
      if (name && !name.endsWith('_') && !triggers.has(name)) {
        result.push({ name, node: fn, declarationNode: fn });
      }
    }
    for (const varStmt of sf.getVariableStatements()) {
      for (const decl of varStmt.getDeclarations()) {
        const name = decl.getName();
        const init = decl.getInitializer();
        if (
          !name.endsWith('_') &&
          !triggers.has(name) &&
          init &&
          (init.getKindName() === 'ArrowFunction' ||
            init.getKindName() === 'FunctionExpression')
        ) {
          result.push({
            name,
            node: init as PublicFunctionInfo['node'],
            declarationNode: decl,
          });
        }
      }
    }
  }
  return result;
};

const addGasStubs = (project: Project): void => {
  project.createSourceFile(
    '/types/gas-stubs.d.ts',
    `
declare namespace GoogleAppsScript {
  type Integer = number;
  type Byte = number;
  type Char = string;

  namespace Base {
    interface Date {
      toISOString(): string;
      getTime(): number;
      toJSON(key?: any): string;
    }
    interface Blob {
      getName(): string | null;
      getBytes(): Byte[];
    }
    interface BlobSource {
      getBlob(): Blob;
    }
    enum Month {
      JANUARY = 0,
      FEBRUARY = 1,
    }
  }

  namespace Spreadsheet {
    interface Sheet {
      getName(): string;
      getRange(a1: string): Range;
    }
    interface Range {
      getValues(): any[][];
    }
    enum BorderStyle {
      SOLID = 0,
    }
  }

  namespace HTML {
    interface HtmlOutput {
      getContent(): string;
    }
  }

  namespace Sheets {
    namespace Schema {
      interface SpreadsheetProperties {
        title?: string;
        locale?: string;
      }
    }
  }
}

declare const __brand: unique symbol;
type JsonString<T> = string & { [__brand]: T };
`,
  );
};

describe('resolveDiagnosticsConfig', () => {
  it('デフォルトでは implicit-any-boundary 以外が warn、serializer は plain', () => {
    const resolved = resolveDiagnosticsConfig();
    expect(resolved.serializer).toBe('plain');
    expect(resolved.rules['gas-native-object']).toBe('warn');
    expect(resolved.rules['unserialized-type']).toBe('warn');
    expect(resolved.rules['lossy-json-type']).toBe('warn');
    expect(resolved.rules['unsupported-async-function']).toBe('warn');
    expect(resolved.rules['invalid-form-parameter']).toBe('warn');
    expect(resolved.rules['implicit-any-boundary']).toBe('off');
  });

  it('strict: true の場合 warn を error に昇格し、明示的な off は維持する', () => {
    const resolved = resolveDiagnosticsConfig(
      {
        rules: {
          'unserialized-type': 'off',
          'implicit-any-boundary': 'warn',
        },
      },
      true,
    );
    expect(resolved.rules['gas-native-object']).toBe('error');
    expect(resolved.rules['unserialized-type']).toBe('off');
    expect(resolved.rules['implicit-any-boundary']).toBe('error');
  });

  it('diagnostics: false / off で全ルールが無効化される', () => {
    expect(
      Object.values(resolveDiagnosticsConfig(false).rules).every(
        (s) => s === 'off',
      ),
    ).toBe(true);
    expect(
      Object.values(resolveDiagnosticsConfig('off').rules).every(
        (s) => s === 'off',
      ),
    ).toBe(true);
  });
});

describe('analyzeRpcBoundaries', () => {
  it('GoogleAppsScript.* ホストオブジェクト・enum を検出し、Schema DTO・プリミティブエイリアス・除外関数は無視すること', () => {
    const project = new Project({ useInMemoryFileSystem: true });
    addGasStubs(project);
    project.createSourceFile(
      '/src/api.ts',
      `
export function doGet(): GoogleAppsScript.HTML.HtmlOutput {
  return {} as GoogleAppsScript.HTML.HtmlOutput;
}
function getSheet_(): GoogleAppsScript.Spreadsheet.Sheet {
  return {} as GoogleAppsScript.Spreadsheet.Sheet;
}
export function safeSchema(
  count: GoogleAppsScript.Integer,
  ch: GoogleAppsScript.Char,
): GoogleAppsScript.Sheets.Schema.SpreadsheetProperties {
  return { title: ch + String(count) };
}
export function badSheet(): GoogleAppsScript.Spreadsheet.Sheet {
  return {} as GoogleAppsScript.Spreadsheet.Sheet;
}
export function badSerializedBlob(): JsonString<{ blob: GoogleAppsScript.Base.Blob }> {
  return '' as JsonString<{ blob: GoogleAppsScript.Base.Blob }>;
}
export function badEnumParam(style: GoogleAppsScript.Spreadsheet.BorderStyle): void {}
`,
    );

    const diags = analyzeRpcBoundaries(collectPublicFunctions(project), {
      projectPath: '/',
    });

    expect(diags.some((d) => d.functionName === 'doGet')).toBe(false);
    expect(diags.some((d) => d.functionName === 'getSheet_')).toBe(false);
    expect(diags.some((d) => d.functionName === 'safeSchema')).toBe(false);

    expect(
      diags.some(
        (d) =>
          d.functionName === 'badSheet' && d.ruleId === 'gas-native-object',
      ),
    ).toBe(true);
    expect(
      diags.some(
        (d) =>
          d.functionName === 'badSerializedBlob' &&
          d.ruleId === 'gas-native-object' &&
          d.valuePath === 'blob',
      ),
    ).toBe(true);
    expect(
      diags.some(
        (d) =>
          d.functionName === 'badEnumParam' &&
          d.ruleId === 'gas-native-object' &&
          d.target === 'parameter',
      ),
    ).toBe(true);
  });

  it('GoogleAppsScript.Base.Date は gas-native-object ではなく Date 同等として判定すること', () => {
    const project = new Project({ useInMemoryFileSystem: true });
    addGasStubs(project);
    project.createSourceFile(
      '/src/dates.ts',
      `
export function rawGasDate(): GoogleAppsScript.Base.Date {
  return {} as GoogleAppsScript.Base.Date;
}
export function rawStdDate(d: Date): { createdAt: Date } {
  return { createdAt: d };
}
export function wrappedGasDate(): JsonString<{ updatedAt: GoogleAppsScript.Base.Date }> {
  return '' as JsonString<{ updatedAt: GoogleAppsScript.Base.Date }>;
}
`,
    );

    const diags = analyzeRpcBoundaries(collectPublicFunctions(project), {
      projectPath: '/',
    });

    expect(
      diags.some(
        (d) =>
          d.functionName === 'rawGasDate' &&
          d.ruleId === 'unserialized-type' &&
          d.typeName === 'GoogleAppsScript.Base.Date',
      ),
    ).toBe(true);
    expect(
      diags.some(
        (d) =>
          d.functionName === 'rawGasDate' && d.ruleId === 'gas-native-object',
      ),
    ).toBe(false);
    expect(
      diags.some(
        (d) =>
          d.functionName === 'rawStdDate' &&
          d.target === 'parameter' &&
          d.ruleId === 'unserialized-type',
      ),
    ).toBe(true);
    expect(
      diags.some(
        (d) =>
          d.functionName === 'rawStdDate' &&
          d.target === 'return' &&
          d.ruleId === 'unserialized-type',
      ),
    ).toBe(true);
    expect(diags.some((d) => d.functionName === 'wrappedGasDate')).toBe(false);
  });

  it('lossy-json-type が serializer: plain / tagged / custom に応じて切り替わること', () => {
    const project = new Project({ useInMemoryFileSystem: true });
    addGasStubs(project);
    project.createSourceFile(
      '/src/json-payloads.ts',
      `
export function withMapAndBigInt(): JsonString<{ map: Map<string, number>; id: bigint }> {
  return '' as JsonString<{ map: Map<string, number>; id: bigint }>;
}
export function withFn(): JsonString<{ fn: () => void }> {
  return '' as JsonString<{ fn: () => void }>;
}
`,
    );

    const funcs = collectPublicFunctions(project);
    const plainDiags = analyzeRpcBoundaries(funcs, {
      projectPath: '/',
      diagnostics: { serializer: 'plain' },
    });
    expect(
      plainDiags.filter(
        (d) =>
          d.functionName === 'withMapAndBigInt' &&
          d.ruleId === 'lossy-json-type',
      ),
    ).toHaveLength(2);
    expect(
      plainDiags.some(
        (d) => d.functionName === 'withFn' && d.ruleId === 'lossy-json-type',
      ),
    ).toBe(true);

    const taggedDiags = analyzeRpcBoundaries(funcs, {
      projectPath: '/',
      diagnostics: { serializer: 'tagged' },
    });
    expect(taggedDiags.some((d) => d.functionName === 'withMapAndBigInt')).toBe(
      false,
    );
    expect(
      taggedDiags.some(
        (d) => d.functionName === 'withFn' && d.ruleId === 'lossy-json-type',
      ),
    ).toBe(true);

    const customDiags = analyzeRpcBoundaries(funcs, {
      projectPath: '/',
      diagnostics: { serializer: 'custom' },
    });
    expect(customDiags).toHaveLength(0);
  });

  it('ブランド型プリミティブ・ユーザーenum・循環型・toJSON() を正しく処理すること', () => {
    const project = new Project({ useInMemoryFileSystem: true });
    addGasStubs(project);
    project.createSourceFile(
      '/src/edge.ts',
      `
type UserId = string & { [__brand]: 'UserId' };
type DateString = string & { [__brand]: Date };
enum Status { Active = 'active' }
interface TreeNode { id: string; children: TreeNode[]; }
interface CustomDto {
  id: string;
  toJSON(): { id: string };
}
export function safeEdges(id: UserId, ds: DateString, st: Status, tree: TreeNode): JsonString<CustomDto> {
  return '' as JsonString<CustomDto>;
}
export function rawToJson(): CustomDto {
  return { id: '1', toJSON: () => ({ id: '1' }) };
}
`,
    );

    const diags = analyzeRpcBoundaries(collectPublicFunctions(project), {
      projectPath: '/',
    });

    expect(diags.some((d) => d.functionName === 'safeEdges')).toBe(false);
    // raw の google.script.run は toJSON() を呼ばないため unserialized-type 警告
    expect(
      diags.some(
        (d) =>
          d.functionName === 'rawToJson' && d.ruleId === 'unserialized-type',
      ),
    ).toBe(true);
  });

  it('async 関数・Promise 返却と HTMLFormElement の不正利用を検出すること', () => {
    const project = new Project({ useInMemoryFileSystem: true });
    addGasStubs(project);
    project.createSourceFile(
      '/src/sig.ts',
      `
interface HTMLFormElement { action: string; }
export async function asyncFn() {
  return 'ok';
}
export function promiseFn(): Promise<string> {
  return Promise.resolve('ok');
}
export function validForm(form: HTMLFormElement): string {
  return form.action;
}
export function invalidFormExtraArg(form: HTMLFormElement, extra: string): void {}
export function invalidFormNested(payload: { form: HTMLFormElement }): void {}
export function invalidFormReturn(): HTMLFormElement {
  return { action: '' };
}
`,
    );

    const diags = analyzeRpcBoundaries(collectPublicFunctions(project), {
      projectPath: '/',
    });

    expect(
      diags.some(
        (d) =>
          d.functionName === 'asyncFn' &&
          d.ruleId === 'unsupported-async-function',
      ),
    ).toBe(true);
    expect(
      diags.some(
        (d) =>
          d.functionName === 'promiseFn' &&
          d.ruleId === 'unsupported-async-function',
      ),
    ).toBe(true);
    expect(diags.some((d) => d.functionName === 'validForm')).toBe(false);
    expect(
      diags.some(
        (d) =>
          d.functionName === 'invalidFormExtraArg' &&
          d.ruleId === 'invalid-form-parameter',
      ),
    ).toBe(true);
    expect(
      diags.some(
        (d) =>
          d.functionName === 'invalidFormNested' &&
          d.ruleId === 'invalid-form-parameter',
      ),
    ).toBe(true);
    expect(
      diags.some(
        (d) =>
          d.functionName === 'invalidFormReturn' &&
          d.ruleId === 'invalid-form-parameter',
      ),
    ).toBe(true);
  });

  it('implicit-any-boundary はオプトイン時のみ検出し、strict 時は error になること', () => {
    const project = new Project({ useInMemoryFileSystem: true });
    addGasStubs(project);
    project.createSourceFile(
      '/src/any-fn.ts',
      `
export function getRows(): any[][] {
  return [];
}
`,
    );

    const funcs = collectPublicFunctions(project);
    expect(analyzeRpcBoundaries(funcs, { projectPath: '/' })).toHaveLength(0);

    const enabled = analyzeRpcBoundaries(funcs, {
      projectPath: '/',
      diagnostics: { rules: { 'implicit-any-boundary': 'warn' } },
      strict: true,
    });
    expect(enabled).toHaveLength(1);
    expect(enabled[0].ruleId).toBe('implicit-any-boundary');
    expect(enabled[0].severity).toBe('error');
  });
});
