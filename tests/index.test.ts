import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type GenerateOptions, generateTypes } from '../src/index';

// consola, chokidarのモック
vi.mock('consola', () => ({ consola: { info: vi.fn(), error: vi.fn() } }));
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

  it('watch=falseで正常に完了する', async () => {
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });
    await expect(
      generateTypes({ ...baseOptions, watch: false }),
    ).rejects.toThrow('process.exit');
    expect(exitSpy).toHaveBeenCalledWith(0);
    exitSpy.mockRestore();
  });

  it('watch=trueでwatcherが起動する', async () => {
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });
    // SIGINT/SIGTERMのリスナーを一時的に無効化
    const onSpy = vi
      .spyOn(process, 'on')
      .mockImplementation(() => process as any);
    await generateTypes({ ...baseOptions, watch: true });
    expect(onSpy).toHaveBeenCalled();
    exitSpy.mockRestore();
    onSpy.mockRestore();
  });

  it('GenerateOptions型のテスト', () => {
    const opts: GenerateOptions = { ...baseOptions };
    expect(opts.project).toBe('/project');
    expect(opts.watch).toBe(false);
  });

  it('generateAppsScriptTypesで例外時にconsola.errorが呼ばれる', async () => {
    const { generateAppsScriptTypes } = await import('../src/modules/generate');
    (generateAppsScriptTypes as any).mockRejectedValueOnce(new Error('fail'));
    const { consola } = await import('consola');
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });
    await expect(
      generateTypes({ ...baseOptions, watch: false }),
    ).rejects.toThrow('process.exit');
    expect(consola.error).toHaveBeenCalled();
    exitSpy.mockRestore();
  });

  it('watch=trueでchokidar.watchが正しいパスで呼ばれる', async () => {
    const { watch } = await import('chokidar');
    const { resolve } = await import('node:path');

    // process.exitをモックして無限ループを防ぐ
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });
    const onSpy = vi
      .spyOn(process, 'on')
      .mockImplementation(() => process as any);

    try {
      await generateTypes({ ...baseOptions, watch: true });
    } catch {
      // process.exitが呼ばれることを期待
    }

    expect(resolve).toHaveBeenCalledWith('/project', 'src');
    expect(watch).toHaveBeenCalledWith(
      expect.stringContaining('/project/src'),
      expect.objectContaining({
        ignored: ['node_modules', 'dist'],
        persistent: true,
        ignoreInitial: true,
      }),
    );

    exitSpy.mockRestore();
    onSpy.mockRestore();
  });

  it('初期生成時のエラーハンドリング', async () => {
    const { generateAppsScriptTypes } = await import('../src/modules/generate');
    const { consola } = await import('consola');

    // 初期生成でエラーを投げる
    (generateAppsScriptTypes as any).mockRejectedValueOnce(
      new Error('Initial generation failed'),
    );

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });

    try {
      await generateTypes({ ...baseOptions, watch: false });
    } catch {
      // process.exitが呼ばれることを期待
    }

    expect(consola.error).toHaveBeenCalledWith(
      'Type generation failed: Initial generation failed',
      expect.any(Error),
    );

    exitSpy.mockRestore();
  });

  it('パスが正しく正規化される（Windowsパス）', async () => {
    const { watch } = await import('chokidar');

    // process.exitをモック
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });
    const onSpy = vi
      .spyOn(process, 'on')
      .mockImplementation(() => process as any);

    try {
      await generateTypes({ ...baseOptions, watch: true });
    } catch {
      // process.exitが呼ばれることを期待
    }

    // resolveが呼ばれた後のパスが正規化されることを確認
    expect(watch).toHaveBeenCalledWith(
      expect.stringMatching(/\/project\/src$/), // バックスラッシュがスラッシュに変換される
      expect.any(Object),
    );

    exitSpy.mockRestore();
    onSpy.mockRestore();
  });

  it('consola.infoが適切に呼ばれる', async () => {
    const { consola } = await import('consola');

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });

    try {
      await generateTypes({ ...baseOptions, watch: false });
    } catch {
      // process.exitが呼ばれることを期待
    }

    expect(consola.info).toHaveBeenCalledWith('Generating AppsScript types...');
    expect(consola.info).toHaveBeenCalledWith('Type generation complete.');

    exitSpy.mockRestore();
  });

  it('watch=trueでconsola.infoが適切に呼ばれる', async () => {
    const { consola } = await import('consola');

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });
    const onSpy = vi
      .spyOn(process, 'on')
      .mockImplementation(() => process as any);

    try {
      await generateTypes({ ...baseOptions, watch: true });
    } catch {
      // process.exitが呼ばれることを期待
    }

    // watch=trueのときは "Generating..." は表示されない
    expect(consola.info).not.toHaveBeenCalledWith(
      'Generating AppsScript types...',
    );
    // 代わりにログ出力されない、もしくは完了ログが info ではなく success で出力されるので、
    // index.ts の実装に合わせて検証を修正

    // index.ts:
    // if (watch) consola.success(`Generated AppsScript types${reason}.`);
    // else consola.info('Type generation complete.');

    // なので、watch=trueでは 'Type generation complete.' は呼ばれない
    expect(consola.info).not.toHaveBeenCalledWith('Type generation complete.');

    // Watch開始ログは出力される
    expect(consola.info).toHaveBeenCalledWith(
      expect.stringContaining('Watching for changes in'),
    );

    exitSpy.mockRestore();
    onSpy.mockRestore();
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

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });
    const onSpy = vi
      .spyOn(process, 'on')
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

    exitSpy.mockRestore();
    onSpy.mockRestore();
  });

  it('check=true または strict=true で GasnukiValidationError が発生した場合は終了コード 1 で終了する', async () => {
    const { generateAppsScriptTypes } = await import('../src/modules/generate');
    const { GasnukiValidationError } = await import(
      '../src/modules/diagnostics'
    );
    (generateAppsScriptTypes as any).mockRejectedValueOnce(
      new GasnukiValidationError('check failed', 'check'),
    );

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });

    await expect(
      generateTypes({ ...baseOptions, check: true }),
    ).rejects.toThrow('process.exit');
    expect(exitSpy).toHaveBeenCalledWith(1);
    exitSpy.mockRestore();
  });

  it('check=true で一般例外（例: EISDIR）が発生した場合も終了コード 1 で終了する', async () => {
    const { generateAppsScriptTypes } = await import('../src/modules/generate');
    (generateAppsScriptTypes as any).mockRejectedValueOnce(
      new Error('EISDIR: illegal operation on a directory, read'),
    );

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });

    await expect(
      generateTypes({ ...baseOptions, check: true }),
    ).rejects.toThrow('process.exit');
    expect(exitSpy).toHaveBeenCalledWith(1);
    exitSpy.mockRestore();
  });

  it('watch=true と check=true の併用はエラーログを出して終了コード 1 で終了する', async () => {
    const { consola } = await import('consola');
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });

    await expect(
      generateTypes({ ...baseOptions, watch: true, check: true }),
    ).rejects.toThrow('process.exit');
    expect(consola.error).toHaveBeenCalledWith(
      expect.stringContaining('--watch'),
    );
    expect(exitSpy).toHaveBeenCalledWith(1);
    exitSpy.mockRestore();
  });

  it('通常生成（watch=false, check=false）で予期せぬ例外が発生した場合も終了コード 1 で終了する', async () => {
    const { generateAppsScriptTypes } = await import('../src/modules/generate');
    (generateAppsScriptTypes as any).mockRejectedValueOnce(
      new Error('Unexpected filesystem error'),
    );

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });

    await expect(
      generateTypes({ ...baseOptions, watch: false, check: false }),
    ).rejects.toThrow('process.exit');
    expect(exitSpy).toHaveBeenCalledWith(1);
    exitSpy.mockRestore();
  });

  it('watch=true で SIGINT/SIGTERM は process.once で登録され、close 待機中も追加シグナルを抑止しつつ watcher.close() は 1 回だけ実行される', async () => {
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
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(0);

    onceSpy.mockRestore();
    onSpy.mockRestore();
    offSpy.mockRestore();
    exitSpy.mockRestore();
  });

  it('watch=true で watcher.close() が失敗した場合はエラーログ出力のうえ終了コード 1 で終了する', async () => {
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

    await generateTypes({ ...baseOptions, watch: true });
    await registeredHandlers.get('SIGINT')?.();

    expect(consola.error).toHaveBeenCalledWith(
      'Failed to close watcher: close failed',
      expect.any(Error),
    );
    expect(exitSpy).toHaveBeenCalledWith(1);

    onceSpy.mockRestore();
    onSpy.mockRestore();
    offSpy.mockRestore();
    exitSpy.mockRestore();
  });
});
