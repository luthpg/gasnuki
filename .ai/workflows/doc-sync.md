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
| 公開エントリ・CLI・設定実装（`src/index.ts`, `src/promise.ts`, `src/vite.ts`, `src/json.ts`, `src/cli.ts`, `src/modules/cli.ts`, `src/modules/config.ts`） | `README.md`, `README.ja.md`, `.ai/api-contract.md`, `.ai/invariants.md` | `RECOMMENDED`: `.docs/USAGE_GUIDE.md` |
| パッケージ定義（`package.json`） | — | `RECOMMENDED`: `README.md`, `README.ja.md`, `.ai/api-contract.md`, `.ai/invariants.md` |
| コア型生成（`src/modules/generate.ts`, `.bin/typedef/clientside.d.ts`, `.bin/generate.ts`） | — | `RECOMMENDED`: `.ai/architecture.md`, `.ai/api-contract.md` |
| ビルド・型・リント・テスト設定（`tsdown.config.ts`, `tsconfig.json`, `biome.json`, `vitest.config.ts`） | `.ai/invariants.md`, `.ai/pitfalls/packaging-and-types.md` | — |
| テストコード（`tests/**`） | — | `CHECK_IF_SPEC_CHANGED`: `.ai/testing.md` |
| CI / リリース（`.github/workflows/*.yml`） | `.ai/pitfalls/workflow-ci.md` | — |

## 例外（同期不要な変更の扱い）

- `package.json` の依存パッチ更新やバージョンバンプ等、公開仕様に影響しない変更は `RECOMMENDED` 扱いのため CI は失敗しない（仕様・`exports`・`engines` を変更した場合は該当ドキュメントを同期する）。
- `REQUIRED` 対象ファイルを変更した場合は、CI（`check:doc-sync -- --base ... --ci`）で必須ドキュメントの同期が強制される。仕様変更を伴わない場合でも該当ドキュメントの整合性を確認し、最新状態を保つ。
