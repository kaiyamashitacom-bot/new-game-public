// サーバー → ブラウザの 1 通の形 (S3-04)。ブラウザでも Node でも使える (Node の API を使わない)。
//
//   [0]      0 = そのまま / 1 = 残りが gzip
//   [1..4]   見出し (JSON) のバイト数 (u32, little endian)
//   [5..]    見出し (UTF-8 の JSON)。型付き配列は {"$b": 番号} に置きかえてある
//   そのあと 8 バイトにそろえて、型付き配列を順に並べる (各 [u8 型][u32 長さ(バイト)][中身] を 8 にそろえる)
//
// ブラウザ → サーバーはふつうの JSON の文字 (ClientMsg)。
export type Typed = Uint8Array | Uint16Array | Int32Array | Uint32Array | Int16Array | Float64Array;

const KINDS = [Uint8Array, Uint16Array, Int32Array, Uint32Array, Int16Array, Float64Array] as const;

function kindOf(a: Typed): number {
  const k = KINDS.findIndex((C) => a instanceof C);
  if (k < 0) throw new Error('送れない配列');
  return k;
}

const pad8 = (n: number) => (n + 7) & ~7;

/** 見出しと型付き配列を 1 つのバイト列に (gzip はしない。するのは呼ぶ側) */
export function packFrame(msg: unknown): Uint8Array {
  const arrays: Typed[] = [];
  const json = JSON.stringify(msg, (_k, v: unknown) => {
    if (ArrayBuffer.isView(v) && !(v instanceof DataView)) {
      arrays.push(v as Typed);
      return { $b: arrays.length - 1 };
    }
    return v;
  });
  const head = new TextEncoder().encode(json);
  let size = pad8(5 + head.length);
  for (const a of arrays) size += pad8(5 + a.byteLength);
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  out[0] = 0;
  dv.setUint32(1, head.length, true);
  out.set(head, 5);
  let p = pad8(5 + head.length);
  for (const a of arrays) {
    out[p] = kindOf(a);
    dv.setUint32(p + 1, a.byteLength, true);
    out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), p + 5);
    p += pad8(5 + a.byteLength);
  }
  return out;
}

/** packFrame の逆 (byte 0 が 0 のもの)。型付き配列は写しを作って返す */
export function unpackFrame(buf: Uint8Array): unknown {
  if (buf[0] !== 0) throw new Error('gzip のまま (先に gunzipFrame)');
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const hl = dv.getUint32(1, true);
  const json = new TextDecoder().decode(buf.subarray(5, 5 + hl));
  const arrays: Typed[] = [];
  let p = pad8(5 + hl);
  while (p + 5 <= buf.length) {
    const C = KINDS[buf[p]];
    const len = dv.getUint32(p + 1, true);
    const bytes = buf.slice(p + 5, p + 5 + len);
    arrays.push(new C(bytes.buffer, 0, len / C.BYTES_PER_ELEMENT));
    p += pad8(5 + len);
  }
  return JSON.parse(json, (_k, v: unknown) =>
    v && typeof v === 'object' && '$b' in v ? arrays[(v as { $b: number }).$b] : v,
  );
}

/** ブラウザ用: 届いた 1 通を読む (gzip なら DecompressionStream で解く) */
export async function decodeFrame(data: ArrayBuffer | Uint8Array): Promise<unknown> {
  let buf = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (buf[0] === 1) {
    const ds = new DecompressionStream('gzip');
    const stream = new Blob([buf.subarray(1) as BlobPart]).stream().pipeThrough(ds);
    buf = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return unpackFrame(buf);
}
