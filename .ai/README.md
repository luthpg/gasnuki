# `.ai/` ナレッジベース運用ガイド

`@ciderjs/gasnuki` の AI 支援開発におけるコンテキスト効率・SSoT（Single Source of Truth）・機械検証を維持するための軽量ナレッジベース。

## 4 層アーキテクチャ

| 層 | 配置先 | 役割 | ロード方針 |
|---|---|---|---|
| Tier 0 | `AGENTS.md` | 絶対禁止原則・主要コマンド・構成概要・ルーティング起点（100 行以内） | 常時ロード |
| Tier 1 | `.ai/**/*.md` | AI 向けに圧縮・ドメイン分割された契約・不変条件・落とし穴（各 200 行以内） | タスク種別に応じオンデマンド |
| Skills | `.agents/skills/`, `.agent/skills/` | PR/Git・コミット・npm リリースなど定型作業の専門手順書 | 該当作業時のみ |
| Tier 2 | `README.md`, `README.ja.md`, `.docs/`, [公式リファレンス](https://ciderlabs.link/docs/gasnuki/) | 利用者・メンテナー向けの正規ドキュメント・設計書・使い方ガイド | 必要セクションのみ部分参照 |

## 矛盾時の SSoT 優先順位

記述間に矛盾が見つかった場合は、上位を正とし下位を修正する。

1. ユーザーの明示決定
2. 公開済み SemVer 契約（`package.json` の `exports` / `bin`・公開型定義）
3. 現行プロダクション実装（`src/`）
4. `README.md` / `README.ja.md` / `.docs/` の最新仕様
5. Git 履歴・Issue / PR
6. `.ai/` 既存記述

## ディレクトリ構成

```text
.ai/
├── README.md                 # 本ファイル（運用規約・SSoT 順位）
├── architecture.md           # モジュール境界・Node/Browser 分離・ビルド構成
├── invariants.md             # 破壊厳禁の不変条件
├── api-contract.md           # 公開エントリポイント・CLI・型契約
├── patterns.md               # 内部設計・実装パターン
├── decisions.md              # 主要設計判断（ADR 要約）
├── testing.md                # テスト・カバレッジ・梱包検証ルール
├── pitfalls.md               # ドメイン別 Pitfalls 索引
├── pitfalls/                 # ドメイン別の失敗パターンと回避策
└── workflows/                # コンテキスト選択・Doc-Sync・知見還元手順
```

## 記録すべきもの / 禁止するもの

- **記録する**: 再発しやすい仕様制約・梱包規約・環境差異・設計判断の根拠（1 項目を短く圧縮）。
- **禁止する**: 機密情報・トークン・一時的な作業メモ・実装コードの長文コピペ・`file:///` 絶対パス・公開 tarball に含める前提のファイル配置。

## 機械検証コマンド

- `pnpm run check:knowledge`: `AGENTS.md`, `.ai/`, `.agents/skills/`, `.agent/skills/` のリンク・パス実在・行数上限・`file:///` 混入を検証。
- `pnpm run check:doc-sync`: Git 差分に対するドキュメント同期漏れを検査。
- `pnpm run pack:check`: `npm pack --dry-run` で公開 tarball に `.ai/` 等が混入していないことを検証。
