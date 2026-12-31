import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type GenerateOptions, generateTypes } from '../src/index';

// consola, chokidarのモック
vi.mock('consola', () => ({
  consola: { info: vi.fn(), error: vi.fn(), success: vi.fn() },
}));
vi.mock('chokidar', () => ({
  default: {
    watch: vi.fn(() => ({
      on: vi.fn().mockReturnThis(),
      close: vi.fn(),
    })),
  },
  watch: vi.fn(() => ({
    on: vi.fn().mockReturnThis(),
    close: vi.fn(),
  })),
}));

// generateAppsScriptTypesのモック
vi.mock('../src/modules/generate', () => ({
  generateAppsScriptTypes: vi.fn().mockResolvedValue(undefined),
}));

// pathのモック
vi.mock('node:path', () => ({
  resolve: vi.fn((...args: string[]) => args.join('/')),
  relative: vi.fn((base: string, file: string) => file.replace(base, '')),
  join: vi.fn((...args: string[]) => args.join('/')),
}));

describe('generateTypes', () => {
  const baseOptions: GenerateOptions = {
    project: '/project',
    srcDir: 'src',
    outDir: 'out',
    outputFile: 'types.ts',
    watch: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('watch=falseでprocess.exitを呼ばずにPromise<void>で正常に完了する', async () => {
    const exitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => undefined) as any);
    await expect(
      generateTypes({ ...baseOptions, watch: false }),
    ).resolves.toBeUndefined();
    expect(exitSpy).not.toHaveBeenCalled();
    exitSpy.mockRestore();
  });

  it('watch=trueでwatcherが起動する', async () => {
    const { consola } = await import('consola');
    const exitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => undefined) as any);
    const onceSpy = vi
      .spyOn(process, 'once')
      .mockImplementation(() => process as any);
    await generateTypes({ ...baseOptions, watch: true });
    expect(consola.success).toHaveBeenCalled();
    expect(consola.error).not.toHaveBeenCalled();
    expect(onceSpy).toHaveBeenCalledWith('SIGINT', expect.any(Function));
    expect(onceSpy).toHaveBeenCalledWith('SIGTERM', expect.any(Function));
    expect(exitSpy).not.toHaveBeenCalled();
    exitSpy.mockRestore();
    onceSpy.mockRestore();
  });

  it('GenerateOptions型のテスト', () => {
    const opts: GenerateOptions = { ...baseOptions };
    expect(opts.project).toBe('/project');
    expect(opts.watch).toBe(false);
  });

  it('generateAppsScriptTypesで例外時にconsola.errorが呼ばれrejectされる', async () => {
    const { generateAppsScriptTypes } = await import('../src/modules/generate');
    (generateAppsScriptTypes as any).mockRejectedValueOnce(new Error('fail'));
    const { consola } = await import('consola');
    const exitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => undefined) as any);
    await expect(
      generateTypes({ ...baseOptions, watch: false }),
    ).rejects.toThrow('fail');
    expect(consola.error).toHaveBeenCalled();
    expect(exitSpy).not.toHaveBeenCalled();
    exitSpy.mockRestore();
  });

  it('watch=trueでchokidar.watchが正しいパスで呼ばれる', async () => {
    const { watch } = await import('chokidar');
    const { resolve } = await import('node:path');

    const onceSpy = vi
      .spyOn(process, 'once')
      .mockImplementation(() => process as any);

    await generateTypes({ ...baseOptions, watch: true });

    expect(resolve).toHaveBeenCalledWith('/project', 'src');
    expect(watch).toHaveBeenCalledWith(
      expect.stringContaining('/project/src'),
      expect.objectContaining({
        ignored: ['node_modules', 'dist'],
        persistent: true,
        ignoreInitial: true,
      }),
    );

    onceSpy.mockRestore();
  });

  it('初期生成時のエラーハンドリング', async () => {
    const { generateAppsScriptTypes } = await import('../src/modules/generate');
    const { consola } = await import('consola');

    // 初期生成でエラーを投げる
    (generateAppsScriptTypes as any).mockRejectedValueOnce(
      new Error('Initial generation failed'),
    );

    await expect(
      generateTypes({ ...baseOptions, watch: false }),
    ).rejects.toThrow('Initial generation failed');

    expect(consola.error).toHaveBeenCalledWith(
      'Type generation failed: Initial generation failed',
      expect.any(Error),
    );
  });

  it('パスが正しく正規化される（Windowsパス）', async () => {
    const { watch } = await import('chokidar');

    const onceSpy = vi
      .spyOn(process, 'once')
      .mockImplementation(() => process as any);

    await generateTypes({ ...baseOptions, watch: true });

    // resolveが呼ばれた後のパスが正規化されることを確認
    expect(watch).toHaveBeenCalledWith(
      expect.stringMatching(/\/project\/src$/), // バックスラッシュがスラッシュに変換される
      expect.any(Object),
    );

    onceSpy.mockRestore();
  });

  it('consola.infoが適切に呼ばれる', async () => {
    const { consola } = await import('consola');

    await generateTypes({ ...baseOptions, watch: false });

    expect(consola.info).toHaveBeenCalledWith('Generating AppsScript types...');
    expect(consola.info).toHaveBeenCalledWith('Type generation complete.');
  });

  it('watch=trueでconsola.infoが適切に呼ばれる', async () => {
    const { consola } = await import('consola');

    const onceSpy = vi
      .spyOn(process, 'once')
      .mockImplementation(() => process as any);

    await generateTypes({ ...baseOptions, watch: true });

    // watch=trueのときは "Generating..." は表示されない
    expect(consola.info).not.toHaveBeenCalledWith(
      'Generating AppsScript types...',
    );
    expect(consola.info).not.toHaveBeenCalledWith('Type generation complete.');

    // Watch開始ログは出力される
    expect(consola.info).toHaveBeenCalledWith(
      expect.stringContaining('Watching for changes in'),
    );

    onceSpy.mockRestore();
  });

  it('watch=trueでファイル変更時に再生成が実行される', async () => {
    const { watch } = await import('chokidar');
    const { generateAppsScriptTypes } = await import('../src/modules/generate');

    let readyCallback: () => void = () => {};
    let allCallback: (event: string, path: string) => void = () => {};

    const mockWatcher = {
      on: vi.fn((event: string, callback: any) => {
        if (event === 'ready') {
          readyCallback = callback;
        }
        if (event === 'all') {
          allCallback = callback;
        }
        return mockWatcher;
      }),
      close: vi.fn(),
    };
    (watch as any).mockReturnValue(mockWatcher);

    const onceSpy = vi
      .spyOn(process, 'once')
      .mockImplementation(() => process as any);

    // 1回目の呼び出し
    await generateTypes({ ...baseOptions, watch: true });
    expect(generateAppsScriptTypes).toHaveBeenCalledTimes(1);

    // on('ready')のコールバックを実行
    await readyCallback();

    // on('all')のコールバックを実行（ファイル変更をシミュレート）
    await allCallback('change', '/project/src/somefile.ts');

    // 2回目の呼び出しを確認
    expect(generateAppsScriptTypes).toHaveBeenCalledTimes(2);

    onceSpy.mockRestore();
  });

  it('check=true または strict=true で GasnukiValidationError が発生した場合は process.exit を呼ばず reject する', async () => {
    const { generateAppsScriptTypes } = await import('../src/modules/generate');
    const { GasnukiValidationError } = await import(
      '../src/modules/diagnostics'
    );
    (generateAppsScriptTypes as any).mockRejectedValueOnce(
      new GasnukiValidationError('check failed', 'check'),
    );

    const exitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => undefined) as any);

    await expect(
      generateTypes({ ...baseOptions, check: true }),
    ).rejects.toThrow(GasnukiValidationError);
    expect(exitSpy).not.toHaveBeenCalled();
    exitSpy.mockRestore();
  });

  it('check=true で一般例外（例: EISDIR）が発生した場合も process.exit を呼ばず reject する', async () => {
    const { generateAppsScriptTypes } = await import('../src/modules/generate');
    (generateAppsScriptTypes as any).mockRejectedValueOnce(
      new Error('EISDIR: illegal operation on a directory, read'),
    );

    const exitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => undefined) as any);

    await expect(
      generateTypes({ ...baseOptions, check: true }),
    ).rejects.toThrow('EISDIR');
    expect(exitSpy).not.toHaveBeenCalled();
    exitSpy.mockRestore();
  });

  it('watch=true と check=true の併用はエラーログを出して process.exit を呼ばず reject する', async () => {
    const { consola } = await import('consola');
    const exitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => undefined) as any);

    await expect(
      generateTypes({ ...baseOptions, watch: true, check: true }),
    ).rejects.toThrow('--watch');
    expect(consola.error).toHaveBeenCalledWith(
      expect.stringContaining('--watch'),
    );
    expect(exitSpy).not.toHaveBeenCalled();
    exitSpy.mockRestore();
  });

  it('通常生成（watch=false, check=false）で予期せぬ例外が発生した場合も process.exit を呼ばず reject する', async () => {
    const { generateAppsScriptTypes } = await import('../src/modules/generate');
    (generateAppsScriptTypes as any).mockRejectedValueOnce(
      new Error('Unexpected filesystem error'),
    );

    const exitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => undefined) as any);

    await expect(
      generateTypes({ ...baseOptions, watch: false, check: false }),
    ).rejects.toThrow('Unexpected filesystem error');
    expect(exitSpy).not.toHaveBeenCalled();
    exitSpy.mockRestore();
  });

  it('watch=true で SIGINT/SIGTERM は process.once で登録され、close 待機中も追加シグナルを抑止しつつ process.exit を呼ばず watcher.close() を 1 回だけ実行する', async () => {
    const { watch } = await import('chokidar');
    let resolveClose: () => void = () => {};
    const mockClose = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveClose = resolve;
        }),
    );
    const mockWatcher = {
      on: vi.fn().mockReturnThis(),
      close: mockClose,
    };
    (watch as any).mockReturnValueOnce(mockWatcher);

    const registeredHandlers = new Map<string, () => Promise<void>>();
    const onceSpy = vi.spyOn(process, 'once').mockImplementation(((
      event: string,
      listener: () => Promise<void>,
    ) => {
      registeredHandlers.set(event, listener);
      return process;
    }) as any);
    const onSpy = vi
      .spyOn(process, 'on')
      .mockImplementation((() => process) as any);
    const offSpy = vi
      .spyOn(process, 'off')
      .mockImplementation((() => process) as any);
    const exitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => undefined) as any);

    await generateTypes({ ...baseOptions, watch: true });

    expect(onceSpy).toHaveBeenCalledWith('SIGINT', expect.any(Function));
    expect(onceSpy).toHaveBeenCalledWith('SIGTERM', expect.any(Function));

    const sigintHandler = registeredHandlers.get('SIGINT');
    const sigtermHandler = registeredHandlers.get('SIGTERM');
    expect(sigintHandler).toBeDefined();
    expect(sigtermHandler).toBeDefined();

    // SIGINT と SIGTERM が連続発火しても watcher.close() は 1 回のみ、かつ close 完了まで抑止リスナーが維持される
    const closingPromise = Promise.all([sigintHandler?.(), sigtermHandler?.()]);
    expect(onSpy).toHaveBeenCalledWith('SIGINT', expect.any(Function));
    expect(onSpy).toHaveBeenCalledWith('SIGTERM', expect.any(Function));
    const earlyRemovals = offSpy.mock.calls.filter(
      ([, listener]) => listener !== sigintHandler,
    );
    expect(earlyRemovals).toHaveLength(0);
    expect(exitSpy).not.toHaveBeenCalled();

    const ignoreSigint = onSpy.mock.calls.find(
      ([event]) => event === 'SIGINT',
    )?.[1];
    const ignoreSigterm = onSpy.mock.calls.find(
      ([event]) => event === 'SIGTERM',
    )?.[1];

    resolveClose();
    await closingPromise;

    expect(mockClose).toHaveBeenCalledTimes(1);
    expect(offSpy).toHaveBeenCalledWith('SIGINT', sigintHandler);
    expect(offSpy).toHaveBeenCalledWith('SIGTERM', sigtermHandler);
    expect(offSpy).toHaveBeenCalledWith('SIGINT', ignoreSigint);
    expect(offSpy).toHaveBeenCalledWith('SIGTERM', ignoreSigterm);
    expect(exitSpy).not.toHaveBeenCalled();

    onceSpy.mockRestore();
    onSpy.mockRestore();
    offSpy.mockRestore();
    exitSpy.mockRestore();
  });

  it('watch=true で watcher.close() が失敗した場合はエラーログを出力し、process.exit を呼ばず抑止リスナーを解除する', async () => {
    const { watch } = await import('chokidar');
    const { consola } = await import('consola');
    const mockClose = vi.fn().mockRejectedValueOnce(new Error('close failed'));
    const mockWatcher = {
      on: vi.fn().mockReturnThis(),
      close: mockClose,
    };
    (watch as any).mockReturnValueOnce(mockWatcher);

    const registeredHandlers = new Map<string, () => Promise<void>>();
    const onceSpy = vi.spyOn(process, 'once').mockImplementation(((
      event: string,
      listener: () => Promise<void>,
    ) => {
      registeredHandlers.set(event, listener);
      return process;
    }) as any);
    const onSpy = vi
      .spyOn(process, 'on')
      .mockImplementation((() => process) as any);
    const offSpy = vi
      .spyOn(process, 'off')
      .mockImplementation((() => process) as any);
    const exitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => undefined) as any);

    const onWatchCloseError = vi.fn();

    await generateTypes({ ...baseOptions, watch: true, onWatchCloseError });
    await registeredHandlers.get('SIGINT')?.();

    const ignoreSigint = onSpy.mock.calls.find(
      ([event]) => event === 'SIGINT',
    )?.[1];
    const ignoreSigterm = onSpy.mock.calls.find(
      ([event]) => event === 'SIGTERM',
    )?.[1];

    expect(consola.error).toHaveBeenCalledWith(
      'Failed to close watcher: close failed',
      expect.any(Error),
    );
    expect(onWatchCloseError).toHaveBeenCalledWith(expect.any(Error));
    expect(offSpy).toHaveBeenCalledWith('SIGINT', ignoreSigint);
    expect(offSpy).toHaveBeenCalledWith('SIGTERM', ignoreSigterm);
    expect(exitSpy).not.toHaveBeenCalled();

    onceSpy.mockRestore();
    onSpy.mockRestore();
    offSpy.mockRestore();
    exitSpy.mockRestore();
  });

  it('watch=true で非同期 watcher error イベントを捕捉し consola.error で記録する', async () => {
    const { watch } = await import('chokidar');
    const { consola } = await import('consola');
    let errorHandler: ((error: unknown) => void) | undefined;
    const mockWatcher = {
      on: vi.fn((event: string, listener: (...args: any[]) => void) => {
        if (event === 'error') {
          errorHandler = listener;
        }
        return mockWatcher;
      }),
      close: vi.fn(),
    };
    (watch as any).mockReturnValueOnce(mockWatcher);
    const onceSpy = vi
      .spyOn(process, 'once')
      .mockImplementation(() => process as any);

    await generateTypes({ ...baseOptions, watch: true });
    expect(errorHandler).toBeTypeOf('function');

    const watcherErr = new Error('EMFILE');
    expect(() => errorHandler?.(watcherErr)).not.toThrow();
    expect(consola.error).toHaveBeenCalledWith(
      'Watcher error: EMFILE',
      watcherErr,
    );

    onceSpy.mockRestore();
  });

  it('onWatchCloseError 自体が例外を投げても未処理拒否にせずエラーログを記録しリスナーを解除する', async () => {
    const { watch } = await import('chokidar');
    const { consola } = await import('consola');
    const mockWatcher = {
      on: vi.fn().mockReturnThis(),
      close: vi.fn().mockRejectedValueOnce(new Error('close failed')),
    };
    (watch as any).mockReturnValueOnce(mockWatcher);

    const registeredHandlers = new Map<string, () => Promise<void>>();
    const onceSpy = vi.spyOn(process, 'once').mockImplementation(((
      event: string,
      listener: () => Promise<void>,
    ) => {
      registeredHandlers.set(event, listener);
      return process;
    }) as any);
    const onSpy = vi
      .spyOn(process, 'on')
      .mockImplementation((() => process) as any);
    const offSpy = vi
      .spyOn(process, 'off')
      .mockImplementation((() => process) as any);

    const callbackErr = new Error('callback boom');
    const onWatchCloseError = vi.fn(() => {
      throw callbackErr;
    });

    await generateTypes({ ...baseOptions, watch: true, onWatchCloseError });
    await expect(registeredHandlers.get('SIGINT')?.()).resolves.toBeUndefined();

    expect(consola.error).toHaveBeenCalledWith(
      'onWatchCloseError callback failed: callback boom',
      callbackErr,
    );
    const ignoreSigint = onSpy.mock.calls.find(([s]) => s === 'SIGINT')?.[1];
    const ignoreSigterm = onSpy.mock.calls.find(([s]) => s === 'SIGTERM')?.[1];
    expect(ignoreSigint).toBeTypeOf('function');
    expect(ignoreSigterm).toBeTypeOf('function');
    expect(offSpy).toHaveBeenCalledWith('SIGINT', ignoreSigint);
    expect(offSpy).toHaveBeenCalledWith('SIGTERM', ignoreSigterm);

    onceSpy.mockRestore();
    onSpy.mockRestore();
    offSpy.mockRestore();
  });

  it('非同期 onWatchCloseError が reject しても未処理拒否にせずエラーログを記録しリスナーを解除する', async () => {
    const { watch } = await import('chokidar');
    const { consola } = await import('consola');
    const mockWatcher = {
      on: vi.fn().mockReturnThis(),
      close: vi.fn().mockRejectedValueOnce(new Error('close failed')),
    };
    (watch as any).mockReturnValueOnce(mockWatcher);

    const registeredHandlers = new Map<string, () => Promise<void>>();
    const onceSpy = vi.spyOn(process, 'once').mockImplementation(((
      event: string,
      listener: () => Promise<void>,
    ) => {
      registeredHandlers.set(event, listener);
      return process;
    }) as any);
    const onSpy = vi
      .spyOn(process, 'on')
      .mockImplementation((() => process) as any);
    const offSpy = vi
      .spyOn(process, 'off')
      .mockImplementation((() => process) as any);

    let releasedBeforeCallback = false;
    const asyncCallbackErr = new Error('async callback boom');
    const onWatchCloseError = vi.fn(async () => {
      const ignoreSigint = onSpy.mock.calls.find(([s]) => s === 'SIGINT')?.[1];
      const ignoreSigterm = onSpy.mock.calls.find(
        ([s]) => s === 'SIGTERM',
      )?.[1];
      releasedBeforeCallback =
        offSpy.mock.calls.some(
          ([s, fn]) => s === 'SIGINT' && fn === ignoreSigint,
        ) &&
        offSpy.mock.calls.some(
          ([s, fn]) => s === 'SIGTERM' && fn === ignoreSigterm,
        );
      throw asyncCallbackErr;
    });

    await generateTypes({ ...baseOptions, watch: true, onWatchCloseError });
    await expect(registeredHandlers.get('SIGINT')?.()).resolves.toBeUndefined();

    const ignoreSigint = onSpy.mock.calls.find(([s]) => s === 'SIGINT')?.[1];
    const ignoreSigterm = onSpy.mock.calls.find(([s]) => s === 'SIGTERM')?.[1];
    expect(ignoreSigint).toBeTypeOf('function');
    expect(ignoreSigterm).toBeTypeOf('function');
    expect(releasedBeforeCallback).toBe(true);
    expect(consola.error).toHaveBeenCalledWith(
      'onWatchCloseError callback failed: async callback boom',
      asyncCallbackErr,
    );
    expect(offSpy).toHaveBeenCalledWith('SIGINT', ignoreSigint);
    expect(offSpy).toHaveBeenCalledWith('SIGTERM', ignoreSigterm);

    onceSpy.mockRestore();
    onSpy.mockRestore();
    offSpy.mockRestore();
  });

  it('watch=true で連続イベントが発生しても再生成が直列実行され、最新トリガーが取りこぼされないこと', async () => {
    const { watch } = await import('chokidar');
    const { generateAppsScriptTypes } = await import('../src/modules/generate');

    let readyHandler: (() => Promise<void>) | undefined;
    let allHandler:
      | ((event: string, filePath: string) => Promise<void>)
      | undefined;

    const mockWatcher = {
      on: vi.fn((event: string, listener: (...args: any[]) => any) => {
        if (event === 'ready') {
          readyHandler = listener;
        } else if (event === 'all') {
          allHandler = listener;
        }
        return mockWatcher;
      }),
      add: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    };
    (watch as any).mockReturnValueOnce(mockWatcher);

    const onceSpy = vi
      .spyOn(process, 'once')
      .mockImplementation(() => process as any);

    let inFlight = 0;
    let maxConcurrent = 0;
    let resolveFirstWatchRun!: () => void;
    let callCount = 0;
    (generateAppsScriptTypes as any).mockImplementation(async () => {
      callCount++;
      inFlight++;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      if (callCount === 2) {
        await new Promise<void>((r) => {
          resolveFirstWatchRun = r;
        });
      }
      inFlight--;
    });

    await generateTypes({ ...baseOptions, watch: true });
    await readyHandler?.();

    const p1 = allHandler?.('change', '/project/server/a.ts');
    const p2 = allHandler?.('change', '/project/server/b.ts');
    const p3 = allHandler?.('change', '/project/server/c.ts');

    resolveFirstWatchRun();
    await Promise.all([p1, p2, p3]);

    expect(maxConcurrent).toBe(1);
    // Initial run (1) + first watch run (2) + coalesced latest pending run (3)
    expect(callCount).toBe(3);

    onceSpy.mockRestore();
  });

  it('watch=true で AbortSignal によるプログラム的終了が watcher.close() を呼びリスナーを解除すること', async () => {
    const { watch } = await import('chokidar');
    const mockClose = vi.fn().mockResolvedValue(undefined);
    const mockWatcher = {
      on: vi.fn().mockReturnThis(),
      add: vi.fn(),
      close: mockClose,
    };
    (watch as any).mockReturnValueOnce(mockWatcher);

    const onceSpy = vi
      .spyOn(process, 'once')
      .mockImplementation(() => process as any);
    const onSpy = vi
      .spyOn(process, 'on')
      .mockImplementation(() => process as any);
    const offSpy = vi
      .spyOn(process, 'off')
      .mockImplementation(() => process as any);

    const controller = new AbortController();
    await generateTypes({
      ...baseOptions,
      watch: true,
      signal: controller.signal,
    });

    controller.abort();
    await new Promise((r) => setTimeout(r, 0));

    expect(mockClose).toHaveBeenCalledTimes(1);

    onceSpy.mockRestore();
    onSpy.mockRestore();
    offSpy.mockRestore();
  });
});
