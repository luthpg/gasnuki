# 公開 API 契約（API Contract）

公式リファレンス: https://ciderlabs.link/docs/gasnuki/

## 1. `@ciderjs/gasnuki`（`src/index.ts`）

Node.js 上で型定義生成および設定定義を行うメインエントリポイント。

- `generateTypes(options: GenerateOptions): Promise<void>`
  - `GenerateOptions`: `{ project: string; srcDir: string; outDir: string; outputFile: string; watch: boolean; cache?: boolean; diagnostics?: DiagnosticsOption; strict?: boolean; strictRunTypes?: boolean; check?: boolean; onWatchCloseError?: (error: unknown) => void | Promise<void>; signal?: AbortSignal }`
  - `watch: false` 時は純粋な `Promise<void>` として成功時に解決し、生成・検証失敗時（`GasnukiValidationError`・`srcDir` 不存在/対象 `.ts` 0 件エラー・予期せぬ例外）は `process.exit()` を呼ばず reject する。`watch: true` 時は `watch && check` 併用や同期的な監視起動例外は reject する一方、初期生成・再生成時のエラーおよび非同期 watcher `error` イベントは内部でログ出力して監視を継続し、監視・シグナル登録後に解決する。連続イベント時は内部キューで再生成を直列化し、参照された外部共有型・`tsconfig` も監視対象へ追加する。`SIGINT`/`SIGTERM` または `signal`（`AbortSignal`）受信時は `watcher.close()` を 1 回だけ実行してリスナを解除し（`process.exit()` は呼ばない）、`watcher.close()` 失敗時は `onWatchCloseError` で通知する（コールバック例外も内部捕捉、CLI 層は `process.exitCode = 1` を設定）。
  - `strictRunTypes` の既定値は `true`（`v1.0.0` で既定化。`_AppsScriptRun` から `[key: string]` を除外。`false` 明示時のみ互換用の任意キー型を出力）。
- `defineConfig(config: UserConfig): UserConfig`
  - `UserConfig = Partial<Omit<GenerateOptions, 'watch' | 'project' | 'check' | 'onWatchCloseError' | 'signal'>>`
  - `gasnuki.config.{ts,mts,cts,js,mjs,cjs}` 用の型安全ヘルパー。`loadConfig` は default export が非プレーンオブジェクト（`undefined`/`null`/配列/プリミティブ等）の場合に `{}` へ正規化する。
- 再エクスポート: `GasnukiValidationError`, `ValidationErrorKind`, `DiagnosticRuleId`, `DiagnosticSerializerKind`, `DiagnosticSeverity`, `DiagnosticsConfig`, `DiagnosticsOption`, `RpcDiagnostic`。

## 2. `@ciderjs/gasnuki/promise`（`src/promise.ts`）

GAS クライアント（ブラウザ）向けの `google.script.run` Promise ラッパー。外部依存ゼロ。

- `getPromisedServerScripts<T>(options?: GetPromisedServerScriptsOptions<T, IsJson>): Promised<T> | PromisedWithJson<T>`
  - `mockupFunctions?: PartialScriptType<T>`（デフォルト `{}`。`parseJson: true` または `serializer` 指定時は戻り値として `JsonString<U>` と生値 `U` の両方を許容）
  - `parseJson?: boolean`（デフォルト `false`。`serializer` 指定時は明示的に `false` でない限り自動で有効化。既定シリアライザでは `JSON.parse` に成功する素文字列（`"123"`, `"true"`, `"null"` 等）も自動変換され、素文字列の誤変換を避けたい場合は `canParse` を備えた `taggedSerializer` を使用する。受信文字列に対し `serializer.canParse` が `false` ならパースせず、`tryDeserialize` でパース失敗時は例外を投げず元文字列をそのまま返却するフォールバック契約）
  - `serializer?: JsonCodec`（任意のカスタムシリアライザ。`taggedSerializer` / `createSerializer(superjson)` / `superjson` / `devalue` 等を注入可能）
  - `strictMock?: boolean`（デフォルト `true`。`false` 時は未定義モック呼び出し時に警告ログを出して `undefined` を返す async 関数へフォールバック）
  - `validateBoundary?: boolean | 'off' | 'warn' | 'error'`（デフォルト `'warn'`。`mockupFunctions` 実行時のみ引数・デシリアライズ前の生戻り値の GAS 境界違反を検知し、本番 `google.script.run` 実行時は動作しない。`Date`/`BigInt`/`Map`/`Set`/`RegExp`/TypedArray(`ArrayBuffer.isView`) 等について、引数（Client → Server 同期例外）と戻り値（Server → Client のサイレント `null`・文字列・`{}` 化等）の方向別メッセージを報告する。`'error'` 時は `TypeError` で Promise を reject。`parseJson: true` 時に復元済みオブジェクト（`Date` 等）を直接返すモックでも警告／reject 対象となるため、通信形式で検証する場合はモックも設定済みのシリアライザ（既定は `serialize()`、`serializer: taggedSerializer` やカスタムシリアライザ指定時はその `serialize()`）でシリアライズした値を返し、抑制したい場合は `'off'` を指定）
  - `onBoundaryViolation?: (violation: MockBoundaryViolation) => void`（違反検知時のカスタムハンドラ。`'warn'` モードでは既定の `console.warn` の代わりに呼ばれる）
  - **挙動契約**:
    - `google.script.run` が存在しない環境では `mockupFunctions` を使用。
    - `google.script.run` が存在する環境では常に実 GAS 関数を呼び出し、存在しないメソッド名は `Error(\`Method ${method} not found in AppsScript.\`)` をスロー。ただし `.then` アクセスは thenable 判定を安全に通過させるため `undefined` を返す（`strictMock: false` モック環境でも同様）。
- 公開型: `Promised<T>`, `PromisedWithJson<T>`, `PartialScriptType<T>`, `PartialScriptTypeWithJson<T>`, `GetPromisedServerScriptsOptions<T, IsJson>`, `MockBoundaryCheckMode`, `MockBoundaryViolationDirection`, `MockBoundaryViolation`, `JsonCodec`, `JsonString<T>`, `TypedSerializer`。

## 3. `@ciderjs/gasnuki/json`（`src/json.ts`）

GAS サーバー・クライアント間の型安全な JSON 変換ユーティリティ。外部依存ゼロ。

- `type JsonString<T>`: Branded Type（`string & { [__brand]: T }`）。
- `interface JsonCodec` / `interface TypedSerializer` / `interface SerializeOptions`: Pluggable Serializer（BYOS）および警告オプション型。
- `serialize<T>(data: T, options?: SerializeOptions): JsonString<T>`: `JSON.stringify` でシリアライズ。トップレベル `undefined`/関数/`Symbol` 等は `TypeError` をスロー。`warn: true` 指定時は `Map`/`Set`/`RegExp`/`Error`/`Invalid Date`/非プレーン・GAS ホストオブジェクト等を警告。
- `deserialize<T>(json: JsonString<T>): T`: 有効な ISO 8601 UTC 日付文字列（`YYYY-MM-DDTHH:mm:ss.sssZ` かつ `date.toISOString() === value` の往復一致）のみ `Date` へ自動復元してパース。
- `createSerializer(codec: JsonCodec): TypedSerializer`: `superjson` / `devalue` 等の外部コーデックを `JsonString<T>` 対応の型安全シリアライザへラップ。
- `defaultSerializer`: 標準の `serialize` / `deserialize` を束ねた `TypedSerializer`。
- `createTaggedSerializer(options?: SerializeOptions): TypedSerializer` / `taggedSerializer`: ゼロ依存の型タグ付き Envelope シリアライザ（`Date`, `Map`, `Set`, `RegExp`, `BigInt`, `undefined`, `NaN`, `±Infinity`, `-0`, `Error` を復元し、`canParse` により素の文字列誤変換を防止）。

## 4. `@ciderjs/gasnuki/vite`（`src/vite.ts`）

Vite 開発サーバーおよび本番ビルド向けプラグイン。

- `gasnuki(options?: GasnukiViteOptions): Plugin`
  - `GasnukiViteOptions = UserConfig & { build?: boolean | 'generate' | 'check' }`（既定 `build: true`）。
  - `build: false` 明示時のみ `apply: 'serve'`。既定では `serve`（300ms デバウンス付き監視・自動再生成）および `build`（`buildStart` で 1 回生成、`'check'` 時は差分検証して失敗時にビルド中断）の両方で動作。
  - 設定優先順位: デフォルト値 < `gasnuki.config.*` < プラグイン引数 `options`。

## 5. CLI（`bin: gasnuki` / `src/cli.ts` → `src/modules/cli.ts`）

- オプション: `-p, --project <project>`（既定 `cwd`）, `-s, --srcDir <dir>`（既定 `'server'`）, `-o, --outDir <dir>`（既定 `'types'`）, `-f, --outputFile <file>`（既定 `'appsscript.ts'`）, `-w, --watch`（既定 `false`）, `--cache` / `--no-cache`（既定 `true`）, `--check`（既定 `false`）, `--strict`（既定 `false`）, `--strict-run-types` / `--no-strict-run-types`（既定 `true`）, `--diagnostics` / `--no-diagnostics`（既定 `true`）, `-v, --version`。
- 設定優先順位: デフォルト値 < `gasnuki.config.*` < 明示 CLI オプション（`command.getOptionValueSource(key) === 'cli'`）。ただし `project` / `watch` / `check` はランタイム専用フラグのため設定ファイル対象外。
- `--check` 単体は出力ファイルの欠落・差分のみ失敗（終了コード `1`）。`--strict` または `diagnostics: 'error'` 併用時は境界診断エラーでも終了コード `1`。

## 6. 生成ファイル・静的診断契約（`src/modules/generate.ts`, `src/modules/diagnostics.ts`）

- 除外対象: `_` 末尾の関数・型・インターフェース、シンプルトリガー（`onOpen`, `onEdit`, `onInstall`, `onSelectionChange`, `doGet`, `doPost`）。
- 出力: 冒頭に Linter/Formatter 向けのファイル単位 ignore 宣言（`biome-ignore-all lint/format`, `eslint-disable`, `oxlint-disable`。`// @ts-nocheck` は付与しない）、必要な `import type`、インライン型・エクスポート型、`export type ServerScripts = { ... }`、`.bin/typedef/clientside.d.ts` 由来の `google` グローバル型定義（`run`, `host`, `url`, `history`、explicit `any` なし、`strictRunTypes: true` で `_AppsScriptRun` の `[key: string]` を除外）。非標準 `GoogleAppsScript.Base.Date` は標準 `Date` へ正規化して出力。
- 静的 RPC 境界診断: `gas-native-object`, `unserialized-type`, `lossy-json-type`, `unsupported-async-function`, `invalid-form-parameter`（既定 `'warn'`）、`implicit-any-boundary`（既定 `'off'`）。`unsupported-async-function` は実機 GAS V8 でトップレベル `Promise` が解決される仕様に合わせて `--strict` 時も `'warn'` 据え置きとし（明示的な `'error'` 指定時のみエラー化）、解決後の内側型に対する境界検査を引き続き実行する。`GoogleAppsScript.Base.Date` は `Date` 同等として判定。
