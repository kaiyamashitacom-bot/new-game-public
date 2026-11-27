// 確かめる表 7.8 (検証部 N1 → 設計部 19:56): 種 5 つで、最初の宣戦の日・1 年の宣戦の数が 5 つとも同じにはならない。
// 重い (1 つの種で ゲーム 1 年) ので SLOW=1 のときだけ。ふだんは「種でゆらした値が変わる」ことだけ見る
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { step } from '@game/sim';
import { plain } from '@game/data';
import { aggressiveOk, generateWorldFromData } from '../src/index';

const bytes = new Uint8Array(
  gunzipSync(readFileSync(fileURLToPath(new URL('../../data/world/map.bin.gz', import.meta.url)))),
);
const SEEDS = [11, 22, 33, 44, 55];

describe('世界の種でゆらす (N1)', () => {
  it('種ごとに性格・はじめの緊張度が変わり、どの種でも攻めっ気 7 以上が 3 国以上 (DQ17)', () => {
    // となりに弱い国がある試験は、種によらない世界づくり部の地図 (ゆらす前) で確かめる (DQ17)。
    // 11/13「スタートは NPC も小さい国から」: はじめはどの国もとなり合わないので、成り立たない (false) のが新しい答え
    expect(aggressiveOk(generateWorldFromData(bytes, 1, { jitter: false }))).toBe(false);
    const sig = [...SEEDS, 1, 2, 3, 4, 5, 6].map((s) => {
      const w = generateWorldFromData(bytes, s);
      expect(w.countries.slice(1).filter((c) => c.personality.aggression >= 7).length).toBeGreaterThanOrEqual(
        3,
      );
      expect(w.tension).toBeGreaterThanOrEqual(plain.worldJitter.tensionMin * 1000);
      expect(w.tension).toBeLessThanOrEqual(plain.worldJitter.tensionMax * 1000);
      return `${w.tension}:${w.countries
        .slice(1)
        .map((c) => `${c.personality.aggression}${c.personality.caution}${c.warLineShift}`)
        .join(',')}`;
    });
    expect(new Set(sig).size).toBe(SEEDS.length + 6); // となりの種も別の世界 (DQ17)
  }, 120_000);

  it.skipIf(!process.env.SLOW)(
    '確かめる表 7.8: 最初の宣戦の日・1 年の宣戦の数が 5 つとも同じにはならない',
    () => {
      const rows = SEEDS.map((s) => {
        const w = generateWorldFromData(bytes, s);
        let first = -1;
        for (let t = 0; t < 24 * 365; t++) {
          step(w);
          if (first < 0 && w.log.some((e) => e.kind === 'war')) first = Math.floor(w.tick / 24);
        }
        const wars = w.log.filter((e) => e.kind === 'war').length;
        console.log(`種 ${s}: 最初の宣戦 ${first} 日目、1 年で宣戦 ${wars}`);
        return `${first}:${wars}`;
      });
      expect(new Set(rows).size).toBeGreaterThan(1);
    },
    3_600_000,
  );
});
