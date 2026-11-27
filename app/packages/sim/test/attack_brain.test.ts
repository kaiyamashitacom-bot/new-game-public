// 攻める先の選び方: 本番は軍師 (別のリポジトリ game-ai) が学んだ重み (LEARNED_ATTACK)。学習用の差し口 setAttackBrains で差し替えられる
import { afterEach, describe, expect, it } from 'vitest';
import { rules } from '@game/data';
import { LEARNED_ATTACK, Occupancy, SITE, aiOperations, hexAt, log2Milli, neighbors, setAttackBrains, type AttackFeatures } from '../src/index';
import { addUnit, setWar, testWorld } from './helpers';

/** 国 1 (コンピューター) の戦車 8 つ (2 つは首都の守りに回る) のとなりに、敵の町 (値打ち 3) と ふつうのマス (1) */
function scene() {
  const w = testWorld();
  w.countries[1].isPlayer = false;
  w.countries[2].isPlayer = false; // 遊ぶ人の国には始めの猶予があって攻めないので、両方コンピューター
  setWar(w, 1, 2);
  // 自分の 2 マス (49,20)・(49,21) のとなりの敵のマスを 2 つ選ぶ
  const nb = new Int32Array(6);
  const enemyNext = (h: number) => (neighbors(w.map, h, nb), [...nb].filter((n) => n >= 0 && w.map.hex.controller[n] === 2));
  const at1 = hexAt(w.map, 49, 20);
  const at2 = hexAt(w.map, 49, 21);
  const town = enemyNext(at1)[0];
  const plainHex = enemyNext(at2).find((n) => n !== town)!;
  const me = [at1, at1, at1, at1, at2, at2, at2, at2].map((h) => addUnit(w, 1, 'mediumTank', h));
  w.map.hex.site[town] = SITE.town;
  addUnit(w, 2, 'infantry', town);
  addUnit(w, 2, 'infantry', plainHex);
  const run = () => {
    aiOperations(w, new Occupancy(w), 1, new Set());
    return me.filter((u) => u.order.kind === 'attack').map((u) => (u.order as { target: number }).target);
  };
  return { town, plainHex, run };
}

afterEach(() => setAttackBrains());

describe('学んだ重み (LEARNED_ATTACK)', () => {
  it('2 を底にした対数は整数だけで出し、2 のべきでは ちょうど', () => {
    expect([1, 2, 8, 1024].map(log2Milli)).toEqual([0, 1000, 3000, 10000]);
    for (const x of [3, 10, 1000, 4999]) expect(Math.abs(log2Milli(x) - 1000 * Math.log2(x))).toBeLessThan(2);
    expect(Number.isInteger(LEARNED_ATTACK.score({ ratio: 2345, value: 3, dirs: 2, units: 3, enemyUnits: 1, toMyCapital: 7, toEnemyCapital: 13 }))).toBe(true);
  });

  it('攻める線は rules.json ai.attackBrain.need。値打ちが高く、守りが薄く、相手の首都に近いほど点が高い', () => {
    expect(LEARNED_ATTACK.need).toBe(rules.ai.attackBrain.need);
    const base = { ratio: 3000, value: 1, dirs: 1, units: 2, enemyUnits: 1, toMyCapital: 10, toEnemyCapital: 10 };
    const sc = (o: Partial<AttackFeatures>) => LEARNED_ATTACK.score({ ...base, ...o });
    expect(sc({ value: 10 })).toBeGreaterThan(sc({}));
    expect(sc({ enemyUnits: 3 })).toBeLessThan(sc({}));
    expect(sc({ toEnemyCapital: 2 })).toBeGreaterThan(sc({}));
    expect(sc({ ratio: 5000 })).toBeGreaterThan(sc({}));
  });
});

describe('攻める先の差し口 (setAttackBrains)', () => {
  it('差さなければ学んだ重み: 値打ちの高い町を攻める', () => {
    const s = scene();
    const targets = s.run();
    expect(targets.length).toBeGreaterThan(0);
    expect(new Set(targets)).toEqual(new Set([s.town]));
  });

  it('差した頭の点で選ぶ: 値打ちを嫌う頭は ふつうのマスも攻める。材料は全部渡る', () => {
    const s = scene();
    const seen: AttackFeatures[] = [];
    setAttackBrains((c) => (c === 1 ? { need: 0.5, score: (f) => (seen.push(f), -f.value) } : undefined));
    // (49,21) の戦車は町にも ふつうのマスにも届く。今の式なら町、この頭なら ふつうのマス
    expect(s.run()).toContain(s.plainHex);
    expect(seen.length).toBeGreaterThanOrEqual(2);
    for (const f of seen) {
      expect(f.ratio).toBeGreaterThan(0);
      expect(f.units).toBeGreaterThan(0);
      expect(f.dirs).toBeGreaterThan(0);
      expect(f.enemyUnits).toBeGreaterThanOrEqual(0);
      expect(f.toMyCapital).toBeGreaterThan(0);
      expect(f.toEnemyCapital).toBeGreaterThan(0);
    }
    expect(seen.find((f) => f.value === 3)?.enemyUnits).toBe(1); // 町には敵の歩兵 1 つ
  });

  it('攻める線 need が高すぎれば攻めない。差し口を外せば元にもどる', () => {
    const s = scene();
    setAttackBrains(() => ({ need: 1e9, score: () => 0 }));
    expect(s.run()).toEqual([]);
    setAttackBrains();
    expect(s.run().length).toBeGreaterThan(0);
  });
});
