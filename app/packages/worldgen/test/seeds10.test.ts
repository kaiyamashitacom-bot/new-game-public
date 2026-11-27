// 確かめる表 8・7.8 と S1-11 の済んだ形 (設計部 DQ16・DQ21、21:10・21:38):
// 種 6 つ (既定・11・22・33・44・55) を遊ぶ人なしで 10 年。重い (1 つの種で 10〜20 分) ので SLOW10=1 のときだけ。
//   - どの種も最初の宣戦は 300 日目より後、半年 (182 日) までに宣戦なし、1 週に始まる戦争は 2 つまで
//   - 最初の宣戦の日・宣戦の数が 6 つとも同じにはならない (7.8)
//   - 10 年で滅ぶ国は 6 つの平均で 2〜10 (0 の種があってよい)
// 種を 1 つだけ: SLOW10=1 SEED=44 (既定の種は SEED=def。平均は見ない)
import { appendFileSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { step } from '@game/sim';
import { generateWorldFromData } from '../src/index';

const bytes = new Uint8Array(
  gunzipSync(readFileSync(fileURLToPath(new URL('../../data/world/map.bin.gz', import.meta.url)))),
);
const ALL: (number | undefined)[] = [undefined, 11, 22, 33, 44, 55];
const SEEDS = process.env.SEED ? [process.env.SEED === 'def' ? undefined : Number(process.env.SEED)] : ALL;

function run(seed: number | undefined) {
  const w = generateWorldFromData(bytes, seed);
  let first = -1;
  let maxWeek = 0;
  let halfYear = 0;
  for (let t = 0; t < 24 * 3650; t++) {
    step(w);
    if (first < 0 && w.log.some((e) => e.kind === 'war')) first = Math.floor(w.tick / 24);
    maxWeek = Math.max(maxWeek, w.warStarts?.count ?? 0);
    if (t + 1 === 24 * 182) halfYear = w.log.filter((e) => e.kind === 'war').length;
  }
  const wars = w.log.filter((e) => e.kind === 'war').length;
  const dead = w.countries.filter((c) => c && !c.alive).length;
  return { seed: seed ?? '既定', first, halfYear, maxWeek, wars, dead };
}

describe.skipIf(!process.env.SLOW10)('種 6 つで 10 年 (DQ16・DQ21)', () => {
  it('最初の宣戦が 300 日目より後・1 週 2 戦争まで・滅ぶ国の平均 2〜10', () => {
    const rows = SEEDS.map(run);
    for (const r of rows) console.log(JSON.stringify(r));
    if (process.env.SEEDS_OUT)
      appendFileSync(process.env.SEEDS_OUT, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    for (const r of rows) {
      expect(r.first, `種 ${r.seed}`).toBeGreaterThan(300);
      expect(r.halfYear, `種 ${r.seed}`).toBe(0);
      expect(r.maxWeek, `種 ${r.seed}`).toBeLessThanOrEqual(2);
    }
    if (rows.length > 1) {
      expect(new Set(rows.map((r) => `${r.first}:${r.wars}`)).size).toBeGreaterThan(1);
      const avg = rows.reduce((a, r) => a + r.dead, 0) / rows.length;
      expect(avg).toBeGreaterThanOrEqual(2);
      expect(avg).toBeLessThanOrEqual(10);
    }
  }, 7_200_000);
});
