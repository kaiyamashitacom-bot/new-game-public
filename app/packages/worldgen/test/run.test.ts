// S1-11 済んだ形: 遊ぶ人なしで動かして、固まらない・戦争が起き国が滅ぶ・同じ種なら同じ指紋。
// 普段の npm test では 60 日。SLOW=1 のときだけ 10 年 (世界づくり部の世界で 1 年 約 1 分かかる)
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { stateHash, step } from '@game/sim';
import { generateWorldFromData } from '../src/index';

const bytes = new Uint8Array(
  gunzipSync(readFileSync(fileURLToPath(new URL('../../data/world/map.bin.gz', import.meta.url)))),
);
const SLOW = !!process.env.SLOW;
const DAYS = SLOW ? 365 * 10 : 60;

function run() {
  const w = generateWorldFromData(bytes);
  let worst = 0;
  for (let t = 0; t < DAYS * 24; t++) {
    const a = performance.now();
    step(w);
    worst = Math.max(worst, performance.now() - a);
  }
  return { w, worst, hash: stateHash(w) };
}

describe(`S1-11 遊ぶ人なしで ${DAYS} 日`, () => {
  it('同じ種なら 2 回動かして指紋が同じ。固まらない', () => {
    const a = run();
    const b = run();
    expect(a.hash).toBe(b.hash);
    expect(a.worst).toBeLessThan(500);
    if (SLOW) {
      const dead = a.w.countries.filter((c) => c && !c.alive).length;
      expect(a.w.log.some((e) => e.kind === 'war')).toBe(true);
      // 滅ぶ国の目安は「6 つの種の平均で 2〜10、0 の種があってよい」(設計部 DQ21、21:38)。平均は seeds10.test.ts
      expect(dead).toBeLessThanOrEqual(10);
    }
  }, 3_600_000);
});
