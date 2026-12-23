# Pitfalls 索引

ドメイン別の落とし穴と回避策の一覧。タスク種別に応じて該当ドメインのみ参照する。

## ドメイン一覧

| ドメイン | ファイル | 主なトピック |
|---|---|---|
| レビュー・ガードレール | [review-and-guardrails.md](./pitfalls/review-and-guardrails.md) | PR 独断マージ禁止（HitL ゲート）、外部レビュー盲従禁止、SSoT/KISS、`as unknown as` 禁止、非標準エイリアス禁止 |
| 梱包・型定義・バンドル | [packaging-and-types.md](./pitfalls/packaging-and-types.md) | `files` ホワイトリスト、`exports` の `.d.mts`/`.d.cts`、`sideEffects`、`ts-morph` バンドル計測、ゼロ依存分離 |
| Public API・SemVer | [public-api-semver.md](./pitfalls/public-api-semver.md) | 暗黙の破壊的変更、デフォルト値変更、生成 `ServerScripts` 契約、エラー契約 |
| テスト・ランタイム | [testing-and-runtime.md](./pitfalls/testing-and-runtime.md) | `clientside.json` 未生成、Windows symlink/CLI 起動、`globalThis.google` 復元、タイマー管理 |
| CI / リリース | [workflow-ci.md](./pitfalls/workflow-ci.md) | `fetch-depth: 0`、Node `>=22.12.0` と依存要件整合、OIDC Provenance 権限最小化 |
| 環境・シェル | [environment-shell.md](./pitfalls/environment-shell.md) | Windows PowerShell 5.1/7 構文、`core.autocrlf`、Corepack/サンドボックス挙動 |
| 設定・ドキュメント | [config-and-docs.md](./pitfalls/config-and-docs.md) | `file:///` 禁止、`README.md`/`README.ja.md` 日英同期、カバレッジバッジ、`biome.json` 追従 |

## キーワード逆引き索引

- `gh pr merge` / PR 独断マージ / HitL ゲート / 状態変更コマンド連結 → [review-and-guardrails.md](./pitfalls/review-and-guardrails.md)
- `npm pack` / `.npmignore` / tarball 汚染 / `.agent/` / `.local/` → [packaging-and-types.md](./pitfalls/packaging-and-types.md)
- `Bundlephobia` / `1.57 MB` / `ts-morph` / `sideEffects` / `hoistTransitiveImports` → [packaging-and-types.md](./pitfalls/packaging-and-types.md)
- `exports` / `.d.mts` / `.d.cts` / `attw` / `peerDependenciesMeta` → [packaging-and-types.md](./pitfalls/packaging-and-types.md)
- `strictMock` / `parseJson` / `ServerScripts` / CLI デフォルト値 → [public-api-semver.md](./pitfalls/public-api-semver.md)
- `clientside.json` / `#102` / symlink / `globalThis.google` → [testing-and-runtime.md](./pitfalls/testing-and-runtime.md)
- `fetch-depth` / `node-version` / `commander@15` / `vitest@5` / `provenance` → [workflow-ci.md](./pitfalls/workflow-ci.md)
- `PowerShell` / `&&` / `core.autocrlf` / `CRLF` → [environment-shell.md](./pitfalls/environment-shell.md)
- `file:///` / `biome migrate` / `README.ja.md` / カバレッジバッジ → [config-and-docs.md](./pitfalls/config-and-docs.md)
