// S3-13 済んだ形: 世界づくり部の世界で 1 年の国境の差分の大きさ (目安 150 KB 前後。圧縮の前と gzip のあと)。SLOW=1 のときだけ
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { diffOwners, encodeDiff, ownersOf, step } from '@game/sim';
import { generateWorldFromData } from '../src/index';

const bytes = new Uint8Array(
  gunzipSync(readFileSync(fileURLToPath(new URL('../../data/world/map.bin.gz', import.meta.url)))),
);
describe.skipIf(!process.env.SLOW)('S3-13 1 年の国境の差分', () => {
  it('ゲーム 1 年の差分の大きさ', () => {
    const w = generateWorldFromData(bytes);
    let prev = ownersOf(w);
    const days: Uint8Array[] = [];
    for (let d = 0; d < 365; d++) {
      for (let t = 0; t < 24; t++) step(w);
      const r = diffOwners(w, prev);
      prev = r.prev;
      days.push(encodeDiff(r.changes));
    }
    const raw = days.reduce((s, b) => s + b.byteLength, 0);
    // 30 日ごとに 1 つにまとめて gzip (サーバーの保存の形の目安)
    let packed = 0;
    for (let k = 0; k < days.length; k += 30) {
      const part = days.slice(k, k + 30);
      const buf = new Uint8Array(part.reduce((s, b) => s + b.byteLength, 0));
      let o = 0;
      for (const b of part) {
        buf.set(b, o);
        o += b.byteLength;
      }
      packed += gzipSync(buf).byteLength;
    }
    if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify({ raw, packed }));
    expect(packed).toBeLessThan(1_000_000);
  }, 600_000);
});
