// NAV-05 (11/12 22:23 設計部): 段階 1 の簡単な輸送 (`sea` の命令で港から自分で海を渡る) は 2b で消した。
// 海を渡るのは輸送船団 (loadShip → shipMove → landShip) だけ。古い保存で `sea` の途中の部隊は、読み込んだときに着く先へ上陸させる
import { describe, expect, it } from 'vitest';
import { TERRAIN, unitTypeByKey } from '@game/data';
import {
  SITE,
  b2,
  deserialize,
  isWaterHex,
  neighbors,
  serialize,
  step,
  type Ship,
  type World,
} from '../src/index';
import { addUnit, hexAt, prepareWorld, setWar, testWorld } from './helpers';

/** 列 40〜59 が海 (59 だけ浅い海)。国 1 の港 (39, 20)、国 2 の岸 (60, 20) */
function seaWorld(): World {
  const w = testWorld();
  for (let y = 0; y < w.map.height; y++)
    for (let x = 40; x < 60; x++)
      w.map.hex.terrain[hexAt(w.map, x, y)] = x === 59 ? TERRAIN.shallowSea : TERRAIN.deepSea;
  w.map.hex.site[hexAt(w.map, 39, 20)] = SITE.town;
  setWar(w, 1, 2);
  prepareWorld(w);
  return w;
}
/** h のとなりの海のマス (番号の小さい順) */
function seaNeighbors(w: World, h: number): number[] {
  const nb: number[] = [];
  neighbors(w.map, h, nb);
  return nb.filter((x) => x >= 0 && isWaterHex(w, x)).sort((a, b) => a - b);
}
function convoy(w: World, hex: number): Ship {
  const s = b2(w);
  const x: Ship = {
    id: s.nextId++,
    country: 1,
    type: unitTypeByKey.convoy.id,
    hex,
    strength: 100000,
    order: { kind: 'idle' },
    path: [],
    moveProgress: 0,
    retreating: false,
    chasedUntil: -1,
    cargo: [],
    exp: 100,
  };
  s.ships.push(x);
  return x;
}

describe('NAV-05 段階 1 の簡単な輸送 sea は消した', () => {
  it('sea の命令は受け付けない (部隊は港のまま)', () => {
    const w = seaWorld();
    const port = hexAt(w.map, 39, 20);
    const u = addUnit(w, 1, 'infantry', port);
    const cmd = { kind: 'sea', unitIds: [u.id], target: hexAt(w.map, 60, 20) } as never;
    const r = step(w, [{ country: 1, seq: 1, cmd }]);
    expect(r.rejected).toHaveLength(1);
    expect(r.rejected[0].kind).toBe('sea');
    for (let t = 0; t < 24; t++) step(w);
    const v = w.units.get(u.id)!;
    expect(v.atSea).toBe(false);
    expect(v.hex).toBe(port);
    expect(v.order.kind).toBe('idle');
  });

  it('輸送船団からの上陸: 上陸先に敵がいれば、攻撃 −50% の戦い (amphibious)', () => {
    const w = seaWorld();
    const spot = hexAt(w.map, 59, 20);
    const beach = hexAt(w.map, 60, 20);
    addUnit(w, 2, 'infantry', beach);
    const s = convoy(w, spot);
    const u = addUnit(w, 1, 'infantry', spot, { atSea: true });
    s.cargo.push(u.id);
    const r = step(w, [{ country: 1, seq: 1, cmd: { kind: 'landShip', shipId: s.id, target: beach } }]);
    expect(r.rejected).toEqual([]);
    let t = 0;
    while (w.battles.length === 0 && t++ < 24 * 5) step(w);
    expect(w.battles.length).toBe(1);
    expect(w.battles[0].amphibious).toBe(true);
  });

  it('古い保存で sea の途中 (海の真ん中) の部隊は、読み込むと着く先のとなりの海へ移り、上陸して占領する', () => {
    const w = seaWorld();
    const beach = hexAt(w.map, 60, 20);
    const mid = hexAt(w.map, 48, 20);
    // 段階 1 の形: 海の上で、残りの海の道 + 上がる陸のマス
    const path = [];
    for (let x = 49; x <= 60; x++) path.push(hexAt(w.map, x, 20));
    const u = addUnit(w, 1, 'infantry', mid, { atSea: true, order: { kind: 'sea', target: beach }, path });
    // 港を出る前 (まだ陸の上) の部隊も
    const port = hexAt(w.map, 39, 20);
    const v = addUnit(w, 1, 'infantry', port, {
      order: { kind: 'sea', target: beach },
      path: [hexAt(w.map, 40, 20), ...path],
    });
    const w2 = deserialize(serialize(w));
    for (const id of [u.id, v.id]) {
      const x = w2.units.get(id)!;
      expect(x.atSea).toBe(true);
      expect(x.path).toEqual([beach]);
      expect(x.hex).toBe(seaNeighbors(w, beach)[0]); // 着く先のとなりの海 (番号のいちばん小さいマス)
    }
    let t = 0;
    while ((w2.units.get(u.id)!.atSea || w2.units.get(v.id)!.atSea) && t++ < 24 * 5) step(w2);
    expect(w2.units.get(u.id)!.hex).toBe(beach);
    expect(w2.units.get(v.id)!.hex).toBe(beach);
    expect(w2.map.hex.controller[beach]).toBe(1);
  });

  it('輸送船団から上陸している途中の部隊は、保存して読み込んでもそのまま', () => {
    const w = seaWorld();
    const beach = hexAt(w.map, 60, 20);
    const spot = seaNeighbors(w, beach).at(-1)!;
    const u = addUnit(w, 1, 'infantry', spot, {
      atSea: true,
      order: { kind: 'sea', target: beach },
      path: [beach],
    });
    const w2 = deserialize(serialize(w));
    const x = w2.units.get(u.id)!;
    expect(x.hex).toBe(spot);
    expect(x.path).toEqual([beach]);
    expect(x.atSea).toBe(true);
  });
});
