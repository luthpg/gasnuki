# Pitfalls: テスト・ランタイム

### `src/modules/clientside.json` 未生成のままビルド・実行する
- **NG**: クローン直後やクリーン後に `pnpm run generate` を飛ばして `pnpm run build` や `tsc --noEmit` を実行する。
- **OK**: ビルド・型チェック・テスト前に必ず `pnpm run generate`（`jiti .bin/generate.ts`）を実行する。
- **理由**: `src/modules/clientside.json` は `.gitignore` 対象の生成物であり、未生成だと `src/modules/generate.ts` の import が解決できないため。
- **参照**: `.bin/generate.ts`, `.bin/typedef/clientside.d.ts`, `src/modules/generate.ts`

### pnpm / symlink / Windows 環境での CLI エントリポイント判定失敗（#102/#103）
- **NG**: `src/cli.ts` 内で `process.argv[1] === fileURLToPath(import.meta.url)` のような直接比較で実行判定を行う。
- **OK**: 実行エントリ（`src/cli.ts`）は `runCli()` を無条件呼び出しする薄いファイルに留め、テスト対象ロジックは `src/modules/cli.ts` に分離してテストから直接 import する。
- **理由**: pnpm の `.bin` ラッパーや symlink・Windows のパス区切り差異により `process.argv[1]` 比較が偽になり、CLI が何も出力せず終了する障害が発生したため。
- **参照**: `src/cli.ts`, `src/modules/cli.ts`, `tests/cli.test.ts`

### `globalThis.google` や Fake Timers の復元漏れ
- **NG**: `tests/promise.test.ts` で `globalThis.google` を書き換えたまま、または `tests/vite.test.ts` で `vi.useFakeTimers()` を有効化したままテストを終了する。
- **OK**: `beforeEach` / `afterEach` で必ず `globalThis.google` の復元と `vi.useRealTimers()`・`vi.clearAllMocks()` を行う。
- **理由**: 並列・連続実行される他テストケースへ状態が漏れ、不安定な失敗を引き起こすため。
- **参照**: `tests/promise.test.ts`, `tests/vite.test.ts`

### ビルド済み `dist/` のスモーク検証省略
- **NG**: `src/` に対する Vitest 通過だけで `tsdown.config.ts` や `package.json` `exports` の変更を完了とする。
- **OK**: `pnpm run build` 後に `dist/` の確認に加え、Node.js の自己参照パッケージ名（`@ciderjs/gasnuki/promise`, `@ciderjs/gasnuki/json`）経由での ESM/CJS 両読み込みと `pnpm run pack:check` を必ず実行する。
- **理由**: Vitest は `src/` を直接解決するため、ビルド設定や `exports` パスの不整合を検知できないため。
- **参照**: `.ai/testing.md`, `tsdown.config.ts`
