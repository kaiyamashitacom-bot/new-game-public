// 11/16 ユーザー「繋がらん」(海の線): サーバーの世界でも海の道を画面へ送る (はじめは手元の Worker からしか送っていなかった)
import { describe, expect, it } from 'vitest';
import { TERRAIN } from '@game/data';
import { buildingId, seaLanesDay, stateHash, type World } from '@game/sim';
import { hexAt, testWorld } from '../../packages/sim/test/helpers';
import { seaLanesMsg } from '../src/views2b';

/** 列 30〜69・95〜99 が海。国 1 の本土の港 (29, 12) と、海の中の国 1 の島の港 (48, 20) */
function laneWorld(): World {
  const w = testWorld();
  const hx = w.map.hex;
  for (let y = 0; y < w.map.height; y++)
    for (let x = 0; x < 100; x++) {
      if (!((x >= 30 && x < 70) || x >= 95)) continue;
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
  ])
    hx.building[hexAt(w.map, x, y)] = buildingId('port');
  return w;
}

describe('海の道の知らせ (サーバー)', () => {
  it('自国の線が、海のマスの並びと港の名前つきで届く。送っても指紋は変わらない', () => {
    const w = laneWorld();
    seaLanesDay(w, 1);
    const before = stateHash(w);
    const m = seaLanesMsg(w, 1);
    expect(m.type).toBe('seaLanes');
    expect(m.lanes.length).toBe(1);
    const l = m.lanes[0];
    expect(l.path.length).toBeGreaterThan(10);
    expect(l.fromName).toBeTruthy();
    expect(l.toName).toBeTruthy();
    expect(stateHash(w)).toBe(before);
  });
});
