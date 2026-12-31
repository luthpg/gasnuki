# Project Rules & System Instructions

## 0. Core Guardrails（絶対不変原則）

- **`main` 直接コミット・プッシュ・PR 独断マージ禁止**: 必ず最新 `origin/main` からトピックブランチを切り、PR 作成＋CI 確認後は人間のレビュー・手動マージ（または明示的なマージ承認）を待つ。
- **提案と合意の分離（先走り実装禁止）**: 調査・相談指示、方針変更（replan）、公開 API の破壊的変更、外部レビュー指摘対応時は、分析と方針案の提示のみで停止し、ユーザーの明示承認後に着手する。
- **Public API & SemVer 保護**: `package.json` の `exports`（`.`, `./promise`, `./vite`, `./json`）・`bin`（`gasnuki`）・公開関数シグネチャ・公開型・エラー契約・生成 `appsscript.ts` 形式の破壊的変更は、明示合意と移行ガイドなしに行わない。
- **テスト失敗時の実装独断改変禁止**: まずテスト側・仕様契約を確認し、実装修正が必要な場合は事象・原因・修正案を報告して合意を得る。
- **Tarball クリーン性（公開物汚染禁止）**: `.ai/`, `.agents/`, `.agent/`, `.docs/`, `.local/`, `AGENTS.md`, `scripts/`, `tests/` が npm 公開物に含まれないよう `package.json` の `"files"` ホワイトリストを維持する。
- **クライアント層のゼロ依存不変条件**: `./promise` および `./json` はブラウザ実行環境向けであり、`ts-morph` / `chokidar` / `jiti` / `consola` / `node:*` への依存を絶対に持ち込まない。
- **Single Source of Truth & KISS**: 冗長な互換ラッパーや二重実装を禁止し、公開境界を `package.json` の `exports` と各エントリポイントに一本化する。
- **機密ファイル閲覧・編集禁止**: `.env` / `.env.*` / `.npmrc`（トークン記載時）はツールで閲覧・編集しない。
- **コミット前ゲート**: `generate`, `check:lint`, `typecheck`, `test`, `build`, `pack:check`, `check:knowledge`, `check:doc-sync` をすべて通過させる。

## 1. Environment & Verification Commands

- **Package Manager / Runtime**: `pnpm@12.31.0` / Node `>=22.12.0`（`package.json` `engines.node` 準拠）。
- **主要コマンド**:
  - `pnpm run generate`: `.bin/typedef/clientside.d.ts` から `src/modules/clientside.json` を生成（ビルド・テスト前に必須）
  - `pnpm run check` / `pnpm run check:lint`: Biome フォーマット＆リント（CI は `check:lint`）
  - `pnpm run typecheck`: `tsc --noEmit` による型チェック
  - `pnpm test` / `pnpm run test:coverage:update`: Vitest 実行 / カバレッジ計測＆READMEバッジ更新
  - `pnpm run build`: `tsdown`（+ `publint`）による ESM/CJS/`.d.mts`/`.d.cts`/`.d.ts` ビルド
  - `pnpm run pack:check`: `npm pack --dry-run` による公開 tarball 内容検証
  - `pnpm run check:knowledge`: ナレッジ内リンク・パス・行数の機械検証
  - `pnpm run check:doc-sync`: 変更ファイルに対するドキュメント同期漏れ検査

## 2. Package Structure

```text
gasnuki/
├── src/                  # 公開エントリ (cli, index, promise, vite, json) と modules/
├── tests/                # Vitest ユニット・結合テスト
├── .bin/                 # clientside.d.ts テンプレートと生成スクリプト
├── scripts/              # カバレッジバッジ更新・knowledge/ 機械検証スクリプト
├── .docs/                # 設計書・使い方ガイド (Tier 2 ドキュメント)
├── .ai/                  # AI 向けドメイン分割ナレッジ (オンデマンド参照)
├── .agents/skills/       # PR/Git・npm リリース定型手順スキル
├── .agent/skills/        # 既存コミットメッセージ生成スキル (commit-msg)
├── .github/workflows/    # CI (ci.yml) と OIDC リリース (publish.yml)
└── playground/           # React / React+VitePlugin / Vue3 動作確認環境
```

## 3. Context Selection & Skills（オンデマンド読み込み）

- **タスク着手時**: 必ず [`.ai/workflows/context-selection.md`](./.ai/workflows/context-selection.md) で該当タスク種別の最小限の `.ai/` ファイルのみを参照し、応答冒頭で「**【タスク種別】〇〇（参照: `.ai/...`）**」を宣言する。
- **知見還元（Human-in-the-Loop）**: 普遍的知見を得たら独断で書かず、[`.ai/workflows/knowledge-feedback.md`](./.ai/workflows/knowledge-feedback.md) に従い草案提示・合意後に `.ai/pitfalls/` へ追記する。
- **専門スキル**:
  - PR / Git 運用: [`.agents/skills/pr-and-git-workflow/SKILL.md`](./.agents/skills/pr-and-git-workflow/SKILL.md)
  - コミットメッセージ生成: [`.agent/skills/commit-msg/SKILL.md`](./.agent/skills/commit-msg/SKILL.md)
  - npm リリース手順: [`.agents/skills/npm-release-workflow/SKILL.md`](./.agents/skills/npm-release-workflow/SKILL.md)

## 4. `AGENTS.md` 編集指針（トークン効率・SSoT 維持）

1. **行数上限（100 行以内）**: 常時ロードされるため肥大化を防ぐ。
2. **記載範囲の限定**: 全タスク共通の絶対禁止事項・主要コマンド・構成サマリー・ルーティング起点のみ。
3. **二重記載禁止**: API 契約・梱包規約・障害事例は `.ai/` または `.agents/skills/` へ分離し 1 行リンクのみ置く。
4. **編集後検証**: 編集後は必ず `pnpm run check:knowledge` でリンク整合性と行数を検証する。
