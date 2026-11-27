import { describe, expect, it } from 'vitest';
import { TERRAIN } from '@game/data';
import { SITE, computeSupply, supplyPercent, unitCapOf } from '../src/index';
import { addUnit, hexAt, setWar, testWorld } from './helpers';

describe('S1-10 補給', () => {
  it('重さ → 強さの表 (0〜10 は 100%、10〜50 は 100%→40%、遠いと 40%)', () => {
    expect(supplyPercent(0)).toBe(100);
    expect(supplyPercent(10000)).toBe(100);
    expect(supplyPercent(30000)).toBe(70);
    expect(supplyPercent(50000)).toBe(40);
    expect(supplyPercent(90000)).toBe(40);
  });

  it('首都から距離 30 (平地) のマスで 70%、遠くてもつながっていれば 40%', () => {
    const w = testWorld();
    computeSupply(w, 1);
    expect(w.supply[hexAt(w.map, 2, 12)]).toBe(100);
    expect(w.supply[hexAt(w.map, 32, 12)]).toBe(70);
    expect(w.supply[hexAt(w.map, 49, 40)]).toBe(40);
  });

  it('町から出る補給は最大 50%', () => {
    const w = testWorld();
    w.map.hex.site[hexAt(w.map, 40, 30)] = SITE.town;
    computeSupply(w, 1);
    expect(w.supply[hexAt(w.map, 40, 30)]).toBe(50);
  });

  it('囲まれる (道がつながらない) と 25%', () => {
    const w = testWorld();
    // 国 2 の中に国 1 の飛び地
    const pocket = hexAt(w.map, 80, 30);
    w.map.hex.controller[pocket] = 1;
    computeSupply(w, 1);
    expect(w.supply[pocket]).toBe(25);
  });

  it('港どうしは海でつながる (海の向こうの飛び地にも届く)', () => {
    const w = testWorld();
    // 縦 1 列の海で国 1 を東西に分ける (列 20)
    for (let y = 0; y < w.map.height; y++) w.map.hex.terrain[hexAt(w.map, 20, y)] = TERRAIN.deepSea;
    const westPort = hexAt(w.map, 19, 12);
    const eastPort = hexAt(w.map, 21, 12);
    w.map.hex.site[westPort] = SITE.town;
    w.map.hex.site[eastPort] = SITE.town;
    computeSupply(w, 1);
    // 東側 (首都と陸でつながらない) の港のまわりにも補給が届く
    expect(w.supply[hexAt(w.map, 25, 12)]).toBeGreaterThan(25);
    // 港がないと届かない
    const w2 = testWorld();
    for (let y = 0; y < w2.map.height; y++) w2.map.hex.terrain[hexAt(w2.map, 20, y)] = TERRAIN.deepSea;
    computeSupply(w2, 1);
    expect(w2.supply[hexAt(w2.map, 25, 12)]).toBe(25);
  });

  it('段階 2 では部隊の上限はない (PRD-06): unitCapOf の cap は部隊の数と同じ', () => {
    const w = testWorld();
    expect(unitCapOf(w, 1)).toEqual({ cap: 0, territory: 2500, units: 0 });
  });

  it('補給は無主地も通れる。無主地に出た部隊は「遠い」で、囲まれた扱いにならない (N3)', () => {
    const w = testWorld();
    // 列 20〜29 を無主地に
    for (let y = 0; y < w.map.height; y++)
      for (let x = 20; x < 30; x++) {
        w.map.hex.owner[hexAt(w.map, x, y)] = 0;
        w.map.hex.controller[hexAt(w.map, x, y)] = 0;
      }
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 22, 12));
    computeSupply(w, 1);
    expect(u.supplyFood).toBeGreaterThan(250);
    // 無主地の向こうの自国のマス (列 30〜) にも届く (つながっている)
    expect(w.supply[hexAt(w.map, 35, 12)]).toBeGreaterThan(25);
  });

  it('戦争している国の陸の部隊がいるマスは、無主地でも補給が通れない。戦争していない国の部隊は止めない (DQ15)', () => {
    const make = (war: boolean) => {
      const w = testWorld();
      for (let y = 0; y < w.map.height; y++)
        for (let x = 20; x < 30; x++) {
          w.map.hex.owner[hexAt(w.map, x, y)] = 0;
          w.map.hex.controller[hexAt(w.map, x, y)] = 0;
        }
      // 無主地の列 22 を国 2 の部隊でふさぐ
      for (let y = 0; y < w.map.height; y++) addUnit(w, 2, 'infantry', hexAt(w.map, 22, y));
      if (war) setWar(w, 1, 2);
      computeSupply(w, 1);
      return w.supply[hexAt(w.map, 35, 12)];
    };
    expect(make(true)).toBe(25); // 向こう側の自国のマスは囲まれた
    expect(make(false)).toBeGreaterThan(25); // 戦争していなければ通る
  });
});
