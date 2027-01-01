# @ciderjs/gasnuki

[![README-ja](https://img.shields.io/badge/日本語-blue?logo=ReadMe)](./README.ja.md)
[![Docs](https://img.shields.io/badge/Docs-ciderlabs.link-blue?logo=ReadMe)](https://ciderlabs.link/docs/gasnuki/)
[![Test Coverage](https://img.shields.io/badge/test%20coverage-91.81%25-brightgreen)](https://github.com/luthpg/gasnuki)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm version](https://img.shields.io/npm/v/@ciderjs/gasnuki.svg)](https://www.npmjs.com/package/@ciderjs/gasnuki)
[![NPM Downloads](https://img.shields.io/npm/dw/@ciderjs/gasnuki)](https://www.npmjs.com/package/@ciderjs/gasnuki)
[![GitHub issues](https://img.shields.io/github/issues/luthpg/gasnuki.svg)](https://github.com/luthpg/gasnuki/issues)

Type definitions and utilities for Google Apps Script client-side API

## Overview

`gasnuki` automatically extracts type definitions from your server-side Google Apps Script functions, providing a fully type-safe `google.script.run` API for your client-side code. This bridges the gap between your Apps Script backend and modern frontend development with autocompletion and robust type-checking.

For full documentation and API reference, visit the [Official Documentation](https://ciderlabs.link/docs/gasnuki/).

## The developer experience gasnuki Delivers

`gasnuki` dramatically improves the often-frustrating developer experience of building web applications with Google Apps Script.

- **Full Type Safety**: Say goodbye to guesswork. With typed arguments and return values for `google.script.run`, you get full autocompletion and compile-time checks in your editor.
- **Modern Async Syntax**: Write clean, intuitive code using `async/await` for your server-side calls, freeing you from callback hell.
- **Rapid Development Cycles**: No more waiting for `clasp push` every time you want to test a frontend change. The mocking feature allows you to develop your UI swiftly and offline.
- **Seamless Integration**: With the Vite plugin, your client-side types are automatically regenerated whenever you save a change in your server-side code, creating a truly seamless workflow.

## Installation

```bash
npm install @ciderjs/gasnuki
```

or

```bash
pnpm add @ciderjs/gasnuki
```

## Usage

1. Generate type definitions by running:

```bash
npx @ciderjs/gasnuki
```

... or, add project's npm-script in `package.json`:

```jsonc
{
  // others...
  "scripts": {
    "gas": "gasnuki"
  }
}
```

This will generate type definition files in the `types` directory by default.

### Vite Plugin Usage

If you are using Vite, you can integrate `gasnuki` as a plugin to automatically generate types when your server-side files change.

1. Install `vite` and `@ciderjs/gasnuki`:

    ```bash
    pnpm add -D vite @ciderjs/gasnuki
    ```

2. Add the plugin to your `vite.config.ts`:

    ```ts
    import { defineConfig } from 'vite';
    import { gasnuki } from '@ciderjs/gasnuki/vite';

    export default defineConfig({
      plugins: [
        gasnuki({
          /* options */
        }),
      ],
    });
    ```

    Now, when you run `vite dev`, `gasnuki` will automatically watch for changes in your Apps Script source files and regenerate the types.

---

2. Make sure the generated directory (default: `types`) is included in your `tsconfig.json`:

```jsonc
{
  "compilerOptions": {
    // ... your options ...
  },
  "include": [
    "src",
    "types" // Add this line if your type definitions are in the 'types' directory
  ]
}
```

3. Then, you can use `google` with Type Definitions.

```ts
// Type-safe access to google.script.run
// Example: Call the server-side function getContent

google.script.run
  .withSuccessHandler((result) => {
    console.log(result);
  })
  .getContent('Sheet1');
```

## Core Features

`gasnuki` provides the following features to deliver a superior developer experience.

### Automatic Type Generation for Server Functions

Running the `gasnuki` command parses `**/*.ts` files (excluding `**/*.{test,spec}.ts`) under your configured `srcDir` (default: `server`), extracts the signatures of all your published server-side functions (including rest parameters and default parameters), and generates a type definition file. If `srcDir` does not exist or contains no matching `.ts` files, `gasnuki` exits with an error without overwriting an existing output file.

> **Note (Top-level function declarations in Apps Script):** Real Google Apps Script (`google.script.run`) only exposes top-level `function` declarations (e.g., `export function myFunc() {}`) to the client. While `gasnuki` can extract types from top-level `const fn = () => {}` arrow functions, prefer `function` declarations (or a build plugin that emits top-level `function` declarations) for server functions invoked via `google.script.run`.

### Modern, Promise-Based API Wrapper

`@ciderjs/gasnuki/promise` transforms the traditional callback-based API into a type-safe, Promise-based wrapper that supports `async/await`.

1. Import the `getPromisedServerScripts` function and pass it the `ServerScripts` type generated by `gasnuki`.

    ```ts:lib/gas.ts
    import { getPromisedServerScripts } from '@ciderjs/gasnuki/promise';
    // Specify the path to the type definitions generated by gasnuki
    import type { ServerScripts } from '../types/appsscript';

    export const gas = getPromisedServerScripts<ServerScripts>();
    ```

2. Use the created `gas` object to call your server-side functions with `async/await`.

    ```ts:components/MyComponent.tsx
    import { gas } from '../lib/gas';

    async function fetchData() {
      try {
        // The arguments and return value of 'getContent' are now type-safe!
        const result = await gas.getContent('Sheet1');
        console.log(result);
      } catch (error) {
        console.error(error);
      }
    }
    ```

### Mocking for Accelerated Frontend Development

By passing a mock object to `getPromisedServerScripts`, you can develop your frontend without needing to `clasp push`. This allows for rapid testing and debugging of your UI without any dependency on the live backend logic.

```ts:lib/gas.ts
import {
  getPromisedServerScripts,
  type PartialScriptType,
} from '@ciderjs/gasnuki/promise';
import type { ServerScripts } from '../types/appsscript';

// Define mockup functions for development
const mockupFunctions: PartialScriptType<ServerScripts> = {
  // Simulate the behavior of the sayHello function
  sayHello: async (name) => {
    await new Promise(resolve => setTimeout(resolve, 500)); // Simulate network delay
    return `Hello from mockup, ${name}!`;
  },
  // Other functions can be mocked similarly
};

export const gas = getPromisedServerScripts<ServerScripts>({ mockupFunctions });
```

If you want to use un-mockup functions in your Frontend code, you can pass `{ strictMock: false }` as the first argument to `getPromisedServerScripts`.

```ts
// lib/gas.ts
const mockupFunctions = {
  sayHello: async (name) => {
    await new Promise(resolve => setTimeout(resolve, 500));
    return `Hello from mockup, ${name}!`;
  },
  // app use the function `getContent`, but you don't want to mock it.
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
    // `getContent` is not mocked, so in local env, it will return `void` as mocked.
    const result = await gas.getContent('Sheet1');
    console.log(result);
  } catch (error) {
    console.error(error);
  }
}
```

### Type-Safe JSON Parsing & Pluggable Serializer (Optional)

Normally, using `JSON.parse()` for communication between Google Apps Script and the client results in an `any` return type. Additionally, types like `Date` are converted to strings during serialization and require manual restoration.

`gasnuki` preserves the original type information as a Branded Type (`JsonString<T>`), enabling **type-safe restoration without using `any`**.

By passing `{ parseJson: true }` to `getPromisedServerScripts`, it will automatically deserialize return values that were `serialize()`-ed on the server side, including strict ISO 8601 `Date` recovery.

```ts
// Server-side (Apps Script)
// import { serialize } from '@ciderjs/gasnuki/json';
// export const getAppData = () => serialize({ updatedAt: new Date(), user: 'Alice' });

// Client-side
export const gas = getPromisedServerScripts<ServerScripts>({
  parseJson: true,
});

async function fetchData() {
  // The return value is inferred as the original object type instead of `any`
  // Date objects are also automatically recovered
  const result = await gas.getAppData();
  console.log(result.user); // 'Alice' (string)
  console.log(result.updatedAt instanceof Date); // true
}
```

#### Zero-Dependency `taggedSerializer` & Custom Serializers (BYOS)

When you need to preserve `Map`, `Set`, `RegExp`, `BigInt`, `undefined`, or `NaN`/`Infinity`, use the built-in zero-dependency `taggedSerializer` or wrap any external serializer (such as `superjson` or `devalue`) via `createSerializer`. To prevent coercing plain strings (such as `"123"`, `"true"`, or ISO date strings) returned by non-serialized functions, use `taggedSerializer` or a custom codec implementing an appropriate `canParse` predicate (`createSerializer` does not add `canParse` automatically):

```ts
// Using built-in zero-dependency taggedSerializer
import { taggedSerializer } from '@ciderjs/gasnuki/json';
import { getPromisedServerScripts } from '@ciderjs/gasnuki/promise';

// Server-side
export const getRichData = () =>
  taggedSerializer.serialize({
    updatedAt: new Date(),
    isoText: '2025-01-01T00:00:00.000Z', // kept as string
    tags: new Set(['gas', 'ts']),
  });

// Client-side (`parseJson` is automatically enabled when `serializer` is set)
export const gas = getPromisedServerScripts<ServerScripts>({
  serializer: taggedSerializer,
});

// Or Bring Your Own Serializer (e.g., superjson)
// import superjson from 'superjson';
// import { createSerializer } from '@ciderjs/gasnuki/json';
// export const serializer = createSerializer(superjson);
```

#### Local Mock Boundary Validation (`validateBoundary`)

In production GAS, passing raw `Date`, `Function`, `BigInt`, `Map`, `Set`, `RegExp`, TypedArray (`Uint8Array`, etc.), or circular objects to `google.script.run` throws a synchronous exception on the client, and returning them from the server silently turns them into `null`, `string`, or `{}`. When running `mockupFunctions` locally, `getPromisedServerScripts` enables `validateBoundary: 'warn'` by default to catch runtime-only violations (such as excess `Date` properties, `BigInt`/`Map`/`Set`/`RegExp`/TypedArray values, circular references, or raw mock return values) before deployment. It never runs when `google.script.run` is present in production.

```ts
export const gas = getPromisedServerScripts<ServerScripts>({
  mockupFunctions,
  parseJson: true,
  // 'warn' (default) | 'error' (rejects with TypeError) | 'off' (disabled)
  validateBoundary: 'warn',
});
```

> **Note (`parseJson: true` with plain strings & fallback behavior):** With the default serializer (`parseJson: true` without `serializer`), any plain string returned by a server function that is valid JSON (such as `"123"`, `"true"`, `"null"`, or `"[1,2]"`) is automatically parsed into its JSON value. If parsing fails, `gasnuki` falls back to returning the original raw string without throwing. To avoid unintended conversion of plain strings, use `taggedSerializer` (which checks its envelope via `canParse`).

> **Note (`parseJson: true` with deserialized mock return values):** `mockupFunctions` allows returning either a serialized `JsonString<T>` or an already-deserialized value (`UnwrapJson<R>`). Because `validateBoundary` inspects the raw mock return value before deserialization, returning an already-deserialized object containing `Date`, `Map`, `Set`, or `BigInt` will trigger a warning (or reject in `'error'` mode) even when the real GAS function returns a serialized string. Return a value serialized with the configured serializer (e.g., `serialize(...)` by default, or `taggedSerializer.serialize(...)` / your custom serializer's `serialize(...)` when `serializer` is set) from the mock to test the production wire format, or set `validateBoundary: 'off'` if you prefer returning deserialized objects directly in local mocks.

#### Bidirectional Serialization (Arguments + Return Values)

To pass `Date`, `Map`, `Set`, or `BigInt` from client to server, declare the server parameter as `JsonString<T>` and explicitly call `serialize()` on the client and `deserialize()` on the server (or use `taggedSerializer` for non-JSON types):

```ts
// Server-side (Apps Script)
import { deserialize, type JsonString, serialize } from '@ciderjs/gasnuki/json';

export function searchEvents(payload: JsonString<{ from: Date; to: Date }>) {
  const { from, to } = deserialize(payload);
  return serialize({ fetchedAt: new Date(), from, to });
}

// Client-side (return value is auto-deserialized when parseJson: true)
import { serialize } from '@ciderjs/gasnuki/json';
const result = await gas.searchEvents(
  serialize({ from: new Date('2026-01-01T00:00:00.000Z'), to: new Date('2026-01-31T23:59:59.000Z') }),
);
```

#### Real `google.script.run` Boundary Behavior & Caveats

Production `google.script.run` applies asymmetric serialization between arguments (Client → Server) and return values (Server → Client). Rely on `strictRunTypes` (default `true`) for signature safety; use standard `serialize()` / `deserialize()` for JSON-compatible payloads with `Date` recovery, and use `taggedSerializer` (or a compatible custom serializer) whenever you need to preserve `undefined` object properties, `Map`, `Set`, `RegExp` (`source` and `flags`; `lastIndex` resets to `0`), `BigInt`, `NaN`/`Infinity`, or `-0` (standard `serialize()` relies on `JSON.stringify`, so it omits `undefined` keys and turns `Map`/`Set`/`RegExp` into `{}`):

| Value / Type | Client → Server (Arguments) | Server → Client (Return Value) |
| --- | --- | --- |
| `BigInt(1)` | Throws synchronously (`Error: Unknown type: bigint`) | Silently coerced to string (`"1"`) |
| `Map` / `Set` / `RegExp` | Throws synchronously (`TypeError: Failed due to illegal value in property: 0`) | Silently degraded to `{}` |
| `Uint8Array` (TypedArray) | Throws synchronously (`TypeError: Failed due to illegal value in property: 0`) | Not supported |
| `{ a: undefined, b: 1 }` | Property `a` omitted (`{ b: 1 }`) | Property `a` preserved as `null` (`{ a: null, b: 1 }`) |
| Top-level `undefined` | — | Coerced to `null` |
| `NaN` / `Infinity` | Coerced to `null` | Coerced to `null` |
| `-0` | Coerced to `0` | — |
| `[1, , 3]` (sparse array) | Filled with `null` (`[1, null, 3]`) | — |
| Server-side `async function` | — | Resolved value received by `withSuccessHandler` (GAS APIs are synchronous, so `unsupported-async-function` stays a warning even under `--strict`, while the resolved inner return type is still checked) |

- **`withFailureHandler` error propagation limits**: When a server function throws an `Error`, `google.script.run` strips `stack`, `cause`, and custom properties on `Error` subclasses across the RPC boundary (typically preserving only `message`). Note that `taggedSerializer` also restores only `name`, `message`, and `stack` for `Error` instances—it does not preserve `cause` or custom error codes. If you need structured error codes or `cause`, explicitly extract those fields into a plain result object (e.g., `{ ok: false, code, message, cause }`) and return it (or serialize that plain object).
- **HTML `<form>` sole-argument exception**: `google.script.run` only allows an `HTMLFormElement` when passed as the **sole top-level argument** (e.g., `gas.submitForm(formEl)`). Passing additional arguments alongside `<form>`, nesting it inside an object, or returning it from the server is prohibited and flagged by both static diagnostics and `validateBoundary`.

### Static RPC Boundary Diagnostics & CI Check Mode

During type generation, `gasnuki` inspects public server function signatures and warns on common `google.script.run` traps (`GoogleAppsScript.*` host objects such as `Sheet`/`Range`/`Blob`, raw `Date`/`Map`/`Set`/`BigInt`, lossy types inside `JsonString<T>`, `async` functions returning `Promise`, and invalid `HTMLFormElement` usage). Non-standard `GoogleAppsScript.Base.Date` is treated as `Date` and normalized to standard `Date` in the generated client types.

```bash
# Fail on boundary violations (exit code 1)
npx @ciderjs/gasnuki --strict

# CI: verify generated types are up to date without writing files
npx @ciderjs/gasnuki --check

# CI: fail on both drift and boundary violations
npx @ciderjs/gasnuki --check --strict

# Disable diagnostics if needed
npx @ciderjs/gasnuki --no-diagnostics

# Opt out of strict google.script.run typing if you need the legacy [key: string] signature
npx @ciderjs/gasnuki --no-strict-run-types
```

### Client-Side Global Types (`google.script.host` & `strictRunTypes`)

Generated type files include file-level linter/formatter ignore headers (`biome-ignore-all`, `eslint-disable`, `oxlint-disable`) without `// @ts-nocheck`, and bundle `google.script.run`, `google.script.host` (`close`, `origin`, `setHeight`, `setWidth`, `editor.focus`), `google.script.url`, and `google.script.history` types with environment notes in TSDoc. You do not need to install `@types/google.script.client-side` separately (installing both may cause global namespace conflicts).

Starting in `v1.0.0`, `strictRunTypes` is `true` by default: `_AppsScriptRun` omits the legacy `[key: string]` index signature so undefined server function calls fail at compile time. If you need the legacy index signature during migration, set `strictRunTypes: false` in `gasnuki.config.ts` (or pass `--no-strict-run-types`). Note that the default `userObject` type parameter (`U`) on `withSuccessHandler` / `withFailureHandler` is `unknown` to avoid explicit `any`; add a type argument or parameter annotation when reading properties from `userObject` (e.g. `withSuccessHandler<Res, MyCtx>((res, ctx) => ...)`).

#### Dialog / Sidebar Example with `google.script.host`

In Google Sheets / Docs / Slides / Forms custom dialogs or sidebars, you can combine `getPromisedServerScripts` with the bundled `google.script.host` types without extra `@types` packages:

```ts
import { getPromisedServerScripts } from '@ciderjs/gasnuki/promise';
import type { ServerScripts } from './types/appsscript';

const gas = getPromisedServerScripts<ServerScripts>({ parseJson: true });

export async function handleSubmit(title: string) {
  await gas.saveSettings({ title });
  // Resize a custom dialog or close it when done
  google.script.host.setHeight(320);
  google.script.host.close();
}
```

#### Scoping Diagnostics & Generation to an RPC Directory

You don't have to restrict every server function to client-facing, `*_` private, or simple triggers. Point `srcDir` to a dedicated RPC directory (e.g. `./server/api`) so batch jobs and custom triggers can live outside the RPC boundary:

```ts
// gasnuki.config.ts
import { defineConfig } from '@ciderjs/gasnuki';

export default defineConfig({
  srcDir: './server/api',
  diagnostics: {
    level: 'warn', // 'off' | 'warn' | 'error'
    serializer: 'tagged', // 'plain' (default) | 'tagged' | 'custom'
  },
});
```

### Vite Plugin `build` Mode

By default, `@ciderjs/gasnuki/vite` also runs once during `vite build` (`buildStart`). Configure it with `build: true | 'generate' | 'check' | false` (use `build: false` for `serve`-only behavior).

### Migrating from `gas-client`

If you are migrating from `gas-client`:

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

- **Zero-dependency client runtime**: `@ciderjs/gasnuki/promise` and `@ciderjs/gasnuki/json` have no external dependencies.
- **Automatic type generation & static RPC diagnostics**: Run `npx @ciderjs/gasnuki` (or add `@ciderjs/gasnuki/vite`) to generate `ServerScripts` and catch `google.script.run` boundary traps before deployment.

### Migrating from `v0.x` to `v1.0.0`

See [CHANGELOG.md](https://github.com/luthpg/gasnuki/blob/main/CHANGELOG.md) for the full release history. The two breaking changes in `v1.0.0` are:

1. **`strictRunTypes` defaults to `true` (was `false`)**:
   - `_AppsScriptRun` no longer includes `[key: string]` by default, so typos and undefined server functions are caught at compile time.
   - If you intentionally call a server function by dynamic key name, use an explicit cast at the call site:
     ```ts
     (google.script.run as unknown as Record<string, (...args: unknown[]) => void>)[fnName]();
     ```
   - If you need temporary compatibility while migrating, set `strictRunTypes: false` in `gasnuki.config.ts`, pass `--no-strict-run-types` to the CLI, or pass `strictRunTypes: false` to `generateTypes()` / `gasnuki()`.
2. **Programmatic `generateTypes()` no longer calls `process.exit()`**:
   - In non-watch mode (`watch: false`), `generateTypes()` resolves as `Promise<void>` on success and rejects on generation/validation failure (`GasnukiValidationError` or `Error`).
   - In watch mode (`watch: true`), invalid option combinations or synchronous watcher startup errors reject, while initial/subsequent generation errors and asynchronous watcher `error` events are logged and watching continues; the Promise resolves once watchers and signal listeners are registered. On `SIGINT` / `SIGTERM`, it closes the watcher without calling `process.exit()` (pass `onWatchCloseError` if you need to handle close failures).
   - If your Node script relied on `generateTypes()` terminating the process on failure, handle the rejection explicitly:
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

- **Runtime & Compatibility**: Supports Node.js `>=22.12.0` and optional `vite` `^7 || ^8` (continuously verified in CI on Node.js 24/26 and Vite 8; lower bounds are maintained under compatibility support).

## Contributing

Bug reports and pull requests are welcome. Please use the `issues` or `pull requests` section.

## License

MIT
