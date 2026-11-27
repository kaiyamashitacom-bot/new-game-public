// 制海権 (S6-01) の前と後で、海の戦争のない世界の指紋が変わらない (古い保存は「何もない」で読む。制海は保存に入れない)
// 下の指紋は、制海権を入れる前の sim で同じ場面を回して取った値 (main 1a09397。11/16 総合受付: STAGE6 の植民地・協約連盟の枝でルールが変わったので、まとめる直前の main 3ad8298 の値に取り直した。そのあと段階 5 の景気・世界の出来事 (feat/stage5d) でも動くので da61093 の値に。止めた世界の指紋 15261519 は前と同じ)
import { describe, expect, it } from 'vitest';
import { TERRAIN, unitTypeByKey } from '@game/data';
import {
  b2,
  buildingId,
  deserialize,
  orderShipMove,
  serialize,
  stateHash,
  step,
  type Ship,
  type World,
} from '../src/index';
import { addUnit, hexAt, prepareWorld, setWar, testWorld } from './helpers';

function ship(w: World, c: number, key: string, hex: number): Ship {
  const s = b2(w);
  const x: Ship = {
    id: s.nextId++,
    country: c,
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

/** 列 30〜69 が海。国 1 の島 (列 48〜51・行 18〜22) と港 3 つ (海の道ができる) */
function seaWorld(): World {
  const w = testWorld();
  const hx = w.map.hex;
  for (let y = 0; y < w.map.height; y++)
    for (let x = 30; x < 70; x++) {
      const h = hexAt(w.map, x, y);
      hx.terrain[h] = TERRAIN.deepSea;
      hx.owner[h] = 0;
      hx.controller[h] = 0;
    }
  for (let y = 18; y <= 22; y++)
    for (let x = 48; x <= 51; x++) {
      const h = hexAt(w.map, x, y);
      hx.terrain[h] = TERRAIN.plain;
      hx.owner[h] = 1;
      hx.controller[h] = 1;
    }
  for (const [x, y] of [
    [29, 12],
    [48, 20],
    [70, 20],
  ])
    hx.building[hexAt(w.map, x, y)] = buildingId('port');
  for (const c of [1, 2]) {
    w.countries[c].stock.money = 1_000_000_000;
    w.countries[c].stock.oil = 1_000_000_000;
  }
  return w;
}

const run = (w: World, days: number) => {
  for (let t = 0; t < days * 24; t++) step(w);
};

describe('制海権 (S6-01): 海の戦争のない世界の指紋は前と同じ', () => {
  it('平和な 2 国の艦 (戦艦・巡洋艦・駆逐艦・潜水艦・輸送船団) が動く世界', () => {
    const w = seaWorld();
    prepareWorld(w);
    ship(w, 1, 'battleship', hexAt(w.map, 35, 10));
    ship(w, 1, 'heavyCruiser', hexAt(w.map, 36, 10));
    ship(w, 1, 'lightCruiser', hexAt(w.map, 40, 30));
    ship(w, 1, 'convoy', hexAt(w.map, 31, 12));
    ship(w, 2, 'destroyer', hexAt(w.map, 65, 20));
    ship(w, 2, 'submarine', hexAt(w.map, 60, 40));
    ship(w, 2, 'carrier', hexAt(w.map, 66, 5));
    orderShipMove(w, 1, [1], hexAt(w.map, 60, 20));
    orderShipMove(w, 2, [5], hexAt(w.map, 32, 14));
    run(w, 4);
    expect(b2(w).ships[0].hex).not.toBe(hexAt(w.map, 35, 10)); // 動いた
    expect(stateHash(w)).toBe(HASH_PEACE);
    expect(stateHash(deserialize(serialize(w)))).toBe(HASH_PEACE);
  });

  it('陸だけの戦争 (艦のない世界)', () => {
    const w = testWorld();
    setWar(w, 1, 2);
    prepareWorld(w);
    for (let i = 0; i < 3; i++) addUnit(w, 1, 'infantry', hexAt(w.map, 49, 12 + i));
    for (let i = 0; i < 2; i++) addUnit(w, 2, 'infantry', hexAt(w.map, 50, 12 + i));
    for (const u of w.units.values())
      if (u.country === 1) {
        u.order = { kind: 'attack', target: hexAt(w.map, 50, 12) };
        u.path = [hexAt(w.map, 50, 12)];
      }
    let fought = false;
    for (let t = 0; t < 3 * 24; t++) {
      step(w);
      fought ||= w.battles.length > 0;
    }
    expect(fought).toBe(true);
    expect(stateHash(w)).toBe(HASH_LAND_WAR);
  });
});

const HASH_PEACE = '2def89dc';
const HASH_LAND_WAR = '434612ec';
