# アーキテクチャ概要

`@ciderjs/gasnuki` は **Node.js 側の型生成ツール群（CLI / Programmatic API / Vite Plugin）** と **ブラウザ（GAS クライアント）側の軽量ランタイムユーティリティ（Promise Wrapper / JSON Helper）** を 1 パッケージ内の複数サブパスで提供するシングルパッケージライブラリ。

## ランタイム境界とエントリポイント

| サブパス / bin | エントリ実装 | 実行環境 | 主な外部依存 | 役割 |
|---|---|---|---|---|
| `bin: gasnuki` | `src/cli.ts` → `src/modules/cli.ts` | Node.js `>=22.12.0` | `commander`, `jiti`, `chokidar`, `consola`, `ts-morph` | CLI 引数解析・設定読込・型生成実行 |
| `.` | `src/index.ts` | Node.js `>=22.12.0` | `chokidar`, `consola`, `jiti`, `ts-morph` | `generateTypes`, `defineConfig`, 型定義 |
| `./vite` | `src/vite.ts` | Node.js（Vite `serve` / `build`） | `consola`, `jiti`, `ts-morph`（`vite` は optional peer） | Vite dev 監視・`buildStart` 型生成/検証 |
| `./promise` | `src/promise.ts` | Browser / GAS Client | **ゼロ依存**（`./json` のみ参照） | `google.script.run` の Promise / Mock ラッパー |
| `./json` | `src/json.ts` | Browser / GAS Client | **ゼロ依存** | `JsonString<T>` Branded Type と `Date` 自動復元 |

## 内部モジュール構成（`src/modules/`）

- `src/modules/generate.ts`: `ts-morph` の `Project` で GAS サーバー側 `.ts` を解析し、`ServerScripts` 型・外部型インポート・インライン型定義・`clientside.json` を合成して出力ファイルを書き出す（`GoogleAppsScript.Base.Date` は標準 `Date` へ正規化）。MD5 ハッシュ（`srcDir` 内ファイル・参照外部共有型・`tsconfig` チェーン）・診断設定・前回診断結果によるメモリキャッシュを保持。`package.json` 探索キャッシュは呼び出し単位のローカル `Map`。
- `src/modules/diagnostics.ts`: 公開サーバー関数シグネチャに対する静的 AST RPC 境界診断エンジン（`gas-native-object`, `unserialized-type`, `lossy-json-type`, `unsupported-async-function`, `invalid-form-parameter`, `implicit-any-boundary`）。`GasnukiValidationError` を提供。
- `src/modules/config.ts`: `defineConfig` と `loadConfig`（`gasnuki.config.{ts,mts,cts,js,mjs,cjs}` を `jiti` で読み込む）。
- `src/modules/cli.ts`: `commander` による CLI オプション定義と、デフォルト値 < 設定ファイル < 明示 CLI オプションの優先順位マージ（ただし `project` / `watch` はランタイム専用フラグのため常に CLI 値・既定値で上書き）。
- `src/modules/clientside.json`: `.bin/generate.ts` が `.bin/typedef/clientside.d.ts` から生成する中間 JSON（`text` と `strictText` を保持。`.gitignore` 対象。ビルド・テスト前に `pnpm run generate` が必須）。

## ビルド出力構成（`tsdown`）

- 設定ファイル: `tsdown.config.ts`
- 出力先: `dist/`（`clean: true`）
- 出力形式:
  - ESM（`.mjs`）+ CJS（`.cjs`、`format: ['esm', 'cjs']`, `fixedExtension: true`）
  - 型定義: `dts: true` により `.d.mts`, `.d.cts` を出力し、`onSuccess` で互換用 `dist/index.d.ts` を複製、`publint: true` でパッケージ整合性を自動検証
  - 共通チャンク: Node.js 側エントリ（`cli`, `index`, `vite`）で共有される内部モジュールは `dist/config-*.mjs` / `.cjs` 等に自動分割。

## バンドルサイズ構造の前提

- `tsdown` は `dependencies` / `peerDependencies` を external 化するため、npm 公開 tarball 自体は **約 30 KB（展開後約 110 KB）** と軽量。
- 一方、Bundlephobia 等の計測ツールはデフォルトエントリ `"."` と全 `dependencies` を合算するため、`ts-morph` が同梱する `@ts-morph/common/dist/typescript.js`（raw 約 8.9 MB / Gzip 約 1.57 MB）により約 7 MB Minified / 1.6 MB Gzip と表示される。
- エンドユーザーのブラウザにバンドルされるのは `./promise`（約 0.54 KB Gzip）と `./json`（約 0.21 KB Gzip）のみであり、Node.js 側依存とは完全に分離されている。
