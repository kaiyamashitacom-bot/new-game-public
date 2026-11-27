// 11/16 ユーザー「同じ陸やけど本土と繋がってないところ」「広げて」: 海の道の長さの上限 600 → 1500 マス。
// 曲がりくねった海の道 (600 マスより長い) でも、本土の港と離れた港が線で結ばれる
import { describe, expect, it } from 'vitest';
import { TERRAIN, logisticsTable } from '@game/data';
import { buildingId, lanePath, seaLanesDay, type World } from '../src/index';
import { hexAt, testWorld } from './helpers';

/** 100 × 50 の陸に、行 2・4・…・22 の海の帯を左右の端で互い違いにつないだ蛇の道 (約 1,100 マス)。港は道の両端 */
function snakeWorld(): { w: World; a: number; b: number } {
  const w = testWorld();
  const hx = w.map.hex;
  for (let y = 0; y < w.map.height; y++)
    for (let x = 0; x < w.map.width; x++) {
      const h = hexAt(w.map, x, y);
      hx.terrain[h] = TERRAIN.plain;
      hx.owner[h] = 0;
      hx.controller[h] = 0;
    }
  const sea = (x: number, y: number) => (hx.terrain[hexAt(w.map, x, y)] = TERRAIN.deepSea);
  const rows: number[] = [];
  for (let y = 2; y <= 22; y += 2) rows.push(y);
  rows.forEach((y, i) => {
    for (let x = 2; x <= 97; x++) sea(x, y);
    if (i + 1 < rows.length) {
      const x = i % 2 === 0 ? 97 : 2; // つなぎ目は左右の端を互い違いに
      sea(x, y + 1);
    }
  });
  const own = (x: number, y: number) => {
    const h = hexAt(w.map, x, y);
    hx.owner[h] = 1;
    hx.controller[h] = 1;
    return h;
  };
  const a = own(2, 1); // 道のはじめ (行 2 の左端の上)
  const last = rows[rows.length - 1];
  const b = own(rows.length % 2 === 0 ? 2 : 97, last + 1); // 道のおわり
  hx.building[a] = buildingId('port');
  hx.building[b] = buildingId('port');
  w.countries[1].capital = a;
  return { w, a, b };
}

describe('海の道の長さの上限 (1500 マス)', () => {
  it('600 マスより長い海の道でも、陸でつながらない自国の港どうしが線で結ばれる', () => {
    expect(logisticsTable.seaLane.maxLen).toBe(1500);
    const { w, a, b } = snakeWorld();
    const p = lanePath(w, a, b) ?? lanePath(w, b, a);
    expect(p).not.toBeNull();
    expect(p!.length).toBeGreaterThan(600);
    seaLanesDay(w, 1);
    const lanes = w.countries[1].seaLanes ?? [];
    expect(lanes.length).toBe(1);
    expect([lanes[0].from, lanes[0].to].sort()).toEqual([a, b].sort());
  });
});
