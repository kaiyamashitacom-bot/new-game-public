// 世界の写しの自前のバイト列 (Q10 Cloudflare。Workers には Node の v8 がないので)。サーバー部
// 形: "SRW1" | JSON の長さ (u32) | JSON (UTF-8) | 0 で 8 バイトにそろえる | 型付き配列のバイト列を順に (それぞれ 8 にそろえる)
// JSON の中で、型付き配列・Map・Set・undefined・NaN・±Infinity・-0 は { "__p": … } の印にする (sim の serialize の形をそのまま戻す)
import { deserialize, serialize, type SaveData, type World } from '@game/sim';

const MAGIC = [0x53, 0x52, 0x57, 0x31]; // "SRW1"
const KEY = '__p';

type Typed =
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array
  | Float32Array
  | Float64Array
  | BigInt64Array
  | BigUint64Array;
const CTORS: Record<string, new (b: ArrayBuffer, o: number, n: number) => Typed> = {
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
  BigInt64Array,
  BigUint64Array,
};

const pad8 = (n: number) => (n + 7) & ~7;

export function isPacked(b: Uint8Array): boolean {
  return b.length >= 8 && MAGIC.every((v, i) => b[i] === v);
}

/** 値 (型付き配列・Map・Set を含む素の値) → バイト列 */
export function packValue(value: unknown): Uint8Array {
  const blobs: Typed[] = [];
  let offset = 0;
  const mark = (v: unknown): unknown => {
    if (v === undefined) return { [KEY]: 'u' };
    if (typeof v === 'number') {
      if (Number.isNaN(v)) return { [KEY]: 'nan' };
      if (v === Infinity) return { [KEY]: 'inf' };
      if (v === -Infinity) return { [KEY]: '-inf' };
      if (Object.is(v, -0)) return { [KEY]: '-0' };
      return v;
    }
    if (typeof v === 'bigint') return { [KEY]: 'big', v: v.toString() };
    if (v === null || typeof v !== 'object') return v;
    if (ArrayBuffer.isView(v)) {
      const t = v as Typed;
      const name = t.constructor.name;
      if (!CTORS[name]) throw new Error(`写せない型: ${name}`);
      const at = offset;
      blobs.push(t);
      offset += pad8(t.byteLength);
      return { [KEY]: 't', c: name, o: at, n: t.length };
    }
    if (v instanceof Map) return { [KEY]: 'm', v: [...v].map(([k, x]) => [mark(k), mark(x)]) };
    if (v instanceof Set) return { [KEY]: 's', v: [...v].map(mark) };
    if (Array.isArray(v)) {
      const out = new Array(v.length);
      for (let i = 0; i < v.length; i++) out[i] = i in v ? mark(v[i]) : { [KEY]: 'u' };
      return out;
    }
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null)
      throw new Error(`写せない物: ${proto?.constructor?.name}`);
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v)) {
      if (k === KEY) throw new Error(`使えない名前: ${KEY}`);
      out[k] = mark((v as Record<string, unknown>)[k]);
    }
    return out;
  };
  const json = new TextEncoder().encode(JSON.stringify(mark(value)));
  const head = pad8(8 + json.length);
  const out = new Uint8Array(head + offset);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(4, json.length, true);
  out.set(json, 8);
  let at = head;
  for (const t of blobs) {
    out.set(new Uint8Array(t.buffer, t.byteOffset, t.byteLength), at);
    at += pad8(t.byteLength);
  }
  return out;
}

/** バイト列 → 値 (型付き配列は写しを作る。元のバイト列を指したままにしない) */
export function unpackValue(b: Uint8Array): unknown {
  if (!isPacked(b)) throw new Error('写しの形が違う (SRW1 でない)');
  const len = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(4, true);
  const base = pad8(8 + len);
  const json = JSON.parse(new TextDecoder().decode(b.subarray(8, 8 + len)));
  const back = (v: unknown): unknown => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(back);
    const o = v as Record<string, unknown>;
    const k = o[KEY];
    if (k !== undefined) {
      switch (k) {
        case 'u':
          return undefined;
        case 'nan':
          return NaN;
        case 'inf':
          return Infinity;
        case '-inf':
          return -Infinity;
        case '-0':
          return -0;
        case 'big':
          return BigInt(o.v as string);
        case 't': {
          const C = CTORS[o.c as string];
          const n = o.n as number;
          const bytes = n * (C as unknown as { BYTES_PER_ELEMENT: number }).BYTES_PER_ELEMENT;
          const copy = b.slice(base + (o.o as number), base + (o.o as number) + bytes);
          return new C(copy.buffer, 0, n);
        }
        case 'm':
          return new Map((o.v as unknown[][]).map(([a, x]) => [back(a), back(x)]));
        case 's':
          return new Set((o.v as unknown[]).map(back));
      }
      throw new Error(`読めない印: ${String(k)}`);
    }
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(o)) out[key] = back(o[key]);
    return out;
  };
  return back(json);
}

export const packWorld = (w: World): Uint8Array => packValue(serialize(w));
export const unpackWorld = (b: Uint8Array): World => deserialize(unpackValue(b) as SaveData);
