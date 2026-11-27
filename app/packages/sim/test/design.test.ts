// S2-21 自分だけの兵器の設計と改装の済んだ形
import { describe, expect, it } from 'vitest';
import {
  b2,
  designPreview,
  finishRefit,
  refitDay,
  researchOf,
  step,
  unitDef,
  type World,
} from '../src/index';
import { addUnit, testWorld } from './helpers';
import { battle } from './battle2b';

const ARMOR = { firepower: 6, armor: 8, engine: 3, reliability: 3 };
const FIRE = { firepower: 8, armor: 4, engine: 4, reliability: 4 };
const SPEED = { firepower: 5, armor: 4, engine: 8, reliability: 3 };

function design(w: World, alloc: Record<string, number>, node = 'mt1', name = '試') {
  return step(w, [{ country: 1, seq: 1, cmd: { kind: 'designWeapon', node, name, alloc } }]).rejected;
}

describe('S2-21 設計', () => {
  it('設計点・重さ・最低 1 段・25% 以上・枝の上限を確かめる', () => {
    const w = testWorld();
    expect(designPreview(w, 1, 'mt1', ARMOR).ok).toBe(true);
    expect(
      designPreview(w, 1, 'mt1', { firepower: 8, armor: 8, engine: 8, reliability: 8 }).reason,
    ).toContain('設計点');
    expect(
      designPreview(w, 1, 'mt1', { firepower: 8, armor: 8, engine: 4, reliability: 4 }).reason,
    ).toContain('重さ');
    expect(
      designPreview(w, 1, 'mt1', { firepower: 0, armor: 8, engine: 4, reliability: 4 }).reason,
    ).toContain('1 段以上');
    expect(
      designPreview(w, 1, 'mt1', { firepower: 1, armor: 1, engine: 1, reliability: 1 }).reason,
    ).toContain('25%');
    // 重戦車の道は速さ 6 まで・装甲 10 まで (段 2: 設計点 40・重さ 60)
    expect(
      designPreview(w, 1, 'ht1', { firepower: 4, armor: 10, engine: 7, reliability: 2 }).reason,
    ).toContain('6 段まで');
    expect(designPreview(w, 1, 'ht1', { firepower: 4, armor: 10, engine: 6, reliability: 2 }).ok).toBe(true);
    // 研究していない節の上では作れない
    expect(design(w, ARMOR, 'ht1')[0]?.reason).toContain('研究し終えた');
    const p = designPreview(w, 1, 'mt1', ARMOR);
    expect(p.def!.production).toBe(3520); // 1600 × (1 + 0.06 × 20)
    expect(p.def!.armor).toBe(16_000);
  });

  it('試作 30 日のあと生産でき、種類ごとに 5 つまで', () => {
    const w = testWorld();
    expect(design(w, ARMOR)).toEqual([]);
    const d = b2(w).designs[0];
    const q = () =>
      step(w, [
        {
          country: 1,
          seq: 1,
          cmd: { kind: 'queueProduction', unitType: 'mediumTank', count: 1, model: 'd' + d.id },
        },
      ]).rejected;
    expect(q()[0]?.reason).toContain('試作');
    w.tick = d.readyTick;
    expect(q()).toEqual([]);
    for (let i = 0; i < 4; i++) expect(design(w, FIRE)).toEqual([]);
    expect(design(w, SPEED)[0]?.reason).toContain('5 つまで');
  });

  it('同じ設計点で 装甲重視・火力重視・速さ重視 のどれもが、どこかの場面でいちばん強い', () => {
    const w = testWorld();
    const st = (a: Record<string, number>) => designPreview(w, 1, 'mt1', a).stats!;
    const ds = { armor: st(ARMOR), fire: st(FIRE), speed: st(SPEED) };
    const best = (score: (k: keyof typeof ds) => number) =>
      (Object.keys(ds) as (keyof typeof ds)[]).sort((a, b) => score(a) - score(b))[0];
    // 1. 歩兵を攻める速さ (決着の日数が短いほど強い) → 火力
    const s1 = best((k) => battle([['mediumTank', 6, ds[k]]], [['infantry', 6]]).days);
    // 2. 中戦車の攻めを守る (攻め側がかかる日数が長いほど強い) → 装甲
    const s2 = best((k) => -battle([['mediumTank', 8]], [['mediumTank', 4, ds[k]]]).days);
    // 3. 駆逐戦車 (貫通 18、装甲が効かない) を攻めて受ける兵力の減り (少ないほど強い) → 速さ (エンジン = 突破)
    const s3 = best((k) => battle([['mediumTank', 6, ds[k]]], [['tankDestroyer', 4]]).attLoss);
    expect(new Set([s1, s2, s3])).toEqual(new Set(['armor', 'fire', 'speed']));
  });

  it('改装: 数値が新しい型になり、経験は同じ系統 −10%・別の枝 −25%、違う木は断る', () => {
    const w = testWorld();
    const c = w.countries[1];
    researchOf(c).done.push('mt2', 'sg1');
    const u = addUnit(w, 1, 'mediumTank', c.capital, { exp: 800 });
    finishRefit(w, u, 'mt2');
    expect(u.exp).toBe(730);
    expect(unitDef(u).soft).toBe(18_000);
    finishRefit(w, u, 'assaultGun');
    expect(u.exp).toBe(730 - Math.floor((630 * 250) / 1000));
    expect(unitDef(u).key).toBe('assaultGun');
    const inf = addUnit(w, 1, 'infantry', c.capital);
    const r = step(w, [
      { country: 1, seq: 1, cmd: { kind: 'refit', unitIds: [inf.id], to: 'mt2' } },
    ]).rejected;
    expect(r[0]?.reason).toContain('違う木');
  });

  it('改装は生産点と材料の半分を使い、できるまで拠点にとどまる', () => {
    const w = testWorld();
    const c = w.countries[1];
    researchOf(c).done.push('mt2');
    c.stock.iron = 1_000_000;
    c.stock.rubber = 1_000_000;
    const u = addUnit(w, 1, 'mediumTank', c.capital, { exp: 300 });
    expect(
      step(w, [{ country: 1, seq: 1, cmd: { kind: 'refit', unitIds: [u.id], to: 'mt2' } }]).rejected,
    ).toEqual([]);
    const r = b2(w).refits[0];
    expect(r.need).toBe(800_000);
    expect(refitDay(w, 1, 500_000)).toBe(0);
    expect(c.stock.iron).toBe(1_000_000 - Math.floor((140_000 * 500 * 500_000) / 800_000 / 1000));
    expect(refitDay(w, 1, 500_000)).toBe(200_000);
    expect(u.model).toBe('mt2');
    expect(u.exp).toBe(280);
  });
});
