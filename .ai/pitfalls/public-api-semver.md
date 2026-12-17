# Pitfalls: Public API・SemVer

### オプションのデフォルト値・挙動の暗黙変更
- **NG**: `strictMock`（既定 `true`）、`parseJson`（既定 `false`）、CLI の `srcDir`（`'server'`）・`outDir`（`'types'`）・`outputFile`（`'appsscript.ts'`）・`cache`（`true`）のデフォルト値をマイナー/パッチ更新で変更する。
- **OK**: 既存デフォルトを維持し、新しい挙動はオプトインのオプションとして追加する。変更が必要な場合は Major リリースとして事前合意と移行ガイドを用意する。
- **理由**: 既存利用者の型生成パスやモック実行時のエラー検知挙動が予告なく壊れるため。
- **参照**: `.ai/api-contract.md`, `src/promise.ts`, `src/modules/cli.ts`

### 生成される `appsscript.ts` の型名・除外規約の変更
- **NG**: `export type ServerScripts` の名前変更、または `_` 末尾関数・シンプルトリガー（`onOpen`, `doGet` 等）の除外条件を無断変更する。
- **OK**: 生成型名・グローバル `google` 宣言・除外規約を契約として維持し、変更時は必ず `tests/modules/generate.test.ts` と `README.md` / `README.ja.md` / `.docs/USAGE_GUIDE.md` を同期する。
- **理由**: 利用側コードが `import type { ServerScripts }` に直接依存しているため。
- **参照**: `src/modules/generate.ts`, `.bin/typedef/clientside.d.ts`

### GAS 実行環境でのエラー契約変更
- **NG**: `src/promise.ts` で存在しないメソッド呼び出し時のエラー（`Error('Method ... not found in AppsScript.')`）や、`parseJson: true` で非 JSON 文字列を受けた際の生文字列フォールバックを削除する。
- **OK**: 既存の例外メッセージ・フォールバック契約を維持し、`tests/promise.test.ts` で回帰検証する。
- **理由**: `serialize()` 未使用の既存サーバー関数と `parseJson: true` を混在させる利用者の実行時互換性を保つため。
- **参照**: `src/promise.ts`, `tests/promise.test.ts`
