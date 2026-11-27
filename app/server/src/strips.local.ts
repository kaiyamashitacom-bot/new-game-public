// 手元の帯の読み込み (S3-12)。世界づくり部の暁の大陸 (packages/data/world/strips/、npm run sync-world で写す) をファイルから読む。
// 作り方は strips.ts (Cloudflare と同じ)。サーバー部
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { World } from '@game/sim';
import { makeGrow } from './strips';

/** dir = 帯のファイルのある所。戻り値は RoomOptions.grow (だめなら理由) */
export function localGrow(
  dir: string,
  log: (t: string) => void = () => {},
): (n: number, w: World) => string | null {
  return makeGrow((f) => {
    const p = resolve(dir, f);
    if (!existsSync(p)) return undefined;
    const b = readFileSync(p);
    return new Uint8Array(f.endsWith('.gz') ? gunzipSync(b) : b);
  }, log);
}
