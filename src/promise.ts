import {
  defaultSerializer,
  type JsonCodec,
  type JsonString,
  type TypedSerializer,
} from './json';

export type { JsonCodec, JsonString, TypedSerializer };

export type Promised<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<R>
    : T[K];
};

type UnwrapJson<T> = T extends JsonString<infer U> ? U : T;

export type PromisedWithJson<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<UnwrapJson<R>>
    : T[K];
};

export type PartialScriptType<T> = Partial<Promised<T>>;
export type PartialScriptTypeWithJson<T> = Partial<PromisedWithJson<T>>;

type MockFunctionsOption<T, IsJson extends boolean> = [IsJson] extends [true]
  ? Partial<{
      [K in keyof T]: T[K] extends (...args: infer A) => infer R
        ? (...args: A) => Promise<R | UnwrapJson<R>>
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
  } = options;
  const shouldParseJson = parseJson ?? Boolean(serializer);
  const activeSerializer: JsonCodec = serializer ?? defaultSerializer;

  return new Proxy<
    Record<string, ((...arg: any[]) => Promise<any>) | undefined>
  >(mockupFunctions as any, {
    get(target, method: string) {
      if (!('google' in globalThis) || !google?.script?.run) {
        const mockFunc = target[method];
        if (!mockFunc) {
          if (strictMock) {
            return undefined;
          } else {
            return async () => {
              console.warn(
                `[gasnuki] Warning: Called undefined mock function '${method}'. Falling back to void.`,
              );
            };
          }
        }
        if (!shouldParseJson) {
          return mockFunc;
        }
        return async (...args: any[]) => {
          const res = await mockFunc(...args);
          return tryDeserialize(res, activeSerializer);
        };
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
  }) as any;
}
