# Pitfalls: 設定・ドキュメント

### リポジトリ内ドキュメントへの `file:///` 絶対パス混入
- **NG**: `AGENTS.md`, `.ai/**/*.md`, `.agents/skills/**/*.md`, `README.md` に `file:///C:/Users/...` のような環境依存の絶対パスを記載する。
- **OK**: リポジトリ内リンクはすべて相対パス（`./.ai/invariants.md`, `../pitfalls/packaging-and-types.md`）またはルート起点のパス表記（`src/index.ts`）を使用する。
- **理由**: 他メンバー環境・CI・GitHub 上でリンクが壊れ、ユーザー固有パス情報も漏洩するため（`check:knowledge` で機械検知する）。
- **参照**: `scripts/knowledge/check-knowledge-refs.mjs`

### `README.md` と `README.ja.md` の片側更新漏れ
- **NG**: 新機能追加やオプション変更時に `README.md`（英語）または `README.ja.md`（日本語）の片方だけ更新する。
- **OK**: 公開仕様の変更時は `README.md` と `README.ja.md` の両方を同時に更新し、必要に応じ `.docs/USAGE_GUIDE.md` も同期する。
- **理由**: 利用言語によってドキュメント内容が食い違い、誤用の原因になるため。
- **参照**: `README.md`, `README.ja.md`, `.docs/USAGE_GUIDE.md`, `.ai/workflows/doc-sync.md`

### Biome バージョンアップ後の `biome.json` 追従漏れ
- **NG**: `package.json` の `@biomejs/biome` だけ更新し、`biome.json` の `$schema` や非推奨フィールド（旧 `rules.recommended` 等）を放置する。
- **OK**: Biome 更新時は `biome migrate --write` と `pnpm run check:lint` を実行し、デシリアライズ情報・非推奨警告を 0 件に保つ。また `overrides` のグロブにタイポ（例: `.bin/` の先頭ドット抜け）がないか確認する。
- **理由**: メジャー更新時に設定エラーで CI が停止するリスクと、対象外ファイルへの意図しないリント適用を防ぐため。
- **参照**: `biome.json`, `package.json`

### カバレッジバッジ更新とドキュメント差分の混在
- **NG**: テスト変更を伴わない軽微な修正で `README.md` / `README.ja.md` のカバレッジバッジを手動改変する。
- **OK**: カバレッジバッジは必ず `pnpm run test:coverage:update`（`scripts/update-coverage-badge.ts`）経由で自動更新する。
- **理由**: 実測カバレッジとの乖離を防ぎ、数値の SSoT を `coverage/coverage-final.json` に一本化するため。
- **参照**: `scripts/update-coverage-badge.ts`, `package.json`
