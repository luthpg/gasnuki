---
name: npm-release-workflow
description: Pre-release checklist and OIDC provenance release procedure for publishing @ciderjs/gasnuki to npm.
---

# npm Release Workflow (`@ciderjs/gasnuki`)

## 1. リリース前チェックリスト

リリース用 PR（バージョンバンプ）を作成する前に、以下をすべて確認する。

1. **SemVer 判定**:
   - 公開 `exports`（`.`, `./promise`, `./vite`, `./json`）・`bin`・デフォルト値・生成 `appsscript.ts` 形式に破壊的変更がないか `.ai/api-contract.md` と照合する。
2. **バージョンとドキュメント同期**:
   - `package.json` の `version` を更新。
   - 必要に応じて `README.md`, `README.ja.md`, `.docs/USAGE_GUIDE.md` のバージョン・仕様記述を同期する。
3. **ビルド＆テスト＆カバレッジ更新**:
   - `pnpm run generate`
   - `pnpm run check:lint`
   - `pnpm run typecheck`
   - `pnpm run test:coverage:update`
   - `pnpm run build`
   - `pnpm run check:knowledge`
   - `pnpm run check:doc-sync`
4. **Tarball 目視確認（必須）**:
   - `pnpm run pack:check`（`npm pack --dry-run`）を実行し、以下を確認する:
     - 含まれるファイルが `dist/*`, `package.json`, `README.md`, `README.ja.md`, `LICENSE` のみであること。
     - `.ai/`, `.agents/`, `.agent/`, `.docs/`, `.local/`, `AGENTS.md`, `scripts/`, `tests/`, `src/` が **一切含まれない** こと。
5. **`dist/` スモーク確認**:
   - ESM（`dist/promise.mjs`, `dist/json.mjs`）と CJS（`dist/promise.cjs`, `dist/json.cjs`）が Node.js から正常に読み込めること。

## 2. タグ公開手順（`.github/workflows/publish.yml`）

1. リリース PR が**人間のレビュー・承認（または手動マージ）を経て** `main` にマージされ、`.github/workflows/ci.yml` がグリーンであることを確認する（AI による PR の独断マージ禁止）。
2. 最新 `origin/main` に対して `v<version>`（例: `v0.5.9`）タグを作成・プッシュする。
3. `.github/workflows/publish.yml` が Node `22.x` 上でビルド・検証を行い、`npm publish --provenance --access public` で公開されることを確認する。
4. npmjs ページ上でバージョン・Provenance バッジ・Files タブに不要ファイルがないことを確認する。
