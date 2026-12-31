# 不変条件（Invariants）

本ファイルに記載する条件は破壊厳禁とする。変更が必要な場合は必ず事前にユーザーと合意する。

## 1. Public API & SemVer 契約

- `package.json` の `exports`（`.`, `./promise`, `./vite`, `./json`）および `bin`（`gasnuki`）の削除・リネームは破壊的変更（Major）とし、事前合意なしに行わない。
- 公開関数・型・CLI オプションの既存デフォルト値（`srcDir: 'server'`, `outDir: 'types'`, `outputFile: 'appsscript.ts'`, `parseJson: false`, `strictMock: true`, `validateBoundary: 'warn'`, `cache: true`, `diagnostics: 'warn'`, `strict: false`, `strictRunTypes: true`, `check: false`, Vite `build: true`）を暗黙に変更しない。
- `getPromisedServerScripts` の `validateBoundary` は `mockupFunctions`（ローカル開発・テスト環境）経路でのみ実行し、本番 GAS（`google.script.run`）経路には実行コストや副作用を持ち込まない。既定モード（`'warn'`）では実機非対応型（`Date`/`Function`/`Symbol`/`BigInt`/`Map`/`Set`/`RegExp`/TypedArray・循環参照等）を例外送出せず警告報告する。
- 生成される `appsscript.ts` の契約（`export type ServerScripts`, `declare global { const google: GoogleClientSideApi; }`, `_` 末尾・シンプルトリガー関数の除外）を維持する。
- 既存 API を廃止する場合は、JSDoc `@deprecated` 付与と移行ガイド提示のステップを踏む。

## 2. パッケージング・型整合性

- **`exports` の条件順序と型分離**:
  - 各サブパスは `import`（`types: .d.mts`, `default: .mjs`）と `require`（`types: .d.cts`, `default: .cjs`）を分離し、`types` を各条件オブジェクトの先頭に配置する。
  - レガシー解決向けにトップレベル `main`（`.cjs`）, `module`（`.mjs`）, `types`（`.d.mts`、および `tsdown` `onSuccess` での互換 `.d.ts` 出力）を維持し、`tsdown.config.ts` の `publint: true` でビルド時に検証する。
- **`sideEffects` の正確性**:
  - `package.json` の `"sideEffects"` はトップレベル実行を行う CLI ファイル（`["./dist/cli.mjs", "./dist/cli.cjs"]`）のみ指定し、ライブラリサブパスの Tree-shaking を阻害しない。
- **クライアント層のゼロ依存**:
  - `src/promise.ts` および `src/json.ts` から `node:*` や `dependencies`（`ts-morph`, `chokidar`, `jiti`, `consola`, `commander`）を import しない。
- **相対パス自己完結**:
  - `src/` 内の内部参照は相対パスのみを使用し、非標準パスエイリアス（`@/*` 等）を導入しない。
- **オプショナル peerDependencies**:
  - `vite` は `peerDependenciesMeta.vite.optional = true` を維持し、Vite 未使用プロジェクトへの強制インストールを防ぐ。

## 3. Tarball クリーン性（Zero Footprint）

- `package.json` の `"files"` ホワイトリスト（`["dist", "README.ja.md"]`）を SSoT とし、ブラックリスト方式の `.npmignore` を再導入しない。
- `.ai/`, `.agents/`, `.agent/`, `.docs/`, `.local/`, `AGENTS.md`, `scripts/`, `tests/`, `src/`, `playground/` は npm 公開 tarball に一切含めない。
- `scripts/knowledge/` の検証スクリプトは Node.js 標準モジュールのみで実装し、ランタイム依存・不要な devDependencies を増やさない。

## 4. セキュリティ・安全性

- `src/json.ts` の `isoDateRegex` など正規表現はバックトラック爆発（ReDoS）を起こさない固定長・線形パターンを維持し、`dateReviver` では `date.toISOString() === value` で暦日ロールオーバーを防止する。
- `src/json.ts` の `taggedSerializer` デコード時は `__proto__` 等によるプロトタイプ汚染を防止（`Object.defineProperty` 使用）し、外部シリアライザ連携はコア依存を増やさず `JsonCodec` 経由の BYOS（Bring Your Own Serializer）で提供する。
- パス解決時は `path.resolve` / `path.relative` とスラッシュ正規化（`replace(/\\/g, '/')`）を用い、Windows 環境でも意図しないディレクトリ外参照を防ぐ。
- `.env` / `.env.*` / `.npmrc` などの認証情報ファイルはツールで閲覧・編集しない。

## 5. CI/CD・リリース整合性

- `.github/workflows/ci.yml` は Node.js 24.x / 26.x マトリクスで実行し、`actions/checkout` は Doc-Sync 差分取得のため `fetch-depth: 0` を維持する（`engines.node >= 22.12.0` / `peerDependencies.vite: ^7 || ^8` の下限は互換サポート方針）。
- `.github/workflows/publish.yml` は Node.js 24.x・OIDC Trusted Publisher・最小権限（`contents: read`, `id-token: write`）・`workflow_dispatch` の `dry_run` 既定 `true` および `main` 限定ガード・tarball 必須ファイル検証・`npm publish --provenance --access public --ignore-scripts` を維持する。
- `biome.json` で `src/promise.ts` に対する linter 除外は必要な `suspicious/noExplicitAny` のみに限定し、その他の推奨ルールを維持する。
- GitHub Actions の外部アクション参照は `gh actions-lock`（`.github/workflows/actions.lock`）でコミット SHA にピン留めする。
