# コンテキスト選択ワークフロー（Context Selection）

トークン効率と精度を両立するため、タスク着手時に必ず **2 段階ロード** を行う。

## 2 段階ロード原則

1. **第 1 段階（必須）**: 下表からタスク種別に合致する最小限の `.ai/` ファイルのみを読み込む。
2. **第 2 段階（必要時のみ）**: 実装上さらに詳細が必要な場合のみ、関連する `src/` / `tests/` や Tier 2 ドキュメント（`README.md`, `README.ja.md`, `.docs/`）の該当箇所を部分参照する。
3. **着手宣言**: 応答冒頭で必ず「**【タスク種別】〇〇（参照: `.ai/...`）**」と宣言する。

## タスク種別マトリクス

| タスク種別 | 最初に読む `.ai/` ファイル | 補足スキル / 参照先 |
|---|---|---|
| 新機能・Public API 追加/変更 | `.ai/api-contract.md`, `.ai/architecture.md`, `.ai/invariants.md`, `.ai/pitfalls/public-api-semver.md` | 変更後は `.ai/workflows/doc-sync.md` |
| 内部実装・リファクタリング | `.ai/architecture.md`, `.ai/patterns.md`, `.ai/invariants.md` | `src/modules/generate.ts` 等は対象箇所のみ |
| ビルド・梱包・型定義・`exports` | `.ai/invariants.md`, `.ai/pitfalls/packaging-and-types.md` | `tsdown.config.ts`, `package.json` |
| テスト・型テスト・互換性検証 | `.ai/testing.md`, `.ai/pitfalls/testing-and-runtime.md` | `vitest.config.ts` |
| CI/CD・リリース・npm 公開 | `.ai/invariants.md`, `.ai/pitfalls/workflow-ci.md` | `.agents/skills/npm-release-workflow/SKILL.md` |
| 外部レビュー指摘対応 | `.ai/invariants.md`, `.ai/pitfalls/review-and-guardrails.md` | 修正前に方針案を提示し合意を得る |
| Git・PR・シェル操作 | `.ai/pitfalls/environment-shell.md` | `.agents/skills/pr-and-git-workflow/SKILL.md`, `.agent/skills/commit-msg/SKILL.md` |
| ドキュメント・設定ファイル更新 | `.ai/pitfalls/config-and-docs.md`, `.ai/workflows/doc-sync.md` | `README.md`, `README.ja.md`, `.docs/` |

## 複数種別にまたがる場合

- 最大でも関連 2 種別の和集合までに絞り、関係ない `.ai/pitfalls/*.md` は読み込まない。
- 迷った場合は先に `.ai/pitfalls.md` のキーワード逆引き索引だけを参照し、該当ファイル 1 件を特定する。
