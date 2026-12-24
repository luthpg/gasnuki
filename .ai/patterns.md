# 内部設計・実装パターン

## 1. コーディング規約（Biome 準拠）

- フォーマッタ・リンタは `biome.json`（Biome 2.6.11、`preset: "recommended"`, シングルクォート, 2 スペースインデント）に従う。
- 等価比較は厳密等価（`===` / `!==`）を使用する。例外として `null` / `undefined` 同時判定には nullish 比較（`x == null`, `x != null`）を許容する。
- `as unknown as` による無理な型アサーションは避け、型ガードやジェネリクスで表現する。

## 2. 型生成パイプライン（`src/modules/generate.ts`）

- **AST 解析**: `ts-morph` の `Project` に対象 `.ts` ファイルを追加し、トップレベル関数宣言・変数宣言（アロー関数/関数式）からシグネチャを抽出する。
- **ユーティリティ型展開**: `Pick` / `Omit` 等のエイリアス型は `simplifyType` で展開し、生成先での型参照切れを防ぐ。`import("...").` 汚染は `cleanType` で除去する。
- **使用済みインポートのフィルタリング**: 本文（`bodyContent`）を生成した後に正規表現で参照有無を確認し、未使用の `import type` を出力しない。
- **キャッシュ機構**: モジュールスコープの `Map<string, string>`（`generationCache`）にソースパス＋本文の MD5 ハッシュを保存し、変更がなければ書き込みをスキップする（`cache: false` で無効化）。
- **クライアント型テンプレート**: `.bin/typedef/clientside.d.ts` を SSoT とし、`.bin/generate.ts` で `src/modules/clientside.json` へ埋め込む（バンドル時に外部ファイル参照を残さないため）。

## 3. 設定ファイル読み込み（`src/modules/config.ts`）

- 探索順序: `.ts`, `.mts`, `.cts`, `.js`, `.mjs`, `.cjs` の順で `gasnuki.config<ext>` を探索する。
- `createJiti(projectRoot, { fsCache: false, moduleCache: false, interopDefault: true })` でキャッシュを無効化して読み込み、Vite プラグインでの設定ファイル変更リロード時に最新値を確実に反映する。
- 読み込み失敗時は `consola.error` を出して空オブジェクト `{}` へフォールバックし、開発サーバー全体を落とさない。

## 4. クライアント側 Proxy / JSON パターン

- **`src/promise.ts`**: `new Proxy(mockupFunctions, { get })` で `google.script.run` の有無を実行時判定する。`parseJson: true` または `serializer` 指定時は `tryDeserialize` で `canParse` 事前判定と `parse` を同一の `try/catch` で実行し、判定失敗・例外時は生文字列へフォールバックする。
- **`src/json.ts`**: `declare const __brand: unique symbol` による Branded Type `JsonString<T>` で、ランタイムコストゼロのまま型情報 `T` を伝搬する。`dateReviver` は固定長正規表現一致後に `date.toISOString() === value` でロールオーバーを除外し、高度な型保持には `taggedSerializer` または `createSerializer`（BYOS）を提供する（素文字列の誤変換防止には `taggedSerializer` または適切な `canParse` を持つ codec を使用する）。

## 5. CLI エントリ分離（`src/cli.ts` と `src/modules/cli.ts`）

- `src/cli.ts` はシバン（`#! /usr/bin/env node`）と `runCli()` 呼び出しのみの薄いエントリとし、テスト可能な実装（`parseArgs`, `runCli`）は `src/modules/cli.ts` へ分離する（pnpm / symlink / Windows 環境でのエントリポイント判定不具合 #102/#103 の再発防止）。
