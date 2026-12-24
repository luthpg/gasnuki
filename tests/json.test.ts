import { describe, expect, it, vi } from 'vitest';
import {
  createSerializer,
  createTaggedSerializer,
  defaultSerializer,
  deserialize,
  type JsonCodec,
  type JsonString,
  serialize,
  taggedSerializer,
} from '../src/json';

describe('json serialization/deserialization', () => {
  it('Dateオブジェクトを含むオブジェクトを正しくシリアライズ/デシリアライズできること', () => {
    const data = {
      name: 'test',
      date: new Date('2023-01-01T00:00:00.000Z'),
    };
    const serialized = serialize(data);
    const deserialized = deserialize(serialized);

    expect(deserialized.name).toBe('test');
    expect(deserialized.date).toBeInstanceOf(Date);
    expect(deserialized.date.toISOString()).toBe('2023-01-01T00:00:00.000Z');
  });

  it('ISO 8601形式に見えるが不正な日付文字列はDateに復元されないこと', () => {
    // 13月45日など
    const invalidDateStr = '2023-13-45T25:60:60.000Z';
    const json = `{"date": "${invalidDateStr}"}` as JsonString<{
      date: string;
    }>;
    const deserialized = deserialize(json);

    expect(deserialized.date).toBe(invalidDateStr);
    expect(deserialized.date).not.toBeInstanceOf(Date);
  });

  it('平年の2月29日などV8でロールオーバーする存在しない暦日はDateに誤変換されないこと', () => {
    const rolloverDate = '2023-02-29T00:00:00.000Z';
    const leapDate = '2024-02-29T00:00:00.000Z';
    const nonDotSeparator = '2023-01-01T00:00:00X000Z';
    const json = JSON.stringify({
      rolloverDate,
      leapDate,
      nonDotSeparator,
    }) as JsonString<{
      rolloverDate: string;
      leapDate: Date;
      nonDotSeparator: string;
    }>;

    const deserialized = deserialize(json);

    expect(deserialized.rolloverDate).toBe(rolloverDate);
    expect(deserialized.rolloverDate).not.toBeInstanceOf(Date);
    expect(deserialized.nonDotSeparator).toBe(nonDotSeparator);
    expect(deserialized.nonDotSeparator).not.toBeInstanceOf(Date);
    expect(deserialized.leapDate).toBeInstanceOf(Date);
    expect(deserialized.leapDate.toISOString()).toBe(leapDate);
  });

  it('オブジェクトのプロパティ名自体が日付形式の文字列であっても、値が日付でなければ復元されないこと', () => {
    const dateStr = '2023-01-01T00:00:00.000Z';
    const json = `{"${dateStr}": "value"}` as JsonString<{
      [key: string]: string;
    }>;
    const deserialized = deserialize(json);

    expect(deserialized[dateStr]).toBe('value');
    expect(deserialized[dateStr]).not.toBeInstanceOf(Date);
  });

  it('非常に深いネストの中にあるDateオブジェクトが復元されること', () => {
    const date = new Date('2023-01-01T00:00:00.000Z');
    let data: any = { date };
    for (let i = 0; i < 100; i++) {
      data = { child: data };
    }

    const serialized = serialize(data);
    const deserialized = deserialize(serialized);

    let current = deserialized;
    for (let i = 0; i < 100; i++) {
      current = current.child;
    }
    expect(current.date).toBeInstanceOf(Date);
    expect(current.date.toISOString()).toBe('2023-01-01T00:00:00.000Z');
  });

  it('配列内の混合データ（Dateを含む）が正しく復元されること', () => {
    const date = new Date('2023-01-01T00:00:00.000Z');
    const data = [1, 'string', date, { d: date }];
    const serialized = serialize(data) as JsonString<
      [number, string, Date, { d: Date }]
    >;
    const deserialized = deserialize(serialized);

    expect(deserialized[0]).toBe(1);
    expect(deserialized[1]).toBe('string');
    expect(deserialized[2]).toBeInstanceOf(Date);
    expect(deserialized[3].d).toBeInstanceOf(Date);
  });

  it('NaN, Infinity, -Infinity が null に変換されること (JSON標準挙動の確認)', () => {
    const data = {
      n: NaN,
      i: Infinity,
      mi: -Infinity,
    };
    const serialized = serialize(data);
    const deserialized = deserialize(serialized);

    expect(deserialized.n).toBeNull();
    expect(deserialized.i).toBeNull();
    expect(deserialized.mi).toBeNull();
  });

  it('null と undefined の混在', () => {
    const data = {
      a: null,
      b: undefined,
    };
    const serialized = serialize(data);
    const deserialized = deserialize(serialized);

    expect(deserialized.a).toBeNull();
    // JSON.stringifyでundefinedは除外される
    expect(deserialized).not.toHaveProperty('b');
  });

  it('トップレベルのundefined・関数・Symbolは明確なTypeErrorを投げること', () => {
    expect(() => serialize(undefined)).toThrow(TypeError);
    expect(() => serialize(() => 'fn')).toThrow(TypeError);
    expect(() => serialize(Symbol('s'))).toThrow(TypeError);
  });

  it('空文字列やスペースのみの文字列がDateとして誤判定されないこと', () => {
    const data = {
      empty: '',
      space: ' ',
      almostDate: '2023-01-01',
    };
    const serialized = serialize(data);
    const deserialized = deserialize(serialized);

    expect(deserialized.empty).toBe('');
    expect(deserialized.space).toBe(' ');
    expect(deserialized.almostDate).toBe('2023-01-01');
  });

  it('循環参照を持つオブジェクトは例外を投げること', () => {
    const data: any = { a: 1 };
    data.self = data;

    expect(() => serialize(data)).toThrow();
  });

  it('warn: true 指定時にJSONで情報が欠落・破損する値やGASホスト風オブジェクトを警告すること', () => {
    class CustomModel {
      id = 1;
    }
    const fakeGasSheet = {
      getName: () => 'Sheet1',
      getRange: () => ({}),
      toString: () => 'Sheet',
    };

    const warnings: string[] = [];
    const data = {
      okStr: 'hello',
      okNum: 42,
      okDate: new Date('2024-01-01T00:00:00.000Z'),
      okToJson: { toJSON: () => ({ serialized: true }) },
      badDate: new Date('invalid'),
      nanVal: Number.NaN,
      mapVal: new Map([['a', 1]]),
      setVal: new Set([1]),
      regexVal: /abc/gi,
      errVal: new Error('boom'),
      fnVal: () => {},
      symVal: Symbol('x'),
      typedArr: new Uint8Array([1, 2]),
      customClass: new CustomModel(),
      gasSheet: fakeGasSheet,
    };

    const serialized = serialize(data, {
      warn: true,
      onWarn: (msg) => warnings.push(msg),
    });
    expect(typeof serialized).toBe('string');

    expect(warnings.some((w) => w.includes('Invalid Date'))).toBe(true);
    expect(warnings.some((w) => w.includes('NaN'))).toBe(true);
    expect(warnings.some((w) => w.includes('Map'))).toBe(true);
    expect(warnings.some((w) => w.includes('Set'))).toBe(true);
    expect(warnings.some((w) => w.includes('RegExp'))).toBe(true);
    expect(warnings.some((w) => w.includes('Error'))).toBe(true);
    expect(warnings.some((w) => w.includes('Function'))).toBe(true);
    expect(warnings.some((w) => w.includes('Symbol'))).toBe(true);
    expect(warnings.some((w) => w.includes('Uint8Array'))).toBe(true);
    expect(warnings.some((w) => w.includes('CustomModel'))).toBe(true);
    expect(warnings.some((w) => w.includes('Sheet'))).toBe(true);
  });

  it('warn: true で問題ないデータのみの場合は警告が出ないこと、またデフォルトでconsole.warnが使われること', () => {
    const onWarn = vi.fn();
    serialize(
      {
        text: 'ok',
        count: 1,
        flag: true,
        empty: null,
        date: new Date('2024-01-01T00:00:00.000Z'),
        nested: { list: [1, 2, 3], emptyObj: {} },
      },
      { warn: true, onWarn },
    );
    expect(onWarn).not.toHaveBeenCalled();

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    serialize({ m: new Map() }, { warn: true });
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Map'));
    warnSpy.mockRestore();
  });

  it('warn: true でBigIntが含まれる場合は警告後にTypeErrorを投げること', () => {
    const warnings: string[] = [];
    expect(() =>
      serialize(
        { id: BigInt(10) },
        { warn: true, onWarn: (msg) => warnings.push(msg) },
      ),
    ).toThrow(TypeError);
    expect(warnings.some((w) => w.includes('BigInt'))).toBe(true);
  });
});

describe('createSerializer and defaultSerializer', () => {
  it('外部シリアライザ（superjson風コーデック）を型安全にラップできること', () => {
    const customCodec: JsonCodec = {
      stringify: (v) => JSON.stringify({ wrapped: v }),
      parse: (s) => JSON.parse(s).wrapped,
      canParse: (s) => s.startsWith('{"wrapped":'),
    };
    const serializer = createSerializer(customCodec);

    const encoded = serializer.serialize({ name: 'Alice', count: 3 });
    expect(encoded).toBe('{"wrapped":{"name":"Alice","count":3}}');
    expect(serializer.canParse?.(encoded)).toBe(true);
    expect(serializer.canParse?.('plain text')).toBe(false);

    const decoded = serializer.deserialize(encoded);
    expect(decoded).toEqual({ name: 'Alice', count: 3 });
  });

  it('stringifyが文字列以外を返した場合はTypeErrorを投げること', () => {
    const badSerializer = createSerializer({
      stringify: () => undefined as unknown as string,
      parse: (s) => s,
    });
    expect(() => badSerializer.serialize({ a: 1 })).toThrow(TypeError);
  });

  it('defaultSerializerがserialize/deserializeと一貫動作すること', () => {
    const date = new Date('2025-05-01T12:00:00.000Z');
    const s = defaultSerializer.stringify({ date });
    const d = defaultSerializer.parse(s) as { date: Date };
    expect(d.date).toBeInstanceOf(Date);
    expect(d.date.toISOString()).toBe('2025-05-01T12:00:00.000Z');
  });
});

describe('taggedSerializer / createTaggedSerializer', () => {
  it('Date, Map, Set, RegExp, BigInt, undefined, 特殊数値, Error を正確に往復変換できること', () => {
    const err = new TypeError('invalid input');
    const payload = {
      date: new Date('2025-06-15T09:30:00.123Z'),
      invalidDate: new Date(Number.NaN),
      map: new Map<unknown, unknown>([
        ['key1', 100],
        [{ id: 1 }, new Set(['a', 'b'])],
      ]),
      set: new Set([1, 'two', new Date('2025-01-01T00:00:00.000Z')]),
      regex: /^gasnuki-\d+$/gi,
      big: BigInt('90071992547409931234'),
      undefProp: undefined,
      arrWithUndef: [1, undefined, 3],
      nan: Number.NaN,
      inf: Number.POSITIVE_INFINITY,
      ninf: Number.NEGATIVE_INFINITY,
      negZero: -0,
      err,
    };

    const serialized = taggedSerializer.serialize(payload);
    expect(taggedSerializer.canParse?.(serialized)).toBe(true);

    const restored = taggedSerializer.deserialize(serialized);

    expect(restored.date).toBeInstanceOf(Date);
    expect(restored.date.toISOString()).toBe('2025-06-15T09:30:00.123Z');
    expect(restored.invalidDate).toBeInstanceOf(Date);
    expect(Number.isNaN(restored.invalidDate.getTime())).toBe(true);

    expect(restored.map).toBeInstanceOf(Map);
    expect(restored.map.get('key1')).toBe(100);
    const mapEntries = [...restored.map.entries()];
    expect(mapEntries[1][0]).toEqual({ id: 1 });
    expect(mapEntries[1][1]).toBeInstanceOf(Set);
    expect([...(mapEntries[1][1] as Set<string>)]).toEqual(['a', 'b']);

    expect(restored.set).toBeInstanceOf(Set);
    const setValues = [...restored.set.values()];
    expect(setValues[0]).toBe(1);
    expect(setValues[1]).toBe('two');
    expect(setValues[2]).toBeInstanceOf(Date);

    expect(restored.regex).toBeInstanceOf(RegExp);
    expect(restored.regex.source).toBe('^gasnuki-\\d+$');
    expect(restored.regex.flags).toBe('gi');

    expect(restored.big).toBe(BigInt('90071992547409931234'));
    expect('undefProp' in restored).toBe(true);
    expect(restored.undefProp).toBeUndefined();
    expect(restored.arrWithUndef).toEqual([1, undefined, 3]);

    expect(Number.isNaN(restored.nan)).toBe(true);
    expect(restored.inf).toBe(Number.POSITIVE_INFINITY);
    expect(restored.ninf).toBe(Number.NEGATIVE_INFINITY);
    expect(Object.is(restored.negZero, -0)).toBe(true);

    expect(restored.err).toBeInstanceOf(Error);
    expect(restored.err.name).toBe('TypeError');
    expect(restored.err.message).toBe('invalid input');
    expect(restored.err.stack).toBe(err.stack);
  });

  it('トップレベルのundefinedやプリミティブも往復変換できること', () => {
    expect(
      taggedSerializer.deserialize(taggedSerializer.serialize(undefined)),
    ).toBeUndefined();
    expect(
      taggedSerializer.deserialize(taggedSerializer.serialize(null)),
    ).toBeNull();
    expect(
      taggedSerializer.deserialize(taggedSerializer.serialize('123')),
    ).toBe('123');
    expect(taggedSerializer.deserialize(taggedSerializer.serialize(true))).toBe(
      true,
    );
  });

  it('ISO 8601形式の文字列プロパティをDateへ誤変換せずstringのまま保持すること', () => {
    const data = {
      isoText: '2025-01-01T00:00:00.000Z',
      realDate: new Date('2025-01-01T00:00:00.000Z'),
    };
    const restored = taggedSerializer.deserialize(
      taggedSerializer.serialize(data),
    );
    expect(typeof restored.isoText).toBe('string');
    expect(restored.isoText).toBe('2025-01-01T00:00:00.000Z');
    expect(restored.realDate).toBeInstanceOf(Date);
  });

  it('ユーザーデータ内の__gキーや__proto__キーを安全にエスケープ・復元しプロトタイプ汚染しないこと', () => {
    const userPayload = {
      __g: 'D',
      v: 'not-a-date',
      nested: { __g: 'custom', date: new Date('2025-01-01T00:00:00.000Z') },
    };
    const restored = taggedSerializer.deserialize(
      taggedSerializer.serialize(userPayload),
    );
    expect(restored.__g).toBe('D');
    expect(restored.v).toBe('not-a-date');
    expect(restored.nested.__g).toBe('custom');
    expect(restored.nested.date).toBeInstanceOf(Date);

    // __proto__ 汚染防止テスト
    const malicious =
      '{"__gasnuki__":1,"v":{"__proto__":{"polluted":true},"safe":1}}' as JsonString<
        Record<string, unknown>
      >;
    const parsed = taggedSerializer.deserialize(malicious);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(parsed.safe).toBe(1);
    expect(Object.getOwnPropertyDescriptor(parsed, '__proto__')).toBeDefined();
  });

  it('循環参照やトップレベル関数/シンボルはTypeErrorを投げること', () => {
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    expect(() => taggedSerializer.serialize(cyclic)).toThrow(TypeError);
    expect(() => taggedSerializer.serialize(() => {})).toThrow(TypeError);
    expect(() => taggedSerializer.serialize(Symbol('x'))).toThrow(TypeError);
  });

  it('canParse判定と不正Envelope・不正タグに対するSyntaxError検証', () => {
    expect(taggedSerializer.canParse?.('123')).toBe(false);
    expect(taggedSerializer.canParse?.('true')).toBe(false);
    expect(taggedSerializer.canParse?.('{"a":1}')).toBe(false);

    expect(() =>
      taggedSerializer.deserialize('{"a":1}' as JsonString<unknown>),
    ).toThrow(SyntaxError);
    expect(() =>
      taggedSerializer.deserialize(
        '{"__gasnuki__":1,"v":{"__g":"UNKNOWN"}}' as JsonString<unknown>,
      ),
    ).toThrow(SyntaxError);
    expect(() =>
      taggedSerializer.deserialize(
        '{"__gasnuki__":1,"v":{"__g":"D","v":123}}' as JsonString<unknown>,
      ),
    ).toThrow(SyntaxError);
  });

  it('createTaggedSerializer({ warn: true }) で関数・シンボル・GASホスト風オブジェクトを警告しtoJSONを尊重すること', () => {
    const warnings: string[] = [];
    const serializer = createTaggedSerializer({
      warn: true,
      onWarn: (msg) => warnings.push(msg),
    });

    const fakeSheet = {
      getName: () => 'Sheet1',
      toString: () => 'Sheet',
    };
    const withToJson = {
      toJSON: () => ({ ok: true }),
    };

    const encoded = serializer.serialize({
      sheet: fakeSheet,
      fn: () => {},
      arr: [() => {}, 1],
      sym: Symbol('s'),
      custom: withToJson,
    });
    const decoded = serializer.deserialize(encoded) as Record<string, unknown>;

    expect(decoded.custom).toEqual({ ok: true });
    expect(decoded.arr).toEqual([null, 1]);
    expect(decoded).not.toHaveProperty('fn');
    expect(decoded).not.toHaveProperty('sym');
    expect(warnings.some((w) => w.includes('Sheet'))).toBe(true);
    expect(warnings.some((w) => w.includes('Function'))).toBe(true);
    expect(warnings.some((w) => w.includes('Symbol'))).toBe(true);
  });

  it('warn: true の警告処理で getter を再実行せず、空文字列キーの非対応値も検知できること', () => {
    let getterCalls = 0;
    const objWithGetter = {
      get count() {
        getterCalls += 1;
        if (getterCalls > 1) {
          throw new Error('getter called more than once');
        }
        return 7;
      },
      '': new Map([['k', 'v']]),
    };

    const warnings: string[] = [];
    const serialized = serialize(objWithGetter, {
      warn: true,
      onWarn: (msg) => warnings.push(msg),
    });

    expect(getterCalls).toBe(1);
    expect(JSON.parse(serialized)).toEqual({ count: 7, '': {} });
    expect(warnings.some((w) => w.includes('Map'))).toBe(true);
  });

  it('createSerializer が元の codec の receiver(this) を保持すること', () => {
    class PrefixedCodec implements JsonCodec {
      constructor(private readonly prefix: string) {}
      stringify(value: unknown): string {
        return `${this.prefix}${JSON.stringify(value)}`;
      }
      parse(text: string): unknown {
        return JSON.parse(text.slice(this.prefix.length));
      }
      canParse(text: string): boolean {
        return text.startsWith(this.prefix);
      }
    }

    const wrapped = createSerializer(new PrefixedCodec('PRE:'));
    const encoded = wrapped.stringify({ ok: true });
    expect(encoded).toBe('PRE:{"ok":true}');
    expect(wrapped.canParse?.(encoded)).toBe(true);
    expect(wrapped.canParse?.('{"ok":true}')).toBe(false);
    expect(wrapped.parse(encoded)).toEqual({ ok: true });
  });

  it('taggedSerializer が toJSON の this 返却とキー引数を標準 JSON.stringify と同様に扱うこと', () => {
    const selfReturning = {
      value: 42,
      toJSON() {
        return this;
      },
    };
    const decodedSelf = taggedSerializer.deserialize(
      taggedSerializer.serialize(selfReturning),
    ) as Record<string, unknown>;
    expect(decodedSelf).toEqual({ value: 42 });

    const seenKeys: string[] = [];
    const keyAware = {
      toJSON(key: string) {
        seenKeys.push(key);
        return `key:${key}`;
      },
    };
    const decodedKeys = taggedSerializer.deserialize(
      taggedSerializer.serialize({
        prop: keyAware,
        list: [keyAware],
      }),
    ) as unknown as { prop: string; list: string[] };
    expect(decodedKeys).toEqual({ prop: 'key:prop', list: ['key:0'] });
    expect(seenKeys).toEqual(['prop', '0']);

    seenKeys.length = 0;
    const decodedRoot = taggedSerializer.deserialize(
      taggedSerializer.serialize(keyAware),
    );
    expect(decodedRoot).toBe('key:');
    expect(seenKeys).toEqual(['']);

    // toJSON の戻り値自身には toJSON を再適用せず、子要素には適用すること
    const inner = {
      id: 1,
      child: {
        toJSON() {
          return 'child-converted';
        },
      },
      toJSON() {
        return 'should-not-run';
      },
    };
    const outer = {
      toJSON() {
        return inner;
      },
    };
    const decodedNested = taggedSerializer.deserialize(
      taggedSerializer.serialize({ value: outer }),
    ) as unknown as { value: { id: number; child: string } };
    expect(decodedNested).toEqual({
      value: { id: 1, child: 'child-converted' },
    });

    // 子の toJSON で循環が断たれるオブジェクトを誤検出しないこと
    const nonCyclicViaToJson = {
      toJSON(key: string): unknown {
        return key === 'child' ? 'leaf' : { child: this };
      },
    };
    const decodedNonCyclic = taggedSerializer.deserialize(
      taggedSerializer.serialize(nonCyclicViaToJson),
    ) as unknown as { child: string };
    expect(decodedNonCyclic).toEqual({ child: 'leaf' });

    // カスタム toJSON を持つ配列は配列分岐より前に toJSON が適用されること
    const arrayWithToJson = Object.assign([1, 2], {
      toJSON() {
        return 'custom-array';
      },
    });
    expect(
      taggedSerializer.deserialize(taggedSerializer.serialize(arrayWithToJson)),
    ).toBe('custom-array');

    let selfReturningArrayCalls = 0;
    const selfReturningArray = Object.assign([1, 2], {
      toJSON() {
        selfReturningArrayCalls++;
        return this;
      },
    });
    expect(
      taggedSerializer.deserialize(
        taggedSerializer.serialize(selfReturningArray),
      ),
    ).toEqual([1, 2]);
    expect(selfReturningArrayCalls).toBe(1);

    // Array サブクラスの toJSON が this を返しても JSON.stringify で再適用されないこと
    let subclassToJsonCalls = 0;
    class CustomArray extends Array<number> {
      toJSON(): unknown {
        subclassToJsonCalls++;
        return subclassToJsonCalls === 1 ? this : 're-invoked';
      }
    }
    const subclassArray = new CustomArray(1, 2);
    expect(
      taggedSerializer.deserialize(taggedSerializer.serialize(subclassArray)),
    ).toEqual([1, 2]);
    expect(subclassToJsonCalls).toBe(1);
  });

  it('taggedSerializer で不正な Map エントリ（2要素配列以外）は SyntaxError を投げること', () => {
    expect(() =>
      taggedSerializer.deserialize(
        '{"__gasnuki__":1,"v":{"__g":"M","v":[[1]]}}' as JsonString<unknown>,
      ),
    ).toThrow(SyntaxError);
  });
});
