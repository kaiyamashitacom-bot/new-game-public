// S2-30 霧と監視塔 (GAME_RULES 10 章「視界」・5 章「部隊の視界」・4 章「監視塔」)
import { describe, expect, it } from 'vitest';
import { TERRAIN } from '@game/data';
import {
  SITE,
  buildingId,
  distance,
  hexAt,
  unitVisibleTo,
  visibleHexes,
  visibleBattles,
  visibleUnits,
  aiOperations,
  Occupancy,
  watchtowerRadius,
  type World,
} from '../src/index';
import { addUnit, setWar, testWorld } from './helpers';

/** 国 1 を左の 2 マスだけにして (首都の町も外す)、ほかは国 2 の世界 */
function open(): World {
  const w = testWorld({ split: 2 });
  for (const c of [w.countries[1].capital, w.countries[2].capital]) w.map.hex.site[c] = SITE.none;
  return w;
}
/** h から一直線 (東) に k マス先 */
const east = (w: World, h: number, k: number) => hexAt(w.map, xOf(w, h) + k, yOf(w, h));
const xOf = (w: World, h: number) => {
  for (let y = 0; y < w.map.height; y++)
    for (let x = 0; x < w.map.width; x++) if (hexAt(w.map, x, y) === h) return x;
  return -1;
};
const yOf = (w: World, h: number) => {
  for (let y = 0; y < w.map.height; y++)
    for (let x = 0; x < w.map.width; x++) if (hexAt(w.map, x, y) === h) return y;
  return -1;
};
/** 東へ何マス先まで見えるか */
function reachEast(w: World, from: number): number {
  const m = visibleHexes(w, 1);
  let k = 0;
  while (m[east(w, from, k + 1)]) k++;
  return k;
}

describe('S2-30 霧と監視塔', () => {
  it('(2) 平地の監視塔は 6、山の監視塔は 8 (+2)、高山のとなりの山は 9。壊れ度 50% で半分', () => {
    const w = open();
    const h = hexAt(w.map, 30, 20);
    w.map.hex.owner[h] = w.map.hex.controller[h] = 1;
    w.map.hex.building[h] = buildingId('watchtower');
    expect(watchtowerRadius(w, h)).toBe(6);
    expect(reachEast(w, h)).toBe(6);
    w.map.hex.terrain[h] = TERRAIN.mountain;
    expect(watchtowerRadius(w, h)).toBe(8);
    w.map.hex.terrain[hexAt(w.map, 29, 20)] = TERRAIN.highMountain;
    expect(watchtowerRadius(w, h)).toBe(9);
    w.map.hex.buildingDamage[h] = 50;
    expect(watchtowerRadius(w, h)).toBe(4);
  });

  it("(2') 装甲車がなければ 騎兵 4・歩兵 2・中戦車 1、森にいる歩兵は 1、丘の歩兵は 3", () => {
    const at = (key: string, terrain: number = TERRAIN.plain) => {
      const w = open();
      const h = hexAt(w.map, 30, 20);
      w.map.hex.terrain[h] = terrain;
      addUnit(w, 1, key, h);
      return reachEast(w, h);
    };
    expect(at('cavalry')).toBe(4);
    expect(at('infantry')).toBe(2);
    expect(at('mediumTank')).toBe(1);
    expect(at('infantry', TERRAIN.forest)).toBe(1);
    expect(at('infantry', TERRAIN.hill)).toBe(3);
  });

  it("(2'') 高山の向こうのマスは、半径の中でも見えない", () => {
    const w = open();
    const h = hexAt(w.map, 30, 20);
    w.map.hex.owner[h] = w.map.hex.controller[h] = 1;
    w.map.hex.building[h] = buildingId('watchtower');
    w.map.hex.terrain[east(w, h, 2)] = TERRAIN.highMountain;
    const m = visibleHexes(w, 1);
    expect(m[east(w, h, 1)]).toBeGreaterThan(0);
    expect(m[east(w, h, 2)]).toBeGreaterThan(0); // 高山そのものは見える
    expect(m[east(w, h, 3)]).toBe(0);
    expect(m[east(w, h, 5)]).toBe(0);
    // 一直線にかからない向き (西) は 6 まで
    expect(m[hexAt(w.map, 24, 20)]).toBeGreaterThan(0);
  });

  it('(1) 霧の中の敵の部隊は見えない。森・山・都市に隠れた敵は となりか監視塔からだけ。戦っている相手はいつも見える', () => {
    const w = open();
    const me = addUnit(w, 1, 'cavalry', hexAt(w.map, 30, 20));
    const far = addUnit(w, 2, 'infantry', hexAt(w.map, 40, 20));
    const near = addUnit(w, 2, 'infantry', hexAt(w.map, 32, 20));
    const hid = addUnit(w, 2, 'infantry', hexAt(w.map, 33, 20));
    w.map.hex.terrain[hid.hex] = TERRAIN.forest;
    const adj = addUnit(w, 2, 'infantry', hexAt(w.map, 31, 20));
    w.map.hex.terrain[adj.hex] = TERRAIN.forest;
    expect(distance(w.map, me.hex, hid.hex)).toBe(3);
    const m = visibleHexes(w, 1);
    expect(unitVisibleTo(w, 1, far, m)).toBe(false);
    expect(unitVisibleTo(w, 1, near, m)).toBe(true);
    expect(unitVisibleTo(w, 1, hid, m)).toBe(false);
    expect(unitVisibleTo(w, 1, adj, m)).toBe(true);
    expect(visibleUnits(w, 1)).toEqual([me.id, near.id, adj.id].sort((a, b) => a - b));
    // 戦っている相手 (戦場のとなり) は霧の中でも見える
    w.battles.push({ id: 1, hex: far.hex, attacker: 1, defender: 2, startTick: 0, amphibious: false });
    expect(unitVisibleTo(w, 1, far, visibleHexes(w, 1))).toBe(true);
  });

  it('町 2・都市 3・国境の外 1 が見える。同じ世界なら同じ答え', () => {
    const w = open();
    const t = hexAt(w.map, 1, 20);
    w.map.hex.site[t] = SITE.city;
    const m = visibleHexes(w, 1);
    expect(m[hexAt(w.map, 4, 20)]).toBeGreaterThan(0); // 都市から 3
    expect(m[hexAt(w.map, 5, 20)]).toBe(0);
    expect(m[hexAt(w.map, 2, 5)]).toBe(1); // 国境の外 1
    expect(m[hexAt(w.map, 3, 5)]).toBe(0);
    expect([...visibleHexes(w, 1)]).toEqual([...m]);
  });

  it('F2: 見せる戦場は 自分の戦場 (数値まで) と 見えているマスの戦場 (予想まで) だけ', () => {
    const w = open();
    addUnit(w, 1, 'cavalry', hexAt(w.map, 30, 20));
    w.battles.push(
      { id: 1, hex: hexAt(w.map, 60, 30), attacker: 1, defender: 2, startTick: 0, amphibious: false },
      { id: 2, hex: hexAt(w.map, 32, 20), attacker: 2, defender: 3, startTick: 0, amphibious: false },
      { id: 3, hex: hexAt(w.map, 80, 40), attacker: 2, defender: 3, startTick: 0, amphibious: false },
    );
    expect(visibleBattles(w, 1).map((x) => [x.battle.id, x.full])).toEqual([
      [1, true],
      [2, false],
    ]);
  });

  it('F1: コンピューターは霧の中の敵の部隊を前線の脅威に数えない (運ぶ形の世界)', () => {
    const threat = (forest: boolean) => {
      const w = testWorld();
      w.logistics = true;
      w.countries[1].isPlayer = false;
      setWar(w, 1, 2);
      const n = hexAt(w.map, 50, 10);
      if (forest) w.map.hex.terrain[n] = TERRAIN.forest;
      addUnit(w, 2, 'infantry', n);
      const scan = aiOperations(w, new Occupancy(w), 1, new Set());
      return scan.warFront.get(hexAt(w.map, 49, 10));
    };
    expect(threat(false)).toBe(3); // 1 + 歩兵の幅 2
    expect(threat(true)).toBe(1); // 森の中の敵は となりに自分の部隊がいないと見えない
  });
});
