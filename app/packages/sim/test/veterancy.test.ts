// S2-18 部隊のレベル: 経験と訓練 (GAME_RULES 16 章)
import { describe, expect, it } from 'vitest';
import { SITE, buildingId, hexAt, neighbor, rankOf, replenishExp, step, type World } from '../src/index';
import { combat, veterancyTable } from '@game/data';
import { addUnit, prepareWorld, setWar, testWorld } from './helpers';

/** 歩兵 a 対 d・dirs 方向。経験 attExp / defExp (目安の表 16 章と同じ場面) */
function battle(a: number, d: number, dirs: number, attExp: number, defExp: number) {
  const w: World = testWorld();
  const target = hexAt(w.map, 50, 20);
  const cap1 = hexAt(w.map, 45, 20);
  const cap2 = hexAt(w.map, 55, 20);
  for (const c of [w.countries[1].capital, w.countries[2].capital]) w.map.hex.site[c] = SITE.none;
  w.map.hex.site[cap1] = SITE.capital;
  w.map.hex.site[cap2] = SITE.capital;
  w.countries[1].capital = cap1;
  w.countries[2].capital = cap2;
  setWar(w, 1, 2);
  prepareWorld(w);
  for (let i = 0; i < d; i++) addUnit(w, 2, 'infantry', target, { exp: defExp });
  const ds = [3, 2, 4].slice(0, dirs);
  for (let i = 0; i < a; i++)
    addUnit(w, 1, 'infantry', neighbor(w.map, target, ds[i % ds.length]), {
      exp: attExp,
      order: { kind: 'attack', target },
      path: [target],
    });
  for (let t = 1; t <= 24 * 40; t++) {
    step(w);
    for (const u of w.units.values()) u.supplyFood = u.supplyFuel = u.supplyAmmo = 1000;
    if (t > 1 && w.battles.length === 0)
      return { days: (t - 1) / 24, win: w.map.hex.controller[target] === 1 };
  }
  return { days: -1, win: false };
}

describe('S2-18 経験と訓練', () => {
  // GAME_RULES 16 章の目安の表 (combat_ratio.py に倍率を足した答え)。±0.5 日
  const ROWS: [string, number, number, number, number, number, number, boolean][] = [
    ['正規 12 対 正規 6・2 方向', 12, 6, 2, 300, 300, 7.0, true],
    ['新兵 12 対 正規 6・2 方向', 12, 6, 2, 100, 300, 8.5, true],
    ['熟練 12 対 正規 6・2 方向', 12, 6, 2, 600, 300, 6.3, true],
    ['精鋭 12 対 正規 6・2 方向', 12, 6, 2, 850, 300, 5.8, true],
    ['精鋭 6 対 正規 6・1 方向', 6, 6, 1, 850, 300, 5.9, false],
    ['精鋭 6 対 新兵 6・1 方向', 6, 6, 1, 850, 100, 6.6, false],
  ];
  // 表は「戦いの中で経験が増えない」前提の計算なので、同じ前提 (前の列の +1 を止める) で比べる (DQ25)
  for (const [name, a, d, dirs, ae, de, days, win] of ROWS)
    it(`目安の表: ${name} ${days} 日・${win ? '攻め' : '守り'}`, () => {
      // 16 章の表は K = 1.0 (時の流れを変える前) の数なので、戦いの数をそのときの形に戻して比べる
      const V = veterancyTable as { frontPerTick: number };
      const C = combat as { K: number; strengthLossPerRatio: number; orgRecoveryPerTick: number };
      const keep = [V.frontPerTick, C.K, C.strengthLossPerRatio, C.orgRecoveryPerTick];
      V.frontPerTick = 0;
      C.K = 1000;
      C.strengthLossPerRatio = 100;
      C.orgRecoveryPerTick = 1000;
      let r: { days: number; win: boolean };
      try {
        r = battle(a, d, dirs, ae, de);
      } finally {
        [V.frontPerTick, C.K, C.strengthLossPerRatio, C.orgRecoveryPerTick] = keep;
      }
      expect(r.win).toBe(win);
      expect(Math.abs(r.days - days)).toBeLessThanOrEqual(0.5);
    });

  it('段の境: 0〜199 新兵・200〜499 正規・500〜799 熟練・800〜 精鋭', () => {
    expect([0, 199, 200, 499, 500, 799, 800, 1000].map(rankOf)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
  });

  it('補充で薄まる: 経験 800・兵力 70% を 100% まで補充すると 590', () => {
    const w = testWorld();
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 5, 5), { exp: 800 });
    replenishExp(u, 70_000, 30_000);
    expect(u.exp).toBe(590);
  });

  it('訓練は平和な間だけ、訓練場で 1 日 +5、499 で止まる。お金 3・弾薬 1 /日', () => {
    const w = testWorld();
    w.countries[1].stock.money = 10_000_000;
    w.countries[1].stock.ammo = 10_000_000;
    const h = hexAt(w.map, 8, 8);
    w.map.hex.building[h] = buildingId('trainingGround');
    const u = addUnit(w, 1, 'infantry', h, { exp: 100 });
    const r = step(w, [{ country: 1, seq: 1, cmd: { kind: 'train', unitIds: [u.id] } }]);
    expect(r.rejected).toEqual([]);
    expect(u.training).toBe(true);
    for (let t = 0; t < 24 * 10; t++) step(w);
    expect(u.exp).toBe(150);
    expect(w.countries[1].stock.ammo).toBe(10_000_000 - 10_000); // 弾薬 1/日 × 10 日
    for (let t = 0; t < 24 * 80; t++) step(w);
    expect(u.exp).toBe(499);
    expect(u.training).toBe(false);
    // 戦争中は出せない
    const v = addUnit(w, 1, 'infantry', h, { exp: 100 });
    setWar(w, 1, 2);
    const r2 = step(w, [{ country: 1, seq: 2, cmd: { kind: 'train', unitIds: [v.id] } }]);
    expect(r2.rejected[0]?.reason).toMatch(/戦争中/);
  });
});
