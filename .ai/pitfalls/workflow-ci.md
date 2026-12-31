# Pitfalls: CI / リリースワークフロー

### `actions/checkout` の `fetch-depth: 0` 欠落
- **NG**: `.github/workflows/ci.yml` で `actions/checkout@v4` をデフォルト（`fetch-depth: 1`）のまま実行し、`check:doc-sync -- --base ... --ci` を走らせる。
- **OK**: `actions/checkout@v4` に必ず `with: { fetch-depth: 0 }` を設定する。
- **理由**: シャロークローンではベースコミットとの `git diff <base>...HEAD` が取得できず、Doc-Sync 検証が失敗または誤判定するため。
- **参照**: `.github/workflows/ci.yml`, `scripts/knowledge/check-doc-sync.mjs`

### CI / リリースの Node.js バージョンと依存パッケージ要件の不整合
- **NG**: `package.json` の依存更新（`commander@^15.1.0`, `vitest@5.1.2` 等）後に、ワークフローの `node-version` を古いバージョン（例: `20.x`）のまま放置する。
- **OK**: 依存更新時は各パッケージの `engines.node` を確認し、`package.json` の `engines.node`（現行 `>=22.12.0`）と `.github/workflows/ci.yml`（Node.js 24 / 26 マトリクス）・`.github/workflows/publish.yml`（Node.js 24）を同期させる。
- **理由**: `commander@15` や `vitest@5` は Node `>=22.12.0` を要求するため、Node 20.x のリリースジョブが失敗する。
- **参照**: `package.json`, `.github/workflows/publish.yml`, `.github/workflows/ci.yml`

### リリースワークフローの権限過剰・Provenance 欠落・手動実行誤公開
- **NG**: `.github/workflows/publish.yml` に不要な `write-all` 権限を付与したり、`--provenance` を外したり、`workflow_dispatch` の `dry_run` を既定 `false` のままにする。
- **OK**: `permissions` は `contents: read` と `id-token: write` のみに最小化し、OIDC Trusted Publisher（`npm publish --provenance --access public --ignore-scripts`）と `gh actions-lock`（`.github/workflows/actions.lock`）による SHA ピン留めを維持する。さらに `workflow_dispatch` は `dry_run: true` を既定とし、非 dry-run 実行を `refs/heads/main` に限定、公開前に tarball の必須ファイル存在・禁止ファイル不在を検証する。
- **理由**: サプライチェーン攻撃面と誤公開リスクを最小限に抑え、npm OIDC Provenance による来歴証明と配布物完全性を保証するため。
- **参照**: `.github/workflows/publish.yml`, `package.json`（`prepublishOnly`）
