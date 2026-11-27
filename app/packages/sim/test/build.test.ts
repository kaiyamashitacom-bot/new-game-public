// S2-03 建物と建設
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { TERRAIN } from '@game/data';
import {
  SITE,
  buildPower,
  buildingId,
  canBuildAt,
  canBuildEdge,
  hexAt,
  occupy,
  newChanges,
  planEdges,
  step,
  setBuildDaysMul,
} from '../src/index';
import { testWorld } from './helpers';

const rich = () => {
  const w = testWorld();
  w.countries[1].stock.money = 100_000_000;
  w.countries[1].stock.iron = 10_000_000;
  w.map.hex.site[hexAt(w.map, 4, 4)] = SITE.city; // 建設力 首都 2 + 都市 2 = 4
  return w;
};
const days = (w: ReturnType<typeof testWorld>, n: number, cmds: Parameters<typeof step>[1] = []) => {
  step(w, cmds);
  for (let t = 1; t < 24 * n; t++) step(w);
};

// 表の日数そのものを確かめるので、建設の日数の倍率 (11/13 ユーザー「1/20」) は 1 にして回す
beforeAll(() => setBuildDaysMul(1000));
afterAll(() => setBuildDaysMul());

describe('S2-03 建物と建設', () => {
  it('置けない場所は理由つきで断る', () => {
    const w = rich();
    const own = hexAt(w.map, 6, 6);
    expect(canBuildAt(w, 1, hexAt(w.map, 80, 6), 'civFactory').reason).toMatch(/自国/);
    expect(canBuildAt(w, 1, own, 'shipyard').reason).toMatch(/海に面して/);
    expect(canBuildAt(w, 1, own, 'extractor').reason).toMatch(/産地/);
    expect(canBuildAt(w, 1, own, 'powerHydro').reason).toMatch(/水力/);
    expect(canBuildAt(w, 1, own, 'city').reason).toMatch(/町の上/);
    expect(canBuildAt(w, 1, hexAt(w.map, 2, 12), 'civFactory').reason).toMatch(/もう建物/); // 首都のマス
    w.map.hex.terrain[own] = TERRAIN.mountain;
    expect(canBuildAt(w, 1, own, 'airport').reason).toMatch(/平地か砂漠/);
    w.countries[1].stock.iron = 0;
    expect(canBuildAt(w, 1, hexAt(w.map, 7, 7), 'civFactory').reason).toMatch(/鉄が足りない/);
    expect(canBuildAt(w, 1, hexAt(w.map, 7, 7), 'civFactory')).toMatchObject({
      cost: { money: 600, iron: 60 },
      days: 100,
    });
  });

  it('費用ははじめに払い、日数どおりに建ち、働きが帳簿に出る', () => {
    const w = rich();
    const h = hexAt(w.map, 6, 6);
    const r = step(w, [{ country: 1, seq: 1, cmd: { kind: 'build', hex: h, building: 'civFactory' } }]);
    expect(r.rejected).toEqual([]);
    expect(w.countries[1].stock.iron).toBe(10_000_000 - 60_000); // 鉄 60 をはじめに払った
    expect(w.buildJobs).toHaveLength(1);
    days(w, 99);
    expect(w.map.hex.building[h]).toBe(0);
    days(w, 2);
    expect(w.map.hex.building[h]).toBe(buildingId('civFactory'));
    expect(w.buildJobs).toHaveLength(0);
  });

  it('同時に進むのは建設力の数まで (首都 2 + 都市 2 = 4)', () => {
    const w = rich();
    expect(buildPower(w, 1)).toBe(4);
    const cmds = [0, 1, 2, 3, 4, 5].map((k) => ({
      country: 1,
      seq: k,
      cmd: { kind: 'build' as const, hex: hexAt(w.map, 8 + k, 8), building: 'trainingGround' },
    }));
    days(w, 61, cmds);
    const built = [0, 1, 2, 3, 4, 5].filter((k) => w.map.hex.building[hexAt(w.map, 8 + k, 8)]);
    expect(built).toEqual([0, 1, 2, 3]);
    days(w, 60);
    expect([4, 5].every((k) => w.map.hex.building[hexAt(w.map, 8 + k, 8)])).toBe(true);
  });

  it('道路・鉄道は辺で引く (両側のマスにつながりが出る)。山は道路の費用 ×3', () => {
    const w = rich();
    const a = hexAt(w.map, 10, 10);
    const b = hexAt(w.map, 11, 10);
    expect(canBuildEdge(w, 1, a, hexAt(w.map, 14, 10), 'rail').reason).toMatch(/となり/);
    days(w, 26, [{ country: 1, seq: 1, cmd: { kind: 'buildEdge', hexA: a, hexB: b, edge: 'rail' } }]);
    expect(w.map.hex.rails[a]).not.toBe(0);
    expect(w.map.hex.rails[b]).not.toBe(0);
    expect(canBuildEdge(w, 1, a, b, 'rail').reason).toMatch(/もう鉄道/);
    w.map.hex.terrain[b] = TERRAIN.mountain;
    expect(canBuildEdge(w, 1, a, b, 'road').cost).toEqual({ money: 90 });
    const plan = planEdges(w, 1, [hexAt(w.map, 10, 11), hexAt(w.map, 11, 11), hexAt(w.map, 13, 11)], 'road');
    expect(plan).toMatchObject({ ok: false, badIndex: 1 });
  });

  it('壊れ度のぶん働きが落ち、直すと戻る。占領した時点で壊れ度 +50', () => {
    const w = rich();
    const h = hexAt(w.map, 30, 6);
    w.map.hex.building[h] = buildingId('civFactory');
    occupy(w, h, 2, newChanges());
    expect(w.map.hex.buildingDamage[h]).toBe(50);
    // 国 2 が支配: 国 1 は直せない
    expect(step(w, [{ country: 1, seq: 1, cmd: { kind: 'repair', hex: h } }]).rejected[0]?.reason).toMatch(
      /支配/,
    );
    occupy(w, h, 1, newChanges());
    days(w, 31, [{ country: 1, seq: 2, cmd: { kind: 'repair', hex: h } }]);
    expect(w.map.hex.buildingDamage[h]).toBe(0);
  });

  it('町を建てると町に (建設力 +1)、その上に都市', () => {
    const w = rich();
    const h = hexAt(w.map, 14, 14);
    days(w, 181, [{ country: 1, seq: 1, cmd: { kind: 'build', hex: h, building: 'town' } }]);
    expect(w.map.hex.site[h]).toBe(SITE.town);
    expect(buildPower(w, 1)).toBe(5);
    expect(canBuildAt(w, 1, h, 'city').ok).toBe(true);
  });
});
