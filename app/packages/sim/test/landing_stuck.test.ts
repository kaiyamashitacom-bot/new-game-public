// 11/16 遊んでいる人の知らせ「敵の領土に上陸しようとすると、師団が海の上に出たまま動けなくなる」
// 上陸がうまくいかなかった部隊 (負けた・幅 12 で入れなかった・入れないマス) は、船に戻るか近くの自国の陸へ上がる。海の上に取り残されない
import { describe, expect, it } from 'vitest';
import { TERRAIN, unitTypeByKey } from '@game/data';
import { b2, step, type CommandEnvelope, type Ship, type Unit, type World } from '../src/index';
import { addUnit, hexAt, setWar, testWorld } from './helpers';

/** 列 30〜69 を浅い海に (国 1 は 0〜29、国 2 は 70〜) */
function seaWorld(): World {
  const w = testWorld();
  for (let y = 0; y < w.map.height; y++)
    for (let x = 30; x < 70; x++) {
      const h = hexAt(w.map, x, y);
      w.map.hex.terrain[h] = TERRAIN.shallowSea;
      w.map.hex.owner[h] = 0;
      w.map.hex.controller[h] = 0;
    }
  return w;
}
function convoy(w: World, country: number, hex: number, units: Unit[]): Ship {
  const s = b2(w);
  const x: Ship = {
    id: s.nextId++,
    country,
    type: unitTypeByKey.convoy.id,
    hex,
    strength: 100000,
    order: { kind: 'idle' },
    path: [],
    moveProgress: 0,
    retreating: false,
    chasedUntil: -1,
    cargo: units.map((u) => u.id),
    exp: 100,
  };
  for (const u of units) {
    u.hex = hex;
    u.atSea = true;
  }
  s.ships.push(x);
  return x;
}
let seq = 1;
const land = (s: Ship, target: number): CommandEnvelope => ({
  country: s.country,
  seq: seq++,
  cmd: { kind: 'landShip', shipId: s.id, target },
});
/** 海の上で、船にも乗らず、上陸の途中でもない (命令できない) 部隊 */
function stranded(w: World): Unit[] {
  const aboard = new Set(b2(w).ships.flatMap((s) => s.cargo));
  return [...w.units.values()].filter(
    (u) => u.atSea && !aboard.has(u.id) && !(u.order.kind === 'sea' && u.path.length > 0),
  );
}
const run = (w: World, ticks: number, first: CommandEnvelope[] = []) => {
  for (let t = 0; t < ticks; t++) step(w, t === 0 ? first : []);
};

describe('上陸がうまくいかなかった部隊', () => {
  it('強い守りに負けた部隊は、船に戻る (もう一度上陸を命じられる)', () => {
    const w = seaWorld();
    setWar(w, 1, 2);
    const coast = hexAt(w.map, 70, 20);
    for (let i = 0; i < 5; i++) addUnit(w, 2, 'infantry', coast, { entrench: 200 });
    const inf = addUnit(w, 1, 'infantry', hexAt(w.map, 10, 10));
    const s = convoy(w, 1, hexAt(w.map, 69, 20), [inf]);
    run(w, 24 * 20, [land(s, coast)]);
    expect(w.units.has(inf.id)).toBe(true);
    expect(stranded(w)).toEqual([]);
    expect(s.cargo).toContain(inf.id);
    expect(inf.atSea).toBe(true);
    // 船に戻ったので、もう一度命じられる (自国の陸へ降ろす)
    const own = hexAt(w.map, 29, 20);
    s.hex = hexAt(w.map, 30, 20);
    inf.hex = s.hex;
    run(w, 24 * 3, [land(s, own)]);
    expect(inf.atSea).toBe(false);
    expect(inf.hex).toBe(own);
    expect(s.cargo).not.toContain(inf.id);
  });

  it('勝っても幅 12 で入れなかった部隊は、船に戻る', () => {
    const w = seaWorld();
    setWar(w, 1, 2);
    const coast = hexAt(w.map, 70, 20);
    addUnit(w, 2, 'infantry', coast, { strength: 5000, org: 1000 });
    const units = Array.from({ length: 10 }, () => addUnit(w, 1, 'infantry', hexAt(w.map, 10, 10)));
    const s = convoy(w, 1, hexAt(w.map, 69, 20), units);
    run(w, 24 * 10, [land(s, coast)]);
    expect(w.map.hex.controller[coast]).toBe(1);
    expect(stranded(w)).toEqual([]);
    const ashore = units.filter((u) => !u.atSea);
    expect(ashore.length).toBeGreaterThan(0);
    for (const u of ashore) expect(s.cargo).not.toContain(u.id);
  });

  it('入れないマス (戦争していない国) へは、船に戻る。船が離れていたら近くの自国の陸へ上がる', () => {
    const w = seaWorld();
    const coast = hexAt(w.map, 70, 20);
    const inf = addUnit(w, 1, 'infantry', hexAt(w.map, 10, 10));
    const s = convoy(w, 1, hexAt(w.map, 69, 20), [inf]);
    run(w, 24 * 2, [land(s, coast)]);
    expect(stranded(w)).toEqual([]);
    expect(s.cargo).toContain(inf.id);
    // 前の版で取り残された形 (船の積み荷から外れて、海の上で待っている)
    s.cargo = [];
    inf.order = { kind: 'hold' };
    inf.path = [];
    s.hex = hexAt(w.map, 50, 30);
    run(w, 24);
    expect(stranded(w)).toEqual([]);
    expect(inf.atSea).toBe(false);
    expect(w.map.hex.controller[inf.hex]).toBe(1);
  });
});
