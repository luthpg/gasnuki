# テスト・検証ガイド

## 1. テストフレームワークと構成

- **ランナー**: Vitest 5（設定: `vitest.config.ts`、カバレッジ対象: `src/**/*`、`playground/**/*` は除外）。
- **前提**: テスト実行前に `src/modules/clientside.json` が必要な場合は `pnpm run generate` を先に実行する（モックしていない結合経路向け）。
- **テストファイル構成（`tests/`）**:
  - `tests/index.test.ts`: `generateTypes`（watch / 非 watch・シグナル・エラー処理）
  - `tests/cli.test.ts`: `src/modules/cli.ts` の `parseArgs` / `runCli`（設定優先順位マージ）
  - `tests/promise.test.ts`: `getPromisedServerScripts`（GAS 環境 / モック / `strictMock` / `parseJson`）
  - `tests/json.test.ts`: `serialize` / `deserialize`（`Date` 復元・不正日付・深いネスト）
  - `tests/vite.test.ts`: `gasnuki` Vite プラグイン（`configResolved`, `configureServer`, デバウンス）
  - `tests/modules/config.test.ts`: `defineConfig`, `loadConfig`（拡張子優先順位・エラー耐性）
  - `tests/modules/generate.test.ts`: `generateAppsScriptTypes` の単体テスト群（`GoogleAppsScript.Base.Date` 正規化・`check`・`strict` を含む）
  - `tests/modules/diagnostics.test.ts`: `analyzeRpcBoundaries` / `resolveDiagnosticsConfig` の単体テスト群
  - `tests/modules/generate_integration.test.ts`: 外部型・`node_modules`・スコープ付きパッケージの結合テスト

## 2. モック・テスト作成規約

- **ファイルシステム隔離**: `tests/modules/generate*.test.ts` では `node:fs` をモックし、実ディスクへの副作用を出さずに `ts-morph` の `Project({ useInMemoryFileSystem: true })` で検証する。
- **グローバル状態の復元**: `tests/promise.test.ts` のように `globalThis.google` を操作する場合は `beforeEach` で退避し `afterEach` で必ず復元する。
- **Fake Timers**: `tests/vite.test.ts` のデバウンス検証では `vi.useFakeTimers()` と `afterEach(() => vi.useRealTimers())` を対にする。
- **テスト失敗時の原則**: テストが落ちた場合、原因を調べずにテストを緩めたり実装を独断改変しない。仕様契約との差分を確認し、必要ならユーザーと合意する。

## 3. 検証コマンドと完了ゲート

| 検証項目 | コマンド | 確認内容 |
|---|---|---|
| 生成 | `pnpm run generate` | `src/modules/clientside.json` を最新化 |
| リント＆フォーマット | `pnpm run check:lint` | Biome エラー 0 件 |
| 型チェック | `pnpm run typecheck` | `tsc --noEmit` エラー 0 件 |
| テスト | `pnpm test` | 全テストケース通過 |
| カバレッジ更新 | `pnpm run test:coverage:update` | カバレッジ計測＆`README.md` / `README.ja.md` バッジ同期 |
| ビルド | `pnpm run build` | `dist/` の ESM / CJS / `.d.mts` / `.d.cts` / `.d.ts` 生成 |
| 梱包検証 | `pnpm run pack:check` | `npm pack --dry-run` で不要ファイル混入 0 件 |
| ナレッジ検証 | `pnpm run check:knowledge` / `pnpm run check:doc-sync` | 参照切れ・行数超過・ドキュメント同期漏れ 0 件 |

## 4. ビルド後スモーク検証

- リリース前または `tsdown.config.ts` / `package.json` `exports` 変更時は、`dist/promise.mjs`・`dist/promise.cjs`・`dist/json.mjs`・`dist/json.cjs` の読み込みに加え、Node.js の自己参照（`@ciderjs/gasnuki/promise`, `@ciderjs/gasnuki/json`）経由で ESM / CJS 両方の `exports` 解決とランタイム動作を確認する。
