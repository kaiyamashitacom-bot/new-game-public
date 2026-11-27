// 資源を売る sellResource (11/13 Q34 = A、TO_DEV_SIM 11/13 16:5x の 4 (b) と試し方 2)。総合受付
import { describe, expect, it } from 'vitest';
import { economyDay, ledger, sellLeftToday, stateHash, step, TICKS_PER_DAY, type Rejection } from '../src/index';
import { testWorld } from './helpers';

function world() {
  const w = testWorld();
  economyDay(w, 1); // 倉庫の上限 (storeCap) を決める
  w.countries[1].stock.iron = 5_000_000; // 鉄 5000
  w.countries[1].stock.lumen = 100_000; // 光鉱 100
  return w;
}
const sell = (res: string, amount: number, seq = 1) => ({ country: 1, seq, cmd: { kind: 'sellResource', res, amount } as never });

describe('sellResource', () => {
  it('鉄 100 を売ると、1 あたり 0.3 のお金 30 がその刻みに入り、鉄が 100 減る', () => {
    const w = world();
    const c = w.countries[1];
    const m0 = c.stock.money;
    const r = step(w, [sell('iron', 100)]);
    expect(r.rejected).toEqual([]);
    expect(c.stock.iron).toBe(5_000_000 - 100_000);
    expect(c.stock.money - m0).toBeGreaterThanOrEqual(30_000 - 0); // 刻みの中のほかの増減を除くと +30
    const v = ledger(w, 1);
    expect(v.res.iron.sellPrice).toBe(300);
    expect(v.res.iron.sellLeft).toBe(sellLeftToday(w, 1, 'iron'));
  });

  it('光鉱・弾薬・お金は断る', () => {
    const w = world();
    const r = step(w, [sell('lumen', 10, 1), sell('ammo', 10, 2), sell('money', 10, 3)]);
    expect(r.rejected.map((x: Rejection) => x.reason)).toEqual(['この資源は売れない', 'この資源は売れない', 'この資源は売れない']);
    expect(w.countries[1].stock.lumen).toBe(100_000);
  });

  it('1 日に倉庫の上限の 10% まで。超える分は断り、次の日に戻る', () => {
    const w = world();
    const cap = Math.floor(w.countries[1].ledger.storeCap / 1000 / 10);
    expect(cap).toBeGreaterThan(0);
    expect(step(w, [sell('iron', cap)]).rejected).toEqual([]);
    const r = step(w, [sell('iron', 1)]);
    expect(r.rejected[0]?.reason).toBe('きょうはもう売れない');
    // 次の 1 日の区切りまで進める
    while (w.tick % TICKS_PER_DAY !== 0) step(w);
    expect(sellLeftToday(w, 1, 'iron')).toBeGreaterThan(0);
    expect(step(w, [sell('iron', 1)]).rejected).toEqual([]);
  });

  it('在庫より多くは売れない', () => {
    const w = world();
    w.countries[1].stock.coal = 2_000; // 石炭 2
    const r = step(w, [sell('coal', 3)]);
    expect(r.rejected[0]?.reason).toBe('きょう売れるのはあと 2 まで');
  });

  it('同じ命令で同じ指紋', () => {
    const a = world();
    const b = world();
    step(a, [sell('iron', 50)]);
    step(b, [sell('iron', 50)]);
    expect(stateHash(a)).toBe(stateHash(b));
    const c = world();
    step(c, [sell('iron', 51)]);
    expect(stateHash(c)).not.toBe(stateHash(a));
  });
});
