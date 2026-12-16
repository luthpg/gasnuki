# ドキュメント同期ゲート（Doc-Sync Gate）

コードや設定の変更とドキュメント（`README.md` / `README.ja.md` / `.docs/` / `.ai/`）の乖離を機械検知・防止する手順。

## 4 ステップの Doc-Sync 手順

1. **変更差分の確認**: 実装完了後、`pnpm run check:doc-sync` を実行し、同期必須（`REQUIRED`）および推奨（`RECOMMENDED` / `CHECK_IF_SPEC_CHANGED`）の一覧を確認する。
2. **ドキュメント更新**: 該当する公開ドキュメント（日英両方の README 等）および `.ai/` ファイルを実態に合わせて更新する。
3. **参照整合性検証**: `pnpm run check:knowledge` を実行し、相対リンク切れ・存在しないパス・`file:///` 混入・行数超過が 0 件であることを確認する。
4. **再実行確認**: `pnpm run check:doc-sync` を再実行し、`REQUIRED` の未同期が 0 件になった状態でコミットする。

## 横断整合性マトリクス（`scripts/knowledge/check-doc-sync.mjs` と同期）

| 変更対象 | 必須同期（`REQUIRED`） | 推奨 / 条件付き同期 |
|---|---|---|
| 公開エントリ・CLI・設定・`package.json`（`src/index.ts`, `src/promise.ts`, `src/vite.ts`, `src/json.ts`, `src/cli.ts`, `src/modules/cli.ts`, `src/modules/config.ts`, `package.json`） | `README.md`, `README.ja.md`, `.ai/api-contract.md`, `.ai/invariants.md` | `RECOMMENDED`: `.docs/USAGE_GUIDE.md` |
| コア型生成（`src/modules/generate.ts`, `.bin/typedef/clientside.d.ts`, `.bin/generate.ts`） | — | `RECOMMENDED`: `.ai/architecture.md`, `.ai/api-contract.md` |
| ビルド・型・リント・テスト設定（`build.config.ts`, `tsconfig.json`, `biome.json`, `vitest.config.ts`） | `.ai/invariants.md`, `.ai/pitfalls/packaging-and-types.md` | — |
| テストコード（`tests/**`） | — | `CHECK_IF_SPEC_CHANGED`: `.ai/testing.md` |
| CI / リリース（`.github/workflows/*.yml`） | `.ai/pitfalls/workflow-ci.md` | — |

## 例外（同期不要な変更の扱い）

- 公開 API・挙動に影響しない純粋な内部リファクタリングや依存のパッチ更新のみでドキュメント変更が不要な場合、PR 説明に「Doc-Sync 確認済み・仕様変更なしのためドキュメント更新不要」と明記する。
- CI の `check:doc-sync -- --base ... --ci` で `REQUIRED` 対象に引っかかる変更は、該当ドキュメントを更新するか（本当に不要なら理由を添えてユーザー承認のもと）対応する。
