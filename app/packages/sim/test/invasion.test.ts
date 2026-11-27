// NAV-05: コンピューターの上陸は輸送船団で (港で積む → 浅い海へ → landShip)。運ぶ形の世界
import { describe, expect, it } from 'vitest';
import { TERRAIN, unitTypeByKey } from '@game/data';
import { SITE, b2, hexAt, step, type Ship, type World } from '../src/index';
import { invasionStep, planInvasion } from '../src/ai/invasion';
import { addUnit, setWar, testWorld } from './helpers';

/** 列 30〜69 が浅い海。国 1 の港 (29, 20) (町)、国 2 の岸 (70, 20) */
function seaWorld(): World {
  const w = testWorld();
  for (let y = 0; y < w.map.height; y++)
    for (let x = 30; x < 70; x++) w.map.hex.terrain[hexAt(w.map, x, y)] = TERRAIN.shallowSea;
  w.map.hex.site[hexAt(w.map, 29, 20)] = SITE.town;
  setWar(w, 1, 2);
  w.logistics = true;
  w.countries[1].isPlayer = false;
  return w;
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

describe('NAV-05 コンピューターの上陸は輸送船団で', () => {
  it('港の部隊を積んで浅い海へ動かし、上陸先のとなりで landShip。記録 landing', () => {
    const w = seaWorld();
    const port = hexAt(w.map, 29, 20);
    const target = hexAt(w.map, 70, 20);
    const s = convoy(w, hexAt(w.map, 40, 25));
    const a = addUnit(w, 1, 'infantry', port);
    const b = addUnit(w, 1, 'infantry', port);
    expect(planInvasion(w, 1, port, target, 2)).toBe(true);
    let landed = false;
    for (let d = 0; d < 60 && !landed; d++) {
      invasionStep(w, 1, new Set());
      for (let t = 0; t < 24; t++) step(w);
      landed = w.log.some((e) => e.kind === 'landing');
    }
    expect(landed).toBe(true);
    expect(w.countries[1].invasion).toBeUndefined();
    expect(s.cargo).toHaveLength(0);
    expect([a, b].every((u) => w.units.get(u.id)?.order.kind === 'sea' || !w.units.get(u.id)?.atSea)).toBe(
      true,
    );
  });

  it('使える輸送船団がなければ計画を立てない (段階 1 の簡単な輸送 sea は使わない)', () => {
    const w = seaWorld();
    expect(planInvasion(w, 1, hexAt(w.map, 29, 20), hexAt(w.map, 70, 20), 2)).toBe(false);
  });
});
