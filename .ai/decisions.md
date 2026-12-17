# 主要設計判断（ADR 要約）

## ADR-001: `unbuild` による ESM / CJS デュアルビルド採用

- **決定**: バンドラに `unbuild` を採用し、`declaration: 'compatible'` + `rollup.emitCJS: true` で `.mjs`, `.cjs`, `.d.mts`, `.d.cts`, `.d.ts` を生成する。
- **理由**: Node.js CLI / Vite（ESM）と既存 CJS プロジェクトの双方を単一設定でサポートでき、`dependencies` を自動的に external 化できるため。
- **補足**: `rollup.output.hoistTransitiveImports: false` を設定し、エントリファイル先頭への不要な bare import 巻き上げを防止している。

## ADR-002: `ts-morph` の採用とクライアント層サブパス分離

- **決定**: サーバー側 GAS コードの型抽出には `ts-morph` を使用し、ブラウザ向け機能は `./promise` と `./json` の独立サブパスへ分離する。
- **理由**: `ts-morph` は複雑な TypeScript AST・型解決（`Pick`/`Omit`・外部型インポート等）を高精度に扱える一方、`@ts-morph/common/dist/typescript.js`（raw 約 8.9 MB）を同梱する。サブパス分離により、利用者のフロントエンドバンドルは 1 KB 未満（ゼロ依存）に維持できる。
- **トレードオフ**: Bundlephobia 等の計測ツールが `"."` と全 `dependencies` を合算するため見かけ上のサイズが約 7 MB Minified / 1.6 MB Gzip と表示されるが、実害がないため現行 API 互換を優先する。

## ADR-003: `jiti` による TypeScript 設定ファイル読み込み

- **決定**: `gasnuki.config.ts` の動的読み込みに `jiti` を採用する。
- **理由**: Node.js のバージョンや ESM/CJS 設定に依存せず、`.ts`/`.mts`/`.cts`/`.js`/`.mjs`/`.cjs` を統一的に実行でき、`moduleCache: false` によるホットリロードにも対応できるため。

## ADR-004: `package.json` `"files"` ホワイトリストへの移行

- **決定**: `.npmignore`（ブラックリスト）を廃止し、`package.json` の `"files": ["dist", "README.ja.md"]` を SSoT とする。
- **理由**: `.npmignore` は `.gitignore` を上書きするため、`.agent/` や `.local/`、新規導入する `.ai/` / `.agents/` / `AGENTS.md` 等が npm tarball に混入する事故を防げないため。

## ADR-005: Node.js 最小サポートバージョンを `>=22.12.0` に統一

- **決定**: `package.json` の `engines.node` を `>=22.12.0` とし、CI / リリースワークフローを Node `22.x` に統一する。
- **理由**: 依存パッケージの `commander@^15.1.0`（`>=22.12.0`）および開発依存の `vitest@5.1.2`（`^22.12.0 || ^24.0.0 || >=26.0.0`）が Node 22.12 以上を要求するため。
