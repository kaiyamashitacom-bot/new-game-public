import { describe, expect, it } from 'vitest';
import { TERRAIN } from '@game/data';
import { step, type CommandEnvelope } from '../src/index';
import { addUnit, hexAt, prepareWorld, road, testWorld } from './helpers';

const cmd = (country: number, c: CommandEnvelope['cmd'], seq = 1): CommandEnvelope => ({
  country,
  seq,
  cmd: c,
});

/** 部隊が target に着くまでの刻みの数 */
function ticksToArrive(
  w: ReturnType<typeof testWorld>,
  unitId: number,
  target: number,
  limit = 2000,
): number {
  for (let t = 1; t <= limit; t++) {
    step(w);
    if (w.units.get(unitId)!.hex === target) return t;
  }
  return -1;
}

describe('S1-08 移動と道さがし', () => {
  it('平地の歩兵は 4 刻みで 1 マス (速さの倍率 6、11/19。21:54 は 3 で 8 刻み)', () => {
    const w = testWorld();
    prepareWorld(w);
    const from = hexAt(w.map, 10, 10);
    const to = hexAt(w.map, 11, 10);
    const u = addUnit(w, 1, 'infantry', from);
    step(w, [cmd(1, { kind: 'move', unitIds: [u.id], target: to })]);
    // 命令を出した刻みで 1 刻みぶん進むので、残り 3 刻み
    expect(1 + ticksToArrive(w, u.id, to)).toBe(4);
  });

  it('道路なら 2 刻みで 1 マス', () => {
    const w = testWorld();
    const from = hexAt(w.map, 10, 10);
    road(w, from, 0, 3);
    prepareWorld(w);
    const to = hexAt(w.map, 11, 10);
    const u = addUnit(w, 1, 'infantry', from);
    step(w, [cmd(1, { kind: 'move', unitIds: [u.id], target: to })]);
    expect(1 + ticksToArrive(w, u.id, to)).toBe(2);
  });

  it('山は 12 刻み。山岳師団は半分', () => {
    for (const [type, want] of [
      ['infantry', 12],
      ['mountain', 6],
    ] as const) {
      const w = testWorld();
      const to = hexAt(w.map, 11, 10);
      w.map.hex.terrain[to] = TERRAIN.mountain;
      prepareWorld(w);
      const u = addUnit(w, 1, type, hexAt(w.map, 10, 10));
      step(w, [cmd(1, { kind: 'move', unitIds: [u.id], target: to })]);
      expect(1 + ticksToArrive(w, u.id, to)).toBe(want);
    }
  });

  it('鉄道: 自国の鉄道の上は 1 日 120 マス (11/19)', () => {
    const w = testWorld();
    const from = hexAt(w.map, 5, 10);
    const line = road(w, from, 0, 40, 2);
    prepareWorld(w);
    const to = line[40];
    const u = addUnit(w, 1, 'infantry', from);
    step(w, [cmd(1, { kind: 'move', unitIds: [u.id], target: to })]);
    const t = 1 + ticksToArrive(w, u.id, to);
    // 40 マス = 1/3 日 (8 刻み) 前後
    expect(t).toBeGreaterThanOrEqual(7);
    expect(t).toBeLessThanOrEqual(9);
  });

  it('行けない場所・よその国・海への命令は理由つきで断る', () => {
    const w = testWorld();
    const sea = hexAt(w.map, 20, 5);
    w.map.hex.terrain[sea] = TERRAIN.deepSea;
    prepareWorld(w);
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 10, 10));
    const r1 = step(w, [cmd(1, { kind: 'move', unitIds: [u.id], target: sea })]);
    expect(r1.rejected[0].reason).toContain('陸ではない');
    const foreign = hexAt(w.map, 80, 10);
    const r2 = step(w, [cmd(1, { kind: 'move', unitIds: [u.id], target: foreign })]);
    expect(r2.rejected[0].reason).toContain('よその国');
    const r3 = step(w, [cmd(2, { kind: 'move', unitIds: [u.id], target: hexAt(w.map, 11, 10) })]);
    expect(r3.rejected[0].reason).toContain('その国の部隊ではない');
    // 囲まれて行けない: 目標のまわりを海にする
    const island = hexAt(w.map, 30, 30);
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, -1],
      [-1, -1],
      [0, 1],
      [-1, 1],
    ])
      w.map.hex.terrain[hexAt(w.map, 30 + dx, 30 + dy)] = TERRAIN.deepSea;
    const r4 = step(w, [cmd(1, { kind: 'move', unitIds: [u.id], target: island })]);
    expect(r4.rejected[0].reason).toBe('行けない場所');
  });

  it('1 マスの幅は 12 まで。いっぱいなら手前で待ち、番号の小さい部隊から入る', () => {
    const w = testWorld();
    prepareWorld(w);
    const dest = hexAt(w.map, 12, 10);
    for (let k = 0; k < 5; k++) addUnit(w, 1, 'infantry', dest); // 幅 10
    const a = addUnit(w, 1, 'infantry', hexAt(w.map, 11, 10));
    const b = addUnit(w, 1, 'infantry', hexAt(w.map, 13, 10));
    step(w, [cmd(1, { kind: 'move', unitIds: [a.id, b.id], target: dest })]);
    for (let t = 0; t < 30; t++) step(w);
    expect(w.units.get(a.id)!.hex).toBe(dest);
    expect(w.units.get(b.id)!.hex).not.toBe(dest);
  });
});
