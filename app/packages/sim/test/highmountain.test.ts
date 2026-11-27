// 高山 (地形 12、22:01): 陸の部隊は入れない・補給も通らない・領土のマス数に数えない
import { describe, expect, it } from 'vitest';
import { TERRAIN } from '@game/data';
import { canBuildAt, canEnter, computeSupply, hexAt, unitCapOf } from '../src/index';
import { testWorld } from './helpers';

describe('高山', () => {
  it('部隊は入れない。建物も置けない。補給も通らない', () => {
    const w = testWorld();
    const h = hexAt(w.map, 10, 10);
    w.map.hex.terrain[h] = TERRAIN.highMountain;
    expect(canEnter(w, 1, h, true)).toBe(false);
    w.countries[1].stock.money = 10_000_000;
    w.countries[1].stock.iron = 1_000_000;
    expect(canBuildAt(w, 1, h, 'civFactory').ok).toBe(false);
    // 縦 1 列を高山にすると、その向こうは囲まれた (25%)
    const w2 = testWorld();
    for (let y = 0; y < w2.map.height; y++) w2.map.hex.terrain[hexAt(w2.map, 20, y)] = TERRAIN.highMountain;
    computeSupply(w2, 1);
    expect(w2.supply[hexAt(w2.map, 30, 12)]).toBe(25);
  });

  it('持ち主はあっても領土のマス数に数えない (部隊の上限)', () => {
    const w = testWorld();
    const before = unitCapOf(w, 1).territory;
    for (let x = 10; x < 20; x++) w.map.hex.terrain[hexAt(w.map, x, 5)] = TERRAIN.highMountain;
    expect(unitCapOf(w, 1).territory).toBe(before - 10);
  });
});
