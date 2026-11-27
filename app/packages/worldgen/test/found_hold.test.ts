// 確かめる表 7.6: 建国して何も命令しないまま動かしても、保護が切れたあとの最初の戦争で首都がゲーム 240 日以上もつ (22:29、前は 60 日) (候補地 10 か所)。
// とても重い (1 か所 ゲーム 2 年半) ので SLOW=1 のときだけ動く。SITES=0,3 で一部だけも選べる
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { declareWar, distance, foundColors, step } from '@game/sim';
import { generateWorldFromData } from '../src/index';

const bytes = new Uint8Array(
  gunzipSync(readFileSync(fileURLToPath(new URL('../../data/world/map.bin.gz', import.meta.url)))),
);
const SLOW = !!process.env.SLOW;
const DAY = 24;
/** 首都が持ちこたえる日数の目安 (22:29 時の流れ: 60 日 → 240 日) */
const HOLD = 240;

describe.skipIf(!SLOW)('確かめる表 7.6 建国して放っておいても首都が 240 日もつ', () => {
  const base = generateWorldFromData(bytes);
  const pick = process.env.SITES
    ? process.env.SITES.split(',').map(Number)
    : base.foundingSites.map((_, i) => i);
  for (const i of pick) {
    it(`候補地 ${base.foundingSites[i].key}`, () => {
      const w = generateWorldFromData(bytes);
      const color = foundColors(w).find((c) => c.ok)!.color;
      const r = step(w, [
        {
          country: 0,
          seq: 1,
          cmd: {
            kind: 'foundCountry',
            capitalHex: w.foundingSites[i].hex,
            name: '試験連邦',
            color,
            capitalName: '試験市',
          },
        },
      ]);
      expect(r.rejected).toEqual([]);
      const me = w.countries.length - 1;
      const c = w.countries[me];
      let warStart = -1;
      let forced = false;
      // 保護が切れたら緊張度を 100 にして、コンピューターの国が宣戦しやすくする。
      // それでも 60 日で戦争にならなければ、首都がいちばん近いコンピューターの国から宣戦させる (戦争の起きた形で確かめるため)
      const limit = c.protectedUntilTick + 365 * 2 * DAY;
      while (w.tick < limit && c.alive) {
        if (w.tick === c.protectedUntilTick) w.tension = 100000;
        if (warStart < 0 && w.tick === c.protectedUntilTick + 60 * DAY) {
          let best = -1;
          let bd = 1 << 30;
          for (const o of w.countries) {
            if (!o || !o.alive || o.isPlayer || o.atWarWith.length >= 2) continue;
            const d = distance(w.map, o.capital, c.capital);
            if (d < bd) {
              bd = d;
              best = o.id;
            }
          }
          if (best > 0) {
            declareWar(w, best, me);
            forced = true;
          }
        }
        step(w);
        if (warStart < 0 && c.atWarWith.length > 0) warStart = w.tick;
        if (warStart >= 0 && w.tick - warStart >= HOLD * DAY) break;
      }
      const days = warStart < 0 ? -1 : Math.floor((w.tick - warStart) / DAY);
      console.log(
        `候補地 ${w.foundingSites[i].key}: 戦争 ${warStart < 0 ? 'なし' : `${Math.floor(warStart / DAY)} 日目から${forced ? ' (宣戦させた)' : ''}`}、首都 ${c.alive ? 'もった' : `${days} 日で陥落`}`,
      );
      expect(warStart).toBeGreaterThanOrEqual(0);
      expect(c.alive || days >= HOLD).toBe(true);
    }, 3_600_000);
  }
});
