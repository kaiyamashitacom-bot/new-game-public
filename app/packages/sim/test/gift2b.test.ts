// S2-38 ギフトコードの 2b の中身 (研究を全部・研究の後押し・2b からの最強の部隊)
import { describe, expect, it } from 'vitest';
import {
  TECH_NODES,
  b2,
  buildingId,
  giftFinishOne,
  giftForce2b,
  giftResearchAll,
  giftResearchBoost,
  labMulOf,
  researchDay,
  researchOf,
  researchView,
  spawnGiftWings,
  techEffect,
} from '../src/index';
import { hexAt, testWorld } from './helpers';

describe('S2-38 ギフト (2b)', () => {
  it('最強 ②: 全部の節 (選ばなかった枝も)・隠しの時代・灰燼弾の原理を済み、灰燼弾そのものは済まない、列は空、知らせなし', () => {
    const w = testWorld();
    const r = researchOf(w.countries[1]);
    r.queue.push('radio');
    giftResearchAll(w, 1);
    for (const n of TECH_NODES) expect(r.done.includes(n.key), n.key).toBe(n.key !== 'wmd');
    expect(r.queue).toEqual([]);
    expect(r.newEra).toBe(true);
    expect(w.log.some((e) => e.kind === 'newEra')).toBe(false);
    expect(researchView(w, 1).nodes.some((n) => n.tree === 'newEra')).toBe(true);
    // 産業の木の 4 つの道の効き目が両方とも入る (重工業 +15+10、軽工業 −5、工場の効率 +10、11/16 工場の効率 2 +5・自動化 +10)
    // 11/19 新時代の工場の自動化 1〜4 (+10+10+15+15) と近未来の融合の炉 2・人のいらない工場 (+15+15)
    expect(techEffect(w.countries[1], 'arms')).toBe(100 + 150 + 100 - 50 + 50 + 100 + 500 + 300);
  });

  it('配る用 ② (a) いまの研究 1 つ (新時代の木は飛ばす)、(b) 研究の速さ × 1.5 を 30 日', () => {
    const w = testWorld();
    const c = w.countries[1];
    const r = researchOf(c);
    r.queue.push('radio', 'radar');
    expect(giftFinishOne(w, 1)).toBe('radio');
    expect(r.done).toContain('radio');
    expect(r.queue).toEqual(['radar']);
    c.gov = 'council';
    c.ledger.people = 44_000_000;
    c.ledger.labMul = labMulOf(5);
    researchDay(w, 1);
    const base = r.speed;
    const until = giftResearchBoost(w, 1);
    expect(until).toBe(w.tick + 30 * 24);
    expect(giftResearchBoost(w, 1)).toBe(w.tick + 60 * 24);
    researchDay(w, 1);
    expect(r.speed).toBe(Math.floor((base * 1500) / 1000));
  });

  it('最強 ③ (2b): 主力戦車 4・装甲歩兵 4・砲兵 2・誘導弾 1・防空誘導弾 1、噴進戦闘機 2 は空港があれば精鋭で', () => {
    const w = testWorld();
    giftResearchAll(w, 1);
    const f = giftForce2b(w, 1);
    expect(f.land.map((x) => x.unit)).toEqual([
      'mbt',
      'mbt',
      'mbt',
      'mbt',
      'armoredInfantry',
      'armoredInfantry',
      'armoredInfantry',
      'armoredInfantry',
      'artillery',
      'artillery',
      'missileBrigade',
      'samBrigade',
    ]);
    expect(f.land[0].model).toBe('mbt5'); // 11/19 新時代の木に主力戦車 3〜5 を足した
    expect(f.land[8].model).toBe('hart2'); // 分かれ道の道 (ギフトで決まっていなければ表の最初の枝 = 重砲。11/16 から 重砲 2 型)
    expect(spawnGiftWings(w, 1, f.wings)).toEqual([]); // 空港がない
    const ap = hexAt(w.map, 6, 12);
    w.map.hex.building[ap] = buildingId('airport');
    w.bigBuildings.push({ key: 'airport', hex: ap, rot: -1 });
    expect(spawnGiftWings(w, 1, f.wings)).toHaveLength(2);
    expect(b2(w).wings.every((x) => x.exp === 1000 && x.base === ap)).toBe(true);
  });
});
