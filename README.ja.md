# @ciderjs/gasnuki

[![README-en](https://img.shields.io/badge/English-blue?logo=ReadMe)](./README.md)
[![Docs](https://img.shields.io/badge/公式ドキュメント-ciderlabs.link-blue?logo=ReadMe)](https://ciderlabs.link/docs/gasnuki/)
[![Test Coverage](https://img.shields.io/badge/test%20coverage-92%25-brightgreen)](https://github.com/luthpg/gasnuki)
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

`gasnuki`コマンドを実行すると、指定されたApps Scriptプロジェクト内の `.ts` ファイルを解析し、公開されているすべてのサーバーサイド関数のシグネチャを抽出します。そして、クライアントサイドの`google.script.run`から安全に呼び出せる型定義ファイルを生成します。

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

GAS 本番の `google.script.run` では、生の `Date`・`Function`・循環参照などを引数に渡すとクライアント側で同期 `TypeError` になり、戻り値に含めるとエラーを出さず丸ごと `null` になります。`getPromisedServerScripts` は `mockupFunctions` 実行時（ローカル開発・テスト環境のみ）に既定で `validateBoundary: 'warn'` を有効にしており、型チェックをすり抜ける余剰プロパティや循環参照、モック戻り値の生 `Date` を事前に警告します（本番 GAS 実行時は一切動作しません）。

```ts
export const gas = getPromisedServerScripts<ServerScripts>({
  mockupFunctions,
  parseJson: true,
  // 'warn'（既定） | 'error'（TypeError で reject） | 'off'（無効化）
  validateBoundary: 'warn',
});
```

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

# google.script.run から従来の任意キー型を除外し、関数名の打ち間違いをコンパイル時に検知する
npx @ciderjs/gasnuki --strict-run-types
```

### クライアント側グローバル型定義（`google.script.host` / `strictRunTypes`）

生成ファイルには、型チェックを維持したまま（`// @ts-nocheck` なし）Linter・Formatter 向けのファイル単位 ignore 宣言（`biome-ignore-all`、`eslint-disable`、`oxlint-disable`）を冒頭に出力します。また、`google.script.run` に加えて `google.script.host`（`close`、`origin`、`setHeight`、`setWidth`、`editor.focus`）、`google.script.url`、`google.script.history` の型定義と各 API の対応環境を示す TSDoc を同梱しているため、`@types/google.script.client-side` の別途導入は不要です（併用するとグローバル型定義が競合する場合があります）。

`gasnuki.config.ts` で `strictRunTypes: true`（または CLI の `--strict-run-types`）を指定すると、`_AppsScriptRun` から従来の `[key: string]` を除外でき、未定義のサーバー関数呼び出しをコンパイル時に検知できます（`v0.x` の既定値 `false` は非推奨で、`v1.0.0` で厳格型を既定にする予定です）。また、明示的な `any` を排除するため `withSuccessHandler` / `withFailureHandler` の第 2 引数（`userObject`）の既定型は `unknown` としています。`userObject` のプロパティを参照する場合は、型引数または引数注釈（例: `withSuccessHandler<Res, MyCtx>((res, ctx) => ...)`）を指定してください。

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

### `v1.0.0` に向けた非推奨化・移行予定（`v0.9.x` 予告）

以下の `v0.x` 仕様は非推奨となっており、`v1.0.0` で変更予定です。

- **`strictRunTypes` の既定値変更（`false` → `true`）**: `_AppsScriptRun` の任意文字列インデックスシグネチャ `[key: string]` を既定で除外し、未定義サーバー関数の呼び出しをコンパイル時に検知する挙動を標準化します。事前に `gasnuki.config.ts` で `strictRunTypes: true`（CLI は `--strict-run-types`、Vite プラグインで `gasnuki({ strictRunTypes: false })` を明示している場合はその指定も変更または削除）を有効化して互換性を確認しておくことを推奨します。Node API から `generateTypes()` を直接呼ぶ場合は `gasnuki.config.ts` を自動読込しないため、引数オプションに `strictRunTypes: true` を直接指定してください。
- **Node API `generateTypes()` の暗黙 `process.exit()` 撤廃**: `v0.x` では `watch: false` 実行時に `process.exit(0 | 1)` を呼び出し、`watch: true` 実行時も `SIGINT` / `SIGTERM` 受信による監視終了後に `process.exit(0 | 1)` を呼び出していますが、`v1.0.0` では純粋な `Promise<void>` 解決・失敗時 reject へ移行し、プロセス終了制御は CLI 層のみで行う予定です。

## コントリビュート

バグ報告やプルリクエストは歓迎します。
`issues`または`pull requests`からご連絡ください。

## ライセンス

MIT
