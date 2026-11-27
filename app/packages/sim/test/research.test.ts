// S2-20 研究の済んだ形 (1)〜(4)・(6)、研究所の日数の表 (GAME_RULES 8 章)
import { describe, expect, it } from 'vitest';
import {
  Occupancy,
  SITE,
  basePoints,
  canBuildAt,
  newChanges,
  productionDay,
  hexAt,
  labMulOf,
  nodeDays,
  researchDay,
  researchOf,
  researchSlots,
  researchView,
  stateHash,
  step,
  unitDef,
  type World,
} from '../src/index';
import { testWorld } from './helpers';

/** 研究点 45/日 (人口 4,400 万 + 首都 1)・研究所 n の国にする */
function setLabs(w: World, c: number, n: number, people = 44_000_000): void {
  w.countries[c].gov = 'council'; // 研究の得意・不得意がない政治
  const L = w.countries[c].ledger;
  L.people = people;
  L.labs = n;
  L.labCount = n;
  L.labMul = labMulOf(n);
}
/** 研究の列に入れて、済むまでの日数 */
function daysToFinish(w: World, c: number, node: string, limit = 2000): number {
  const r = researchOf(w.countries[c]);
  r.queue.push(node);
  for (let d = 1; d <= limit; d++) {
    researchDay(w, c);
    if (r.done.includes(node)) return d;
  }
  return -1;
}

describe('S2-20 研究', () => {
  // 11/13 設計部 6ba18fa の 3: 節の費用 = 日数 × 24。建国したての国 (研究点 20・研究所 1 = × 1.2) で表の日数どおり
  it('(1) 研究点 20・研究所 1 で表の日数ちょうど、研究所 0/5/10/20 で × 1.2 / 0.483 / 0.194 / 0.031 (切り上げ)', () => {
    const cases: [number, number][] = [
      [1, 90],
      [0, Math.ceil(90 * 1.2)],
      [5, Math.ceil((90 * 1200) / 2487)],
      [10, Math.ceil((90 * 1200) / 6186)],
      [20, Math.ceil((90 * 1200) / 38293)],
    ];
    for (const [labs, days] of cases) {
      const w = testWorld();
      setLabs(w, 1, labs, 19_000_000); // 人口 1,900 万 + 首都 → 研究点 20
      expect(daysToFinish(w, 1, 'radio'), `研究所 ${labs}`).toBe(days);
    }
  });

  it('(2) 前の節がないと始められない (列には並べられるが、前が済むまで進まない)', () => {
    const w = testWorld();
    setLabs(w, 1, 5);
    const r = step(w, [{ country: 1, seq: 1, cmd: { kind: 'research', node: 'radar' } }]);
    expect(r.rejected[0]?.reason).toContain('前の研究');
    step(w, [
      { country: 1, seq: 1, cmd: { kind: 'research', node: 'radio' } },
      { country: 1, seq: 2, cmd: { kind: 'research', node: 'radar' } },
    ]);
    expect(researchOf(w.countries[1]).queue).toEqual(['radio', 'radar']);
    researchDay(w, 1);
    expect(researchOf(w.countries[1]).progress.radar).toBeUndefined();
    expect(researchOf(w.countries[1]).progress.radio).toBeGreaterThan(0);
  });

  it('(3) 分かれ道: 1 つ目の枝を始めると、ほかの枝は日数 2 倍、選び直せない', () => {
    const w = testWorld();
    setLabs(w, 1, 5);
    const c = w.countries[1];
    expect(nodeDays(w, c, 'sg1')).toBe(135);
    researchOf(c).queue.push('ht1');
    researchDay(w, 1);
    expect(researchOf(c).branch.armor).toBe('heavy');
    expect(nodeDays(w, c, 'sg1')).toBe(270);
    expect(nodeDays(w, c, 'td1')).toBe(270);
    expect(nodeDays(w, c, 'ht2')).toBe(180);
    researchOf(c).queue.push('sg1');
    for (let d = 0; d < 300; d++) researchDay(w, 1);
    expect(researchOf(c).branch.armor).toBe('heavy');
    const v = researchView(w, 1).nodes.find((n) => n.key === 'td1')!;
    expect(v.penalty).toBe(true);
  });

  it('(4) 研究で作れる部隊・型・建物が増える', () => {
    const w = testWorld();
    setLabs(w, 1, 5);
    const q = (unitType: string, model?: string) =>
      step(w, [{ country: 1, seq: 1, cmd: { kind: 'queueProduction', unitType, count: 1, model } }]).rejected;
    expect(q('heavyTank')[0]?.reason).toContain('重戦車 1 型');
    expect(q('mechanized')[0]?.reason).toContain('機械化歩兵');
    expect(q('mediumTank', 'mt2')[0]?.reason).toContain('中戦車 2 型');
    expect(q('battleship')[0]?.reason).toContain('戦艦');
    expect(q('infantry')).toEqual([]);
    const h = hexAt(w.map, 6, 6);
    expect(canBuildAt(w, 1, h, 'bigArmsFactory').reason).toContain('大型軍需工場');
    const r = researchOf(w.countries[1]);
    r.done.push('ht1', 'mt2', 'factory1', 'heavy1', 'bigArms');
    expect(q('heavyTank')).toEqual([]);
    expect(q('mediumTank', 'mt2')).toEqual([]);
    expect(canBuildAt(w, 1, h, 'bigArmsFactory').reason ?? '').not.toContain('研究');
  });

  it('型で作った部隊は型の数値で戦う (中戦車 2 型: 軽攻・重攻・突破 +2、装甲・貫通 +1)', () => {
    const w = testWorld();
    const c = w.countries[1];
    researchOf(c).done.push('mt2');
    c.stock.iron = 1_000_000_000;
    c.stock.rubber = 1_000_000_000;
    c.stock.manpower = 1_000_000_000;
    c.ledger.production = 2_000_000;
    step(w, [
      {
        country: 1,
        seq: 1,
        cmd: { kind: 'queueProduction', unitType: 'mediumTank', count: 1, model: 'mt2' },
      },
    ]);
    productionDay(w, new Occupancy(w), 1, newChanges());
    const u = [...w.units.values()].find((x) => x.model === 'mt2');
    expect(u).toBeDefined();
    const d = unitDef(u!);
    expect(d.soft).toBe(18_000);
    expect(d.armor).toBe(9_000);
    expect(d.piercing).toBe(11_000);
  });

  it('研究の枠: はじめ 3、拡張 2 つで 5 (研究所 5・10 が要る)', () => {
    const w = testWorld();
    const c = w.countries[1];
    setLabs(w, 1, 0);
    expect(researchSlots(c)).toBe(3);
    researchOf(c).done.push('radio', 'labExp1', 'labExp2');
    expect(researchSlots(c)).toBe(3);
    setLabs(w, 1, 5);
    expect(researchSlots(c)).toBe(4);
    setLabs(w, 1, 10);
    expect(researchSlots(c)).toBe(5);
  });

  it('研究予算: お金 50 で 1 点、基本の 2 倍まで', () => {
    const w = testWorld();
    setLabs(w, 1, 0);
    const c = w.countries[1];
    c.stock.money = 1_000_000_000;
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'setResearchBudget', money: 500 } }]);
    researchDay(w, 1);
    // 基本 45 + 予算 10 = 55
    expect(researchOf(c).points).toBe(55_000);
    researchOf(c).budget = 100_000;
    const before = c.stock.money;
    researchDay(w, 1);
    expect(researchOf(c).points).toBe(97_500); // 135 点 → 60 を超えた分は半分 (DQB4)
    expect(before - c.stock.money).toBe(4_500_000); // 90 点ぶん
  });

  it('B2: 基本の研究点の下限 20 (11/13、前は 15。建国したての国)。研究予算の上限 (基本の 2 倍) もこの値から', () => {
    const w = testWorld();
    setLabs(w, 1, 0);
    const c = w.countries[1];
    c.ledger.people = 2_000_000; // 人口 200 万・首都なし → 式では 2 点
    w.map.hex.site[c.capital] = SITE.none;
    expect(basePoints(w, 1)).toBe(20_000);
    c.stock.money = 1_000_000_000;
    researchOf(c).budget = 100_000;
    researchDay(w, 1);
    expect(researchOf(c).points).toBe(60_000); // 20 + 予算 40 (20 の 2 倍)
    c.ledger.people = 44_000_000;
    w.map.hex.site[c.capital] = SITE.capital;
    expect(basePoints(w, 1)).toBe(45_000); // 下限より多ければ式のまま
  });

  it('(6) 同じ命令で同じ指紋', () => {
    const run = () => {
      const w = testWorld();
      const cmds = [
        { country: 1, seq: 1, cmd: { kind: 'research' as const, node: 'radio' } },
        { country: 1, seq: 2, cmd: { kind: 'research' as const, node: 'ht1' } },
        { country: 2, seq: 1, cmd: { kind: 'research' as const, node: 'sg1' } },
        { country: 2, seq: 2, cmd: { kind: 'setResearchBudget' as const, money: 100 } },
      ];
      step(w, cmds);
      for (let t = 0; t < 24 * 40; t++) step(w);
      return stateHash(w);
    };
    expect(run()).toBe(run());
  });
});

describe('DQB4 大きな国の研究の速さ', () => {
  it('有効な研究点 = 60 + (研究点 − 60) ÷ 2 (研究所の倍率はそのあと)', () => {
    const w = testWorld();
    const c = w.countries[1];
    c.gov = 'council';
    c.ledger.people = 99_000_000; // 99 + 首都 1 = 100 点
    c.ledger.labMul = labMulOf(0);
    researchDay(w, 1);
    expect(researchOf(c).points).toBe(80_000);
  });
});
