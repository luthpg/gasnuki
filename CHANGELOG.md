# Changelog

All notable changes to `@ciderjs/gasnuki` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.2] - 2027-01-01

### Fixed
- **Direction-specific mock boundary violation messages (`validateBoundary`)**: Differentiated Client → Server (`arg`) vs. Server → Client (`return`) violation messages in `src/promise.ts` for `BigInt`, `Map`, `Set`, `RegExp`, and TypedArray / `ArrayBuffer` to match real `google.script.run` runtime behavior (synchronous throw on `arg` vs. silent string coercion / `{}` degradation / unsupported return).
- **Async server function diagnostics & client types**: Kept `unsupported-async-function` as a warning even under `--strict` (matching GAS V8's top-level `Promise` resolution behavior while still warning on unnecessary `async`), continued inspecting the resolved inner return type of `async` / `Promise<T>` functions, and applied `Awaited<R>` to `Promised<T>`, `PromisedWithJson<T>`, and `MockFunctionsOption<T, IsJson>` so `Promise<JsonString<T>>` unwraps cleanly.
- **Real GAS boundary documentation**: Added the real-device `google.script.run` asymmetric serialization matrix, `withFailureHandler` error propagation limits (and explicit plain-object extraction guidance), HTML `<form>` sole-argument policy, and serializer capability distinctions across `README.md`, `README.ja.md`, and `.docs/USAGE_GUIDE.md`.

## [1.0.1] - 2027-01-01

### Fixed
- **External dependency & `tsconfig.json` cache/watch tracking**: Tracked external shared type files outside `srcDir` and `tsconfig.json` chains (including `extends` across relative, absolute, and npm package specifiers) in both in-memory cache hashing and CLI/Vite watch mode, including preserving deleted external dependencies as `__MISSING__` so recreating them triggers regeneration.
- **Serialized watch/Vite regeneration**: Serialized concurrent `generateTypes()` runs with debounced coalescing in CLI watch mode and the Vite plugin to prevent overlapping writes during rapid saves.
- **Config validation**: Strengthened `gasnuki.config.*` option validation (`srcDir`, `outDir`, `outputFile`, `strictRunTypes`, `cache`, `diagnostics`, etc.) to fail fast with clear error messages on invalid values.
- **Type generation edge cases**: Replaced regex-based `import(...)` stripping with TypeScript AST traversal (preserving string literal types, type predicates, `typeof import(...)`, and preserved `import()` aliases without unused local imports), and handled optional destructuring parameters (including `typeof` references and external `argN` name collisions).
- **Proxy thenable safety**: Returned `undefined` for `then` property access on the `getPromisedServerScripts()` Proxy so passing it to `Promise.resolve()` does not misidentify it as a thenable.
- **Publish workflow hardening**: Hardened `.github/workflows/publish.yml` with `dry_run: true` default on `workflow_dispatch`, main-branch enforcement for non-dry-run manual runs, tarball manifest verification (supporting both npm 11 array and npm 12 object JSON formats), and `prepublishOnly` script naming.

## [1.0.0] - 2026-12-29

### Breaking Changes
- **Programmatic `generateTypes()` no longer calls `process.exit()`**: In non-watch mode (`watch: false`), `generateTypes()` resolves cleanly as `Promise<void>` on success and rejects on generation/validation failure (`GasnukiValidationError` or unexpected errors). In `watch: true` mode, invalid options (`watch` + `check`) or synchronous watcher startup errors reject, while initial/subsequent generation errors and asynchronous watcher `error` events are logged and watching continues with the Promise resolving after watcher registration; `SIGINT` / `SIGTERM` closes the file watcher and releases signal listeners without forcing `process.exit()`. Process exit code control is now handled exclusively in the CLI layer (`runCli()`, including setting `process.exitCode = 1` via `onWatchCloseError` if `watcher.close()` fails).
- **`strictRunTypes` defaults to `true`**: Generated `_AppsScriptRun` types now omit the legacy `[key: string]` index signature by default so undefined server function calls fail at compile time. Pass `strictRunTypes: false` in config/options or `--no-strict-run-types` in the CLI only if you need the legacy fallback for gradual migration.

### Added
- CLI `--no-strict-run-types` flag paired with `--strict-run-types` (default `true`).
- `v0.x` → `v1.0.0` migration guide, `gas-client` migration guide, and `google.script.host` dialog/sidebar examples in both `README.md` and `README.ja.md`.

## [0.9.0] - 2026-12-29

### Changed
- Separated internal execution logic (`executeGenerateTypes()`) in `src/index.ts` and added CLI-level error handling in `runCli()` in preparation for `v1.0.0`.
- Fixed non-`check` normal generation silently exiting `0` on unexpected errors (now exits `1`).
- Switched `watch: true` `SIGINT` / `SIGTERM` listeners to `process.once`, suppressing duplicate signals during `watcher.close()` and logging/exiting `1` if `watcher.close()` fails.
- Added unified `v1.0.0` deprecation notices across JSDoc and documentation for `strictRunTypes: false` and implicit `process.exit()` inside `generateTypes()`.

## [0.8.0] - 2026-12-28

### Added
- Local mock boundary validation (`validateBoundary` default `'warn'`, `'error'`, `'off'`, and `onBoundaryViolation`) in `getPromisedServerScripts()` to catch `google.script.run` serialization violations locally without affecting production GAS runtime.
- File-level linter/formatter ignore headers (`biome-ignore-all`, `eslint-disable`, `oxlint-disable`, without `@ts-nocheck`) on generated type files.
- Built-in `google.script.host` (`close`, `origin`, `setHeight`, `setWidth`, `editor.focus`), `google.script.url`, and `google.script.history` client-side global types with TSDoc environment notes.
- `strictRunTypes` / `--strict-run-types` option to omit `[key: string]` from `_AppsScriptRun`.
- Bidirectional `JsonString<T>` serialization guide for both arguments and return values.

### Changed
- Default `userObject` type parameter (`U`) on `withSuccessHandler` / `withFailureHandler` changed from `any` to `unknown`.

## [0.7.0] - 2026-12-27

### Added
- Static AST RPC boundary diagnostics engine (`gas-native-object`, `unserialized-type`, `lossy-json-type`, `unsupported-async-function`, `invalid-form-parameter`, and opt-in `implicit-any-boundary`).
- Automatic normalization of non-standard `GoogleAppsScript.Base.Date` to standard `Date` in generated client types.
- CLI flags `--check`, `--strict`, `--diagnostics`, and `--no-diagnostics`.
- Vite plugin `build` mode (`build: true | 'generate' | 'check' | false`, default `true`) for `vite build` integration.

## [0.6.0] - 2026-12-26

### Added
- Zero-dependency GAS V8-compatible tagged envelope serializer (`taggedSerializer` / `createTaggedSerializer`) supporting `Date`, `Map`, `Set`, `RegExp`, `BigInt`, `undefined`, `NaN`, `±Infinity`, `-0`, and `Error`.
- Bring Your Own Serializer (BYOS) support via `JsonCodec`, `TypedSerializer`, `createSerializer`, `defaultSerializer`, and `getPromisedServerScripts({ serializer })`.
- Runtime `SerializeOptions` (`warn`, `onWarn`) in `@ciderjs/gasnuki/json`.

### Fixed
- Hardened ISO 8601 date revival in `deserialize()` against V8 calendar date rollovers and unescaped dot matching.
- Threw `TypeError` when `serialize()` receives top-level `undefined`, functions, or `Symbol`.
