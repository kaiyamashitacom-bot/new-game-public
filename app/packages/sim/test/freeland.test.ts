// 線の物 (道路・鉄道) と防壁は、自国の土地か どの国も持っていない土地 (無主地) に置ける (11/13 00:1x ユーザーの決定)
import { describe, expect, it } from 'vitest';
import {
  TICKS_PER_DAY,
  canBuildEdge,
  canBuildFort,
  fortController,
  fortOptions,
  hexAt,
  neighbor,
  stateHash,
  step,
  wallBlocks,
  type CommandEnvelope,
  type World,
} from '../src/index';
import { setWar, testWorld } from './helpers';

/** 列 40〜59 を無主地に (国 1 は 0〜39、国 2 は 60〜) */
function freeWorld(): World {
  const w = testWorld();
  for (let y = 0; y < w.map.height; y++)
    for (let x = 40; x < 60; x++) {
      const h = hexAt(w.map, x, y);
      w.map.hex.owner[h] = 0;
      w.map.hex.controller[h] = 0;
    }
  w.countries[1].stock.money = 100_000_000;
  w.countries[1].stock.iron = 10_000_000;
  return w;
}
function days(w: World, n: number, first: CommandEnvelope[] = []) {
  const rej = [];
  for (let i = 0; i < n * TICKS_PER_DAY; i++) rej.push(...step(w, i === 0 ? first : []).rejected);
  return rej;
}

describe('無主地の線の物と防壁', () => {
  it('道路・鉄道: 自国から無主地へ・無主地どうしは置ける。ほかの国の土地では理由つきで断る', () => {
    const w = freeWorld();
    const a = hexAt(w.map, 39, 10);
    const b = neighbor(w.map, a, 0);
    expect(canBuildEdge(w, 1, a, b, 'rail').ok).toBe(true);
    expect(
      canBuildEdge(w, 1, hexAt(w.map, 45, 10), neighbor(w.map, hexAt(w.map, 45, 10), 0), 'road').ok,
    ).toBe(true);
    const c = hexAt(w.map, 59, 10);
    const r = canBuildEdge(w, 1, c, neighbor(w.map, c, 0), 'rail');
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('ほかの国の土地');
  });

  it('防壁は無主地に置ける (ほかの防御物は自国だけ)。ほかの国の土地では断る。置ける物の一覧も合わせる', () => {
    const w = freeWorld();
    const h = hexAt(w.map, 45, 10);
    expect(canBuildFort(w, 1, h, 'wall').ok).toBe(true);
    expect(canBuildFort(w, 1, h, 'trench').ok).toBe(false);
    const o = fortOptions(w, 1, h);
    expect(o.find((x) => x.fort === 'wall')!.ok).toBe(true);
    const r = canBuildFort(w, 1, hexAt(w.map, 70, 10), 'wall');
    expect(r.reason).toContain('ほかの国の土地');
  });

  it('無主地の工事も進んでできあがる。無主地の防壁は建てた国の物 (戦争の相手は入れない)。同じ状態なら同じ結果', () => {
    const run = () => {
      const w = freeWorld();
      const a = hexAt(w.map, 45, 10);
      const b = neighbor(w.map, a, 0);
      const wall = hexAt(w.map, 50, 20);
      days(w, 120, [
        { country: 1, seq: 1, cmd: { kind: 'buildEdge', hexA: a, hexB: b, edge: 'rail' } },
        { country: 1, seq: 2, cmd: { kind: 'buildFort', hex: wall, fort: 'wall' } },
      ]);
      return { w, a, wall };
    };
    const { w, a, wall } = run();
    expect(w.map.hex.rails[a]).not.toBe(0);
    expect(w.map.hex.fort[wall]).not.toBe(0);
    expect(w.map.hex.controller[wall]).toBe(0);
    expect(fortController(w, wall)).toBe(1);
    setWar(w, 1, 2);
    expect(wallBlocks(w, 2, wall)).toBe(true);
    expect(wallBlocks(w, 1, wall)).toBe(false);
    expect(stateHash(run().w)).toBe(stateHash(run().w));
  });
});
