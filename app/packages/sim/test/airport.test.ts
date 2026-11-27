// 空港は一直線の 3 マス (21:46 ユーザーの決定、GAME_RULES 4 章)
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { TERRAIN } from '@game/data';
import {
  airportHexes,
  airportWork,
  buildingId,
  canBuildAt,
  economyDay,
  hexAt,
  step,
  setBuildDaysMul,
} from '../src/index';
import { testWorld } from './helpers';

const rich = () => {
  const w = testWorld();
  w.countries[1].stock.money = 100_000_000;
  w.countries[1].stock.iron = 10_000_000;
  w.countries[1].stock.oil = 10_000_000;
  return w;
};

// 表の日数そのものを確かめるので、建設の日数の倍率 (11/13 ユーザー「1/20」) は 1 にして回す
beforeAll(() => setBuildDaysMul(1000));
afterAll(() => setBuildDaysMul());

describe('空港 (3 マス)', () => {
  it('向き 3 通り。3 マスとも空いた自国の平地か砂漠 (22:08)。山・森などは不可', () => {
    const w = rich();
    const c = hexAt(w.map, 20, 10);
    expect(canBuildAt(w, 1, c, 'airport', 0)).toMatchObject({
      ok: true,
      cost: { money: 1200, iron: 100 },
      days: 90,
    });
    const [a] = airportHexes(w, c, 1);
    w.map.hex.terrain[a] = TERRAIN.mountain;
    expect(canBuildAt(w, 1, c, 'airport', 1).reason).toMatch(/平地か砂漠/);
    w.map.hex.terrain[a] = TERRAIN.forest;
    expect(canBuildAt(w, 1, c, 'airport', 1).reason).toMatch(/平地か砂漠/);
    w.map.hex.terrain[a] = TERRAIN.desert;
    expect(canBuildAt(w, 1, c, 'airport', 1).ok).toBe(true);
    const [, , b] = airportHexes(w, c, 2);
    w.map.hex.building[b] = buildingId('civFactory');
    expect(canBuildAt(w, 1, c, 'airport', 2).reason).toMatch(/もう建物/);
    expect(canBuildAt(w, 1, hexAt(w.map, 49, 10), 'airport', 0).reason).toMatch(/自国/); // 端が国 2
  });

  it('建てると 3 マスとも空港。1 マスでも敵が支配したら誰も使えない (維持もなし)', () => {
    const w = rich();
    const c = hexAt(w.map, 20, 10);
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'build', hex: c, building: 'airport', dir: 0 } }]);
    for (let t = 0; t < 24 * 91; t++) step(w);
    const hs = airportHexes(w, c, 0);
    expect(hs.every((h) => w.map.hex.building[h] === buildingId('airport'))).toBe(true);
    expect(w.bigBuildings).toEqual([{ key: 'airport', hex: c, rot: 0 }]);
    expect(airportWork(w, w.bigBuildings[0], 1)).toBe(1000);
    w.map.hex.buildingDamage[hs[0]] = 60;
    expect(airportWork(w, w.bigBuildings[0], 1)).toBe(800);
    expect(economyDay(w, 1).out.oil).toBe(1000);
    w.map.hex.controller[hs[2]] = 2;
    expect(airportWork(w, w.bigBuildings[0], 1)).toBe(0);
    expect(economyDay(w, 1).out.oil ?? 0).toBe(0);
    // 壊すと 3 マスまとめて消える
    w.map.hex.controller[hs[2]] = 1;
    step(w, [{ country: 1, seq: 2, cmd: { kind: 'demolish', hex: hs[2], what: 'building' } }]);
    expect(hs.every((h) => w.map.hex.building[h] === 0)).toBe(true);
    expect(w.bigBuildings).toEqual([]);
  });
});
