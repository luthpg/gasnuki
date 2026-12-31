import {
  defaultSerializer,
  type JsonCodec,
  type JsonString,
  type TypedSerializer,
} from './json';

export type { JsonCodec, JsonString, TypedSerializer };

export type MockBoundaryCheckMode = 'off' | 'warn' | 'error';
export type MockBoundaryViolationDirection = 'arg' | 'return';

export interface MockBoundaryViolation {
  method: string;
  direction: MockBoundaryViolationDirection;
  path: string;
  reason: string;
}

export type Promised<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<Awaited<R>>
    : T[K];
};

type UnwrapJson<T> = T extends JsonString<infer U> ? U : T;

export type PromisedWithJson<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<UnwrapJson<Awaited<R>>>
    : T[K];
};

export type PartialScriptType<T> = Partial<Promised<T>>;
export type PartialScriptTypeWithJson<T> = Partial<PromisedWithJson<T>>;

type MockFunctionsOption<T, IsJson extends boolean> = [IsJson] extends [true]
  ? Partial<{
      [K in keyof T]: T[K] extends (...args: infer A) => infer R
        ? (...args: A) => Promise<Awaited<R> | UnwrapJson<Awaited<R>>>
        : T[K];
    }>
  : PartialScriptType<T>;

export type GetPromisedServerScriptsOptions<
  T,
  IsJson extends boolean = boolean,
> = {
  mockupFunctions?: MockFunctionsOption<T, IsJson>;
  parseJson?: IsJson;
  /**
   * カスタムシリアライザ（`taggedSerializer`, `createSerializer(superjson)`, `superjson`, `devalue` 等）。
   * 指定した場合、`parseJson` が明示的に `false` でない限り自動的にデシリアライズが有効になります。
   */
  serializer?: JsonCodec;
  strictMock?: boolean;
  /**
   * ローカルモック（`mockupFunctions`）実行時に、GAS 本番 `google.script.run` で失敗または
   * サイレント変換・`null` 化する値（生の `Date`・`Function`・`Symbol`・`BigInt`・`Map`・`Set`・
   * `RegExp`・`Error`・TypedArray / `ArrayBuffer`・循環参照・`<form>` 以外の DOM ノード・非プレーンオブジェクト）を検知します。
   * 本番 GAS（`google.script.run` 実行時）には実行されません。
   * 副作用を避けるため、データプロパティのみを検査しアクセサ（getter）は実行しません。
   * `parseJson: true` 時にモックが復元済みオブジェクト（`Date` 等）を直接返した場合もデシリアライズ前に検知されます。
   * 通信形式で検証する場合は、モックも設定済みのシリアライザ（既定は `serialize()`、`serializer` 指定時は `taggedSerializer.serialize()` 等そのシリアライザの `serialize()`）でシリアライズした値を返し、復元済みオブジェクト返却のまま抑制したい場合は `'off'` を指定してください。
   * - `'warn'` / `true`（既定）: 警告ログ出力（`onBoundaryViolation` 指定時はそちらを優先）
   * - `'error'`: `TypeError` で Promise を reject
   * - `'off'` / `false`: 無効化
   * @default 'warn'
   */
  validateBoundary?: boolean | MockBoundaryCheckMode;
  /**
   * `validateBoundary` が違反を検知した際に呼ばれるカスタムハンドラ。
   * `'warn'` モードでは既定の `console.warn` の代わりに呼ばれます。
   */
  onBoundaryViolation?: (violation: MockBoundaryViolation) => void;
};

const normalizeBoundaryMode = (
  option: boolean | MockBoundaryCheckMode | undefined,
): MockBoundaryCheckMode => {
  if (option === undefined || option === true) {
    return 'warn';
  }
  if (option === false) {
    return 'off';
  }
  return option;
};

const isPlainObject = (value: object): boolean => {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const isHtmlFormElement = (value: unknown): boolean => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (
    typeof HTMLFormElement !== 'undefined' &&
    value instanceof HTMLFormElement
  ) {
    return true;
  }
  if (isPlainObject(value)) {
    return false;
  }
  try {
    return Object.prototype.toString.call(value) === '[object HTMLFormElement]';
  } catch {
    return false;
  }
};

const isDomNode = (value: unknown): boolean =>
  typeof Node !== 'undefined' && value instanceof Node;

const describeConstructor = (value: object): string => {
  try {
    const ctor = (value as { constructor?: { name?: unknown } }).constructor;
    return typeof ctor?.name === 'string' && ctor.name ? ctor.name : 'Object';
  } catch {
    return 'Object';
  }
};

const collectBoundaryViolations = (
  value: unknown,
  method: string,
  direction: MockBoundaryViolationDirection,
  path: string,
  ancestors: Set<object>,
  visited: Set<object>,
  violations: MockBoundaryViolation[],
  allowTopLevelForm: boolean,
): void => {
  if (
    value === null ||
    value === undefined ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return;
  }

  if (typeof value === 'function') {
    violations.push({
      method,
      direction,
      path,
      reason:
        direction === 'arg'
          ? 'Function is prohibited by google.script.run (throws TypeError synchronously in GAS).'
          : 'Function is prohibited by google.script.run return values.',
    });
    return;
  }

  if (typeof value === 'symbol') {
    violations.push({
      method,
      direction,
      path,
      reason: 'Symbol is prohibited by google.script.run.',
    });
    return;
  }

  if (typeof value === 'bigint') {
    violations.push({
      method,
      direction,
      path,
      reason:
        direction === 'arg'
          ? 'BigInt is prohibited by google.script.run (throws Error synchronously in GAS). Use taggedSerializer or a custom serializer.'
          : 'BigInt is not preserved by google.script.run return values (silently coerced to string in GAS). Use taggedSerializer or a custom serializer.',
    });
    return;
  }

  if (typeof value !== 'object') {
    return;
  }

  if (isHtmlFormElement(value)) {
    if (allowTopLevelForm) {
      return;
    }
    violations.push({
      method,
      direction,
      path,
      reason:
        direction === 'arg'
          ? 'HTMLFormElement is only allowed as the sole top-level argument to google.script.run.'
          : 'HTMLFormElement is not a legal return value in google.script.run.',
    });
    return;
  }

  if (isDomNode(value)) {
    violations.push({
      method,
      direction,
      path,
      reason:
        'DOM elements other than a sole top-level <form> argument are prohibited by google.script.run.',
    });
    return;
  }

  if (value instanceof Date) {
    violations.push({
      method,
      direction,
      path,
      reason:
        direction === 'arg'
          ? "Date is prohibited by google.script.run (throws TypeError synchronously in GAS). Pass serialize() from '@ciderjs/gasnuki/json'."
          : "Date is prohibited by google.script.run (silently becomes null in GAS). Return serialize() from '@ciderjs/gasnuki/json'.",
    });
    return;
  }

  if (value instanceof Map) {
    violations.push({
      method,
      direction,
      path,
      reason:
        direction === 'arg'
          ? 'Map is prohibited by google.script.run (throws TypeError synchronously in GAS). Use taggedSerializer or a custom serializer.'
          : 'Map is not preserved by google.script.run return values (silently degraded to {} in GAS). Use taggedSerializer or a custom serializer.',
    });
    return;
  }

  if (value instanceof Set) {
    violations.push({
      method,
      direction,
      path,
      reason:
        direction === 'arg'
          ? 'Set is prohibited by google.script.run (throws TypeError synchronously in GAS). Use taggedSerializer or a custom serializer.'
          : 'Set is not preserved by google.script.run return values (silently degraded to {} in GAS). Use taggedSerializer or a custom serializer.',
    });
    return;
  }

  if (value instanceof RegExp) {
    violations.push({
      method,
      direction,
      path,
      reason:
        direction === 'arg'
          ? 'RegExp is prohibited by google.script.run (throws TypeError synchronously in GAS). Use taggedSerializer or a custom serializer.'
          : 'RegExp is not preserved by google.script.run return values (silently degraded to {} in GAS). Use taggedSerializer or a custom serializer.',
    });
    return;
  }

  if (value instanceof Error) {
    violations.push({
      method,
      direction,
      path,
      reason:
        'Error object is not reliably serialized by google.script.run. Use taggedSerializer or a plain object.',
    });
    return;
  }

  if (
    (typeof ArrayBuffer !== 'undefined' &&
      (value instanceof ArrayBuffer || ArrayBuffer.isView(value))) ||
    (typeof SharedArrayBuffer !== 'undefined' &&
      value instanceof SharedArrayBuffer)
  ) {
    violations.push({
      method,
      direction,
      path,
      reason:
        direction === 'arg'
          ? `${describeConstructor(value)} is prohibited by google.script.run (throws TypeError synchronously in GAS).`
          : `${describeConstructor(value)} is not supported by google.script.run return values.`,
    });
    return;
  }

  if (ancestors.has(value)) {
    violations.push({
      method,
      direction,
      path,
      reason:
        'Circular reference is prohibited by google.script.run (throws TypeError in GAS).',
    });
    return;
  }

  if (visited.has(value)) {
    return;
  }

  if (Array.isArray(value)) {
    ancestors.add(value);
    for (let i = 0; i < value.length; i++) {
      const desc = Object.getOwnPropertyDescriptor(value, i);
      if (!desc || !('value' in desc)) {
        continue;
      }
      collectBoundaryViolations(
        desc.value,
        method,
        direction,
        `${path}[${i}]`,
        ancestors,
        visited,
        violations,
        false,
      );
    }
    ancestors.delete(value);
    visited.add(value);
    return;
  }

  if (!isPlainObject(value)) {
    violations.push({
      method,
      direction,
      path,
      reason: `Non-plain object (${describeConstructor(value)}) is not safely supported by google.script.run. Use a plain object or serialize().`,
    });
    return;
  }

  ancestors.add(value);
  for (const key of Object.keys(value)) {
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (!desc || !('value' in desc)) {
      continue;
    }
    collectBoundaryViolations(
      desc.value,
      method,
      direction,
      `${path}.${key}`,
      ancestors,
      visited,
      violations,
      false,
    );
  }
  ancestors.delete(value);
  visited.add(value);
};

const formatBoundaryViolation = (v: MockBoundaryViolation): string =>
  `[gasnuki] Mock boundary ${v.direction} violation in '${v.method}' at '${v.path}': ${v.reason}`;

const handleBoundaryViolations = (
  violations: MockBoundaryViolation[],
  mode: MockBoundaryCheckMode,
  onBoundaryViolation?: (violation: MockBoundaryViolation) => void,
): void => {
  if (violations.length === 0 || mode === 'off') {
    return;
  }
  for (const violation of violations) {
    if (onBoundaryViolation) {
      onBoundaryViolation(violation);
    } else if (mode === 'warn') {
      console.warn(formatBoundaryViolation(violation));
    }
  }
  if (mode === 'error') {
    throw new TypeError(formatBoundaryViolation(violations[0]));
  }
};

const tryDeserialize = (value: unknown, serializer: JsonCodec): unknown => {
  if (typeof value !== 'string') {
    return value;
  }
  try {
    if (serializer.canParse && !serializer.canParse(value)) {
      return value;
    }
    return serializer.parse(value);
  } catch {
    return value;
  }
};

export function getPromisedServerScripts<
  T extends Record<string, (...args: any[]) => any> = Omit<
    typeof google.script.run,
    'withSuccessHandler' | 'withFailureHandler' | 'withUserObject'
  >,
>(options: GetPromisedServerScriptsOptions<T, true>): PromisedWithJson<T>;

export function getPromisedServerScripts<
  T extends Record<string, (...args: any[]) => any> = Omit<
    typeof google.script.run,
    'withSuccessHandler' | 'withFailureHandler' | 'withUserObject'
  >,
>(
  options: Omit<GetPromisedServerScriptsOptions<T, true>, 'parseJson'> & {
    parseJson?: undefined;
    serializer: JsonCodec;
  },
): PromisedWithJson<T>;

export function getPromisedServerScripts<
  T extends Record<string, (...args: any[]) => any> = Omit<
    typeof google.script.run,
    'withSuccessHandler' | 'withFailureHandler' | 'withUserObject'
  >,
>(options?: GetPromisedServerScriptsOptions<T, false>): Promised<T>;

export function getPromisedServerScripts<
  T extends Record<string, (...args: any[]) => any> = Omit<
    typeof google.script.run,
    'withSuccessHandler' | 'withFailureHandler' | 'withUserObject'
  >,
>(
  options: GetPromisedServerScriptsOptions<T> = {},
): Promised<T> | PromisedWithJson<T> {
  const {
    mockupFunctions = {},
    parseJson,
    serializer,
    strictMock = true,
    validateBoundary,
    onBoundaryViolation,
  } = options;
  const shouldParseJson = parseJson ?? Boolean(serializer);
  const activeSerializer: JsonCodec = serializer ?? defaultSerializer;
  const boundaryMode = normalizeBoundaryMode(validateBoundary);

  const mockTarget = mockupFunctions as Record<
    string,
    ((...arg: any[]) => Promise<any>) | undefined
  >;

  return new Proxy<
    Record<string, ((...arg: any[]) => Promise<any>) | undefined>
  >({} as Record<string, ((...arg: any[]) => Promise<any>) | undefined>, {
    get(_target, method: string | symbol, receiver) {
      if (!('google' in globalThis) || !google?.script?.run) {
        if (typeof method !== 'string') {
          return Reflect.get(mockTarget, method, receiver);
        }
        const mockFunc = mockTarget[method];
        if (!mockFunc) {
          if (strictMock || method === 'then') {
            return undefined;
          } else {
            return async () => {
              console.warn(
                `[gasnuki] Warning: Called undefined mock function '${method}'. Falling back to void.`,
              );
            };
          }
        }
        if (!shouldParseJson && boundaryMode === 'off') {
          return mockFunc;
        }
        return async function (this: unknown, ...args: any[]) {
          if (boundaryMode !== 'off') {
            const argViolations: MockBoundaryViolation[] = [];
            const visitedArgs = new Set<object>();
            const allowSoleForm = args.length === 1;
            for (let i = 0; i < args.length; i++) {
              collectBoundaryViolations(
                args[i],
                method,
                'arg',
                `args[${i}]`,
                new Set<object>(),
                visitedArgs,
                argViolations,
                allowSoleForm,
              );
            }
            handleBoundaryViolations(
              argViolations,
              boundaryMode,
              onBoundaryViolation,
            );
          }

          const res = await Reflect.apply(mockFunc, this, args);

          if (boundaryMode !== 'off') {
            const returnViolations: MockBoundaryViolation[] = [];
            collectBoundaryViolations(
              res,
              method,
              'return',
              'return',
              new Set<object>(),
              new Set<object>(),
              returnViolations,
              false,
            );
            handleBoundaryViolations(
              returnViolations,
              boundaryMode,
              onBoundaryViolation,
            );
          }

          return shouldParseJson ? tryDeserialize(res, activeSerializer) : res;
        };
      }
      if (typeof method !== 'string') {
        return undefined;
      }
      if (method === 'then') {
        return undefined;
      }
      if (!(method in google.script.run)) {
        throw Error(`Method ${method} not found in AppsScript.`);
      }
      return (...args: Parameters<T[typeof method]>) =>
        new Promise((resolve, reject) => {
          google.script.run
            .withSuccessHandler((res) => {
              resolve(
                shouldParseJson ? tryDeserialize(res, activeSerializer) : res,
              );
            })
            .withFailureHandler(reject)
            [method](...args);
        });
    },
    set(_target, prop, value) {
      return Reflect.set(mockTarget, prop, value);
    },
    deleteProperty(_target, prop) {
      return Reflect.deleteProperty(mockTarget, prop);
    },
    has(_target, prop) {
      return Reflect.has(mockTarget, prop);
    },
    ownKeys() {
      return Reflect.ownKeys(mockTarget);
    },
    getOwnPropertyDescriptor(_target, prop) {
      const desc = Reflect.getOwnPropertyDescriptor(mockTarget, prop);
      return desc ? { ...desc, configurable: true } : undefined;
    },
    defineProperty(_target, prop, descriptor) {
      return Reflect.defineProperty(mockTarget, prop, descriptor);
    },
  }) as any;
}
