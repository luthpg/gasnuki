import type { ResolvedConfig, ViteDevServer } from 'vite';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';
import { loadConfig } from '../src/modules/config';

// Import the functions to be mocked
import { generateAppsScriptTypes } from '../src/modules/generate';
import { gasnuki } from '../src/vite';

// Mock the entire modules
vi.mock('../src/modules/generate', () => ({
  generateAppsScriptTypes: vi.fn(),
}));

vi.mock('../src/modules/config', () => ({
  loadConfig: vi.fn(),
}));

// Mock consola to prevent logging during tests
vi.mock('consola', () => ({
  consola: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe('vite-plugin-gasnuki', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    // Reset mocks before each test
    (loadConfig as Mock).mockResolvedValue({});
    (generateAppsScriptTypes as Mock).mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const getPlugin = (options?: import('../src/vite').GasnukiViteOptions) => {
    return gasnuki(options) as any; // Use 'as any' to access internal properties for testing
  };

  const mockViteConfig = {
    root: '/project/root',
    command: 'serve',
  } as unknown as ResolvedConfig;

  const mockViteBuildConfig = {
    root: '/project/root',
    command: 'build',
  } as unknown as ResolvedConfig;

  const mockViteServer = {
    watcher: {
      on: vi.fn(),
    },
  } as unknown as ViteDevServer;

  it('should have the correct name and default apply behavior (serve + build)', () => {
    const plugin = getPlugin();
    expect(plugin.name).toBe('vite-plugin-gasnuki');
    expect(plugin.apply).toBeUndefined();

    const serveOnlyPlugin = getPlugin({ build: false });
    expect(serveOnlyPlugin.apply).toBe('serve');
  });

  it('should call generator with default options', async () => {
    const plugin = getPlugin();
    await plugin.configResolved(mockViteConfig);
    await plugin.configureServer(mockViteServer);
    await vi.advanceTimersByTimeAsync(300);

    expect(loadConfig).toHaveBeenCalledWith('/project/root');
    expect(generateAppsScriptTypes).toHaveBeenCalledWith(
      expect.objectContaining({
        srcDir: 'server',
        outDir: 'types',
        outputFile: 'appsscript.ts',
        project: '/project/root',
        quiet: true, // vite.ts passes quiet: true
        onDependenciesResolved: expect.any(Function),
      }),
    );
  });

  it('should call generator with config from gasnuki.config.ts', async () => {
    (loadConfig as Mock).mockResolvedValue({ srcDir: 'custom/server' });
    const plugin = getPlugin();
    await plugin.configResolved(mockViteConfig);
    await plugin.configureServer(mockViteServer);
    await vi.advanceTimersByTimeAsync(300);

    expect(generateAppsScriptTypes).toHaveBeenCalledWith(
      expect.objectContaining({
        srcDir: 'custom/server',
        outDir: 'types',
        quiet: true,
      }),
    );
  });

  it('should prioritize plugin options over file config', async () => {
    (loadConfig as Mock).mockResolvedValue({
      srcDir: 'custom/server',
      outDir: 'custom/types',
    });
    const plugin = getPlugin({ srcDir: 'vite/config/server' });
    await plugin.configResolved(mockViteConfig);
    await plugin.configureServer(mockViteServer);
    await vi.advanceTimersByTimeAsync(300);

    expect(generateAppsScriptTypes).toHaveBeenCalledWith(
      expect.objectContaining({
        srcDir: 'vite/config/server',
        outDir: 'custom/types',
        quiet: true,
      }),
    );
  });

  it('should register a file watcher', async () => {
    const plugin = getPlugin();
    await plugin.configResolved(mockViteConfig);
    await plugin.configureServer(mockViteServer);

    expect(mockViteServer.watcher.on).toHaveBeenCalledWith(
      'all',
      expect.any(Function),
    );
  });

  it('should trigger generation on file change in target directory', async () => {
    const plugin = getPlugin({ srcDir: 'app/server' });
    await plugin.configResolved(mockViteConfig);
    await plugin.configureServer(mockViteServer);

    // Initial call on startup
    await vi.advanceTimersByTimeAsync(300);
    expect(generateAppsScriptTypes).toHaveBeenCalledTimes(1);

    // Get the watcher callback and simulate file change
    const watcherCallback = (mockViteServer.watcher.on as Mock).mock
      .calls[0][1];
    watcherCallback('change', '/project/root/app/server/api.ts');

    // Second call after file change
    await vi.advanceTimersByTimeAsync(300);
    expect(generateAppsScriptTypes).toHaveBeenCalledTimes(2);
  });

  it('should not trigger generation on file change outside target directory', async () => {
    const plugin = getPlugin({ srcDir: 'app/server' });
    await plugin.configResolved(mockViteConfig);
    await plugin.configureServer(mockViteServer);

    // Initial call on startup
    await vi.advanceTimersByTimeAsync(300);
    expect(generateAppsScriptTypes).toHaveBeenCalledTimes(1);

    // Get the watcher callback and simulate file change
    const watcherCallback = (mockViteServer.watcher.on as Mock).mock
      .calls[0][1];
    watcherCallback('change', '/project/root/src/component.ts');

    // Ensure no new call is made
    await vi.advanceTimersByTimeAsync(300);
    expect(generateAppsScriptTypes).toHaveBeenCalledTimes(1);
  });

  it('should debounce multiple rapid file changes', async () => {
    const plugin = getPlugin({ srcDir: 'app/server' });
    await plugin.configResolved(mockViteConfig);
    await plugin.configureServer(mockViteServer);

    // Initial call on startup (after debounce)
    await vi.advanceTimersByTimeAsync(300);
    expect(generateAppsScriptTypes).toHaveBeenCalledTimes(1);

    const watcherCallback = (mockViteServer.watcher.on as Mock).mock
      .calls[0][1];

    // Simulate multiple rapid changes
    watcherCallback('change', '/project/root/app/server/a.ts');
    await vi.advanceTimersByTime(100);
    watcherCallback('change', '/project/root/app/server/b.ts');
    await vi.advanceTimersByTime(100);
    watcherCallback('change', '/project/root/app/server/c.ts');

    // Should not have been called yet
    expect(generateAppsScriptTypes).toHaveBeenCalledTimes(1);

    // Advance beyond the debounce timeout (300ms) from the last change
    await vi.advanceTimersByTimeAsync(300);

    // Should have been called exactly once more
    expect(generateAppsScriptTypes).toHaveBeenCalledTimes(2);
  });

  it('should reload configuration when gasnuki.config.ts is modified', async () => {
    const plugin = getPlugin();
    await plugin.configResolved(mockViteConfig);
    await plugin.configureServer(mockViteServer);

    // Initial generation
    await vi.advanceTimersByTimeAsync(300);
    expect(generateAppsScriptTypes).toHaveBeenCalledWith(
      expect.objectContaining({
        srcDir: 'server', // Default
      }),
    );

    // Simulate config file change
    (loadConfig as Mock).mockResolvedValue({ srcDir: 'new-server' });
    const watcherCallback = (mockViteServer.watcher.on as Mock).mock
      .calls[0][1];

    // Vite watcher event for config file
    await watcherCallback('change', '/project/root/gasnuki.config.ts');

    // Should reload and trigger generation
    await vi.advanceTimersByTimeAsync(300);
    expect(loadConfig).toHaveBeenCalledTimes(2);
    expect(generateAppsScriptTypes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        srcDir: 'new-server',
        quiet: true,
      }),
    );
  });

  it('should handle target directory deletion without crashing', async () => {
    const plugin = getPlugin({ srcDir: 'server' });
    await plugin.configResolved(mockViteConfig);
    await plugin.configureServer(mockViteServer);

    const watcherCallback = (mockViteServer.watcher.on as Mock).mock
      .calls[0][1];

    // Simulate directory deletion (Vite watcher might trigger 'unlinkDir')
    await expect(
      watcherCallback('unlinkDir', '/project/root/server'),
    ).resolves.not.toThrow();

    await vi.advanceTimersByTimeAsync(300);
    expect(generateAppsScriptTypes).toHaveBeenCalled();
  });

  it('should run generateAppsScriptTypes in buildStart when command is build (default)', async () => {
    const plugin = getPlugin();
    await plugin.configResolved(mockViteBuildConfig);
    await plugin.buildStart();

    expect(generateAppsScriptTypes).toHaveBeenCalledWith({
      srcDir: 'server',
      outDir: 'types',
      outputFile: 'appsscript.ts',
      project: '/project/root',
      check: false,
      quiet: true,
    });
  });

  it('should not run buildStart when command is serve', async () => {
    const plugin = getPlugin();
    await plugin.configResolved(mockViteConfig);
    await plugin.buildStart();

    expect(generateAppsScriptTypes).not.toHaveBeenCalled();
  });

  it('should run check mode and rethrow error when build is "check"', async () => {
    const plugin = getPlugin({ build: 'check' });
    (generateAppsScriptTypes as Mock).mockRejectedValueOnce(
      new Error('Out of date'),
    );

    await plugin.configResolved(mockViteBuildConfig);
    await expect(plugin.buildStart()).rejects.toThrow('Out of date');
    expect(generateAppsScriptTypes).toHaveBeenCalledWith(
      expect.objectContaining({
        project: '/project/root',
        check: true,
        quiet: true,
      }),
    );
  });

  it('should skip buildStart when build is false', async () => {
    const plugin = getPlugin({ build: false });
    await plugin.configResolved(mockViteBuildConfig);
    await plugin.buildStart();

    expect(generateAppsScriptTypes).not.toHaveBeenCalled();
  });

  it('should fail vite build when config file evaluation fails', async () => {
    const plugin = getPlugin({ build: 'check' });
    (loadConfig as Mock).mockRejectedValueOnce(
      new Error('Config syntax error'),
    );

    await expect(plugin.configResolved(mockViteBuildConfig)).rejects.toThrow(
      'Config syntax error',
    );
    expect(loadConfig).toHaveBeenCalledWith('/project/root', {
      throwOnError: true,
    });
  });

  it('should preserve previous config and skip regeneration when config reload fails in serve mode', async () => {
    (loadConfig as Mock).mockResolvedValueOnce({
      srcDir: 'custom/api',
      strict: true,
    });
    const plugin = getPlugin();
    await plugin.configResolved(mockViteConfig);
    await plugin.configureServer(mockViteServer);

    await vi.advanceTimersByTimeAsync(300);
    expect(generateAppsScriptTypes).toHaveBeenCalledTimes(1);
    expect(generateAppsScriptTypes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        srcDir: 'custom/api',
        strict: true,
      }),
    );

    const watcherCallback = (mockViteServer.watcher.on as Mock).mock
      .calls[0][1];

    // Config edit introduces a syntax error
    (loadConfig as Mock).mockRejectedValueOnce(new SyntaxError('Broken cfg'));
    await watcherCallback('change', '/project/root/gasnuki.config.ts');
    await vi.advanceTimersByTimeAsync(300);

    // Regeneration was skipped on broken config reload
    expect(generateAppsScriptTypes).toHaveBeenCalledTimes(1);

    // Subsequent change under previous srcDir still uses preserved config
    await watcherCallback('change', '/project/root/custom/api/users.ts');
    await vi.advanceTimersByTimeAsync(300);
    expect(generateAppsScriptTypes).toHaveBeenCalledTimes(2);
    expect(generateAppsScriptTypes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        srcDir: 'custom/api',
        strict: true,
      }),
    );
  });

  it('should trigger regeneration when a tracked external dependency or tsconfig changes', async () => {
    const addSpy = vi.fn();
    const serverWithAdd = {
      ...mockViteServer,
      watcher: {
        ...mockViteServer.watcher,
        on: vi.fn(),
        add: addSpy,
      },
    } as unknown as ViteDevServer;

    (generateAppsScriptTypes as Mock).mockImplementation(async (opts: any) => {
      opts.onDependenciesResolved?.([
        '/project/root/shared/types.ts',
        '/project/root/tsconfig.json',
      ]);
    });

    const plugin = getPlugin();
    await plugin.configResolved(mockViteConfig);
    await plugin.configureServer(serverWithAdd);

    await vi.advanceTimersByTimeAsync(300);
    expect(generateAppsScriptTypes).toHaveBeenCalledTimes(1);
    expect(addSpy).toHaveBeenCalledWith([
      '/project/root/shared/types.ts',
      '/project/root/tsconfig.json',
    ]);

    const watcherCallback = (serverWithAdd.watcher.on as Mock).mock.calls[0][1];
    await watcherCallback('change', '/project/root/shared/types.ts');
    await vi.advanceTimersByTimeAsync(300);
    expect(generateAppsScriptTypes).toHaveBeenCalledTimes(2);

    await watcherCallback('change', '/project/root/tsconfig.json');
    await vi.advanceTimersByTimeAsync(300);
    expect(generateAppsScriptTypes).toHaveBeenCalledTimes(3);
  });

  it('should serialize overlapping async regenerations in serve mode', async () => {
    let inFlight = 0;
    let maxConcurrent = 0;
    let resolveFirst!: () => void;
    let callCount = 0;

    (generateAppsScriptTypes as Mock).mockImplementation(async () => {
      callCount++;
      inFlight++;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      if (callCount === 1) {
        await new Promise<void>((r) => {
          resolveFirst = r;
        });
      }
      inFlight--;
    });

    const plugin = getPlugin();
    await plugin.configResolved(mockViteConfig);
    await plugin.configureServer(mockViteServer);

    await vi.advanceTimersByTimeAsync(300);
    expect(callCount).toBe(1);

    const watcherCallback = (mockViteServer.watcher.on as Mock).mock
      .calls[0][1];
    await watcherCallback('change', '/project/root/server/a.ts');
    await vi.advanceTimersByTimeAsync(300);
    // Still running first call; second should be queued rather than overlapping
    expect(callCount).toBe(1);

    resolveFirst();
    await vi.runAllTimersAsync();

    expect(maxConcurrent).toBe(1);
    expect(callCount).toBe(2);
  });
});
