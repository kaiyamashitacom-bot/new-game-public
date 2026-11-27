// 段階 5 の景気の波 (S5-05) と世界の出来事 (S5-04) の「済んだ形」(STAGE5_NEW_RULES 5-5・4-4)。開発部 11/16
// 海峡の封鎖 (S5-07) は本番の地図が要るので worldgen/test/straits.test.ts
import { describe, expect, it } from 'vitest';
import { cycleTable } from '@game/data';
import {
  answerEvent,
  bandOf,
  cycleMonth,
  cycleMul,
  eventMonth,
  eventsDay,
  eventsMonth,
  stateHash,
  step,
  TICKS_PER_DAY,
  waveAt,
  type World,
} from '../src/index';
import { testWorld } from './helpers';

const DAY = TICKS_PER_DAY;
/** 月の 1 日の 0 時の刻み (はじめの年の m 月、1 年 365 日) */
function monthStart(year: number, m: number): number {
  const days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let d = year * 365;
  for (let k = 0; k < m - 1; k++) d += days[k];
  return d * DAY;
}

describe('景気の波 (S5-05)', () => {
  it('波は 4 年で 1 回り (0 → +4 → 0 → −4 → 0、毎月 1/3)', () => {
    const v = Array.from({ length: 49 }, (_, m) => waveAt(0, m));
    expect(v[0]).toBe(0);
    expect(v[1]).toBe(333);
    expect(v[12]).toBe(4000);
    expect(v[24]).toBe(0);
    expect(v[36]).toBe(-4000);
    expect(v[48]).toBe(0);
    expect(Math.max(...v)).toBe(4000);
    expect(Math.min(...v)).toBe(-4000);
  });

  it('戦争も貿易もない世界で W は波に沿って上がって下がる。同じ状態なら同じ N (指紋)', () => {
    const run = () => {
      const w = testWorld();
      w.seed = 0;
      const ws: number[] = [];
      for (let k = 0; k < 48; k++) {
        w.tick = monthStart(Math.floor(k / 12), (k % 12) + 1);
        cycleMonth(w);
        ws.push(w.cycle!.w);
      }
      return { w, ws };
    };
    const a = run();
    const b = run();
    expect(a.ws).toEqual(b.ws);
    expect(stateHash(a.w)).toBe(stateHash(b.w));
    expect(a.ws[0]).toBe(100_000); // 作った月は動かない
    expect(Math.max(...a.ws)).toBeGreaterThan(101_000);
    expect(Math.min(...a.ws)).toBeLessThan(99_000);
    expect(a.ws.every((x) => x >= 80_000 && x <= 120_000)).toBe(true);
    // 国の N は W についていく (安定度・伸びの分だけずれる)
    expect(a.w.cycle!.nations[1].n).not.toBe(100_000);
  });

  it("N' 106 の国の税は ×1.06・軍需工場 +5%。商業共和制は同じ目標で振れ幅 1.5 倍、評議会制は 0.5 倍", () => {
    const w = testWorld();
    w.tick = 0;
    cycleMonth(w);
    const c = w.countries[1];
    w.cycle!.nations[1].e = 106_000;
    expect(cycleMul(w, c, 'money')).toBe(1060);
    expect(cycleMul(w, c, 'arms')).toBe(1050);
    expect(cycleMul(w, c, 'civ')).toBe(1000);
    // 1 日の税で確かめる (同じ世界の、景気なしとの比)
    const tax = (e: number | null) => {
      const v = testWorld();
      if (e !== null) {
        v.tick = 0;
        cycleMonth(v);
        v.cycle!.nations[1].e = e;
        v.tick = 1; // 次の 0 時は 2 日目 (月の 1 日でない)
      } else v.tick = 1;
      for (let t = 0; t < DAY; t++) step(v);
      return v.countries[1].ledger.in.money;
    };
    const plain = tax(null);
    expect(tax(106_000)).toBe(Math.floor((plain * 1060) / 1000));
    // 政治の揺れ
    const swing = (gov: string) => {
      const v = testWorld();
      v.countries[1].gov = gov;
      v.tick = 0;
      cycleMonth(v);
      v.cycle!.nations[1].n = 104_000;
      v.cycle!.nations[1].t = 104_000;
      v.tick = monthStart(0, 2);
      v.cycle!.w = 104_000;
      cycleMonth(v);
      return v.cycle!.nations[1].e - 100_000;
    };
    expect(cycleTable.swing.merchant).toBe(1.5);
    const one = swing('democracy');
    expect(swing('council')).toBe(Math.round(one * 0.5));
  });
});

describe('世界の出来事 (S5-04)', () => {
  it('帯と回数: 緊張度 30 (くすぶり、1 年 4 回) なら 3・6・9・12 月', () => {
    expect(bandOf(30_000).key).toBe('simmer');
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].filter((m) => eventMonth(m, 4))).toEqual([3, 6, 9, 12]);
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].filter((m) => eventMonth(m, 2))).toEqual([6, 12]);
    const w = testWorld();
    w.tension = 30_000;
    const months: number[] = [];
    for (let m = 1; m <= 12; m++) {
      w.tick = monthStart(0, m);
      const before = w.wevents?.list.length ?? 0;
      eventsMonth(w, undefined as never);
      if ((w.wevents?.list.length ?? 0) > before) months.push(m);
      w.tension = 30_000; // 出来事の緊張の動きを戻す (帯を変えない)
      // 試験の世界は 2 国だけで出来事の候補が少ない (同じ国 6 か月・同じ出来事 12 か月を外して月だけ見る)
      if (w.wevents) Object.assign(w.wevents, { nationAt: {}, past: [] });
    }
    expect(months).toEqual([3, 6, 9, 12]);
  });

  it('同じ状態から同じ出来事・同じ対象 (指紋)。過去 12 か月に起きた物は外す', () => {
    const run = () => {
      const w = testWorld();
      w.tension = 30_000;
      w.tick = monthStart(0, 3);
      eventsMonth(w, undefined as never);
      w.wevents!.nationAt = {}; // 試験の世界は 2 国だけ
      w.tick = monthStart(0, 6);
      eventsMonth(w, undefined as never);
      return w;
    };
    const a = run();
    const b = run();
    expect(stateHash(a)).toBe(stateHash(b));
    const keys = a.wevents!.list.map((e) => e.key);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
    expect(a.wevents!.list[0].targets).toEqual(b.wevents!.list[0].targets);
  });

  it('期限 (30 日) が過ぎると ①。人の国の答えは命令で', () => {
    const w = testWorld();
    w.countries[1].isPlayer = true;
    w.countries[2].isPlayer = true;
    w.tension = 30_000;
    w.tick = monthStart(0, 3);
    eventsMonth(w, undefined as never);
    const e = w.wevents!.list[0];
    expect(e.done).toBeFalsy();
    const who = e.choosers[0];
    expect(answerEvent(w, who, e.id, 99)).toMatch(/番号/);
    if (e.choosers.length > 1) {
      expect(answerEvent(w, e.choosers[1], e.id, 1)).toBeNull();
      expect(e.done).toBeFalsy();
    }
    w.tick = e.due;
    eventsDay(w, undefined as never);
    expect(e.done).toBe(true);
    expect(e.answers[who]).toBe(0);
    expect(answerEvent(w, who, e.id, 0)).toMatch(/済んだ/);
  });

  it('出来事の緊張度の動きは 1 年 +5 で止まる', () => {
    const w: World = testWorld();
    w.countries[1].personality.aggression = 9; // 動員の噂で「動員する」(+2)
    w.countries[2].personality.aggression = 9;
    w.tension = 65_000; // 一触即発
    const t0 = w.tension;
    for (let m = 1; m <= 12; m++) {
      w.tick = monthStart(0, m);
      eventsMonth(w, undefined as never);
      eventsDay(w, undefined as never);
    }
    expect(w.wevents!.up).toBeLessThanOrEqual(5_000);
    expect(w.tension - t0).toBeLessThanOrEqual(5_000);
  });
});
