// PRD-06 (検証部 段階 2a): 段階 1 の部隊の上限とわく補充をやめ、部隊の維持のお金だけで軍の数を抑える (GAME_RULES 5 章・14 章、22:34)
import { describe, expect, it } from 'vitest';
import { unitDefs, unitTypeByKey } from '@game/data';
import {
  Occupancy,
  armyUpkeepOf,
  buildingId,
  economyDay,
  hexAt,
  ledger,
  newChanges,
  step,
  stateHash,
  unitUpkeepMoney,
} from '../src/index';
import { aiArmyDay } from '../src/ai/army';
import { addUnit, testWorld } from './helpers';

const runDays = (w: ReturnType<typeof testWorld>, n: number) => {
  for (let t = 0; t < 24 * n; t++) step(w);
};
const unitsOf = (w: ReturnType<typeof testWorld>, c: number) =>
  [...w.units.values()].filter((u) => u.country === c);

/** 国 1 に人口 (税の収入) を置く */
function peopled(pop = 10) {
  const w = testWorld();
  const hx = w.map.hex;
  for (let h = 0; h < hx.owner.length; h++) if (hx.owner[h] === 1) hx.population[h] = pop;
  w.countries[1].stock.food = 100_000_000;
  return w;
}

describe('PRD-06 部隊の維持 (上限なし)', () => {
  it('維持は 部隊ごとに お金 = 生産点 × 0.01/日 (歩兵 3・中戦車 16・重戦車 26)', () => {
    expect(unitUpkeepMoney(unitTypeByKey.infantry.id)).toBe(3000);
    expect(unitUpkeepMoney(unitTypeByKey.mediumTank.id)).toBe(16000);
    expect(unitUpkeepMoney(unitTypeByKey.heavyTank.id)).toBe(26000);
    const w = testWorld();
    w.countries[1].stock.money = 1_000_000;
    for (let k = 0; k < 10; k++) addUnit(w, 1, 'infantry', hexAt(w.map, 3 + k, 3));
    addUnit(w, 1, 'mediumTank', hexAt(w.map, 3, 4));
    expect(armyUpkeepOf(w, 1)).toBe(46000);
    const L = economyDay(w, 1);
    expect(L.out.money).toBe(46000);
    expect(L.armyPaid).toBe(1000);
    expect(w.countries[1].stock.money).toBe(1_000_000 + L.in.money - 46000); // 収入は首都の税だけ
    expect(ledger(w, 1).army).toEqual({ units: 11, upkeep: 46, paid: 1000, income: 12, lowDays: 0 });
  });

  it('段階 1 のわく補充はない: 首都・都市があっても 1 年で部隊が増えない。数の上限もない (200 部隊でも生産が止まらない)', () => {
    const w = peopled();
    w.countries[1].stock.money = 100_000_000;
    runDays(w, 365);
    expect(unitsOf(w, 1)).toHaveLength(0);
    expect(w.log.some((e) => e.kind === 'reinforce')).toBe(false);
    // 200 部隊を持っていても、生産の列は進んで 201 個目ができる
    const w2 = peopled();
    const c = w2.countries[1];
    c.stock.money = 1_000_000_000;
    c.stock.iron = 1_000_000;
    c.stock.coal = 10_000_000;
    c.stock.manpower = 100_000_000;
    for (let k = 0; k < 200; k++)
      addUnit(w2, 1, 'infantry', hexAt(w2.map, 3 + (k % 40), 14 + Math.floor(k / 40)));
    w2.map.hex.building[hexAt(w2.map, 5, 5)] = buildingId('powerThermal');
    w2.map.hex.building[hexAt(w2.map, 6, 6)] = buildingId('armsFactory');
    c.ammoShare[hexAt(w2.map, 6, 6)] = 0;
    step(w2, [{ country: 1, seq: 1, cmd: { kind: 'queueProduction', unitType: 'infantry', count: 1 } }]);
    runDays(w2, 31);
    expect(unitsOf(w2, 1)).toHaveLength(201);
  });

  it('払えないと 結束 −2(1−m)/日・兵力 −0.5(1−m)%/日、結束と兵力が戻らない。m < 0.5 が 30 日続くと 1 日 1 つ解散 (兵力の低い順、兵員の半分が戻る)', () => {
    const w = testWorld();
    const c = w.countries[1];
    c.stock.money = -1_000_000_000; // 借金が上限をはるかに超えていて 1 つも払えない → m = 0
    const a = addUnit(w, 1, 'infantry', hexAt(w.map, 4, 4), { strength: 90_000, org: 50_000 });
    const b = addUnit(w, 1, 'infantry', hexAt(w.map, 5, 4), { strength: 80_000 });
    const t = addUnit(w, 1, 'mediumTank', hexAt(w.map, 6, 4), { strength: 80_000 });
    runDays(w, 1);
    expect(c.ledger.armyPaid).toBe(0);
    const [o1, s1] = [a.org, a.strength];
    runDays(w, 1);
    expect(a.org).toBe(o1 - 2000); // 戻らず −2
    expect(a.strength).toBe(s1 - 500); // 戻らず −0.5%
    runDays(w, 27);
    expect(unitsOf(w, 1)).toHaveLength(3);
    expect(c.armyLowDays).toBe(29);
    const mp = c.stock.manpower;
    runDays(w, 1);
    // 兵力が同じ 2 つのうち、維持の高い中戦車から
    expect(w.units.has(t.id)).toBe(false);
    // 兵員の半分が戻る (その日の兵員の戻りも足される)
    expect(c.stock.manpower - mp).toBeGreaterThanOrEqual((unitDefs[t.type].manpower * 1000) / 2);
    expect(c.stock.manpower - mp).toBeLessThan(unitDefs[t.type].manpower * 1000);
    expect(w.log.at(-1)!.kind).toBe('disband');
    runDays(w, 1);
    expect(w.units.has(b.id)).toBe(false);
    expect(w.units.has(a.id)).toBe(true);
  });

  it('収入の 3 倍の維持の軍は、借金の上限に届いて 30 日後から解散が始まり、収入の 2 倍 (m ≥ 0.5) で止まる', () => {
    const w = peopled();
    runDays(w, 1);
    const income = w.countries[1].ledger.in.money;
    expect(income).toBeGreaterThan(100_000);
    const n = Math.ceil((income * 3) / 3000);
    for (let k = 0; k < n; k++)
      addUnit(w, 1, 'infantry', hexAt(w.map, 3 + (k % 40), 14 + Math.floor(k / 40)));
    runDays(w, 30);
    expect(unitsOf(w, 1)).toHaveLength(n);
    runDays(w, 200);
    const left = unitsOf(w, 1).length;
    expect(left).toBeLessThan(n);
    // 段階 5 の景気の波で収入は少し動く (はじめと今の収入のあいだの 2 倍で止まる)
    const now = w.countries[1].ledger.in.money;
    expect(left * 3000).toBeLessThanOrEqual(Math.max(income, now) * 2 + 3000);
    expect(left * 3000).toBeGreaterThan(Math.min(income, now) * 2 - 3 * 3000); // 解散の日の収入は日ごとに動くので 3 部隊ぶんのゆとり
    runDays(w, 30);
    expect(unitsOf(w, 1)).toHaveLength(left);
  });
});

describe('PRD-06 コンピューターの国の軍の数 (14 章「持ちすぎない判断」)', () => {
  function aiWorld() {
    const w = peopled();
    const c = w.countries[1];
    c.isPlayer = false;
    c.stock.money = 100_000_000;
    c.stock.iron = 10_000_000;
    c.stock.rubber = 10_000_000;
    c.stock.manpower = 1_000_000_000;
    economyDay(w, 1);
    return w;
  }
  const ai = (w: ReturnType<typeof testWorld>) => aiArmyDay(w, new Occupancy(w), 1, new Set(), newChanges());

  it('維持が収入の 40% を超えない数だけ生産の列に足す (3 つまで)', () => {
    const w = aiWorld();
    const income = w.countries[1].ledger.in.money;
    ai(w);
    expect(w.prodJobs.filter((j) => j.country === 1)).toHaveLength(3);
    // 歩兵 50%・戦車 20%・砲 15%・支援 15% に足りない分類から: 0 部隊からは 歩兵 → 戦車 → 歩兵 (3 つ目で歩兵が 50% に 0.5 足りない)
    expect(
      w.prodJobs.map((j) => unitDefs[j.unitType].key),
      String(income),
    ).toEqual(['infantry', 'mediumTank', 'infantry']);
    // 40% ぎりぎりまで部隊を持たせると、もう足さない
    w.prodJobs.length = 0;
    const n = Math.floor((income * 4) / 10 / 3000);
    for (let k = 0; k < n; k++)
      addUnit(w, 1, 'infantry', hexAt(w.map, 3 + (k % 40), 14 + Math.floor(k / 40)));
    economyDay(w, 1);
    ai(w);
    expect(w.prodJobs).toHaveLength(0);
  });

  it('60% を超えると、平和なあいだは兵力の低い部隊から 1 日 1 つ解散。戦争中は解散しない', () => {
    const w = aiWorld();
    const income = w.countries[1].ledger.in.money;
    const n = Math.ceil((income * 7) / 10 / 3000);
    for (let k = 0; k < n; k++)
      addUnit(w, 1, 'infantry', hexAt(w.map, 3 + (k % 40), 14 + Math.floor(k / 40)), {
        strength: 100_000 - k,
      });
    economyDay(w, 1);
    ai(w);
    expect(unitsOf(w, 1)).toHaveLength(n - 1);
    expect(unitsOf(w, 1).some((u) => u.strength === 100_000 - (n - 1))).toBe(false);
    w.countries[1].atWarWith = [2];
    ai(w);
    expect(unitsOf(w, 1)).toHaveLength(n - 1);
  });

  it('同じ命令なら同じ指紋', () => {
    const a = aiWorld();
    const b = aiWorld();
    for (const w of [a, b]) {
      w.map.hex.building[hexAt(w.map, 5, 5)] = buildingId('powerThermal');
      w.map.hex.building[hexAt(w.map, 6, 6)] = buildingId('armsFactory');
      w.countries[1].stock.coal = 10_000_000;
      runDays(w, 120);
    }
    expect(unitsOf(a, 1).length).toBeGreaterThan(0);
    expect(stateHash(a)).toBe(stateHash(b));
  });
});

describe('DQ18 倉庫の上限 (GAME_RULES 3 章)', () => {
  it('資源ごとに 5,000 + 都市 2,000 + 町 500。超えた分は捨てる。はじめから超えていても消えない。お金は上限なし', () => {
    const w = testWorld(); // 国 1 は首都 1 → 上限 7,000
    const c = w.countries[1];
    c.stock.iron = 6_990_000;
    c.stock.coal = 9_000_000;
    c.stock.money = 100_000_000;
    w.map.hex.building[hexAt(w.map, 5, 5)] = buildingId('extractor');
    const L = economyDay(w, 1);
    expect(L.storeCap).toBe(7_000_000);
    expect(c.stock.coal).toBe(9_000_000); // はじめから超えている分は消えない
    expect(c.stock.iron).toBeLessThanOrEqual(7_000_000);
    expect(c.stock.money).toBeGreaterThan(7_000_000);
    expect(ledger(w, 1).res.iron.cap).toBe(7000);
    w.map.hex.site[hexAt(w.map, 10, 10)] = 1; // 町を足すと +500
    expect(economyDay(w, 1).storeCap).toBe(7_500_000);
  });
});
