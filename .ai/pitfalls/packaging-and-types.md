# Pitfalls: 梱包・型定義・バンドルサイズ

### `.npmignore`（ブラックリスト）による npm Tarball 汚染
- **NG**: `package.json` に `"files"` を書かず `.npmignore` で除外管理する。
- **OK**: `package.json` の `"files": ["dist", "README.ja.md"]` ホワイトリストを SSoT とし、`.npmignore` は置かない。公開前に `pnpm run pack:check` で実測する。
- **理由**: `.npmignore` が存在すると npm は `.gitignore` を無視するため、`.local/` や `.agent/`、`.ai/` 等が公開 tarball に混入する事故が起きる。
- **参照**: `package.json`

### `exports` で ESM/CJS 共通の `.d.ts` を指定する（`attw` 失敗）
- **NG**: `"type": "module"` のないパッケージの `exports` で `"types": "./dist/index.d.ts"` を ESM/CJS 共通指定にする。
- **OK**: `tsdown`（`format: ['esm', 'cjs']`, `fixedExtension: true`, `dts: true`）が出力する `.d.mts` / `.d.cts` を使い、`"import": { "types": "./dist/xxx.d.mts", "default": "./dist/xxx.mjs" }` と `"require": { "types": "./dist/xxx.d.cts", "default": "./dist/xxx.cjs" }` を分離し、`types` を先頭に置く。
- **理由**: `moduleResolution: "node16"` / `"nodenext"` の ESM 環境で `.d.ts` が CJS 型と誤認され、型解決エラーやデフォルトエクスポート不整合が起きるため。
- **参照**: `package.json`, `tsdown.config.ts`

### Bundlephobia 等のサイズ計測値（約 7 MB / 1.6 MB Gzip）の誤解
- **NG**: 計測ツールが `"."` を約 1.6 MB Gzip と表示しただけで「ビルド設定が `node_modules` を誤バンドルしている」と誤断する。
- **OK**: まず `pnpm run pack:check`（tarball 約 30 KB）とクライアント向けサブパス（`./promise` 0.54 KB Gzip / `./json` 0.21 KB Gzip）を実測して切り分ける。大きな数値は Node.js 側 `"."` の `dependencies` である `ts-morph`（内部 `typescript.js` 約 8.9 MB raw）に起因する。
- **理由**: ブラウザバンドルに影響しない Node.js 依存と、実際のクライアント出力サイズを混同しないため。
- **参照**: `.ai/architecture.md`, `tsdown.config.ts`

### クライアント向けサブパス（`./promise`, `./json`）への Node 依存混入
- **NG**: `src/promise.ts` や `src/json.ts` から `src/index.ts`・`src/modules/*`・`node:*`・`consola` 等を値 import する。
- **OK**: `./promise` と `./json` は外部依存ゼロを維持し、互いに必要な最小限の相対 import（`./json`）のみ行う。
- **理由**: フロントエンド（GAS クライアント）のバンドルに Node.js 専用モジュールや `ts-morph` が混入し、ビルド失敗やバンドル肥大化を招くため。
- **参照**: `src/promise.ts`, `src/json.ts`

### `sideEffects` 未設定と不要な副作用 import の混入
- **NG**: `package.json` に `"sideEffects"` を設定しない、または `biome.json` で `src/promise.ts` の linter を全無効化する。
- **OK**: `package.json` に `"sideEffects": ["./dist/cli.mjs", "./dist/cli.cjs"]` を指定し、`biome.json` では `src/promise.ts` に対し必要な `suspicious/noExplicitAny` のみ無効化する。
- **理由**: ライブラリサブパスの Tree-shaking を正しく有効化し、`src/promise.ts` にも Biome の推奨リント規則を適用し続けるため。
- **参照**: `package.json`, `tsdown.config.ts`, `biome.json`

### `peerDependencies` の `vite` を必須扱いにする
- **NG**: `peerDependencies` に `vite` を置いたまま `peerDependenciesMeta` を書かない。
- **OK**: `"peerDependenciesMeta": { "vite": { "optional": true } }` を設定する。
- **理由**: CLI や `./promise` のみを使う非 Vite プロジェクトで不要な peer 警告や自動インストールが発生するのを防ぐため。
- **参照**: `package.json`, `src/vite.ts`
