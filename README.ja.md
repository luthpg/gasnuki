# @ciderjs/gasnuki

[![README-en](https://img.shields.io/badge/English-blue?logo=ReadMe)](./README.md)
[![Docs](https://img.shields.io/badge/公式ドキュメント-ciderlabs.link-blue?logo=ReadMe)](https://ciderlabs.link/docs/gasnuki/)
[![Test Coverage](https://img.shields.io/badge/test%20coverage-91.81%25-brightgreen)](https://github.com/luthpg/gasnuki)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm version](https://img.shields.io/npm/v/@ciderjs/gasnuki.svg)](https://www.npmjs.com/package/@ciderjs/gasnuki)
[![NPM Downloads](https://img.shields.io/npm/dw/@ciderjs/gasnuki)](https://www.npmjs.com/package/@ciderjs/gasnuki)
[![GitHub issues](https://img.shields.io/github/issues/luthpg/gasnuki.svg)](https://github.com/luthpg/gasnuki/issues)

Google Apps Script クライアントサイドAPIの型定義・ユーティリティ

## 概要

`gasnuki`は、サーバーサイドのGoogle Apps Script関数から型定義を自動で抽出し、クライアントサイドで利用する`google.script.run` APIに完全な型付けを提供します。これにより、Apps Scriptバックエンドとモダンなフロントエンド開発との間のギャップを埋め、自動補完と堅牢な型チェックを実現します。

詳細な使い方や API リファレンスは [公式ドキュメント](https://ciderlabs.link/docs/gasnuki/) を参照してください。

## `gasnuki`が実現する開発体験

`gasnuki`は、Google Apps Scriptを用いたWebアプリケーション開発における、もどかしい開発体験を劇的に改善します。

- **完全な型安全性**: `google.script.run`の引数や戻り値に型が付き、エディタの自動補完が効くため、推測に頼るコーディングは不要になります。
- **モダンな非同期処理**: `async/await`構文を利用して、コールバック地獄に陥ることなく、サーバーサイド関数をシンプルかつ直感的に呼び出せます。
- **高速な開発サイクル**: フロントエンドの変更を試すたびに`clasp push`する必要はありません。モック機能を使えば、オフラインで迅速なUI開発が可能です。
- **シームレスな統合**: Vite開発サーバーと連携し、サーバーサイドのコードを変更・保存するだけで、クライアントサイドの型定義が自動的に更新されます。

## インストール

```bash
npm install @ciderjs/gasnuki
```

または

```bash
pnpm add @ciderjs/gasnuki
```

## 使い方

1. 型定義ファイルを生成します:

```bash
npx @ciderjs/gasnuki
```

... または、プロジェクトのnpmスクリプトを `package.json` に追加:

```jsonc
{
  // others...
  "scripts": {
    "gas": "gasnuki"
  }
}
```

デフォルトでは `types` ディレクトリに型定義ファイルが生成されます。

### Vite プラグインとしての使い方

Vite を使用している場合、`gasnuki` をプラグインとして統合し、サーバーサイドのファイルが変更されたときに自動で型定義を生成できます。

1. `vite` と `@ciderjs/gasnuki` をインストールします:

    ```bash
    pnpm add -D vite @ciderjs/gasnuki
    ```

2. `vite.config.ts` にプラグインを追加します:

    ```ts
    import { defineConfig } from 'vite';
    import { gasnuki } from '@ciderjs/gasnuki/vite';

    export default defineConfig({
      plugins: [
        gasnuki({
          /* オプション */
        }),
      ],
    });
    ```

    これで `vite dev` を実行すると、`gasnuki` がApps Scriptソースファイルの変更を自動的に監視し、型を再生成します。

---

2. 生成されたディレクトリ（デフォルト: `types`）を `tsconfig.json` の `include` に追加してください:

```jsonc
{
  "compilerOptions": {
    // ... your options ...
  },
  "include": [
    "src",
    "types" // 型定義ファイルが 'types' ディレクトリにある場合はこれを追加
  ]
}
```

3. これで型定義付きで `google` を利用できます。

```ts
// google.script.run への型安全なアクセス
// 例: サーバーサイド関数 getContent を呼び出す

google.script.run
  .withSuccessHandler((result) => {
    console.log(result);
  })
  .getContent('Sheet1');
```

## 主な機能

`gasnuki`は、優れた開発体験を実現するために、以下の機能を提供します。

### サーバーサイド関数の型定義を自動生成

`gasnuki`コマンドを実行すると、指定された `srcDir`（既定: `server`）配下の `**/*.ts` ファイル（`**/*.{test,spec}.ts` を除く）を解析し、公開されているすべてのサーバーサイド関数のシグネチャ（残余引数・デフォルト引数を含む）を抽出して型定義ファイルを生成します。`srcDir` が存在しない場合や対象 `.ts` ファイルが 0 件の場合は、既存の出力ファイルを上書きせず明示的なエラーで終了します。

> **注意（実 GAS 環境でのトップレベル `function` 宣言）:** 実 Google Apps Script（`google.script.run`）はトップレベルの `function` 宣言（例: `export function myFunc() {}`）のみをクライアントへ公開します。`gasnuki` はトップレベルの `const fn = () => {}` からも型抽出できますが、`google.script.run` から直接呼び出す関数は `function` 宣言で定義するか、ビルド時にトップレベル関数宣言へ変換する構成を推奨します。

### PromiseベースのモダンなAPIラッパー

`@ciderjs/gasnuki/promise`は、従来のコールバックベースのAPIを、`async/await`で利用可能なPromiseベースの型安全なラッパーに変換します。

1. `getPromisedServerScripts`関数をインポートし、`gasnuki`が生成した型`ServerScripts`を渡します。

    ```ts:lib/gas.ts
    import { getPromisedServerScripts } from '@ciderjs/gasnuki/promise';
    // gasnukiが生成した型定義のパスを指定します
    import type { ServerScripts } from '../types/appsscript';

    export const gas = getPromisedServerScripts<ServerScripts>();
    ```

2. これで、サーバーサイド関数を `async/await` で呼び出せます。

    ```ts:components/MyComponent.tsx
    import { gas } from '../lib/gas';

    async function fetchData() {
      try {
        // 'getContent' の引数と戻り値が型安全になります
        const result = await gas.getContent('Sheet1');
        console.log(result);
      } catch (error) {
        console.error(error);
      }
    }
    ```

### フロントエンド開発を加速するモック機能

`getPromisedServerScripts`にモック用のオブジェクトを渡すことで、`clasp push`をせずともフロントエンド開発を進めることができます。これにより、バックエンドのロジックに依存せず、UIの挙動確認やデバッグを迅速に行えます。

```ts:lib/gas.ts
import {
  getPromisedServerScripts,
  type PartialScriptType,
} from '@ciderjs/gasnuki/promise';
import type { ServerScripts } from '../types/appsscript';

// 開発用のモック関数を定義します
const mockupFunctions: PartialScriptType<ServerScripts> = {
  // sayHello関数の動作をシミュレート
  sayHello: async (name) => {
    await new Promise(resolve => setTimeout(resolve, 500)); // ネットワーク遅延を模倣
    return `Hello from mockup, ${name}!`;
  },
  // 他の関数も同様にモックできます
};

export const gas = getPromisedServerScripts<ServerScripts>({ mockupFunctions });
```

もし、バックエンドの関数をモックしないでフロントエンド開発を進めたい場合は、`getPromisedServerScripts`の第2引数に`{ strictMock: false }`を渡すことにより、モック関数を省略することができます。

```ts
// lib/gas.ts
const mockupFunctions = {
  sayHello: async (name) => {
    await new Promise(resolve => setTimeout(resolve, 500));
    return `Hello from mockup, ${name}!`;
  },
  // アプリは`getContent`を使用していますが、モックはスキップします。
};

export const gas = getPromisedServerScripts<ServerScripts>({
  mockupFunctions,
  strictMock: false,
});
```

```tsx
// src/App.tsx
import { gas } from './lib/gas';

async function fetchData() {
  try {
    // `getContent`はモックされていないですが、ローカル環境でクラッシュせずに`void`が返されます。
    const result = await gas.getContent('Sheet1');
    console.log(result);
  } catch (error) {
    console.error(error);
  }
}
```

### 型安全な JSON パース & Pluggable Serializer (Optional)

通常、Google Apps Script とクライアント間の通信で `JSON.parse()` を使うと戻り値が `any` になってしまいます。また、`Date` 型などはシリアライズの過程で文字列に変換され、手動での復元が必要になります。

`gasnuki` は、シリアライズ前の型情報を Branded Type (`JsonString<T>`) として保持することで、**`any` を介さない型安全な復元**を可能にします。

`getPromisedServerScripts` のオプションに `{ parseJson: true }` を指定すると、サーバー側で `serialize()` された戻り値を自動でデシリアライズし、`Date` オブジェクトも厳密に復元します。

```ts
// サーバー側 (Apps Script)
// import { serialize } from '@ciderjs/gasnuki/json';
// export const getAppData = () => serialize({ updatedAt: new Date(), user: 'Alice' });

// クライアント側
export const gas = getPromisedServerScripts<ServerScripts>({
  parseJson: true,
});

async function fetchData() {
  // 戻り値は `any` ではなく、元のオブジェクト型として推論されます
  // Date オブジェクトも自動的に復元されます
  const result = await gas.getAppData();
  console.log(result.user); // 'Alice' (string)
  console.log(result.updatedAt instanceof Date); // true
}
```

#### ゼロ依存 `taggedSerializer` と外部シリアライザ連携（BYOS）

`Map`・`Set`・`RegExp`・`BigInt`・`undefined`・`NaN`/`Infinity` の復元が必要な場合は、標準内蔵のゼロ依存 `taggedSerializer` や、`createSerializer` による外部シリアライザ（`superjson` / `devalue` 等）連携を利用できます。通常の文字列（`"123"`・`"true"`・ISO 日付文字列等）の誤変換を防ぐには、`canParse` を備えた `taggedSerializer`、または対象形式を識別する `canParse` を実装したカスタム codec を使用してください（`createSerializer` は外部 codec に `canParse` を自動追加しません）。

```ts
// 内蔵のゼロ依存 taggedSerializer を使用
import { taggedSerializer } from '@ciderjs/gasnuki/json';
import { getPromisedServerScripts } from '@ciderjs/gasnuki/promise';

// サーバー側
export const getRichData = () =>
  taggedSerializer.serialize({
    updatedAt: new Date(),
    isoText: '2025-01-01T00:00:00.000Z', // string のまま保持
    tags: new Set(['gas', 'ts']),
  });

// クライアント側（`serializer` 指定時は `parseJson` が自動的に有効になります）
export const gas = getPromisedServerScripts<ServerScripts>({
  serializer: taggedSerializer,
});

// 外部シリアライザ（superjson 等）を注入する場合
// import superjson from 'superjson';
// import { createSerializer } from '@ciderjs/gasnuki/json';
// export const serializer = createSerializer(superjson);
```

#### ローカル Mock 境界チェック（`validateBoundary`）

GAS 本番の `google.script.run` では、生の `Date`・`Function`・`BigInt`・`Map`・`Set`・`RegExp`・TypedArray（`Uint8Array` 等）・循環参照などを引数に渡すとクライアント側で同期例外になり、戻り値に含めるとエラーを出さず `null`・文字列・`{}` へサイレント変換されます。`getPromisedServerScripts` は `mockupFunctions` 実行時（ローカル開発・テスト環境のみ）に既定で `validateBoundary: 'warn'` を有効にしており、型チェックをすり抜ける余剰プロパティや非対応型、循環参照、モック戻り値の生オブジェクトを事前に警告します（本番 GAS 実行時は一切動作しません）。

```ts
export const gas = getPromisedServerScripts<ServerScripts>({
  mockupFunctions,
  parseJson: true,
  // 'warn'（既定） | 'error'（TypeError で reject） | 'off'（無効化）
  validateBoundary: 'warn',
});
```

> **補足（`parseJson: true` 既定シリアライザによる素文字列の変換とフォールバック契約）:** `serializer` 未指定で `parseJson: true` を有効にした場合、サーバー関数が返す素の文字列であっても有効な JSON 表現（`"123"`, `"true"`, `"null"`, `"[1,2]"` 等）は自動的にパース・変換されます。デシリアライズに失敗した場合は例外を投げず元の文字列をそのまま返すフォールバック仕様です。素文字列の意図しない変換を防ぎたい場合は、`canParse` でエンベロープを判別する `taggedSerializer` を使用してください。

> **補足（`parseJson: true` 時に復元済みオブジェクトを返すモックについて）:** `mockupFunctions` の型定義では、シリアライズ済みの `JsonString<T>` と復元済みオブジェクト（`UnwrapJson<R>`）の両方を戻り値として許容しています。ただし `validateBoundary` はデシリアライズ前の生戻り値を検査するため、本番 GAS 関数がシリアライズ済み文字列を返していても、モックが `Date` 等を含む復元済みオブジェクトを直接返すと警告が出ます（`'error'` 時は reject）。本番と同じ通信形式で検証したい場合は、モックでも設定したシリアライザ（既定は `serialize()`、`serializer: taggedSerializer` やカスタムシリアライザ指定時はその `serialize()`）でシリアライズした値を返し、手軽な復元済みオブジェクト返却のまま警告を止めたい場合は `validateBoundary: 'off'` を指定してください。

#### 双方向（引数＋戻り値）シリアライズパターン

クライアントからサーバーへ `Date` や `Set` などを渡す場合は、引数型を `JsonString<T>` として明示的に `serialize()` / `deserialize()`（または `taggedSerializer`）を使います。これにより、`google.script.run` の引数制約と戻り値制約の両方を安全に通過できます。

```ts
// サーバー側 (Apps Script)
import { deserialize, type JsonString, serialize } from '@ciderjs/gasnuki/json';

export function searchEvents(payload: JsonString<{ from: Date; to: Date }>) {
  const { from, to } = deserialize(payload);
  return serialize({ fetchedAt: new Date(), from, to });
}

// クライアント側（戻り値は parseJson: true で自動復元）
import { serialize } from '@ciderjs/gasnuki/json';
const result = await gas.searchEvents(
  serialize({ from: new Date('2026-01-01T00:00:00.000Z'), to: new Date('2026-01-31T23:59:59.000Z') }),
);
```

#### 実機 `google.script.run` の境界仕様と制約

本番 GAS の `google.script.run` では、引数（Client → Server）と戻り値（Server → Client）で非対称なシリアライズ変換が発生します。既定有効の `strictRunTypes` による呼び出し型チェックとあわせ、`Date` を含む JSON 互換データの往復には標準の `serialize()` / `deserialize()` を、オブジェクト内の `undefined` プロパティや `Map` / `Set` / `RegExp`（`source` と `flags` を復元、`lastIndex` は `0` にリセット） / `BigInt` / `NaN` / `Infinity` / `-0` の保持には `taggedSerializer`（または対応するカスタムシリアライザ）を使用してください（標準 `serialize()` は `JSON.stringify` ベースのため `undefined` キーを削除し、`Map` / `Set` / `RegExp` は `{}` になります）。

| 値 / 型 | Client → Server（引数） | Server → Client（戻り値） |
| --- | --- | --- |
| `BigInt(1)` | 同期例外（`Error: Unknown type: bigint`） | 文字列 `"1"` に自動キャスト |
| `Map` / `Set` / `RegExp` | 同期例外（`TypeError: Failed due to illegal value in property: 0`） | 空オブジェクト `{}` に減衰 |
| `Uint8Array`（TypedArray） | 同期例外（`TypeError: Failed due to illegal value in property: 0`） | 非対応 |
| `{ a: undefined, b: 1 }` | キー `a` 削除（`{ b: 1 }`） | キー `a` 残存・`null` 化（`{ a: null, b: 1 }`） |
| `undefined`（トップレベル） | — | `null` に変換 |
| `NaN` / `Infinity` | `null` に変換 | `null` に変換 |
| `-0` | `0` に変換 | — |
| `[1, , 3]`（疎配列） | `[1, null, 3]`（`null` 補填） | — |
| サーバー側 `async function` | — | 解決後の値を `withSuccessHandler` で正常受信（GAS API は同期実行のため静的診断 `unsupported-async-function` は `--strict` 時も警告据え置きとし、解決後の内側型を引き続き検査） |

- **`withFailureHandler` のエラー伝播制約**: サーバー関数が `Error` をスローした場合、RPC 境界を越える際に `stack`・`cause`・カスタム `Error` サブクラスの独自プロパティは欠落します（通常は `message` のみ伝播）。なお、`taggedSerializer` も `Error` について復元するのは `name`・`message`・`stack` のみであり、`cause` や業務エラーコード等の独自属性は保持しません。これらを安全に渡したい場合は、`{ ok: false, code, message, cause }` のように必要な属性をプレーンオブジェクトへ明示的に抽出して返却（必要に応じてそのオブジェクトをシリアライズ）してください。
- **HTML `<form>` 単一引数特例の扱い方針**: `google.script.run` は `HTMLFormElement` を**単独のトップレベル引数**として渡す場合（例: `gas.submitForm(formEl)`）のみ許可します。他引数との併用、オブジェクト内へのネスト、戻り値としての返却はいずれも不可であり、静的診断および `validateBoundary` の双方で警告・検知対象としています。

### 静的 RPC 境界診断 & CI 最新性検証（`--check` / `--strict`）

`gasnuki` は型生成と同時に公開サーバー関数のシグネチャを検査し、`google.script.run` 固有の落とし穴（`GoogleAppsScript.*` ホストオブジェクト `Sheet`/`Range`/`Blob` 等、未シリアライズの `Date`/`Map`/`Set`/`BigInt`、`JsonString<T>` 内の欠落型、`Promise` を返す `async` 関数、不正な `HTMLFormElement` 引数／戻り値）を警告します。また、`@types/google-apps-script` の非標準 `GoogleAppsScript.Base.Date` は `Date` 同等として診断し、生成するクライアント向け型定義では標準 `Date` へ自動正規化します。

```bash
# 境界診断違反をエラー（終了コード 1）として扱う
npx @ciderjs/gasnuki --strict

# CI 用: ファイルを書き換えずに生成結果の最新性のみ検証する
npx @ciderjs/gasnuki --check

# CI 用: 最新性差分と境界診断違反の両方で失敗させる
npx @ciderjs/gasnuki --check --strict

# 診断を無効化する場合
npx @ciderjs/gasnuki --no-diagnostics

# 移行互換のため従来の任意キー型 [key: string] を残す場合（オプトアウト）
npx @ciderjs/gasnuki --no-strict-run-types
```

### クライアント側グローバル型定義（`google.script.host` / `strictRunTypes`）

生成ファイルには、型チェックを維持したまま（`// @ts-nocheck` なし）Linter・Formatter 向けのファイル単位 ignore 宣言（`biome-ignore-all`、`eslint-disable`、`oxlint-disable`）を冒頭に出力します。また、`google.script.run` に加えて `google.script.host`（`close`、`origin`、`setHeight`、`setWidth`、`editor.focus`）、`google.script.url`、`google.script.history` の型定義と各 API の対応環境を示す TSDoc を同梱しているため、`@types/google.script.client-side` の別途導入は不要です（併用するとグローバル型定義が競合する場合があります）。

`v1.0.0` から `strictRunTypes` は既定で `true` となり、`_AppsScriptRun` から従来の `[key: string]` が除外されるため、未定義のサーバー関数呼び出しをコンパイル時に検知できます。移行中の互換性維持で任意キー型が必要な場合のみ、`gasnuki.config.ts` で `strictRunTypes: false`（または CLI の `--no-strict-run-types`）を指定してください。また、明示的な `any` を排除するため `withSuccessHandler` / `withFailureHandler` の第 2 引数（`userObject`）の既定型は `unknown` としています。`userObject` のプロパティを参照する場合は、型引数または引数注釈（例: `withSuccessHandler<Res, MyCtx>((res, ctx) => ...)`）を指定してください。

#### `google.script.host` を使ったダイアログ・サイドバー開発例

Google スプレッドシート / ドキュメント / スライド / フォームのカスタムダイアログやサイドバーでは、追加の `@types` パッケージを入れずに `getPromisedServerScripts` と `google.script.host` の型定義をそのまま組み合わせて使えます。

```ts
import { getPromisedServerScripts } from '@ciderjs/gasnuki/promise';
import type { ServerScripts } from './types/appsscript';

const gas = getPromisedServerScripts<ServerScripts>({ parseJson: true });

export async function handleSubmit(title: string) {
  await gas.saveSettings({ title });
  // カスタムダイアログの高さを調整して閉じる
  google.script.host.setHeight(320);
  google.script.host.close();
}
```

#### RPC 公開ディレクトリのみを検査対象に絞る運用例

すべてのサーバー関数を「フロント向け / `*_` プライベート / シンプルトリガー」の 3 種だけに限定しなくても、`srcDir` を `./server/api` のようなフロント向け RPC 専用ディレクトリに絞ることで、バッチ処理やカスタムトリガー用関数を `server/` に分離したまま安全に運用できます。

```ts
// gasnuki.config.ts
import { defineConfig } from '@ciderjs/gasnuki';

export default defineConfig({
  srcDir: './server/api',
  diagnostics: {
    level: 'warn', // 'off' | 'warn' | 'error'
    serializer: 'tagged', // 'plain'（既定） | 'tagged' | 'custom'
  },
});
```

### Vite プラグインの `build` 連携

`@ciderjs/gasnuki/vite` はデフォルトで `vite dev`（監視）と `vite build`（`buildStart` で 1 回生成）の両方で動作します。`build: true | 'generate' | 'check' | false` で挙動を切り替えられます（`build: false` で `serve` 専用）。

### `gas-client` からの移行

`gas-client` から移行する場合は、次のように書き換えられます。

```ts
// Before (gas-client)
import { GASClient } from 'gas-client';
const { serverFunctions } = new GASClient();
const user = await serverFunctions.getUser(1);

// After (@ciderjs/gasnuki/promise)
import { getPromisedServerScripts } from '@ciderjs/gasnuki/promise';
import type { ServerScripts } from './types/appsscript';

const gas = getPromisedServerScripts<ServerScripts>({
  parseJson: true,
  mockupFunctions: {
    getUser: async (id) => ({ id, name: 'Mock User' }),
  },
});
const user = await gas.getUser(1);
```

- **クライアント層のゼロ依存**: `@ciderjs/gasnuki/promise` および `@ciderjs/gasnuki/json` は外部依存を持ちません。
- **自動型生成と静的 RPC 境界診断**: `npx @ciderjs/gasnuki`（または `@ciderjs/gasnuki/vite`）を導入するだけで `ServerScripts` を自動生成し、デプロイ前に `google.script.run` の境界違反を検知できます。

### `v0.x` から `v1.0.0` への移行ガイド

全体の変更履歴は [CHANGELOG.md](https://github.com/luthpg/gasnuki/blob/main/CHANGELOG.md) を参照してください。`v1.0.0` の破壊的変更は次の 2 点です。

1. **`strictRunTypes` の既定値変更（`false` → `true`）**:
   - `_AppsScriptRun` から任意文字列インデックスシグネチャ `[key: string]` が既定で除外され、未定義サーバー関数の呼び出しやタイポがコンパイルエラーになります。
   - 意図的に動的キー名で呼び出している箇所は、呼び出し側で明示的にキャストしてください。
     ```ts
     (google.script.run as unknown as Record<string, (...args: unknown[]) => void>)[fnName]();
     ```
   - 段階移行のため一時的に従来の挙動へ戻す場合は、`gasnuki.config.ts` で `strictRunTypes: false`、CLI で `--no-strict-run-types`、または `generateTypes()` / `gasnuki()` のオプションで `strictRunTypes: false` を指定してください。
2. **Node API `generateTypes()` の暗黙 `process.exit()` 撤廃**:
   - 非 watch モード（`watch: false`）では成功時に `Promise<void>` で解決し、生成・検証失敗時は `GasnukiValidationError` または `Error` で reject します。
   - watch モード（`watch: true`）ではオプション不正や同期的な監視起動例外のみ reject し、初期生成・再生成時のエラーや非同期 watcher `error` イベントはログ出力して監視を継続し、監視登録完了後に Promise が解決します。`SIGINT` / `SIGTERM` 時は `watcher.close()` のみを行い `process.exit()` は呼びません（終了失敗を検知したい場合は `onWatchCloseError` を指定できます）。
   - Node スクリプト側で失敗時にプロセスを終了させたい場合は、呼び出し側で `try / catch` して終了コードを設定してください。
     ```ts
     import { generateTypes } from '@ciderjs/gasnuki';

     try {
       await generateTypes({
         project: process.cwd(),
         srcDir: 'server',
         outDir: 'types',
         outputFile: 'appsscript.ts',
         watch: false,
       });
     } catch (error) {
       console.error(error);
       process.exit(1);
     }
     ```

- **動作要件・サポート方針**: Node.js `>=22.12.0` およびオプショナルな `vite` `^7 || ^8` をサポートします（CI では Node.js 24/26 および Vite 8 で継続検証し、下限バージョンは互換サポート方針としています）。

## コントリビュート

バグ報告やプルリクエストは歓迎します。
`issues`または`pull requests`からご連絡ください。

## ライセンス

MIT
