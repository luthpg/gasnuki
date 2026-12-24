// --- 型定義 ---
declare const __brand: unique symbol;
/**
 * シリアライズ前の型情報 `T` を保持したJSON文字列型。
 * 単なる string ではなく、型システム上で元の型を記憶することで、
 * 復元時に型安全なパース（anyを介さない復元）を可能にします。
 */
export type JsonString<T> = string & { [__brand]: T };

/**
 * 外部シリアライザ（`superjson`, `devalue`, `JSON` 等）との互換インターフェース。
 */
export interface JsonCodec {
  // biome-ignore lint/suspicious/noExplicitAny: 外部シリアライザ（superjson/devalue等）の引数型との互換性のため
  stringify: (value: any) => string;
  // biome-ignore lint/suspicious/noExplicitAny: 外部シリアライザ（superjson/devalue等）の戻り値型との互換性のため
  parse: (text: string) => any;
  /**
   * 受信した文字列がこのシリアライザによって生成されたかを高速判定する任意の述語。
   * 指定されている場合、`getPromisedServerScripts` は `false` を返した生文字列をパースせずそのまま返却します。
   */
  canParse?: (text: string) => boolean;
}

/**
 * `JsonString<T>` による型安全な `serialize` / `deserialize` と `JsonCodec` を併せ持つシリアライザ。
 */
export interface TypedSerializer extends JsonCodec {
  serialize: <T>(data: T) => JsonString<T>;
  deserialize: <T>(json: JsonString<T>) => T;
}

/**
 * `serialize()` / `createTaggedSerializer()` 向けのオプション。
 */
export interface SerializeOptions {
  /**
   * 通常の JSON 変換で情報が欠落・破損する値（`Map`, `Set`, `RegExp`, `Error`, `Invalid Date`,
   * 関数, `Symbol`, 非プレーンオブジェクト / Apps Script 固有オブジェクト等）を検知した際に警告を出力します。
   * @default false
   */
  warn?: boolean;
  /**
   * `warn: true` 時に警告メッセージを受け取るハンドラ（既定: `console.warn`）。
   */
  onWarn?: (message: string) => void;
}

// --- 内部ヘルパー ---
// ISO 8601 形式（UTC ミリ秒付き）の日付文字列にマッチする固定長・線形正規表現
const isoDateRegex = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const hasOwn = (value: object, key: string): boolean =>
  Object.getOwnPropertyDescriptor(value, key) !== undefined;

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/**
 * GAS のホストオブジェクト（SpreadsheetApp.Sheet 等）のように、
 * 関数プロパティのみを持つ（または独自の toString を持つ）非データオブジェクトかを推定します。
 */
const isLikelyHostObject = (value: Record<string, unknown>): boolean => {
  const keys = Object.keys(value);
  if (keys.length === 0) {
    return false;
  }
  let hasFunction = false;
  for (const k of keys) {
    const desc = Object.getOwnPropertyDescriptor(value, k);
    if (
      desc !== undefined &&
      'value' in desc &&
      typeof desc.value === 'function'
    ) {
      hasFunction = true;
    } else {
      return false;
    }
  }
  return hasFunction;
};

const describeHostObject = (value: object): string => {
  const ctorName =
    typeof value.constructor === 'function' && value.constructor.name
      ? value.constructor.name
      : 'Object';
  if (ctorName !== 'Object') {
    return ctorName;
  }
  try {
    const str = String(value);
    if (str && str !== '[object Object]') {
      return str;
    }
  } catch {
    // ignore toString errors
  }
  return 'Object';
};

/**
 * 通常の JSON.stringify で情報が欠落・破損する値を検出します。
 */
const detectLossyPlainJsonValue = (rawValue: unknown): string | null => {
  if (typeof rawValue === 'function') {
    return 'Function (omitted in objects or converted to null in arrays)';
  }
  if (typeof rawValue === 'symbol') {
    return 'Symbol (omitted in objects or converted to null in arrays)';
  }
  if (typeof rawValue === 'bigint') {
    return 'BigInt (JSON.stringify throws TypeError; consider taggedSerializer or a custom serializer)';
  }
  if (typeof rawValue === 'number' && !Number.isFinite(rawValue)) {
    return `${String(rawValue)} (converted to null in JSON)`;
  }
  if (rawValue instanceof Date) {
    return Number.isNaN(rawValue.getTime())
      ? 'Invalid Date (converted to null in JSON)'
      : null;
  }
  if (rawValue instanceof Map) {
    return 'Map (serialized as "{}" in plain JSON; consider taggedSerializer or a custom serializer)';
  }
  if (rawValue instanceof Set) {
    return 'Set (serialized as "{}" in plain JSON; consider taggedSerializer or a custom serializer)';
  }
  if (rawValue instanceof RegExp) {
    return 'RegExp (serialized as "{}" in plain JSON; consider taggedSerializer or a custom serializer)';
  }
  if (rawValue instanceof Error) {
    return 'Error (non-enumerable properties like message/stack are lost in plain JSON; consider taggedSerializer or a custom serializer)';
  }
  if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(rawValue)) {
    const name = rawValue.constructor?.name ?? 'TypedArray';
    return `${name} (binary view is serialized as an indexed object in plain JSON)`;
  }
  if (
    typeof rawValue === 'object' &&
    rawValue !== null &&
    !Array.isArray(rawValue)
  ) {
    if (typeof (rawValue as { toJSON?: unknown }).toJSON === 'function') {
      return null;
    }
    if (!isPlainObject(rawValue) || isLikelyHostObject(rawValue)) {
      const label = describeHostObject(rawValue);
      return `Non-plain or Apps Script host object (${label}) may lose methods/prototype or serialize as "{}"`;
    }
  }
  return null;
};

/**
 * `taggedSerializer` でもシリアライズ不可能な値（関数・シンボル・GAS ホストオブジェクト等）を検出します。
 */
const detectUnsupportedTaggedValue = (rawValue: unknown): string | null => {
  if (typeof rawValue === 'function') {
    return 'Function cannot be serialized and will be omitted';
  }
  if (typeof rawValue === 'symbol') {
    return 'Symbol cannot be serialized and will be omitted';
  }
  if (
    typeof rawValue === 'object' &&
    rawValue !== null &&
    !Array.isArray(rawValue) &&
    !(rawValue instanceof Date) &&
    !(rawValue instanceof Map) &&
    !(rawValue instanceof Set) &&
    !(rawValue instanceof RegExp) &&
    !(rawValue instanceof Error)
  ) {
    if (typeof (rawValue as { toJSON?: unknown }).toJSON === 'function') {
      return null;
    }
    if (!isPlainObject(rawValue) || isLikelyHostObject(rawValue)) {
      const label = describeHostObject(rawValue);
      return `Non-plain or Apps Script host object (${label}) cannot be faithfully serialized`;
    }
  }
  return null;
};

const emitWarning = (
  options: SerializeOptions | undefined,
  path: string,
  reason: string,
): void => {
  if (!options?.warn) {
    return;
  }
  const warn = options.onWarn ?? console.warn;
  const location = path ? ` at '${path}'` : '';
  warn(`[gasnuki] Warning: Unsupported value${location}: ${reason}`);
};

// --- Date復元用のヘルパー (Reviver) ---
/**
 * JSON.parse 時に実行される reviver 関数。
 * 値が有効な ISO 8601 UTC 形式（`Date.prototype.toISOString()` と往復一致）の文字列であれば
 * `Date` オブジェクトに復元します。平年の 2/29 など存在しない暦日のロールオーバーも除外します。
 */
function dateReviver(_key: string, value: unknown): unknown {
  if (typeof value === 'string' && isoDateRegex.test(value)) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime()) && date.toISOString() === value) {
      return date;
    }
  }
  return value;
}

/**
 * オブジェクトを型情報を保持したまま JSON 文字列に変換します。
 * 戻り値は元の型 `T` を記憶した `JsonString<T>` となります。
 *
 * @param data 変換するオブジェクト
 * @param options 警告出力などの任意オプション
 * @returns 型情報を保持した JSON 文字列
 */
const getRawPropertyValue = (
  holder: unknown,
  key: string,
  fallbackValue: unknown,
): unknown => {
  if (typeof holder !== 'object' || holder === null) {
    return fallbackValue;
  }
  let current: object | null = holder;
  while (current !== null) {
    const desc = Object.getOwnPropertyDescriptor(current, key);
    if (desc !== undefined) {
      return 'value' in desc ? desc.value : fallbackValue;
    }
    current = Object.getPrototypeOf(current);
  }
  return fallbackValue;
};

export const serialize = <T>(
  data: T,
  options?: SerializeOptions,
): JsonString<T> => {
  let isRoot = true;
  const replacer = options?.warn
    ? function (this: unknown, key: string, value: unknown): unknown {
        const rawValue = isRoot ? data : getRawPropertyValue(this, key, value);
        isRoot = false;
        const reason = detectLossyPlainJsonValue(rawValue);
        if (reason != null) {
          emitWarning(options, key, reason);
        }
        return value;
      }
    : undefined;

  const result = JSON.stringify(data, replacer);
  if (typeof result !== 'string') {
    throw new TypeError(
      '[gasnuki] Cannot serialize value to JSON string (got undefined). Top-level undefined, functions, and symbols cannot be serialized with plain JSON.',
    );
  }
  return result as JsonString<T>;
};

/**
 * `JsonString<T>` から元の型 `T` を型安全に復元します。
 * 通常の `JSON.parse` と異なり、戻り値が `any` にならず、
 * また有効な ISO 8601 UTC 形式の文字列は自動的に `Date` オブジェクトへ変換されます。
 *
 * @param json 型情報を保持した JSON 文字列
 * @returns 元の型 `T` に復元されたオブジェクト
 */
export const deserialize = <T>(json: JsonString<T>): T => {
  return JSON.parse(json, dateReviver) as T;
};

/**
 * 任意の外部シリアライザ（`superjson`, `devalue` 等）を `JsonString<T>` 対応の
 * 型安全シリアライザへ変換します。
 *
 * @param codec `stringify` と `parse` を備えたシリアライザ
 * @returns `serialize` / `deserialize` と `JsonCodec` を実装したオブジェクト
 */
export const createSerializer = (codec: JsonCodec): TypedSerializer => {
  const serializeFn = <T>(data: T): JsonString<T> => {
    const result = codec.stringify(data);
    if (typeof result !== 'string') {
      throw new TypeError(
        '[gasnuki] Serializer stringify() must return a string.',
      );
    }
    return result as JsonString<T>;
  };

  const deserializeFn = <T>(json: JsonString<T>): T => {
    return codec.parse(json) as T;
  };

  const typed: TypedSerializer = {
    stringify: (value) => codec.stringify(value),
    parse: (text) => codec.parse(text),
    serialize: serializeFn,
    deserialize: deserializeFn,
  };

  if (codec.canParse) {
    const canParseFn = codec.canParse;
    typed.canParse = (text) => canParseFn.call(codec, text);
  }

  return typed;
};

/**
 * 標準のゼロ依存シリアライザ（`serialize` / `deserialize` 相当）。
 */
export const defaultSerializer: TypedSerializer = {
  stringify: (value) => serialize(value),
  parse: (text) => deserialize(text as JsonString<unknown>),
  serialize,
  deserialize,
};

// --- ゼロ依存・型タグ付き Envelope シリアライザ ---
const TAGGED_ENVELOPE_KEY = '__gasnuki__';
const TAGGED_ENVELOPE_VERSION = 1;
const TAGGED_ENVELOPE_PREFIX = `{"${TAGGED_ENVELOPE_KEY}":${TAGGED_ENVELOPE_VERSION},`;
const TAG_KEY = '__g';

const setSafeProperty = (
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void => {
  if (key === '__proto__') {
    Object.defineProperty(target, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  } else {
    target[key] = value;
  }
};

const encodeTaggedValue = (
  rawValue: unknown,
  seen: WeakSet<object>,
  options: SerializeOptions | undefined,
  currentPath: string,
  key: string,
): unknown => {
  let value = rawValue;
  if (
    typeof value === 'object' &&
    value !== null &&
    !(value instanceof Date) &&
    !(value instanceof RegExp) &&
    !(value instanceof Error) &&
    !(value instanceof Map) &&
    !(value instanceof Set)
  ) {
    const toJsonMethod = (value as { toJSON?: unknown }).toJSON;
    if (typeof toJsonMethod === 'function') {
      value = toJsonMethod.call(value, key);
    }
  }

  if (value === undefined) {
    return { [TAG_KEY]: 'U' };
  }
  if (
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'string'
  ) {
    return value;
  }
  if (typeof value === 'number') {
    if (Number.isNaN(value)) {
      return { [TAG_KEY]: 'N', v: 'NaN' };
    }
    if (value === Infinity) {
      return { [TAG_KEY]: 'N', v: 'Inf' };
    }
    if (value === -Infinity) {
      return { [TAG_KEY]: 'N', v: '-Inf' };
    }
    if (Object.is(value, -0)) {
      return { [TAG_KEY]: 'N', v: '-0' };
    }
    return value;
  }
  if (typeof value === 'bigint') {
    return { [TAG_KEY]: 'B', v: value.toString() };
  }
  if (typeof value === 'function' || typeof value === 'symbol') {
    const reason = detectUnsupportedTaggedValue(value);
    if (reason != null) {
      emitWarning(options, currentPath, reason);
    }
    return undefined;
  }
  if (value instanceof Date) {
    return {
      [TAG_KEY]: 'D',
      v: Number.isNaN(value.getTime()) ? 'NaN' : value.toISOString(),
    };
  }
  if (value instanceof RegExp) {
    return { [TAG_KEY]: 'R', s: value.source, f: value.flags };
  }
  if (value instanceof Error) {
    const encodedError: Record<string, unknown> = {
      [TAG_KEY]: 'E',
      n: value.name,
      m: value.message,
    };
    if (value.stack !== undefined) {
      encodedError.k = value.stack;
    }
    return encodedError;
  }

  if (typeof value === 'object') {
    if (seen.has(value)) {
      throw new TypeError('[gasnuki] Converting circular structure to JSON');
    }
    seen.add(value);
    try {
      if (value instanceof Map) {
        const entries: [unknown, unknown][] = [];
        let index = 0;
        for (const [k, v] of value.entries()) {
          const itemPath = currentPath
            ? `${currentPath}[${index}]`
            : `[${index}]`;
          entries.push([
            encodeTaggedValue(k, seen, options, `${itemPath}.key`, ''),
            encodeTaggedValue(v, seen, options, `${itemPath}.value`, ''),
          ]);
          index++;
        }
        return { [TAG_KEY]: 'M', v: entries };
      }
      if (value instanceof Set) {
        const items: unknown[] = [];
        let index = 0;
        for (const v of value.values()) {
          const itemPath = currentPath
            ? `${currentPath}[${index}]`
            : `[${index}]`;
          items.push(encodeTaggedValue(v, seen, options, itemPath, ''));
          index++;
        }
        return { [TAG_KEY]: 'S', v: items };
      }
      if (Array.isArray(value)) {
        const result: unknown[] = new Array(value.length);
        for (let idx = 0; idx < value.length; idx++) {
          if (!(idx in value)) {
            continue;
          }
          const itemPath = currentPath ? `${currentPath}[${idx}]` : `[${idx}]`;
          const encoded = encodeTaggedValue(
            value[idx],
            seen,
            options,
            itemPath,
            String(idx),
          );
          result[idx] = encoded === undefined ? null : encoded;
        }
        return result;
      }

      const unsupportedReason = detectUnsupportedTaggedValue(value);
      if (unsupportedReason != null) {
        emitWarning(options, currentPath, unsupportedReason);
      }

      const record = value as Record<string, unknown>;
      const keys = Object.keys(record);
      const hasTagKey = hasOwn(record, TAG_KEY);
      const encodedObj: Record<string, unknown> = {};
      for (const k of keys) {
        const nextPath = currentPath ? `${currentPath}.${k}` : k;
        const propVal = record[k];
        if (typeof propVal === 'function' || typeof propVal === 'symbol') {
          const reason = detectUnsupportedTaggedValue(propVal);
          if (reason != null) {
            emitWarning(options, nextPath, reason);
          }
          continue;
        }
        setSafeProperty(
          encodedObj,
          k,
          encodeTaggedValue(propVal, seen, options, nextPath, k),
        );
      }
      return hasTagKey ? { [TAG_KEY]: 'O', v: encodedObj } : encodedObj;
    } finally {
      seen.delete(value);
    }
  }

  return value;
};

const decodeTaggedValue = (value: unknown): unknown => {
  if (
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'number' ||
    typeof value === 'string'
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => decodeTaggedValue(item));
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (hasOwn(obj, TAG_KEY)) {
      const tag = obj[TAG_KEY];
      switch (tag) {
        case 'U':
          return undefined;
        case 'N':
          if (obj.v === 'NaN') return Number.NaN;
          if (obj.v === 'Inf') return Number.POSITIVE_INFINITY;
          if (obj.v === '-Inf') return Number.NEGATIVE_INFINITY;
          if (obj.v === '-0') return -0;
          break;
        case 'B':
          if (typeof obj.v === 'string') {
            if (typeof BigInt !== 'undefined') {
              return BigInt(obj.v);
            }
            throw new TypeError(
              '[gasnuki] BigInt is not supported in this runtime.',
            );
          }
          break;
        case 'D':
          if (typeof obj.v === 'string') {
            return obj.v === 'NaN' ? new Date(Number.NaN) : new Date(obj.v);
          }
          break;
        case 'R':
          if (typeof obj.s === 'string' && typeof obj.f === 'string') {
            return new RegExp(obj.s, obj.f);
          }
          break;
        case 'E':
          if (typeof obj.m === 'string') {
            const err = new Error(obj.m);
            if (typeof obj.n === 'string') {
              err.name = obj.n;
            }
            if (typeof obj.k === 'string') {
              err.stack = obj.k;
            }
            return err;
          }
          break;
        case 'M':
          if (Array.isArray(obj.v)) {
            const map = new Map<unknown, unknown>();
            for (const entry of obj.v) {
              if (!Array.isArray(entry) || entry.length !== 2) {
                throw new SyntaxError(
                  '[gasnuki] Malformed taggedSerializer entry for tag: M',
                );
              }
              map.set(decodeTaggedValue(entry[0]), decodeTaggedValue(entry[1]));
            }
            return map;
          }
          break;
        case 'S':
          if (Array.isArray(obj.v)) {
            const set = new Set<unknown>();
            for (const item of obj.v) {
              set.add(decodeTaggedValue(item));
            }
            return set;
          }
          break;
        case 'O':
          if (
            typeof obj.v === 'object' &&
            obj.v !== null &&
            !Array.isArray(obj.v)
          ) {
            const inner = obj.v as Record<string, unknown>;
            const out: Record<string, unknown> = {};
            for (const k of Object.keys(inner)) {
              setSafeProperty(out, k, decodeTaggedValue(inner[k]));
            }
            return out;
          }
          break;
        default:
          throw new SyntaxError(
            `[gasnuki] Unknown taggedSerializer type tag: ${String(tag)}`,
          );
      }
      throw new SyntaxError(
        `[gasnuki] Malformed taggedSerializer entry for tag: ${String(tag)}`,
      );
    }

    const out: Record<string, unknown> = {};
    for (const k of Object.keys(obj)) {
      setSafeProperty(out, k, decodeTaggedValue(obj[k]));
    }
    return out;
  }
  return value;
};

/**
 * ゼロ依存で `Date`・`Map`・`Set`・`RegExp`・`BigInt`・`undefined`・`NaN`・`±Infinity`・`-0`・`Error`
 * を型タグ付き Envelope 形式で正確に往復変換するシリアライザを生成します。
 *
 * - 通常の文字列（ISO 日付文字列や `"123"`, `"true"` など）を誤って別型へ変換しません。
 * - `canParse` を実装しているため、`getPromisedServerScripts({ serializer })` で非シリアライズ関数と安全に混在できます。
 */
export const createTaggedSerializer = (
  options?: SerializeOptions,
): TypedSerializer => {
  const stringify = (value: unknown): string => {
    const encoded = encodeTaggedValue(
      value,
      new WeakSet<object>(),
      options,
      '',
      '',
    );
    if (encoded === undefined) {
      throw new TypeError(
        '[gasnuki] Cannot serialize top-level function or symbol with taggedSerializer.',
      );
    }
    return JSON.stringify({
      [TAGGED_ENVELOPE_KEY]: TAGGED_ENVELOPE_VERSION,
      v: encoded,
    });
  };

  const canParse = (text: string): boolean =>
    text.startsWith(TAGGED_ENVELOPE_PREFIX);

  const parse = (text: string): unknown => {
    const parsed: unknown = JSON.parse(text);
    if (
      !isPlainObject(parsed) ||
      parsed[TAGGED_ENVELOPE_KEY] !== TAGGED_ENVELOPE_VERSION ||
      !hasOwn(parsed, 'v')
    ) {
      throw new SyntaxError(
        '[gasnuki] Invalid taggedSerializer envelope format.',
      );
    }
    return decodeTaggedValue(parsed.v);
  };

  return createSerializer({ stringify, parse, canParse });
};

/**
 * 標準設定の型タグ付きゼロ依存シリアライザ。
 */
export const taggedSerializer: TypedSerializer = createTaggedSerializer();
