// 部隊を合わせる mergeUnits (11/14 ユーザー「部隊が集まって8とかのやつを分けたりくっつけたい」)。総合受付
import { describe, expect, it } from 'vitest';
import { stateHash, step } from '../src/index';
import { addUnit, hexAt, testWorld } from './helpers';

const cmd = (unitIds: number[]) => ({ country: 1, seq: 1, cmd: { kind: 'mergeUnits', unitIds } as never });

describe('mergeUnits', () => {
  it('同じマスの同じ種類の 60%・50%・30% → 100% と 40% (兵力の合計は同じ、空になった部隊は消える)', () => {
    const w = testWorld();
    const h = hexAt(w.map, 5, 12);
    const a = addUnit(w, 1, 'infantry', h, { strength: 60000, exp: 400 });
    const b = addUnit(w, 1, 'infantry', h, { strength: 50000, exp: 100 });
    const c = addUnit(w, 1, 'infantry', h, { strength: 30000, exp: 100 });
    const r = step(w, [cmd([a.id, b.id, c.id])]);
    expect(r.rejected).toEqual([]);
    const left = [...w.units.values()].filter((u) => u.hex === h && u.type === a.type).map((u) => u.strength).sort((x, y) => y - x);
    expect(left.reduce((s, x) => s + x, 0)).toBe(140000);
    expect(left[0]).toBe(100000);
    expect(left.length).toBe(2);
    expect(w.units.get(a.id)!.exp).toBeLessThan(400); // 経験は兵力の割合で平均
  });

  it('ちがう種類・ちがうマスは合わせない。2 部隊未満・ほかの国の部隊は断る', () => {
    const w = testWorld();
    const a = addUnit(w, 1, 'infantry', hexAt(w.map, 5, 12), { strength: 50000 });
    const b = addUnit(w, 1, 'artillery', hexAt(w.map, 5, 12), { strength: 50000 });
    const c = addUnit(w, 1, 'infantry', hexAt(w.map, 6, 12), { strength: 50000 });
    expect(step(w, [cmd([a.id, b.id, c.id])]).rejected[0]?.reason).toMatch(/合わせられる組がない/);
    expect(step(w, [cmd([a.id])]).rejected[0]?.reason).toBe('合わせるのは 2 部隊から');
    const e = addUnit(w, 2, 'infantry', hexAt(w.map, 5, 12));
    expect(step(w, [cmd([a.id, e.id])]).rejected[0]?.reason).toBe('自国の部隊ではない');
  });

  it('同じ命令で同じ指紋', () => {
    const run = () => {
      const w = testWorld();
      const h = hexAt(w.map, 5, 12);
      const ids = [70000, 50000, 40000].map((s) => addUnit(w, 1, 'infantry', h, { strength: s }).id);
      step(w, [cmd(ids)]);
      return stateHash(w);
    };
    expect(run()).toBe(run());
  });
});
