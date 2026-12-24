import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PartialScriptType, Promised } from '../src/promise';
import { getPromisedServerScripts } from '../src/promise';

describe('getPromisedServerScripts', () => {
  let originalGoogle: any;

  beforeEach(() => {
    // 元のgoogleオブジェクトを保存
    originalGoogle = (globalThis as any).google;
  });

  afterEach(() => {
    // テスト後にgoogleオブジェクトを復元
    (globalThis as any).google = originalGoogle;
  });

  it('googleが存在しない場合はmockupFunctionsを返す', () => {
    const mock = { foo: vi.fn().mockResolvedValue(42) };

    // globalThis.googleが未定義であることを保証
    (globalThis as any).google = undefined;

    const result = getPromisedServerScripts<typeof mock>({
      mockupFunctions: mock,
    });
    expect(result.foo).toBe(mock.foo);
  });

  it('google.script.runが存在しない場合はmockupFunctionsを返す', () => {
    const mock = { foo: vi.fn().mockResolvedValue(42) };

    // googleは存在するがscript.runが存在しない場合
    (globalThis as any).google = {};

    const result = getPromisedServerScripts<typeof mock>({
      mockupFunctions: mock,
    });
    expect(result.foo).toBe(mock.foo);
  });

  it('google.script.runが存在し、メソッドが存在する場合はPromiseを返す', async () => {
    const mockMethod = vi.fn();

    // google.script.runのモックを作成
    (globalThis as any).google = {
      script: {
        run: {
          withSuccessHandler: vi.fn().mockReturnValue({
            withFailureHandler: vi.fn().mockReturnValue({
              testMethod: mockMethod,
            }),
          }),
          testMethod: mockMethod,
        },
      },
    };

    const result = getPromisedServerScripts();

    // testMethodが関数として呼び出せることを確認
    expect(typeof result.testMethod).toBe('function');

    // メソッドを呼び出したときにgoogle.script.runが正しく呼ばれることを確認
    const promise = result.testMethod('arg1', 'arg2');
    expect(promise).toBeInstanceOf(Promise);
  });

  it('メソッドがgoogle.script.runに存在しない場合はエラーを投げる', () => {
    // google.script.runは存在するが、特定のメソッドが存在しない場合
    (globalThis as any).google = {
      script: {
        run: {
          withSuccessHandler: vi.fn(),
          withFailureHandler: vi.fn(),
          // testMethodは存在しない
        },
      },
    };

    const result = getPromisedServerScripts();

    // 存在しないメソッドを呼び出すとエラーが投げられる
    expect(() => result.nonExistentMethod()).toThrow(
      'Method nonExistentMethod not found in AppsScript.',
    );
  });

  it('Promiseが成功した場合はresolveされる', async () => {
    let successHandler: (value: any) => void = () => {};
    const mockMethod = vi.fn();

    (globalThis as any).google = {
      script: {
        run: {
          withSuccessHandler: vi.fn((handler) => {
            successHandler = handler;
            return {
              withFailureHandler: vi.fn(() => ({
                testMethod: mockMethod,
              })),
            };
          }),
          testMethod: mockMethod,
        },
      },
    };

    const result = getPromisedServerScripts();
    const promise = result.testMethod('success');

    // 成功ハンドラを模擬的に呼び出す
    successHandler('resolved value');

    await expect(promise).resolves.toBe('resolved value');
    expect(mockMethod).toHaveBeenCalledWith('success');
  });

  it('Promiseが失敗した場合はrejectされる', async () => {
    let failureHandler: (error: any) => void = () => {};
    const mockMethod = vi.fn();

    (globalThis as any).google = {
      script: {
        run: {
          withSuccessHandler: vi.fn().mockReturnValue({
            withFailureHandler: vi.fn((handler) => {
              failureHandler = handler;
              return { testMethod: mockMethod };
            }),
          }),
          testMethod: mockMethod,
        },
      },
    };

    const result = getPromisedServerScripts();
    const promise = result.testMethod('failure');

    // 失敗ハンドラを模擬的に呼び出す
    const error = new Error('rejected');
    failureHandler(error);

    await expect(promise).rejects.toThrow('rejected');
    expect(mockMethod).toHaveBeenCalledWith('failure');
  });

  it('複数の引数を持つメソッドを正しく処理する', async () => {
    const mockMethod = vi.fn();

    (globalThis as any).google = {
      script: {
        run: {
          withSuccessHandler: vi.fn().mockReturnValue({
            withFailureHandler: vi.fn().mockReturnValue({
              multiArgMethod: mockMethod,
            }),
          }),
          multiArgMethod: mockMethod,
        },
      },
    };

    const result = getPromisedServerScripts();

    // 複数の引数でメソッドを呼び出す
    const promise = result.multiArgMethod('arg1', 42, { key: 'value' });

    expect(promise).toBeInstanceOf(Promise);
    expect(mockMethod).toHaveBeenCalledWith('arg1', 42, { key: 'value' });
  });

  it('引数なしのメソッドを正しく処理する', async () => {
    const mockMethod = vi.fn();

    (globalThis as any).google = {
      script: {
        run: {
          withSuccessHandler: vi.fn().mockReturnValue({
            withFailureHandler: vi.fn().mockReturnValue({
              noArgMethod: mockMethod,
            }),
          }),
          noArgMethod: mockMethod,
        },
      },
    };

    const result = getPromisedServerScripts();

    // 引数なしでメソッドを呼び出す
    const promise = result.noArgMethod();

    expect(promise).toBeInstanceOf(Promise);
    expect(mockMethod).toHaveBeenCalledWith();
  });

  it('google.script.runが存在する場合、存在しないメソッドはエラーを投げる（mockupFunctionsがあっても）', () => {
    const mockupFunctions = {
      customMethod: vi.fn().mockResolvedValue('custom result'),
    };

    // google.script.runは存在するが、customMethodは存在しない
    (globalThis as any).google = {
      script: {
        run: {
          withSuccessHandler: vi.fn(),
          withFailureHandler: vi.fn(),
          // customMethodは存在しない
        },
      },
    };

    const result = getPromisedServerScripts({ mockupFunctions });

    // google.script.runが存在する場合、存在しないメソッドはエラーになる
    expect(() => result.customMethod()).toThrow(
      'Method customMethod not found in AppsScript.',
    );
  });

  it('google.script.runが存在しない場合、mockupFunctionsからメソッドを取得する', () => {
    const mockupFunctions = {
      customMethod: vi.fn().mockResolvedValue('custom result'),
    };

    // google.script.runが存在しない
    (globalThis as any).google = undefined;

    const result = getPromisedServerScripts({ mockupFunctions });

    // customMethodはmockupFunctionsから取得される
    expect(result.customMethod).toBe(mockupFunctions.customMethod);

    // 実際に呼び出してみる
    const promise = result.customMethod();
    expect(promise).toBeInstanceOf(Promise);
  });

  it('mockupFunctionsが指定された場合、存在するメソッドはgoogle.script.runから取得される', async () => {
    const mockupFunctions = {
      existingMethod: vi.fn().mockResolvedValue('mock result'),
    };

    const mockMethod = vi.fn();

    (globalThis as any).google = {
      script: {
        run: {
          withSuccessHandler: vi.fn().mockReturnValue({
            withFailureHandler: vi.fn().mockReturnValue({
              existingMethod: mockMethod,
            }),
          }),
          existingMethod: mockMethod,
        },
      },
    };

    const result = getPromisedServerScripts({ mockupFunctions });

    // existingMethodはgoogle.script.runから取得される（mockupFunctionsではない）
    expect(result.existingMethod).not.toBe(mockupFunctions.existingMethod);
    expect(typeof result.existingMethod).toBe('function');
  });

  it('空のmockupFunctionsを指定した場合でも正常に動作する', async () => {
    const mockMethod = vi.fn();

    (globalThis as any).google = {
      script: {
        run: {
          withSuccessHandler: vi.fn().mockReturnValue({
            withFailureHandler: vi.fn().mockReturnValue({
              testMethod: mockMethod,
            }),
          }),
          testMethod: mockMethod,
        },
      },
    };

    const result = getPromisedServerScripts({ mockupFunctions: {} });

    expect(typeof result.testMethod).toBe('function');
    const promise = result.testMethod('test');
    expect(promise).toBeInstanceOf(Promise);
  });

  it('undefinedのmockupFunctionsを指定した場合でも正常に動作する', async () => {
    const mockMethod = vi.fn();

    (globalThis as any).google = {
      script: {
        run: {
          withSuccessHandler: vi.fn().mockReturnValue({
            withFailureHandler: vi.fn().mockReturnValue({
              testMethod: mockMethod,
            }),
          }),
          testMethod: mockMethod,
        },
      },
    };

    const result = getPromisedServerScripts({ mockupFunctions: undefined });

    expect(typeof result.testMethod).toBe('function');
    const promise = result.testMethod('test');
    expect(promise).toBeInstanceOf(Promise);
  });

  it('型ユーティリティ: Promised/PartialScriptType', () => {
    type T = { foo: (a: number) => string; bar: () => number };
    type P = Promised<T>;
    type PP = PartialScriptType<T>;

    // 型エラーが出ないことを確認（型テスト）
    const p: P = { foo: async (_a) => 'x', bar: async () => 1 };
    const pp: PP = { foo: async (_a) => 'x' };

    expect(p).toBeDefined();
    expect(pp).toBeDefined();
  });

  it('複雑な型のPromised変換', () => {
    type ComplexType = {
      method1: (a: string, b: number) => boolean;
      method2: () => string;
      method3: (x: { key: string }) => number;
      property: string; // 関数ではないプロパティ
    };

    type PromisedComplex = Promised<ComplexType>;

    // 型エラーが出ないことを確認
    const result: PromisedComplex = {
      method1: async (_a, _b) => true,
      method2: async () => 'test',
      method3: async (_x) => 42,
      property: 'test', // 関数ではないプロパティはそのまま
    };

    expect(result).toBeDefined();
    expect(typeof result.method1).toBe('function');
    expect(typeof result.method2).toBe('function');
    expect(typeof result.method3).toBe('function');
    expect(typeof result.property).toBe('string');
  });

  it('PartialScriptTypeで部分的な関数定義', () => {
    type OriginalType = {
      method1: (a: number) => string;
      method2: (b: string) => number;
      method3: () => boolean;
    };

    type PartialType = PartialScriptType<OriginalType>;

    // 一部のメソッドのみ定義
    const partial: PartialType = {
      method1: async (a) => `result: ${a}`,
      // method2とmethod3は定義しない
    };

    expect(partial.method1).toBeDefined();
    expect(partial.method2).toBeUndefined();
    expect(partial.method3).toBeUndefined();
  });

  it('parseJson: true の場合、JsonStringが自動的にデシリアライズされる', async () => {
    // google.script.runのモック
    const mockMethod = vi.fn();
    (globalThis as any).google = {
      script: {
        run: {
          withSuccessHandler: vi.fn((handler) => {
            // ISO日付文字列を含むJSON文字列を返す
            handler('{"date":"2023-01-01T00:00:00.000Z"}');
            return {
              withFailureHandler: vi.fn().mockReturnValue({
                jsonMethod: mockMethod,
              }),
            };
          }),
          jsonMethod: mockMethod,
        },
      },
    };

    const result = getPromisedServerScripts<{ jsonMethod: () => any }>({
      parseJson: true,
    });
    const promise = result.jsonMethod();

    const value = await promise;
    expect(value).toEqual({ date: expect.any(Date) });
    expect(value.date.toISOString()).toBe('2023-01-01T00:00:00.000Z');
  });

  it('parseJson: true の場合、無効なJSONはそのまま返される', async () => {
    const mockMethod = vi.fn();
    (globalThis as any).google = {
      script: {
        run: {
          withSuccessHandler: vi.fn((handler) => {
            handler('not a json string');
            return {
              withFailureHandler: vi.fn().mockReturnValue({
                textMethod: mockMethod,
              }),
            };
          }),
          textMethod: mockMethod,
        },
      },
    };

    const result = getPromisedServerScripts<{ textMethod: () => any }>({
      parseJson: true,
    });
    const value = await result.textMethod();
    expect(value).toBe('not a json string');
  });

  it('parseJson: false (デフォルト) の場合、JSON文字列はそのまま返される', async () => {
    const mockMethod = vi.fn();
    (globalThis as any).google = {
      script: {
        run: {
          withSuccessHandler: vi.fn((handler) => {
            handler('{"key":"value"}');
            return {
              withFailureHandler: vi.fn().mockReturnValue({
                jsonMethod: mockMethod,
              }),
            };
          }),
          jsonMethod: mockMethod,
        },
      },
    };

    const result = getPromisedServerScripts<{ jsonMethod: () => any }>();
    const value = await result.jsonMethod();
    expect(value).toBe('{"key":"value"}');
  });

  it('mockupFunctions: parseJson: true の場合、mockupが返すJsonStringが自動的にデシリアライズされる', async () => {
    // google.script.runが存在しない
    (globalThis as any).google = undefined;

    const mockupFunctions = {
      jsonMethod: vi
        .fn()
        .mockResolvedValue('{"date":"2023-01-01T00:00:00.000Z"}'),
    };

    const result = getPromisedServerScripts<{ jsonMethod: () => any }>({
      mockupFunctions,
      parseJson: true,
    });

    const value = await result.jsonMethod();
    expect(value).toEqual({ date: expect.any(Date) });
    expect(value.date.toISOString()).toBe('2023-01-01T00:00:00.000Z');
  });

  it('mockupFunctions: parseJson: true の場合でも、mockupがオブジェクトを返せばそのまま返される（後方互換性）', async () => {
    // google.script.runが存在しない
    (globalThis as any).google = undefined;

    const expectedObj = { date: new Date('2023-01-01T00:00:00.000Z') };
    const mockupFunctions = {
      jsonMethod: vi.fn().mockResolvedValue(expectedObj),
    };

    const result = getPromisedServerScripts<{ jsonMethod: () => any }>({
      mockupFunctions,
      parseJson: true,
    });

    const value = await result.jsonMethod();
    expect(value).toBe(expectedObj);
  });

  it('should return undefined for undefined mockupFunctions when strictMock is true (default)', () => {
    // デフォルト（または明示的に true）の場合、未定義の関数は undefined を返し、呼び出し時にエラーになる挙動を維持する
    const gas = getPromisedServerScripts({
      mockupFunctions: {},
      strictMock: true,
    });
    expect(gas.undefinedMethod).toBeUndefined();
  });

  it('should return a void function and log warning when strictMock is false', async () => {
    // console.warn をスパイして警告が出ているか確認できるようにする
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const gas = getPromisedServerScripts({
      mockupFunctions: {},
      strictMock: false,
    });

    // 未定義のメソッドにアクセスしても undefined ではなく関数が返ってくる
    const mockFunc = gas.undefinedMethod;
    expect(typeof mockFunc).toBe('function');

    // その関数を実行してもエラーにならず、Promise が解決される
    const result = await (mockFunc as any)();
    expect(result).toBeUndefined();

    // 適切な警告メッセージがコンソールに出力されている
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        "[gasnuki] Warning: Called undefined mock function 'undefinedMethod'",
      ),
    );

    warnSpy.mockRestore();
  });

  it('should still prioritize defined mockupFunctions even when strictMock is false', async () => {
    const mockupFunctions = {
      definedMethod: async () => 'real mock',
    };
    const gas = getPromisedServerScripts({
      // @ts-expect-error テストのために型エラーを無視
      mockupFunctions,
      strictMock: false,
    });

    // 定義済みのメソッドは通常通り動作する
    const result = await gas.definedMethod();
    expect(result).toBe('real mock');

    // 未定義のメソッドだけが void フォールバックされる
    // @ts-expect-error テストのために型エラーを無視
    expect(typeof gas.otherMethod).toBe('function');
  });

  it('serializer: taggedSerializer 指定時、parseJson未指定でも自動復元され素の文字列は誤変換されないこと', async () => {
    const { taggedSerializer } = await import('../src/json');

    const encodedPayload = taggedSerializer.serialize({
      updatedAt: new Date('2025-07-01T00:00:00.000Z'),
      isoText: '2025-07-01T00:00:00.000Z',
      tags: new Set(['gas', 'ts']),
    });

    const mockHandlers: Record<string, (value: any) => void> = {};
    const makeRunner = (handler: (v: any) => void) => ({
      withFailureHandler: vi.fn().mockReturnValue({
        getRichData: () => handler(encodedPayload),
        getEmployeeCode: () => handler('12345'),
        getFlagText: () => handler('true'),
      }),
    });

    (globalThis as any).google = {
      script: {
        run: {
          withSuccessHandler: vi.fn((handler) => {
            mockHandlers.last = handler;
            return makeRunner(handler);
          }),
          getRichData: vi.fn(),
          getEmployeeCode: vi.fn(),
          getFlagText: vi.fn(),
        },
      },
    };

    type Scripts = {
      getRichData: () => import('../src/json').JsonString<{
        updatedAt: Date;
        isoText: string;
        tags: Set<string>;
      }>;
      getEmployeeCode: () => string;
      getFlagText: () => string;
    };

    const gas = getPromisedServerScripts<Scripts>({
      serializer: taggedSerializer,
    });

    const rich = await gas.getRichData();
    expect(rich.updatedAt).toBeInstanceOf(Date);
    expect(rich.updatedAt.toISOString()).toBe('2025-07-01T00:00:00.000Z');
    expect(rich.isoText).toBe('2025-07-01T00:00:00.000Z');
    expect(rich.tags).toBeInstanceOf(Set);
    expect([...rich.tags]).toEqual(['gas', 'ts']);

    // canParse により素の "12345" や "true" が数値/真偽値へ誤変換されないこと
    expect(await gas.getEmployeeCode()).toBe('12345');
    expect(await gas.getFlagText()).toBe('true');
  });

  it('外部カスタムシリアライザ（superjson風）をserializerに直接渡せること、およびパース失敗時のフォールバック', async () => {
    const customCodec = {
      stringify: (v: unknown) => JSON.stringify({ __custom: true, data: v }),
      parse: (s: string) => {
        const parsed = JSON.parse(s);
        if (!parsed?.__custom) {
          throw new Error('not custom payload');
        }
        return parsed.data;
      },
    };

    (globalThis as any).google = undefined;
    type Scripts = {
      getData: () => import('../src/json').JsonString<{ ok: boolean }>;
      getPlainText: () => string;
      getRawMock: () => import('../src/json').JsonString<{ count: number }>;
    };

    const gas = getPromisedServerScripts<Scripts>({
      serializer: customCodec,
      mockupFunctions: {
        getData: async () =>
          customCodec.stringify({
            ok: true,
          }) as import('../src/json').JsonString<{
            ok: boolean;
          }>,
        getPlainText: async () => 'plain text',
        // parseJson/serializer有効時はモックから生オブジェクトを直接返しても型安全・動作安全
        getRawMock: async () => ({ count: 7 }),
      },
    });

    expect(await gas.getData()).toEqual({ ok: true });
    expect(await gas.getPlainText()).toBe('plain text');
    expect(await gas.getRawMock()).toEqual({ count: 7 });
  });

  it('serializer 指定時でも parseJson: false を明示するとデシリアライズ無効になること', async () => {
    const { taggedSerializer } = await import('../src/json');
    const encoded = taggedSerializer.serialize({ value: 1 });

    (globalThis as any).google = undefined;
    const gas = getPromisedServerScripts<{
      getRaw: () => import('../src/json').JsonString<{ value: number }>;
    }>({
      serializer: taggedSerializer,
      parseJson: false,
      mockupFunctions: {
        getRaw: async () => encoded,
      },
    });

    const raw = await gas.getRaw();
    expect(raw).toBe(encoded);
  });

  it('独自 serializer.canParse が例外を投げても実 GAS 経路・モック経路ともに元の文字列を返すこと', async () => {
    const throwingCanParseCodec = {
      stringify: (v: unknown) => JSON.stringify(v),
      parse: (s: string) => JSON.parse(s),
      canParse: (s: string) => {
        const parsed = JSON.parse(s);
        return Boolean(parsed?.__custom);
      },
    };

    // モック経路
    (globalThis as any).google = undefined;
    const mockGas = getPromisedServerScripts<{
      getText: () => string;
    }>({
      serializer: throwingCanParseCodec,
      mockupFunctions: {
        getText: async () => 'plain text',
      },
    });
    expect(await mockGas.getText()).toBe('plain text');

    // 実 GAS 経路（withSuccessHandler 内で例外が未捕捉にならず resolve されること）
    (globalThis as any).google = {
      script: {
        run: {
          withSuccessHandler: vi.fn((handler: (v: unknown) => void) => ({
            withFailureHandler: vi.fn().mockReturnValue({
              getText: () => handler('plain text'),
            }),
          })),
          getText: vi.fn(),
        },
      },
    };
    const realGas = getPromisedServerScripts<{
      getText: () => string;
    }>({
      serializer: throwingCanParseCodec,
    });
    expect(await realGas.getText()).toBe('plain text');
  });
});
