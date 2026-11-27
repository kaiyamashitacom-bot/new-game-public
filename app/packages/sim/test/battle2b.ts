// 2b の試験の陸の戦い (combat_table.test.ts と同じ場面: 平地・補給 100%・経験の増えなし)
import { veterancyTable } from '@game/data';
import { SITE, neighbor, step, type ModelStats } from '../src/index';
import { addUnit, hexAt, prepareWorld, setWar, testWorld } from './helpers';

/** dirs = 攻める向きの数 (1〜3) */
export function battle(
  att: [string, number, ModelStats?][],
  def: [string, number, ModelStats?][],
  dirsN = 2,
): { days: number; attWin: boolean; attLoss: number } {
  const w = testWorld();
  const target = hexAt(w.map, 50, 20);
  const cap1 = hexAt(w.map, 45, 20);
  const cap2 = hexAt(w.map, 55, 20);
  for (const c of [w.countries[1].capital, w.countries[2].capital]) w.map.hex.site[c] = SITE.none;
  w.map.hex.site[cap1] = SITE.capital;
  w.map.hex.site[cap2] = SITE.capital;
  w.countries[1].capital = cap1;
  w.countries[2].capital = cap2;
  setWar(w, 1, 2);
  prepareWorld(w);
  for (const c of [w.countries[1], w.countries[2]]) c.stock.money = 1_000_000_000_000; // 維持費 (PRD-06) で弱らない
  for (const [k, n, s] of def) for (let i = 0; i < n; i++) addUnit(w, 2, k, target, s ? { stats: s } : {});
  const dirs = [3, 2, 4].slice(0, dirsN);
  let i = 0;
  const mine: number[] = [];
  for (const [k, n, s] of att)
    for (let j = 0; j < n; j++) {
      const h = neighbor(w.map, target, dirs[i++ % dirs.length]);
      mine.push(
        addUnit(w, 1, k, h, { order: { kind: 'attack', target }, path: [target], ...(s ? { stats: s } : {}) })
          .id,
      );
    }
  const V = veterancyTable as { frontPerTick: number };
  const keep = V.frontPerTick;
  V.frontPerTick = 0;
  try {
    for (let t = 1; t <= 24 * 120; t++) {
      step(w);
      for (const c of [w.countries[1], w.countries[2]]) c.reinforceTimers = {};
      for (const u of w.units.values()) u.supplyFood = u.supplyFuel = u.supplyAmmo = 1000;
      if (t > 1 && w.battles.length === 0) {
        const loss = mine.reduce((s, id) => s + (100000 - (w.units.get(id)?.strength ?? 0)), 0);
        return { days: (t - 1) / 24, attWin: w.map.hex.controller[target] === 1, attLoss: loss };
      }
    }
  } finally {
    V.frontPerTick = keep;
  }
  return { days: 999, attWin: false, attLoss: 0 };
}
