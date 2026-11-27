// 空港でも飛び地を本土扱いに (11/14 ユーザー「飛行場とかいける？」→「置いて」)
import { describe, expect, it } from 'vitest';
import { airportHexes, buildingId, exclaveDay, hexAt, type World } from '../src/index';
import { testWorld } from './helpers';

/** 列 30〜69 を無主地に、列 40〜44 の行 18〜22 を国 1 の飛び地に */
function world(): World {
  const w = testWorld();
  for (let y = 0; y < w.map.height; y++)
    for (let x = 30; x < 70; x++) {
      const h = hexAt(w.map, x, y);
      const ex = x >= 40 && x <= 44 && y >= 18 && y <= 22;
      w.map.hex.owner[h] = ex ? 1 : 0;
      w.map.hex.controller[h] = ex ? 1 : 0;
    }
  return w;
}
function airport(w: World, c: number) {
  for (const h of airportHexes(w, c, 0)) w.map.hex.building[h] = buildingId('airport');
  w.bigBuildings.push({ key: 'airport', hex: c, rot: 0 });
  w.bigBuildings.sort((a, b) => a.hex - b.hex);
}

describe('空港で飛び地をつなぐ', () => {
  it('飛び地と本土の両方に使える空港があれば本土扱い。片方だけ・壊れた・敵に 1 マス取られたら飛び地', () => {
    const w = world();
    exclaveDay(w, 1);
    expect(w.countries[1].exclave?.length).toBe(25);
    const exA = hexAt(w.map, 41, 20);
    airport(w, exA);
    exclaveDay(w, 1);
    expect(w.countries[1].exclave?.length).toBe(25); // 本土に空港がない
    const mainA = hexAt(w.map, 10, 10);
    airport(w, mainA);
    exclaveDay(w, 1);
    expect(w.countries[1].exclave).toBeUndefined();
    // 飛び地の空港が全部壊れた
    const hs = airportHexes(w, exA, 0);
    for (const h of hs) w.map.hex.buildingDamage[h] = 100;
    exclaveDay(w, 1);
    expect(w.countries[1].exclave?.length).toBe(25);
    for (const h of hs) w.map.hex.buildingDamage[h] = 0;
    // 本土の空港の 1 マスを敵が支配
    w.map.hex.controller[airportHexes(w, mainA, 0)[1]] = 2;
    exclaveDay(w, 1);
    expect(w.countries[1].exclave?.length).toBe(25);
  });
});
