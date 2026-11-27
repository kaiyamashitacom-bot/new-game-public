// お金の稼ぎを良くする (11/13 ユーザー「お金稼ぎを良くして」→「反映して」Q34 = A。GAME_RULES 3 章)。総合受付
import { describe, expect, it } from 'vitest';
import { economyDay } from '../src/index';
import { testWorld } from './helpers';

describe('Q34 = A: お金の稼ぎ', () => {
  it('倉庫の上限からあふれた食料は捨てずに、1 あたり 0.1 のお金になる', () => {
    const w = testWorld();
    const hx = w.map.hex;
    for (let h = 0; h < hx.owner.length; h++) if (hx.owner[h] === 1) hx.food[h] = 3; // 自国の食料をたくさん
    const c = w.countries[1];
    const cap = economyDay(w, 1).storeCap;
    c.stock.food = cap - 1000; // 前の日は上限より 1 少ない
    const m0 = c.stock.money;
    const L = economyDay(w, 1);
    const net = (L.in.food ?? 0) - (L.out.food ?? 0);
    expect(net).toBeGreaterThan(1000); // 入りがあふれるだけある
    const over = cap - 1000 + net - cap;
    expect(L.wasted.food).toBe(over);
    expect(c.stock.food).toBe(cap);
    expect(L.soldMoney).toBe(Math.floor((over * 100) / 1000));
    // 売ったお金は入りに足されて在庫にも入る
    expect(c.stock.money - m0).toBe((L.in.money ?? 0) - (L.out.money ?? 0));
  });
});
