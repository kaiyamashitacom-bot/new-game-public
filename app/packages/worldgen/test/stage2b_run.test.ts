// S2-24 済んだ形: 世界づくり部の世界を動かして、研究が進み、海の戦い・爆撃・上陸が起き、固まらず、同じ種で同じ指紋。
// 普段は 30 日 (重さと指紋だけ)。SLOW2B=1 のときだけ YEARS 年 (既定 10) で出来事の数を数える
import { appendFileSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { b2, researchOf, stateHash, step } from '@game/sim';
import { generateWorldFromData } from '../src/index';

const bytes = new Uint8Array(
  gunzipSync(readFileSync(fileURLToPath(new URL('../../data/world/map.bin.gz', import.meta.url)))),
);
const SLOW = !!process.env.SLOW2B;
/** 結果の行 (OUT があればそのファイルにも。vitest は通った試験の console を出さないため) */
const say = (line: string) => {
  console.log(line);
  if (process.env.OUT) appendFileSync(process.env.OUT, line + '\n');
};
const DAYS = SLOW ? 365 * Number(process.env.YEARS ?? 10) : 30;

function run() {
  const w = generateWorldFromData(bytes);
  let worst = 0;
  let worstAt = 0;
  let seaHits = 0;
  for (let t = 0; t < DAYS * 24; t++) {
    const before = w.b2 ? w.b2.ships.reduce((s, x) => s + x.strength, 0) : 0;
    const a = performance.now();
    step(w);
    const dt = performance.now() - a;
    if (dt > worst) {
      worst = dt;
      worstAt = t;
    }
    const after = w.b2 ? w.b2.ships.reduce((s, x) => s + x.strength, 0) : 0;
    if (after < before) seaHits++;
    if (SLOW && t % (24 * 365) === 0)
      say(
        `year ${t / (24 * 365)} worst ${worst.toFixed(1)}ms at tick ${worstAt} (hour ${worstAt % 24}) ships ${w.b2?.ships.length ?? 0} wings ${w.b2?.wings.length ?? 0}`,
      );
  }
  return { w, worst, hash: stateHash(w), seaHits };
}

describe(`S2-24 世界づくり部の世界で ${DAYS} 日 (研究・海・空)`, () => {
  it('研究が進み、同じ種なら同じ指紋。固まらない', () => {
    const a = run();
    const alive = a.w.countries.filter((c) => c && c.alive);
    const done = alive.map((c) => researchOf(c).done.length);
    // どの国も枠 3 つが埋まって進んでいる (10 年では全部を研究し終えた国もあるので、短いときだけ)
    if (!SLOW)
      for (const c of alive) {
        const r = researchOf(c);
        expect(r.queue.length).toBeGreaterThanOrEqual(3);
        expect(Object.values(r.progress).some((v) => v > 0)).toBe(true);
      }
    if (!SLOW) expect(run().hash).toBe(a.hash);
    if (SLOW) {
      const kinds = (k: string) => a.w.log.filter((e) => e.kind === k).length;
      const s = b2(a.w);
      say(
        JSON.stringify({
          worst: a.worst,
          seaHits: a.seaHits,
          sunk: kinds('sunk'),
          bombing: kinds('bombing'),
          landing: kinds('landing'),
          ships: s.ships.length,
          wings: s.wings.length,
          designs: s.designs.length,
          refits: kinds('produced'),
          dead: a.w.countries.filter((c) => c && !c.alive).length,
          research: done,
        }),
      );
      expect(a.seaHits).toBeGreaterThan(0);
    }
    expect(a.worst).toBeLessThan(500);
  }, 3_600_000);
});
