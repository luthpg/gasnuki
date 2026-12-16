# Pitfalls: 環境・シェル（Windows PowerShell）

### Windows PowerShell 5.1 での bash 構文（`&&` / `||` / `rm -rf`）使用
- **NG**: Windows PowerShell 5.1 環境で `cmd1 && cmd2` や `rm -rf` / `head -n` などの POSIX コマンドを使う。
- **OK**: コマンド連結は `;` と `$LASTEXITCODE` チェックを使い、ファイル操作は PowerShell コマンドレット（`Remove-Item`, `Get-ChildItem`, `Select-Object`）または Node.js ワンライナーを使用する。
- **理由**: PowerShell 5.1 では `&&` が構文エラーになり、POSIX フラグは動作しないため。
- **参照**: `.agents/skills/pr-and-git-workflow/SKILL.md`

### `core.autocrlf = true` による見かけの EOL 差分
- **NG**: Windows で `git status` に LF/CRLF 警告が出たファイルを、ユーザー合意なく一括 `git checkout --` や改行コード変換で上書きする。
- **OK**: `git diff --raw` で実質差分を確認し、改行コードのみのノイズを不用意に操作しない（ユーザーの明示指示に従う）。
- **理由**: 意図しない大量の改行差分コミットや未保存変更の消失を防ぐため。
- **参照**: `AGENTS.md`

### サンドボックス環境での Corepack / `npm` キャッシュ権限エラー
- **NG**: ネットワーク遮断サンドボックス内で `pnpm` がハングしたり、`npm pack --dry-run` が既定キャッシュディレクトリへの書き込みで `EPERM` になったまま失敗扱いする。
- **OK**: 検証時は `.\node_modules\.bin\<tool>.CMD` の直接実行や、`npm pack --dry-run --cache <temp-dir>` で一時キャッシュを指定して確認する。
- **理由**: ローカル依存が揃っていればネットワークやホームディレクトリ書き込みなしで決定的に検証できるため。
- **参照**: `.ai/testing.md`
