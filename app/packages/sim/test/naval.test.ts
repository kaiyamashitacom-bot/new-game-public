// S2-22 海の部隊の済んだ形: 海戦の目安 4 行 (sea_ratio.py ±0.3 日・勝つ側)、潜水艦と輸送船団、上陸、海の道
import { describe, expect, it } from 'vitest';
import { TERRAIN, unitTypeByKey } from '@game/data';
import { b2, navalTick, newChanges, researchOf, stateHash, step, type Ship, type World } from '../src/index';
import { shipsView } from '../src/naval';
import { addUnit, hexAt, setWar, testWorld } from './helpers';

/** 列 30〜69 を海にする (深い海。shallow なら浅い海) */
function seaWorld(shallow = false): World {
  const w = testWorld();
  for (let y = 0; y < w.map.height; y++)
    for (let x = 30; x < 70; x++)
      w.map.hex.terrain[hexAt(w.map, x, y)] = shallow ? TERRAIN.shallowSea : TERRAIN.deepSea;
  setWar(w, 1, 2);
  return w;
}
function ship(w: World, country: number, key: string, hex: number): Ship {
  const s = b2(w);
  const x: Ship = {
    id: s.nextId++,
    country,
    type: unitTypeByKey[key].id,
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
/** A は (49, 20)、B は (50, 20)。片方が全部退く・沈むまでの日数 (水上艦どうしはいつも見える、DQB1) */
function fight(a: string[], b: string[]) {
  return fight0(a, b);
}
function fight0(a: string[], b: string[]) {
  const w = seaWorld();
  const A = a.map((k) => ship(w, 1, k, hexAt(w.map, 49, 20)));
  const B = b.map((k) => ship(w, 2, k, hexAt(w.map, 50, 20)));
  const live = (xs: Ship[]) => xs.filter((x) => x.strength > 0 && !x.retreating);
  for (let t = 1; t <= 2000; t++) {
    navalTick(w, newChanges());
    w.tick++;
    if (!live(A).length || !live(B).length)
      return {
        days: t / 24,
        win: live(A).length ? 'A' : 'B',
        a: A.map((x) => Math.round(x.strength / 1000)),
        b: B.map((x) => Math.round(x.strength / 1000)),
      };
  }
  return { days: -1, win: '-', a: [], b: [] };
}

describe('S2-22 海の戦い', () => {
  const rows: [string, string[], string[], number, string][] = [
    ['戦艦 2 対 戦艦 2 (引き分け)', ['battleship', 'battleship'], ['battleship', 'battleship'], 3.708, 'B'],
    [
      '戦艦 1 対 駆逐艦戦隊 4',
      ['battleship'],
      ['destroyer', 'destroyer', 'destroyer', 'destroyer'],
      1.417,
      'A',
    ],
    [
      '重巡 2 対 軽巡 3',
      ['heavyCruiser', 'heavyCruiser'],
      ['lightCruiser', 'lightCruiser', 'lightCruiser'],
      2.875,
      'A',
    ],
    [
      '戦艦 1・駆逐 2 対 重巡 2・駆逐 2',
      ['battleship', 'destroyer', 'destroyer'],
      ['heavyCruiser', 'heavyCruiser', 'destroyer', 'destroyer'],
      2.625,
      'A',
    ],
  ];
  for (const [name, a, b, days, win] of rows)
    it(`${name}: ${days.toFixed(1)} 日・${win}`, () => {
      const r = fight(a, b);
      expect(r.win).toBe(win);
      expect(Math.abs(r.days - days)).toBeLessThanOrEqual(0.3);
    });

  it('戦艦 2 対 2 は両方 30% 前後で退く、戦艦 1 対 駆逐 4 は戦艦が 89% 前後', () => {
    const r = fight(['battleship', 'battleship'], ['battleship', 'battleship']);
    for (const v of [...r.a, ...r.b]) expect(Math.abs(v - 30)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(fight(['battleship'], ['destroyer', 'destroyer', 'destroyer', 'destroyer']).a[0] - 89),
    ).toBeLessThanOrEqual(1);
  });

  it('深い海の潜水艦 (隠密 24 × 1.1 = 26) は駆逐艦 3 戦隊 + レーダーで見つかり、2 戦隊では見つからない (DQB1)', () => {
    const run = (n: number) => {
      const w = seaWorld();
      researchOf(w.countries[1]).done.push('radio', 'radar');
      const sub = ship(w, 2, 'submarine', hexAt(w.map, 50, 20));
      for (let i = 0; i < n; i++) ship(w, 1, 'destroyer', hexAt(w.map, 49, 20));
      for (let t = 0; t < 24; t++) {
        navalTick(w, newChanges());
        w.tick++;
      }
      return sub.strength;
    };
    expect(run(2)).toBe(100000);
    expect(run(3)).toBeLessThan(100000);
  });

  it('潜水艦は駆逐艦のいない輸送船団を沈め、駆逐艦がいると見つかって撃たれる', () => {
    // 浅い海: 潜水艦の隠密 24 × 0.75 = 18
    const w = seaWorld(true);
    const sub = ship(w, 2, 'submarine', hexAt(w.map, 50, 20));
    const conv = ship(w, 1, 'convoy', hexAt(w.map, 49, 20));
    const inf = addUnit(w, 1, 'infantry', conv.hex, { atSea: true });
    conv.cargo.push(inf.id);
    for (let t = 0; t < 24 * 5 && b2(w).ships.includes(conv); t++) {
      navalTick(w, newChanges());
      w.tick++;
    }
    expect(b2(w).ships.includes(conv) && conv.strength > 0 && !conv.retreating).toBe(false);
    expect(sub.strength).toBe(100000); // 見つからないので撃たれない

    const w2 = seaWorld(true);
    researchOf(w2.countries[1]).done.push('radio', 'radar');
    const sub2 = ship(w2, 2, 'submarine', hexAt(w2.map, 50, 20));
    ship(w2, 1, 'convoy', hexAt(w2.map, 49, 20));
    ship(w2, 1, 'destroyer', hexAt(w2.map, 49, 20));
    ship(w2, 1, 'destroyer', hexAt(w2.map, 49, 20));
    for (let t = 0; t < 24; t++) {
      navalTick(w2, newChanges());
      w2.tick++;
    }
    expect(sub2.strength).toBeLessThan(100000);
  });

  it('輸送船団の上陸は浅い海のマスからだけ。上陸すると陸へ渡る', () => {
    const w = seaWorld();
    const coast = hexAt(w.map, 70, 20); // 国 2 の陸
    const deep = hexAt(w.map, 69, 20);
    const conv = ship(w, 1, 'convoy', deep);
    const inf = addUnit(w, 1, 'infantry', deep, { atSea: true });
    conv.cargo.push(inf.id);
    let r = step(w, [
      { country: 1, seq: 1, cmd: { kind: 'landShip', shipId: conv.id, target: coast } },
    ]).rejected;
    expect(r[0]?.reason).toContain('浅い海');
    w.map.hex.terrain[deep] = TERRAIN.shallowSea;
    r = step(w, [{ country: 1, seq: 1, cmd: { kind: 'landShip', shipId: conv.id, target: coast } }]).rejected;
    expect(r).toEqual([]);
    for (let t = 0; t < 24 * 60 && w.units.get(inf.id)?.atSea; t++) step(w);
    for (let t = 0; t < 24 * 40 && w.map.hex.controller[coast] !== 1; t++) step(w);
    expect(w.units.get(inf.id)?.atSea).toBe(false);
    expect(w.map.hex.controller[coast]).toBe(1);
  });

  it('輸送船団は 10 部隊まで積める (11/14: 幅でなく部隊の数)', () => {
    const w = seaWorld();
    const conv = ship(w, 1, 'convoy', hexAt(w.map, 30, 20));
    const land = hexAt(w.map, 29, 20);
    const ids = Array.from({ length: 11 }, () => addUnit(w, 1, 'infantry', land).id);
    let r = step(w, [
      { country: 1, seq: 1, cmd: { kind: 'loadShip', shipId: conv.id, unitIds: ids } },
    ]).rejected;
    expect(r[0]?.reason).toContain('10 部隊まで');
    expect(conv.cargo.length).toBe(0);
    r = step(w, [
      { country: 1, seq: 2, cmd: { kind: 'loadShip', shipId: conv.id, unitIds: ids.slice(0, 10) } },
    ]).rejected;
    expect(r).toEqual([]);
    expect(conv.cargo.length).toBe(10);
    r = step(w, [
      { country: 1, seq: 3, cmd: { kind: 'loadShip', shipId: conv.id, unitIds: [ids[10]] } },
    ]).rejected;
    expect(r[0]?.reason).toContain('10 部隊まで');
  });

  it('同じマスに重なった輸送船団の分だけ上限が増え、どの 1 隻にもまとめて積める (11/19)', () => {
    const w = seaWorld();
    const at = hexAt(w.map, 30, 20);
    const a = ship(w, 1, 'convoy', at);
    const b = ship(w, 1, 'convoy', at);
    const c = ship(w, 1, 'convoy', at);
    ship(w, 2, 'convoy', at); // ほかの国の輸送船団は足さない
    ship(w, 1, 'convoy', hexAt(w.map, 30, 22)); // ほかのマスの輸送船団も足さない
    const land = hexAt(w.map, 29, 20);
    const ids = Array.from({ length: 31 }, () => addUnit(w, 1, 'infantry', land).id);
    let r = step(w, [{ country: 1, seq: 1, cmd: { kind: 'loadShip', shipId: a.id, unitIds: ids } }]).rejected;
    expect(r[0]?.reason).toContain('30 部隊まで');
    r = step(w, [
      { country: 1, seq: 2, cmd: { kind: 'loadShip', shipId: a.id, unitIds: ids.slice(0, 25) } },
    ]).rejected;
    expect(r).toEqual([]);
    expect(a.cargo.length).toBe(25);
    expect(shipsView(w).find((x) => x.id === b.id)!.cargoRoom).toBe(5);
    r = step(w, [
      { country: 1, seq: 3, cmd: { kind: 'loadShip', shipId: c.id, unitIds: ids.slice(25, 31) } },
    ]).rejected;
    expect(r[0]?.reason).toContain('30 部隊まで');
    r = step(w, [
      { country: 1, seq: 4, cmd: { kind: 'loadShip', shipId: c.id, unitIds: ids.slice(25, 30) } },
    ]).rejected;
    expect(r).toEqual([]);
    expect(shipsView(w).find((x) => x.id === a.id)!.cargoRoom).toBe(0);
  });

  it('艦は海の道を進み (駆逐艦 45 × 3 マス/日)、同じ命令で同じ指紋', () => {
    const run = () => {
      const w = seaWorld();
      const d = ship(w, 1, 'destroyer', hexAt(w.map, 31, 5));
      step(w, [
        { country: 1, seq: 1, cmd: { kind: 'shipMove', shipIds: [d.id], target: hexAt(w.map, 31, 45) } },
      ]);
      for (let t = 0; t < 12; t++) step(w);
      return { h: stateHash(w), row: Math.floor((d.hex - hexAt(w.map, 31, 0)) / 1) };
    };
    const a = run();
    expect(a.h).toBe(run().h);
    const w = seaWorld();
    const d = ship(w, 1, 'destroyer', hexAt(w.map, 31, 5));
    step(w, [
      { country: 1, seq: 1, cmd: { kind: 'shipMove', shipIds: [d.id], target: hexAt(w.map, 31, 45) } },
    ]);
    for (let t = 0; t < 8; t++) step(w);
    expect(d.hex).toBe(hexAt(w.map, 31, 45));
  });
});
