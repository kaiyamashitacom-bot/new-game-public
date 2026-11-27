// 世界の写しをバイト列にする (S3-03)。sim の serialize の形 (型付き配列 + 素の値) を v8 の形にして gzip。
// 手元 (Node) の差し口 Codec。置き場所を替えるときはこのファイルを替える (room.ts は Codec だけを見る)。
import { gunzipSync, gzipSync } from 'node:zlib';
import { deserialize as v8Read, serialize as v8Write } from 'node:v8';
import { deserialize, serialize, type SaveData, type World } from '@game/sim';
import type { Codec } from './ports';
import { isPacked, unpackWorld } from './pack';

export function encodeWorld(world: World): Uint8Array {
  return gzipSync(v8Write(serialize(world)), { level: 6 });
}

/** v8 + gzip (手元の今までの形) と、自前のバイト列 (pack.ts。Cloudflare の形。gzip してあってもよい) を読む */
export function decodeWorld(data: Uint8Array): World {
  if (isPacked(data)) return unpackWorld(data);
  const raw = new Uint8Array(gunzipSync(data));
  if (isPacked(raw)) return unpackWorld(raw);
  return deserialize(v8Read(raw) as SaveData);
}

export const nodeCodec: Codec = {
  encodeWorld,
  decodeWorld,
  gzip: (b) => gzipSync(b, { level: 4 }),
};
