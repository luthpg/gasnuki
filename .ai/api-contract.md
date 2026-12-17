# 公開 API 契約（API Contract）

公式リファレンス: https://ciderlabs.link/docs/gasnuki/

## 1. `@ciderjs/gasnuki`（`src/index.ts`）

Node.js 上で型定義生成および設定定義を行うメインエントリポイント。

- `generateTypes(options: GenerateOptions): Promise<void>`
  - `GenerateOptions`: `{ project: string; srcDir: string; outDir: string; outputFile: string; watch: boolean; cache?: boolean }`
  - `watch: false` 時は生成完了後に `process.exit(0)`、`watch: true` 時は `chokidar` で `srcDir` を監視し `SIGINT`/`SIGTERM` で終了。
- `defineConfig(config: UserConfig): UserConfig`
  - `UserConfig = Partial<Omit<GenerateOptions, 'watch' | 'project'>>`
  - `gasnuki.config.{ts,mts,cts,js,mjs,cjs}` 用の型安全ヘルパー。

## 2. `@ciderjs/gasnuki/promise`（`src/promise.ts`）

GAS クライアント（ブラウザ）向けの `google.script.run` Promise ラッパー。外部依存ゼロ。

- `getPromisedServerScripts<T>(options?: GetPromisedServerScriptsOptions<T, IsJson>): Promised<T> | PromisedWithJson<T>`
  - `mockupFunctions?: PartialScriptType<T>`（デフォルト `{}`）
  - `parseJson?: boolean`（デフォルト `false`。`true` 時は戻り値の文字列を `deserialize` 試行し、失敗時は元文字列を返却）
  - `strictMock?: boolean`（デフォルト `true`。`false` 時は未定義モック呼び出し時に警告ログを出して `undefined` を返す async 関数へフォールバック）
  - **挙動契約**:
    - `google.script.run` が存在しない環境では `mockupFunctions` を使用。
    - `google.script.run` が存在する環境では常に実 GAS 関数を呼び出し、存在しないメソッド名は `Error(\`Method ${method} not found in AppsScript.\`)` をスロー。
- 公開型: `Promised<T>`, `PromisedWithJson<T>`, `PartialScriptType<T>`, `PartialScriptTypeWithJson<T>`, `GetPromisedServerScriptsOptions<T, IsJson>`。

## 3. `@ciderjs/gasnuki/json`（`src/json.ts`）

GAS サーバー・クライアント間の型安全な JSON 変換ユーティリティ。外部依存ゼロ。

- `type JsonString<T>`: Branded Type（`string & { [__brand]: T }`）。
- `serialize<T>(data: T): JsonString<T>`: `JSON.stringify` でシリアライズ。
- `deserialize<T>(json: JsonString<T>): T`: ISO 8601 UTC 日付文字列（`YYYY-MM-DDTHH:mm:ss.sssZ`）を `Date` へ自動復元してパース。

## 4. `@ciderjs/gasnuki/vite`（`src/vite.ts`）

Vite 開発サーバー向けプラグイン。

- `gasnuki(options?: UserConfig): Plugin`
  - `name: 'vite-plugin-gasnuki'`, `apply: 'serve'`（`vite build` では動作しない）。
  - 設定優先順位: デフォルト値 < `gasnuki.config.*` < プラグイン引数 `options`。
  - 300ms デバウンス付きで `srcDir` および `gasnuki.config.*` の変更を監視し自動再生成。

## 5. CLI（`bin: gasnuki` / `src/cli.ts` → `src/modules/cli.ts`）

- オプション: `-p, --project <project>`（既定 `cwd`）, `-s, --srcDir <dir>`（既定 `'server'`）, `-o, --outDir <dir>`（既定 `'types'`）, `-f, --outputFile <file>`（既定 `'appsscript.ts'`）, `-w, --watch`（既定 `false`）, `--cache` / `--no-cache`（既定 `true`）, `-v, --version`。
- 設定優先順位: デフォルト値 < `gasnuki.config.*` < 明示 CLI オプション（`command.getOptionValueSource(key) === 'cli'`）。ただし `project` / `watch` はランタイム専用フラグのため設定ファイル対象外で、常に CLI 引数または CLI 既定値を使用。

## 6. 生成ファイル契約（`src/modules/generate.ts`）

- 除外対象: `_` 末尾の関数・型・インターフェース、シンプルトリガー（`onOpen`, `onEdit`, `onInstall`, `onSelectionChange`, `doGet`, `doPost`）。
- 出力: 必要な `import type`、インライン型・エクスポート型、`export type ServerScripts = { ... }`、および `.bin/typedef/clientside.d.ts` 由来の `google` グローバル型定義。
