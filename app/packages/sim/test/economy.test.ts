// S2-02 資源と国の帳簿
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import {
  buildingId,
  canBuildAt,
  economyDay,
  hexAt,
  labMulOf,
  ledger,
  stateHash,
  step,
  setBuildDaysMul,
} from '../src/index';
import { addUnit, testWorld } from './helpers';

const put = (w: ReturnType<typeof testWorld>, x: number, y: number, key: string) => {
  const h = hexAt(w.map, x, y);
  w.map.hex.building[h] = buildingId(key);
  return h;
};

// 表の日数そのものを確かめるので、建設の日数の倍率 (11/13 ユーザー「1/20」) は 1 にして回す
beforeAll(() => setBuildDaysMul(1000));
afterAll(() => setBuildDaysMul());

describe('S2-02 帳簿', () => {
  it('電力が半分なら工場の働きも半分 (軍需 12 で使う 120、火力 1 で作る 60)', () => {
    const w = testWorld();
    w.countries[1].stock.coal = 100_000;
    put(w, 5, 1, 'powerThermal');
    for (let i = 0; i < 12; i++) put(w, 5 + i, 3, 'armsFactory');
    const L = economyDay(w, 1);
    expect(L.powerRatio).toBe(500);
    expect(L.production).toBe(60_000); // 12 × 10 × 0.5
    expect(L.out.coal).toBe(6000);
    expect(L.out.money).toBe(60_000); // 維持 お金 5 × 12
    // 石炭がないと石油 4 を使い、どちらもないと止まる
    w.countries[1].stock.coal = 0;
    w.countries[1].stock.oil = 10_000;
    expect(economyDay(w, 1).out.oil).toBe(4000);
    w.countries[1].stock.oil = 0;
    expect(economyDay(w, 1).powerRatio).toBe(0);
  });

  it('鉱山は産地の量どおり (少 10・中 20・多 35)、壊れ度と占領で働きが減る', () => {
    const w = testWorld();
    w.countries[1].stock.coal = 100_000;
    put(w, 2, 1, 'powerThermal');
    const h = put(w, 4, 4, 'extractor');
    w.map.hex.deposit[h] = 1 | (3 << 3); // 鉄・多
    expect(economyDay(w, 1).in.iron).toBe(35_000);
    w.map.hex.buildingDamage[h] = 40;
    expect(economyDay(w, 1).in.iron).toBe(21_000);
    w.map.hex.deposit[h] = 1 | (3 << 3) | (1 << 5); // 隠れた資源は段階 2 では使わない
    expect(economyDay(w, 1).in.iron ?? 0).toBe(0);
    // 占領中 (持ち主は国 2、支配は国 1): 働き 50%
    w.map.hex.deposit[h] = 2 | (2 << 3); // 石炭・中
    w.map.hex.buildingDamage[h] = 0;
    w.map.hex.owner[h] = 2;
    expect(economyDay(w, 1).in.coal).toBe(10_000);
  });

  it('税と食料は人口の値・食料の値から (表の数)。食料が足りると人口が増える', () => {
    const w = testWorld();
    const h = hexAt(w.map, 3, 3);
    w.map.hex.population[h] = 100;
    w.map.hex.food[h] = 3;
    const L = economyDay(w, 1);
    expect(L.people).toBe(550_000); // 値 100 × 500 人 + 首都 50 万人 (DQ20)
    expect(L.in.money).toBe(13_750); // 4 万人ごとに 1 (11/13 Q34 = A)
    expect(L.in.food).toBe(2000);
    expect(L.out.food).toBe(11_000); // 5 万人ごとに 1
    expect(ledger(w, 1).res.food.stock).toBe(0); // 足りない (0 で止まる)
    expect(w.countries[1].popGrowth).toBe(0);
    w.countries[1].stock.food = 1_000_000;
    economyDay(w, 1);
    expect(w.countries[1].popGrowth).toBeGreaterThan(0);
  });

  it('借金の上限 (30 日分の収入) を超えると印がつき、部隊の兵力が 1 日 −1%', () => {
    const w = testWorld();
    w.map.hex.population[hexAt(w.map, 3, 3)] = 100; // 55 万人 → 収入 13.75/日 → 上限 412.5 (11/13 Q34 = A)
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 6, 6));
    w.countries[1].stock.money = -200_000;
    expect(economyDay(w, 1).overDebt).toBe(false);
    w.countries[1].stock.money = -1_000_000;
    const L = economyDay(w, 1);
    expect(L.debtCap).toBe(412_500);
    expect(L.overDebt).toBe(true);
    expect(u.strength).toBe(99_000);
    expect(ledger(w, 1)).toMatchObject({ debt: 987, debtCap: 412, overDebt: true });
  });

  it('同じ命令で同じ帳簿 (指紋)', () => {
    const run = () => {
      const w = testWorld();
      w.countries[1].stock.coal = 500_000;
      put(w, 5, 1, 'powerThermal');
      put(w, 6, 1, 'civFactory');
      w.map.hex.population[hexAt(w.map, 3, 3)] = 50;
      for (let t = 0; t < 24 * 10; t++) step(w);
      return stateHash(w);
    };
    expect(run()).toBe(run());
  });

  it('政治の得意・不得意 (S2-09): 評議会制は軍需 +15%・民需 −20%・お金 −15%、建設の費用 −10%。独裁制は建設が速い', () => {
    const w = testWorld();
    w.countries[1].stock.coal = 100_000;
    put(w, 5, 1, 'powerThermal');
    put(w, 6, 1, 'armsFactory');
    put(w, 7, 1, 'civFactory');
    const base = economyDay(w, 1);
    expect(base.production).toBe(10_000);
    w.countries[1].gov = 'council';
    const L = economyDay(w, 1);
    expect(L.production).toBe(11_500);
    expect(L.in.money).toBe(
      Math.floor((40_000 * 800 * 850) / 1_000_000) +
        Math.floor((Math.floor((500_000 * 1000) / 40_000) * 850) / 1000),
    );
    w.countries[1].stock.money = 10_000_000;
    w.countries[1].stock.iron = 1_000_000;
    expect(canBuildAt(w, 1, hexAt(w.map, 9, 9), 'civFactory').cost).toEqual({ money: 540, iron: 54 });
    w.countries[1].gov = 'dictatorship';
    expect(canBuildAt(w, 1, hexAt(w.map, 9, 9), 'civFactory').days).toBe(87); // 100 ÷ 1.15
  });

  it('研究所 (GAME_RULES 8 章): 倍率 ×1.2 ずつ (上限なし)、n 個の維持 お金 10n(n−1) (1 つ目は無料。11/13 Q34 = A)・電力 2.5n(n+1)、都市・町から 3 マス以内', () => {
    expect([0, 1, 2, 3, 4, 5, 10, 15, 20].map(labMulOf)).toEqual([
      1000, 1200, 1440, 1728, 2073, 2487, 6186, 15390, 38293,
    ]);
    const w = testWorld();
    w.countries[1].stock.coal = 1_000_000;
    w.countries[1].stock.money = 10_000_000;
    for (let i = 0; i < 4; i++) put(w, 10 + i, 1, 'powerThermal'); // 電力 240
    for (let i = 0; i < 5; i++) put(w, 3 + i, 13, 'lab'); // 首都 (2,12) のそば
    const L = economyDay(w, 1);
    expect(L.labs).toBe(5);
    expect(L.out.money).toBe(200_000);
    expect(L.labCount).toBe(5);
    expect(L.labMul).toBe(2487);
    // 払えないとき: 数える数 × 払えた割合 (お金と電力の小さい方、切り捨て)。お金 300 のうち 150 だけ → 5 × 0.5 = 2
    w.countries[1].stock.money = 150_000;
    w.countries[1].ledger.debtCap = 0;
    expect(economyDay(w, 1).labCount).toBe(3); // お金 200 のうち 150 → 5 × 0.75 = 3
    // 電力: 研究所 5 つで 75 要る。発電所を 1 つだけにすると余り 60 → 0.8 → 4
    w.countries[1].stock.money = 10_000_000;
    for (let i = 1; i < 4; i++) w.map.hex.building[hexAt(w.map, 10 + i, 1)] = 0;
    expect(economyDay(w, 1).labCount).toBe(4);
    w.countries[1].stock.iron = 1_000_000;
    expect(canBuildAt(w, 1, hexAt(w.map, 4, 11), 'lab').ok).toBe(true);
    expect(canBuildAt(w, 1, hexAt(w.map, 30, 30), 'lab').reason).toMatch(/3 マス/);
  });
});
