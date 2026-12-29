import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../src/modules/cli';

vi.mock('../src/index', () => ({
  generateTypes: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../src/modules/config', () => ({
  loadConfig: vi.fn().mockResolvedValue({}),
}));

describe('runCli (real Commander parsing)', () => {
  const originalArgv = process.argv;
  const originalExitCode = process.exitCode;

  beforeEach(() => {
    vi.clearAllMocks();
    process.exitCode = undefined;
  });

  afterEach(() => {
    process.argv = originalArgv;
    process.exitCode = originalExitCode;
  });

  it('既定では strictRunTypes: true が generateTypes に渡される', async () => {
    const { generateTypes } = await import('../src/index');
    process.argv = ['node', 'gasnuki'];

    await runCli();

    expect(generateTypes).toHaveBeenCalledWith(
      expect.objectContaining({
        strictRunTypes: true,
        watch: false,
      }),
    );
  });

  it('--no-strict-run-types を実パースすると fileConfig.strictRunTypes: true を上書きして false を渡す', async () => {
    const { generateTypes } = await import('../src/index');
    const { loadConfig } = await import('../src/modules/config');
    (loadConfig as any).mockResolvedValueOnce({ strictRunTypes: true });
    process.argv = ['node', 'gasnuki', '--no-strict-run-types'];

    await runCli();

    expect(generateTypes).toHaveBeenCalledWith(
      expect.objectContaining({
        strictRunTypes: false,
      }),
    );
  });

  it('--watch 実行時に onWatchCloseError が渡され、呼び出し時に process.exitCode が 1 になる', async () => {
    const { generateTypes } = await import('../src/index');
    process.argv = ['node', 'gasnuki', '--watch'];

    await runCli();

    const callArg = (generateTypes as any).mock.calls[0][0];
    expect(callArg.watch).toBe(true);
    expect(typeof callArg.onWatchCloseError).toBe('function');

    callArg.onWatchCloseError(new Error('close failed'));
    expect(process.exitCode).toBe(1);
  });
});
