// 11/16 空の道 (空港どうしの線): サーバーの世界でも画面へ送る (海の道の seaLanesMsg と同じ形)
import { describe, expect, it } from 'vitest';
import { airLanesDay, airportHexes, buildingId, stateHash, type World } from '@game/sim';
import { hexAt, testWorld } from '../../packages/sim/test/helpers';
import { airLanesMsg } from '../src/views2b';

/** 列 30〜69 が無主地、列 40〜44・行 18〜22 が国 1 の飛び地。本土 (10, 10) と飛び地 (41, 20) に空港 */
function airWorld(): World {
  const w = testWorld();
  const hx = w.map.hex;
  for (let y = 0; y < w.map.height; y++)
    for (let x = 30; x < 70; x++) {
      const h = hexAt(w.map, x, y);
      const ex = x >= 40 && x <= 44 && y >= 18 && y <= 22;
      hx.owner[h] = ex ? 1 : 0;
      hx.controller[h] = ex ? 1 : 0;
    }
  for (const o of [hexAt(w.map, 41, 20), hexAt(w.map, 10, 10)]) {
    for (const h of airportHexes(w, o, 0)) hx.building[h] = buildingId('airport');
    w.bigBuildings.push({ key: 'airport', hex: o, rot: 0 });
  }
  w.bigBuildings.sort((a, b) => a.hex - b.hex);
  return w;
}

describe('空の道の知らせ (サーバー)', () => {
  it('自国の線が空港の名前つきで届く。見えていないほかの国には出ない。送っても指紋は変わらない', () => {
    const w = airWorld();
    airLanesDay(w, 1);
    const before = stateHash(w);
    const m = airLanesMsg(w, 1);
    expect(m.type).toBe('airLanes');
    expect(m.lanes).toHaveLength(1);
    const l = m.lanes[0];
    expect(l.strength).toBe(1000);
    expect(l.len).toBeGreaterThan(20);
    expect(l.fromName).toBeTruthy();
    expect(l.toName).toBeTruthy();
    expect(airLanesMsg(w, 2, () => false).lanes).toEqual([]);
    expect(stateHash(w)).toBe(before);
  });
});
