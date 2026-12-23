---
name: pr-and-git-workflow
description: Standard Git branching, commit, PR creation, and review response workflow for @ciderjs/gasnuki.
---

# PR & Git Workflow (`@ciderjs/gasnuki`)

## 1. ブランチ運用ルール

- **`main` 直接コミット・プッシュ厳禁**: 常に最新の `origin/main` からトピックブランチを作成する。
- **ブランチ命名規約**:
  - `feat/<topic>`: 新機能・公開 API 追加
  - `fix/<topic>`: バグ修正
  - `chore/<topic>`: 依存更新・ビルド/CI/ナレッジ整備
  - `docs/<topic>`: ドキュメントのみの変更
  - `refactor/<topic>`: 仕様変更を伴わないリファクタリング

## 2. コミット規約（Conventional Commits）

- 形式: `<type>(<scope>): <summary>`（例: `fix(cli): ...`, `feat(promise): ...`, `chore: ...`, `docs: ...`）
- ステージ済み差分のコミット作成には既存の `.agent/skills/commit-msg/SKILL.md` も併用する。
- Windows PowerShell 環境では、Git コマンドを `&&` で連結せず個別に実行し、改行コード差分のみの不要な巻き込みを避ける。

## 3. コミット前ゲート（全件通過必須）

1. `pnpm run generate`
2. `pnpm run check:lint`
3. `pnpm run typecheck`
4. `pnpm test`
5. `pnpm run build`
6. `pnpm run check:knowledge`
7. `pnpm run check:doc-sync`
8. `pnpm run pack:check`（公開 tarball に `.ai/`・`.agents/`・`.agent/`・`.local/`・`AGENTS.md`・`scripts/` が含まれないことを確認）

## 4. PR 作成・レビュー対応（HitL ゲート）

- **PR 作成＋CI 確認後に必ず停止する（独断マージ禁止）**: PR を作成し CI がグリーンであることを確認したら、必ず PR URL・変更サマリー・検証結果を報告して停止し、人間によるレビューおよび手動マージ（または明示的なマージ指示）を待つ。後続のリリース依頼がある場合でも、PR マージを AI の独断で実行してはならない。
- **状態変更コマンドの単独実行**: `gh pr merge` や `gh release create` などリモート状態を変更するコマンドは、閲覧コマンド（`gh pr view` / `gh release view` 等）と `;` 等で連結せず、単独コマンドとして承認を得る。
- PR 説明には **変更目的 / 主な変更点 / 検証結果 / Public API 影響有無（破壊的変更の有無）** を明記する。
- 外部レビューやレビュアー指摘を受けた場合、盲目的に修正せず `.ai/invariants.md` と照合して方針案をユーザーへ提示し、合意後に修正・返信コメントを行う。
