// 部隊で取る・飛び地・任務「空き地を取る」(11/13 01:1x・01:2x 設計部 c021819・d930728)、建設の日数 1/20 (11/13 00:5x)
import { describe, expect, it } from 'vitest';
import { found as F } from '@game/data';
import {
  TICKS_PER_DAY,
  canBuildAt,
  claimable,
  exclaveDay,
  hexAt,
  stateHash,
  step,
  walkClaimCap,
  type World,
} from '../src/index';
import { addUnit, setWar, testWorld } from './helpers';

/** 列 30〜69 を無主地に (国 1 は 0〜29、国 2 は 70〜) */
function freeWorld(): World {
  const w = testWorld();
  for (let y = 0; y < w.map.height; y++)
    for (let x = 30; x < 70; x++) {
      const h = hexAt(w.map, x, y);
      w.map.hex.owner[h] = 0;
      w.map.hex.controller[h] = 0;
    }
  return w;
}
const days = (w: World, n: number) => {
  for (let t = 0; t < TICKS_PER_DAY * n; t++) step(w);
};

describe('部隊で取る', () => {
  it('無主地に部隊が入った刻みに、そのマスととなりが自国になる (自国とつながらなくてよい = 飛び地)', () => {
    const w = freeWorld();
    const h = hexAt(w.map, 45, 20);
    addUnit(w, 1, 'infantry', h);
    step(w);
    expect(w.map.hex.owner[h]).toBe(1);
    expect(w.map.hex.owner[hexAt(w.map, 46, 20)]).toBe(1);
    // 飛び地として半分で数える
    exclaveDay(w, 1);
    expect(w.countries[1].exclave?.length).toBe(7);
  });

  it('ほかの国のとなり・無主地の町は入った刻みには取らない (町は 24 刻み)。ほかの国の土地は占領だけ', () => {
    const w = freeWorld();
    const near2 = hexAt(w.map, 69, 20); // 国 2 (列 70) のとなり
    addUnit(w, 1, 'infantry', near2);
    const town = hexAt(w.map, 50, 30);
    w.map.hex.site[town] = 1;
    const u = addUnit(w, 1, 'infantry', town, { order: { kind: 'hold' } });
    step(w);
    expect(w.map.hex.owner[near2]).toBe(0);
    expect(w.map.hex.owner[town]).toBe(0);
    for (let t = 0; t < TICKS_PER_DAY; t++) step(w);
    expect(u.stillTicks).toBeGreaterThanOrEqual(TICKS_PER_DAY);
    expect(w.map.hex.owner[town]).toBe(1);
  });

  it('建国の候補地のまわり 15 マスは取らない。walkClaimFreeIslands に挙げた陸のまとまりだけは取れる (11/17)', () => {
    const run = (free: boolean) => {
      const w = freeWorld();
      const h = hexAt(w.map, 45, 20);
      w.foundingSites = [{ key: '5', hex: hexAt(w.map, 50, 20) }];
      const keep = F.walkClaimFreeIslands;
      (F as { walkClaimFreeIslands: number[][] }).walkClaimFreeIslands = free ? [[45, 20]] : [];
      try {
        const ok = claimable(w, 1, h);
        addUnit(w, 1, 'infantry', h);
        step(w);
        return { ok, owner: w.map.hex.owner[h] };
      } finally {
        (F as { walkClaimFreeIslands: number[][] }).walkClaimFreeIslands = keep;
      }
    };
    expect(run(false)).toEqual({ ok: false, owner: 0 });
    expect(run(true)).toEqual({ ok: true, owner: 1 });
  });

  it('1 日の上限 = floor(40 × 500 ÷ max(500, 領土))、最低 2。人の国は 10 倍 (11/17)。同じ状態なら同じ結果', () => {
    const w = freeWorld();
    const terr = 30 * w.map.height;
    expect(w.countries[1].isPlayer).toBe(true);
    expect(walkClaimCap(w, 1)).toBe(Math.max(F.walkClaimMin * 10, Math.floor((400 * 500) / Math.max(500, terr))));
    w.countries[1].isPlayer = false;
    expect(walkClaimCap(w, 1)).toBe(Math.max(F.walkClaimMin, Math.floor((40 * 500) / Math.max(500, terr))));
    w.countries[1].isPlayer = true;
    const run = () => {
      const v = freeWorld();
      v.countries[1].isPlayer = false; // 上限に届くのを見る (人の国は 10 倍で、6 部隊では届かない)
      for (let k = 0; k < 6; k++) addUnit(v, 1, 'infantry', hexAt(v.map, 35 + 4 * k, 10));
      step(v);
      return v;
    };
    const a = run();
    expect(a.countries[1].walked!.count).toBe(walkClaimCap(a, 1));
    expect(stateHash(run())).toBe(stateHash(a));
  });

  it('飛び地が本土とつながった次の日から全部で数える。戦争の相手が入ると占領される', () => {
    const w = freeWorld();
    const h = hexAt(w.map, 32, 20);
    addUnit(w, 1, 'infantry', h);
    step(w);
    exclaveDay(w, 1);
    expect(w.countries[1].exclave).toBeDefined();
    // 間の 1 マス (列 30・31) を自国に
    for (const x of [30, 31]) {
      w.map.hex.owner[hexAt(w.map, x, 20)] = 1;
      w.map.hex.controller[hexAt(w.map, x, 20)] = 1;
    }
    exclaveDay(w, 1);
    expect(w.countries[1].exclave).toBeUndefined();
    const far = hexAt(w.map, 55, 40);
    addUnit(w, 1, 'infantry', far, { order: { kind: 'hold' } });
    step(w);
    expect(w.map.hex.owner[far]).toBe(1);
    w.units.forEach((u) => {
      if (u.hex === far) w.units.delete(u.id);
    });
    setWar(w, 1, 2);
    const e = addUnit(w, 2, 'infantry', hexAt(w.map, 56, 40));
    step(w, [{ country: 2, seq: 1, cmd: { kind: 'attack', unitIds: [e.id], target: far } }]);
    days(w, 2);
    expect(w.map.hex.controller[far]).toBe(2);
  });
});

describe('任務「空き地を取る」claim', () => {
  it('近い空き地を次々に取る。携行が少ないと補給に戻る', () => {
    const w = freeWorld();
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 28, 20));
    step(w, [
      {
        country: 1,
        seq: 1,
        cmd: { kind: 'setDelegate', target: [u.id], on: true, mission: 'claim' } as never,
      },
    ]);
    const owned = () => {
      let n = 0;
      for (let x = 30; x < 70; x++)
        for (let y = 0; y < w.map.height; y++) if (w.map.hex.owner[hexAt(w.map, x, y)] === 1) n++;
      return n;
    };
    days(w, 3);
    expect(u.delegate?.kind).toBe('claim');
    expect(owned()).toBeGreaterThan(5);
    u.carry = { food: 0, fuel: u.carry?.fuel ?? 0, ammo: u.carry?.ammo ?? 0 };
    days(w, 1);
    expect(u.delegate?.note).toBe('携行が少ないので補給に戻る');
  });
});

describe('建設の日数 1/20 (11/13 00:5x)', () => {
  it('民需工場 (表 100 日) は 5 日', () => {
    const w = testWorld();
    w.countries[1].stock.money = 100_000_000;
    w.countries[1].stock.iron = 10_000_000;
    expect(canBuildAt(w, 1, hexAt(w.map, 12, 8), 'civFactory').days).toBe(5);
  });
});
