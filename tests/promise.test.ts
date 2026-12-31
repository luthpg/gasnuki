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

  it('googleが存在しない場合はmockupFunctionsを実行する', async () => {
    const mock = { foo: vi.fn().mockResolvedValue(42) };

    // globalThis.googleが未定義であることを保証
    (globalThis as any).google = undefined;

    const result = getPromisedServerScripts<typeof mock>({
      mockupFunctions: mock,
    });
    await expect(result.foo()).resolves.toBe(42);
    expect(mock.foo).toHaveBeenCalledTimes(1);
  });

  it('google.script.runが存在しない場合はmockupFunctionsを実行する', async () => {
    const mock = { foo: vi.fn().mockResolvedValue(42) };

    // googleは存在するがscript.runが存在しない場合
    (globalThis as any).google = {};

    const result = getPromisedServerScripts<typeof mock>({
      mockupFunctions: mock,
    });
    await expect(result.foo()).resolves.toBe(42);
    expect(mock.foo).toHaveBeenCalledTimes(1);
  });

  it('validateBoundary: off かつ parseJson 未有効時は mockupFunctions の関数参照をそのまま返す', () => {
    const mock = { foo: vi.fn().mockResolvedValue(42) };
    (globalThis as any).google = undefined;

    const result = getPromisedServerScripts<typeof mock>({
      mockupFunctions: mock,
      validateBoundary: 'off',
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

  it('google.script.runが存在しない場合、mockupFunctionsからメソッドを実行する', async () => {
    const mockupFunctions = {
      customMethod: vi.fn().mockResolvedValue('custom result'),
    };

    // google.script.runが存在しない
    (globalThis as any).google = undefined;

    const result = getPromisedServerScripts({ mockupFunctions });

    // 実際に呼び出してmockupFunctionsが実行されることを確認
    const promise = result.customMethod();
    expect(promise).toBeInstanceOf(Promise);
    await expect(promise).resolves.toBe('custom result');
    expect(mockupFunctions.customMethod).toHaveBeenCalledTimes(1);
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

  it('mockupFunctions: parseJson: true の場合でも、mockupがオブジェクトを返せばそのまま返される（後方互換性＋既定境界警告）', async () => {
    // google.script.runが存在しない
    (globalThis as any).google = undefined;
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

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
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        "[gasnuki] Mock boundary return violation in 'jsonMethod' at 'return.date'",
      ),
    );
    warnSpy.mockRestore();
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

  describe('validateBoundary（ローカル Mock 境界シミュレータ）', () => {
    it('既定（warn）で引数の生 Date・ネスト Date・Function・循環参照・Map/Set/BigInt/クラスインスタンスを警告すること', async () => {
      (globalThis as any).google = undefined;
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      class CustomBox {
        value = 1;
      }

      const gas = getPromisedServerScripts<{
        send: (payload: any) => string;
      }>({
        mockupFunctions: {
          send: async () => 'ok',
        },
      });

      await gas.send(new Date('2026-12-26T10:00:00.000Z'));
      await gas.send({
        id: 'u_1',
        createdAt: new Date('2026-12-26T10:00:00.000Z'),
        onClick: () => {},
      });

      const circular: Record<string, unknown> = { name: 'root' };
      circular.self = circular;
      await gas.send(circular);

      await gas.send({
        map: new Map(),
        set: new Set(),
        re: /abc/,
        big: BigInt(10),
        err: new Error('boom'),
        bytes: new Uint8Array([1, 2]),
        box: new CustomBox(),
      });

      const messages = warnSpy.mock.calls.map((c) => String(c[0]));
      expect(
        messages.some((m) => m.includes("at 'args[0]'") && m.includes('Date')),
      ).toBe(true);
      expect(
        messages.some(
          (m) => m.includes("at 'args[0].createdAt'") && m.includes('Date'),
        ),
      ).toBe(true);
      expect(
        messages.some(
          (m) => m.includes("at 'args[0].onClick'") && m.includes('Function'),
        ),
      ).toBe(true);
      expect(
        messages.some(
          (m) => m.includes("at 'args[0].self'") && m.includes('Circular'),
        ),
      ).toBe(true);
      expect(messages.some((m) => m.includes("at 'args[0].map'"))).toBe(true);
      expect(messages.some((m) => m.includes("at 'args[0].set'"))).toBe(true);
      expect(messages.some((m) => m.includes("at 'args[0].re'"))).toBe(true);
      expect(messages.some((m) => m.includes("at 'args[0].big'"))).toBe(true);
      expect(messages.some((m) => m.includes("at 'args[0].err'"))).toBe(true);
      expect(messages.some((m) => m.includes("at 'args[0].bytes'"))).toBe(true);
      expect(messages.some((m) => m.includes("at 'args[0].box'"))).toBe(true);

      warnSpy.mockRestore();
    });

    it('共有参照（非循環 DAG）やプレーンオブジェクト・配列では警告しないこと', async () => {
      (globalThis as any).google = undefined;
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const shared = { tag: 'v1' };
      const gas = getPromisedServerScripts<{
        echo: (x: any) => any;
      }>({
        mockupFunctions: {
          echo: async (x) => ({ echoed: x, items: ['a', null, 1, true] }),
        },
      });

      await gas.echo({ first: shared, second: shared });
      expect(warnSpy).not.toHaveBeenCalled();

      warnSpy.mockRestore();
    });

    it('validateBoundary: error 時は禁止引数でモック未実行のまま TypeError で reject し、禁止戻り値でも reject すること', async () => {
      (globalThis as any).google = undefined;
      const sendSpy = vi.fn().mockResolvedValue('ok');
      const gas = getPromisedServerScripts<{
        send: (x: any) => string;
        getBadReturn: () => any;
      }>({
        validateBoundary: 'error',
        mockupFunctions: {
          send: sendSpy,
          getBadReturn: async () => ({
            ok: true,
            at: new Date('2026-12-26T10:00:00.000Z'),
          }),
        },
      });

      await expect(
        gas.send({ createdAt: new Date('2026-12-26T10:00:00.000Z') }),
      ).rejects.toThrow(TypeError);
      expect(sendSpy).not.toHaveBeenCalled();

      await expect(gas.getBadReturn()).rejects.toThrow(TypeError);
    });

    it('validateBoundary: off / false で警告・エラーを完全に無効化できること', async () => {
      (globalThis as any).google = undefined;
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const gas = getPromisedServerScripts<{
        roundtrip: (d: Date) => Date;
      }>({
        validateBoundary: false,
        mockupFunctions: {
          roundtrip: async (d) => d,
        },
      });

      const now = new Date('2026-12-26T10:00:00.000Z');
      await expect(gas.roundtrip(now)).resolves.toBe(now);
      expect(warnSpy).not.toHaveBeenCalled();

      warnSpy.mockRestore();
    });

    it('onBoundaryViolation で構造化された違反情報を受け取り console.warn を抑制できること', async () => {
      (globalThis as any).google = undefined;
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const violations: import('../src/promise').MockBoundaryViolation[] = [];

      const gas = getPromisedServerScripts<{
        save: (x: any) => any;
      }>({
        onBoundaryViolation: (v) => violations.push(v),
        mockupFunctions: {
          save: async () => new Date('2026-12-26T10:00:00.000Z'),
        },
      });

      await gas.save({ fn: () => {} });
      expect(warnSpy).not.toHaveBeenCalled();
      expect(violations).toEqual([
        expect.objectContaining({
          method: 'save',
          direction: 'arg',
          path: 'args[0].fn',
        }),
        expect.objectContaining({
          method: 'save',
          direction: 'return',
          path: 'return',
        }),
      ]);

      warnSpy.mockRestore();
    });

    it('HTMLFormElement は単独トップレベル引数のみ許可し、複数引数・ネスト・戻り値は警告すること', async () => {
      (globalThis as any).google = undefined;
      const origForm = (globalThis as any).HTMLFormElement;
      const origNode = (globalThis as any).Node;
      class FakeNode {}
      class FakeForm extends FakeNode {}
      (globalThis as any).Node = FakeNode;
      (globalThis as any).HTMLFormElement = FakeForm;

      const violations: import('../src/promise').MockBoundaryViolation[] = [];
      try {
        const gas = getPromisedServerScripts<{
          submitForm: (form: any, extra?: string) => any;
          returnForm: () => any;
        }>({
          onBoundaryViolation: (v) => violations.push(v),
          mockupFunctions: {
            submitForm: async () => 'ok',
            returnForm: async () => new FakeForm(),
          },
        });

        await gas.submitForm(new FakeForm());
        expect(violations).toHaveLength(0);

        await gas.submitForm(new FakeForm(), 'extra');
        await gas.submitForm({ nested: new FakeForm() });
        await gas.submitForm(new FakeNode());
        await gas.returnForm();

        expect(violations.map((v) => `${v.direction}:${v.path}`)).toEqual([
          'arg:args[0]',
          'arg:args[0].nested',
          'arg:args[0]',
          'return:return',
        ]);
      } finally {
        (globalThis as any).HTMLFormElement = origForm;
        (globalThis as any).Node = origNode;
      }
    });

    it('実 GAS（google.script.run）経路では validateBoundary: error でも検証を走らせないこと', async () => {
      const mockMethod = vi.fn();
      (globalThis as any).google = {
        script: {
          run: {
            withSuccessHandler: vi.fn((handler: (v: unknown) => void) => ({
              withFailureHandler: vi.fn().mockReturnValue({
                callGas: (...args: unknown[]) => {
                  mockMethod(...args);
                  handler('ok');
                },
              }),
            })),
            callGas: mockMethod,
          },
        },
      };

      const gas = getPromisedServerScripts<{ callGas: (d: unknown) => string }>(
        {
          validateBoundary: 'error',
        },
      );
      const d = new Date('2026-12-26T10:00:00.000Z');
      await expect(gas.callGas(d)).resolves.toBe('ok');
      expect(mockMethod).toHaveBeenCalledWith(d);
    });

    it('深い共有 DAG（オブジェクト・配列）でも指数時間にならず高速に完了すること', async () => {
      (globalThis as any).google = undefined;
      const violations: import('../src/promise').MockBoundaryViolation[] = [];

      let node: Record<string, unknown> = { leaf: 1 };
      for (let i = 0; i < 22; i++) {
        node = { left: node, right: node };
      }
      let arrNode: unknown[] = [1];
      for (let i = 0; i < 22; i++) {
        arrNode = [arrNode, arrNode];
      }

      const gas = getPromisedServerScripts<{
        send: (a: unknown, b: unknown) => string;
      }>({
        onBoundaryViolation: (v) => violations.push(v),
        mockupFunctions: {
          send: async () => 'ok',
        },
      });

      const start = performance.now();
      await expect(gas.send(node, arrNode)).resolves.toBe('ok');
      expect(performance.now() - start).toBeLessThan(1000);
      expect(violations).toHaveLength(0);
    });

    it('Object.freeze された mockupFunctions でも Proxy 不変条件違反にならず動作すること', async () => {
      (globalThis as any).google = undefined;
      type FrozenServer = {
        foo: () => number;
        jsonFoo: () => string;
      };
      const frozenMocks = Object.freeze({
        foo: async () => 42,
        jsonFoo: async () => '{"ok":true}',
      });

      const gasDefault = getPromisedServerScripts<FrozenServer>({
        mockupFunctions: frozenMocks,
      });
      await expect(gasDefault.foo()).resolves.toBe(42);

      const gasJson = getPromisedServerScripts<FrozenServer>({
        mockupFunctions: frozenMocks,
        parseJson: true,
      });
      await expect(gasJson.jsonFoo()).resolves.toEqual({ ok: true });
    });

    it('モック関数内の this 呼び出し（receiver）が既定モード・parseJson 有効時の双方で維持されること', async () => {
      (globalThis as any).google = undefined;
      type SelfCallingServer = {
        a: () => number;
        b: () => number;
      };
      const mocks = {
        async a() {
          return this.b();
        },
        async b() {
          return 42;
        },
      };

      const gasDefault = getPromisedServerScripts<SelfCallingServer>({
        mockupFunctions: mocks,
      });
      await expect(gasDefault.a()).resolves.toBe(42);

      const gasJson = getPromisedServerScripts<SelfCallingServer>({
        mockupFunctions: mocks,
        parseJson: true,
      });
      await expect(gasJson.a()).resolves.toBe(42);
    });

    it('境界検証がオブジェクト・配列の getter を実行せず副作用や例外伝播を起こさないこと', async () => {
      (globalThis as any).google = undefined;
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      let reads = 0;
      const argWithGetter = {
        get count() {
          reads += 1;
          return reads;
        },
        get exploding() {
          throw new Error('should not be invoked by validator');
        },
      };

      const arrWithGetter: unknown[] = [];
      Object.defineProperty(arrWithGetter, 0, {
        enumerable: true,
        get() {
          throw new Error('array getter should not be invoked');
        },
      });

      const gas = getPromisedServerScripts<{
        readCount: (obj: { count: number }, arr: unknown[]) => number;
      }>({
        mockupFunctions: {
          readCount: async (obj) => obj.count,
        },
      });

      await expect(gas.readCount(argWithGetter, arrWithGetter)).resolves.toBe(
        1,
      );
      expect(reads).toBe(1);
      expect(warnSpy).not.toHaveBeenCalled();

      warnSpy.mockRestore();
    });

    it('別 realm 相当の HTMLFormElement（Symbol.toStringTag）を単独トップレベル引数として許可すること', async () => {
      (globalThis as any).google = undefined;
      class CrossRealmForm {
        get [Symbol.toStringTag]() {
          return 'HTMLFormElement';
        }
      }

      const gas = getPromisedServerScripts<{
        submitForm: (form: unknown) => string;
      }>({
        validateBoundary: 'error',
        mockupFunctions: {
          submitForm: async () => 'submitted',
        },
      });

      await expect(gas.submitForm(new CrossRealmForm())).resolves.toBe(
        'submitted',
      );
    });

    it('constructor getter が例外を投げる非プレーンオブジェクトでも warn モードで reject しないこと', async () => {
      (globalThis as any).google = undefined;
      const violations: import('../src/promise').MockBoundaryViolation[] = [];

      const weirdProto = {};
      Object.defineProperty(weirdProto, 'constructor', {
        get() {
          throw new Error('constructor exploded');
        },
      });
      const weirdObj = Object.create(weirdProto);

      const gas = getPromisedServerScripts<{
        send: (x: unknown) => string;
      }>({
        onBoundaryViolation: (v) => violations.push(v),
        mockupFunctions: {
          send: async () => 'ok',
        },
      });

      await expect(gas.send(weirdObj)).resolves.toBe('ok');
      expect(violations).toHaveLength(1);
      expect(violations[0].reason).toContain('(Object)');
    });

    it('違反を含む深い共有 DAG でも探索と警告回数が有界であること', async () => {
      (globalThis as any).google = undefined;
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const violations: import('../src/promise').MockBoundaryViolation[] = [];

      let node: Record<string, unknown> = {
        bad: new Date('2026-12-26T00:00:00.000Z'),
      };
      for (let i = 0; i < 22; i++) {
        node = { left: node, right: node };
      }

      const gas = getPromisedServerScripts<{
        send: (x: unknown) => string;
      }>({
        onBoundaryViolation: (v) => violations.push(v),
        mockupFunctions: {
          send: async () => 'ok',
        },
      });

      const start = performance.now();
      await expect(gas.send(node)).resolves.toBe('ok');
      expect(performance.now() - start).toBeLessThan(1000);
      expect(violations).toHaveLength(1);
      expect(violations[0].reason).toContain('Date');

      const gasWarn = getPromisedServerScripts<{
        send: (x: unknown) => string;
      }>({
        mockupFunctions: {
          send: async () => 'ok',
        },
      });
      await expect(gasWarn.send(node)).resolves.toBe('ok');
      expect(warnSpy).toHaveBeenCalledTimes(1);

      warnSpy.mockRestore();
    });

    it('Symbol.toStringTag が HTMLFormElement のプレーンオブジェクトはフォーム扱いせず違反検出すること', async () => {
      (globalThis as any).google = undefined;
      const spoofedPlain = {
        [Symbol.toStringTag]: 'HTMLFormElement',
        at: new Date('2026-12-26T00:00:00.000Z'),
      };

      const gas = getPromisedServerScripts<{
        submitForm: (form: unknown) => string;
      }>({
        validateBoundary: 'error',
        mockupFunctions: {
          submitForm: async () => 'submitted',
        },
      });

      await expect(gas.submitForm(spoofedPlain)).rejects.toThrow(TypeError);
    });

    it('Symbol.toStringTag の getter が例外を投げても warn モードで Mock が実行・解決すること', async () => {
      (globalThis as any).google = undefined;
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const plainWithThrowingTag = {};
      Object.defineProperty(plainWithThrowingTag, Symbol.toStringTag, {
        get() {
          throw new Error('plain toStringTag exploded');
        },
      });

      const protoWithThrowingTag = {};
      Object.defineProperty(protoWithThrowingTag, Symbol.toStringTag, {
        get() {
          throw new Error('non-plain toStringTag exploded');
        },
      });
      const nonPlainWithThrowingTag = Object.create(protoWithThrowingTag);

      const gas = getPromisedServerScripts<{
        send: (x: unknown) => string;
      }>({
        mockupFunctions: {
          send: async () => 'ok',
        },
      });

      await expect(gas.send(plainWithThrowingTag)).resolves.toBe('ok');
      expect(warnSpy).not.toHaveBeenCalled();

      await expect(gas.send(nonPlainWithThrowingTag)).resolves.toBe('ok');
      expect(warnSpy).toHaveBeenCalledTimes(1);

      warnSpy.mockRestore();
    });

    it('返却された Mock Proxy に対する代入・削除・存在確認・列挙・vi.spyOn が mockupFunctions と整合すること', async () => {
      (globalThis as any).google = undefined;
      type MockServer = {
        foo: () => number;
        bar: () => number;
      };
      const mocks: {
        foo: () => Promise<number>;
        bar?: () => Promise<number>;
      } = {
        foo: async () => 1,
        bar: async () => 10,
      };

      const gas = getPromisedServerScripts<MockServer>({
        mockupFunctions: mocks,
      });

      expect('foo' in gas).toBe(true);
      expect(Object.keys(gas)).toEqual(['foo', 'bar']);

      const spy = vi.spyOn(gas, 'foo');
      await expect(gas.foo()).resolves.toBe(1);
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();

      gas.foo = async () => 2;
      await expect(gas.foo()).resolves.toBe(2);

      delete (gas as { bar?: () => Promise<number> }).bar;
      expect('bar' in gas).toBe(false);
      expect(Object.keys(gas)).toEqual(['foo']);
      expect(gas.bar).toBeUndefined();
    });

    it('BigInt・Map・Set・RegExp・Uint8Array の方向別（arg / return）違反理由が実機 GAS 挙動と一致すること', async () => {
      (globalThis as any).google = undefined;
      const violations: import('../src/promise').MockBoundaryViolation[] = [];

      const gas = getPromisedServerScripts<{
        echo: (payload: unknown) => unknown;
      }>({
        onBoundaryViolation: (v) => violations.push(v),
        mockupFunctions: {
          echo: async () => ({
            big: BigInt(1),
            map: new Map([['k', 1]]),
            set: new Set([1]),
            re: /gas/i,
            bytes: new Uint8Array([1, 2, 3]),
          }),
        },
      });

      await gas.echo({
        big: BigInt(1),
        map: new Map([['k', 1]]),
        set: new Set([1]),
        re: /gas/i,
        bytes: new Uint8Array([1, 2, 3]),
      });

      const byKey = new Map(
        violations.map((v) => [`${v.direction}:${v.path}`, v.reason]),
      );

      expect(byKey.get('arg:args[0].big')).toContain(
        'throws Error synchronously',
      );
      expect(byKey.get('arg:args[0].map')).toContain(
        'throws TypeError synchronously',
      );
      expect(byKey.get('arg:args[0].set')).toContain(
        'throws TypeError synchronously',
      );
      expect(byKey.get('arg:args[0].re')).toContain(
        'throws TypeError synchronously',
      );
      expect(byKey.get('arg:args[0].bytes')).toContain(
        'Uint8Array is prohibited by google.script.run (throws TypeError synchronously in GAS).',
      );

      expect(byKey.get('return:return.big')).toContain(
        'silently coerced to string',
      );
      expect(byKey.get('return:return.map')).toContain(
        'silently degraded to {}',
      );
      expect(byKey.get('return:return.set')).toContain(
        'silently degraded to {}',
      );
      expect(byKey.get('return:return.re')).toContain(
        'silently degraded to {}',
      );
      expect(byKey.get('return:return.bytes')).toContain(
        'Uint8Array is not supported by google.script.run return values.',
      );
    });
  });

  describe('双方向シリアライズ（引数 serialize + 戻り値自動 deserialize）', () => {
    it('標準 serialize/deserialize による双方向 Date 往復が validateBoundary: error 下で違反ゼロで動作すること', async () => {
      const { deserialize, serialize } = await import('../src/json');
      (globalThis as any).google = undefined;

      type SearchRange = { from: Date; to: Date };
      type SearchResult = { count: number; fetchedAt: Date; fromMs: number };
      type Scripts = {
        searchEvents: (
          range: import('../src/json').JsonString<SearchRange>,
        ) => import('../src/json').JsonString<SearchResult>;
      };

      const gas = getPromisedServerScripts<Scripts>({
        parseJson: true,
        validateBoundary: 'error',
        mockupFunctions: {
          searchEvents: async (payload) => {
            const { from, to } = deserialize(payload);
            expect(from).toBeInstanceOf(Date);
            expect(to).toBeInstanceOf(Date);
            return serialize({
              count: 2,
              fetchedAt: new Date('2026-12-26T12:00:00.000Z'),
              fromMs: from.getTime(),
            });
          },
        },
      });

      const fromDate = new Date('2026-12-01T00:00:00.000Z');
      const result = await gas.searchEvents(
        serialize({
          from: fromDate,
          to: new Date('2026-12-31T23:59:59.000Z'),
        }),
      );

      expect(result.count).toBe(2);
      expect(result.fetchedAt).toBeInstanceOf(Date);
      expect(result.fetchedAt.toISOString()).toBe('2026-12-26T12:00:00.000Z');
      expect(result.fromMs).toBe(fromDate.getTime());
    });

    it('taggedSerializer による双方向 Date/Set/BigInt 往復が validateBoundary: error 下で違反ゼロで動作すること', async () => {
      const { taggedSerializer } = await import('../src/json');
      (globalThis as any).google = undefined;

      type FilterPayload = { since: Date; tags: Set<string>; cursor: bigint };
      type FilterResponse = { matchedTags: Set<string>; nextCursor: bigint };
      type Scripts = {
        filterItems: (
          payload: import('../src/json').JsonString<FilterPayload>,
        ) => import('../src/json').JsonString<FilterResponse>;
      };

      const gas = getPromisedServerScripts<Scripts>({
        serializer: taggedSerializer,
        validateBoundary: 'error',
        mockupFunctions: {
          filterItems: async (encoded) => {
            const { since, tags, cursor } =
              taggedSerializer.deserialize(encoded);
            expect(since).toBeInstanceOf(Date);
            expect(tags).toBeInstanceOf(Set);
            expect(cursor).toBe(BigInt(42));
            return taggedSerializer.serialize({
              matchedTags: new Set([...tags, 'verified']),
              nextCursor: cursor + BigInt(1),
            });
          },
        },
      });

      const res = await gas.filterItems(
        taggedSerializer.serialize({
          since: new Date('2026-12-26T00:00:00.000Z'),
          tags: new Set(['gas']),
          cursor: BigInt(42),
        }),
      );

      expect(res.matchedTags).toBeInstanceOf(Set);
      expect([...res.matchedTags]).toEqual(['gas', 'verified']);
      expect(res.nextCursor).toBe(BigInt(43));
    });

    it('async サーバー関数（Promise<JsonString<T>>）でも PromisedWithJson が JsonString を展開すること', async () => {
      const { serialize } = await import('../src/json');
      (globalThis as any).google = undefined;

      type AsyncScripts = {
        fetchData: () => Promise<
          import('../src/json').JsonString<{ at: Date; ok: boolean }>
        >;
      };

      const gas = getPromisedServerScripts<AsyncScripts>({
        parseJson: true,
        validateBoundary: 'error',
        mockupFunctions: {
          fetchData: async () =>
            serialize({ at: new Date('2026-12-30T00:00:00.000Z'), ok: true }),
        },
      });

      const res = await gas.fetchData();
      const at: Date = res.at;
      const ok: boolean = res.ok;
      expect(at).toBeInstanceOf(Date);
      expect(ok).toBe(true);
    });
  });

  describe('thenable 判定の安全性 (.then アクセス)', () => {
    it('実 GAS 環境で .then にアクセスしても例外を投げず undefined を返し、async 関数から安全に返却・await できること', async () => {
      (globalThis as any).google = {
        script: {
          run: {
            withSuccessHandler: vi.fn((cb: (v: unknown) => void) => ({
              withFailureHandler: vi.fn().mockReturnValue({
                ping: () => cb('pong'),
              }),
            })),
            ping: vi.fn(),
          },
        },
      };

      const gas = getPromisedServerScripts<{ ping: () => string }>();
      expect((gas as any).then).toBeUndefined();

      const getClientAsync = async () => gas;
      const resolved = await getClientAsync();
      expect(resolved).toBe(gas);
      expect(await resolved.ping()).toBe('pong');
    });

    it('モック環境で strictMock: false の場合も .then は undefined を返し警告を出さないこと', async () => {
      (globalThis as any).google = undefined;
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const gas = getPromisedServerScripts<{ ping: () => string }>({
        strictMock: false,
      });
      expect((gas as any).then).toBeUndefined();
      const resolved = await Promise.resolve(gas);
      expect(resolved).toBe(gas);
      expect(warnSpy).not.toHaveBeenCalled();

      warnSpy.mockRestore();
    });
  });
});
