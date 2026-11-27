// 管理する人のコード: 補給・結束・完成・人口・灰燼弾 100 発と、5 つ全部の「特別」(11/19 ユーザー「新たなギフトコードの内容を入れて」)
import { describe, expect, it } from 'vitest';
import {
  hexAt,
  peopleOf,
  stateHash,
  step,
  wmdCount,
  wmdMax,
  wmdPublicCount,
  type CommandEnvelope,
  type World,
} from '../src/index';
import { GIFT_WMD } from '../src/gift';
import { makeUnit } from '../src/world';
import { unitTypeByKey } from '@game/data';
import { testWorld } from './helpers';

let seq = 1;
const cmd = (c: number, x: CommandEnvelope['cmd'], role?: 'admin'): CommandEnvelope => ({
  country: c,
  seq: seq++,
  cmd: x,
  ...(role ? { role } : {}),
});
const gift = (pack: string, role?: 'admin') =>
  cmd(1, { kind: 'redeemGift', gift: 'admin', nation: 1, pack }, role);

function setup(): World {
  const w = testWorld();
  w.countries[1].stock.money = 100_000_000;
  w.countries[1].stock.iron = 10_000_000;
  for (const x of [10, 11]) {
    const u = makeUnit(w, 1, unitTypeByKey.infantry.id, hexAt(w.map, x, 10));
    w.units.set(u.id, u);
  }
  for (const u of w.units.values())
    if (u.country === 1) {
      u.supplyFood = 0;
      u.supplyFuel = 0;
      u.supplyAmmo = 0;
      u.carry = { food: 0, fuel: 0, ammo: 0 };
      u.halted = 'food';
      u.org = 0;
    }
  step(w, [cmd(1, { kind: 'build', hex: hexAt(w.map, 12, 8), building: 'armsFactory' })]);
  return w;
}

describe('特別のコード (補給・結束・完成・人口・灰燼弾)', () => {
  it('遊ぶ人の命令では何も変わらない', () => {
    const w = setup();
    const r = step(w, [gift('tokubetsu')]).rejected;
    expect(r).toHaveLength(1);
    expect(wmdCount(w, 1)).toBe(0);
    expect(w.buildJobs.some((j) => j.country === 1)).toBe(true);
  });

  it('5 つ全部が入る。ほかの国は変わらない。同じ状態なら同じ結果', () => {
    const run = () => {
      const w = setup();
      const before = peopleOf(w, 1);
      const r = step(w, [gift('tokubetsu', 'admin')]).rejected;
      return { w, before, r };
    };
    const { w, before, r } = run();
    expect(r).toEqual([]);
    expect(w.buildJobs.some((j) => j.country === 1)).toBe(false);
    expect(w.map.hex.building[hexAt(w.map, 12, 8)]).not.toBe(0);
    const mine = [...w.units.values()].filter((u) => u.country === 1);
    expect(mine.length).toBeGreaterThan(0);
    for (const u of mine) {
      expect(u.supplyFood).toBeGreaterThanOrEqual(900);
      expect(u.halted).toBeUndefined();
      expect(u.org).toBeGreaterThan(50_000);
    }
    expect(wmdCount(w, 1)).toBe(GIFT_WMD);
    expect(wmdCount(w, 2)).toBe(0);
    expect(peopleOf(w, 1)).toBeGreaterThan(before * 1.9);
    expect(w.adminLog!.some((x) => x.code === 'tokubetsu' && x.result.includes('灰燼弾'))).toBe(true);
    expect(stateHash(run().w)).toBe(stateHash(w));
  });

  it('ひとつずつのコードは自分の分だけ', () => {
    const w = setup();
    step(w, [gift('kaku', 'admin')]);
    expect(wmdCount(w, 1)).toBe(GIFT_WMD);
    expect(w.buildJobs.some((j) => j.country === 1)).toBe(true); // 完成は入っていない
    step(w, [gift('kansei', 'admin')]);
    expect(w.buildJobs.some((j) => j.country === 1)).toBe(false);
    const u = [...w.units.values()].find((x) => x.country === 1)!;
    expect(u.org).toBeLessThan(50_000); // 結束は入っていない
    step(w, [gift('kessoku', 'admin')]);
    expect(u.org).toBeGreaterThan(50_000);
  });

  it('最強 (saikyo) にも 5 つが入る (11/19)', () => {
    const w = setup();
    const r = step(w, [gift('saikyo', 'admin')]).rejected;
    expect(r).toEqual([]);
    expect(wmdCount(w, 1)).toBe(GIFT_WMD);
    expect(w.buildJobs.some((j) => j.country === 1)).toBe(false);
    for (const u of w.units.values())
      if (u.country === 1 && u.supplyFood !== undefined) expect(u.halted).toBeUndefined();
    expect(w.adminLog!.some((x) => x.code === 'saikyo' && x.result.includes('灰燼弾'))).toBe(true);
  });

  it('上限を超えた分はほかの国から見えない (11/19)。見ても世界は変わらない', () => {
    const w = setup();
    step(w, [gift('kaku', 'admin')]);
    delete w.countries[1].research;
    const hash = stateHash(w);
    expect(wmdCount(w, 1)).toBe(GIFT_WMD);
    expect(wmdPublicCount(w, 1)).toBe(2); // 研究がまだない国は表の上限 2
    expect(stateHash(w)).toBe(hash);
    expect(wmdPublicCount(w, 2)).toBe(0);
    step(w, [gift('kenkyu', 'admin')]);
    expect(wmdPublicCount(w, 1)).toBe(wmdMax(w, 1));
    expect(wmdMax(w, 1)).toBeLessThan(GIFT_WMD);
  });
});
