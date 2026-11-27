// 艦を合わせる (11/14 ユーザー「船のスタックも解消して」)
import { describe, expect, it } from 'vitest';
import { b2, hexAt, step, type World } from '../src/index';
import { setWar, testWorld } from './helpers';
import { TERRAIN, unitTypeByKey } from '@game/data';

function sea(): World {
  const w = testWorld();
  for (let y = 0; y < w.map.height; y++)
    for (let x = 20; x < 40; x++) {
      const h = hexAt(w.map, x, y);
      w.map.hex.terrain[h] = TERRAIN.deepSea;
      w.map.hex.owner[h] = 0;
      w.map.hex.controller[h] = 0;
    }
  return w;
}
let nextId = 9000;
function ship(w: World, country: number, key: string, hex: number, strength: number, exp = 0) {
  const x = { id: nextId++, country, type: unitTypeByKey[key].id, hex, strength, order: { kind: 'idle' as const }, path: [], moveProgress: 0, retreating: false, chasedUntil: -1, cargo: [] as number[], exp };
  b2(w).ships.push(x);
  return x;
}
const cmd = (w: World, shipIds: number[], seq = 1) => step(w, [{ country: 1, seq, cmd: { kind: 'mergeShips', shipIds } }]);

describe('艦を合わせる', () => {
  it('同じマス・同じ種類を 100% まで詰める。0 になった艦は消える。経験は兵力の割合で平均', () => {
    const w = sea();
    const h = hexAt(w.map, 30, 10);
    const a = ship(w, 1, 'destroyer', h, 60000, 400);
    const b = ship(w, 1, 'destroyer', h, 30000, 100);
    const c = ship(w, 1, 'destroyer', h, 50000, 0);
    const other = ship(w, 1, 'submarine', h, 40000);
    cmd(w, [a.id, b.id, c.id, other.id]);
    const mine = b2(w).ships.filter((x) => x.country === 1);
    expect(mine.map((x) => x.strength).sort((p, q) => p - q)).toEqual([40000, 40000, 100000]);
    expect(a.strength).toBe(100000);
    expect(a.exp).toBe(270); // b の 30000 (経験 100) → a は 300、c の 10000 (経験 0) → 270
    expect(b2(w).ships.includes(b)).toBe(false);
    expect(mine.includes(other)).toBe(true);
  });

  it('積んでいる艦・別のマス・戦争の相手が近い艦は合わせない', () => {
    const w = sea();
    const h = hexAt(w.map, 30, 10);
    const a = ship(w, 1, 'convoy', h, 50000);
    const b = ship(w, 1, 'convoy', h, 50000);
    a.cargo.push(1);
    cmd(w, [a.id, b.id]);
    expect(b2(w).ships.length).toBe(2);
    a.cargo = [];
    const far = ship(w, 1, 'convoy', hexAt(w.map, 35, 10), 50000);
    cmd(w, [b.id, far.id], 2);
    expect(b2(w).ships.length).toBe(3);
    setWar(w, 1, 2);
    ship(w, 2, 'destroyer', hexAt(w.map, 31, 10), 100000);
    cmd(w, [a.id, b.id], 3);
    expect(b2(w).ships.filter((x) => x.country === 1).length).toBe(3);
  });
});
