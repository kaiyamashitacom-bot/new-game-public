// 相場のパネルの数える関数 (S4-11 の画面)。決まりは GAME_RULES 18 章。
import { describe, expect, it } from 'vitest';
import { change, filterStocks, fmtPrice, holdSummary, niceTicks, sampleMarket, tradeLimits, tradeMoney, yieldText, type StockRow } from './market';

const base: StockRow = {
  id: 9,
  country: 2,
  kind: 0,
  name: 'ノルデン重工業',
  countryName: 'ノルデン',
  color: 0x445566,
  price: 100_000,
  weekAgo: 98_000,
  history: [98_000, 100_000],
  divWeek: 150,
  div52: 7800,
  held: 0,
  market: 400,
  state: 'ok',
};

describe('market', () => {
  it('値段と上げ下げの字', () => {
    expect(fmtPrice(100_456)).toBe('100.4');
    expect(fmtPrice(2_356)).toBe('2.35');
    expect(change(98_000, 100_000)).toEqual({ text: '▲2.0%', dir: 'up' });
    expect(change(100_000, 95_000)).toEqual({ text: '▼5.0%', dir: 'down' });
    expect(change(100_000, 100_001).dir).toBe('flat');
    expect(yieldText(base)).toBe('7.8%');
    expect(yieldText({ ...base, state: 'frozen' })).toBe('止');
  });

  it('買える口: 1 国 250 まで・市場の残り・お金', () => {
    expect(tradeLimits(base, 1_000_000, 1).maxBuy).toBe(250);
    expect(tradeLimits({ ...base, held: 200 }, 1_000_000, 1).maxBuy).toBe(50);
    expect(tradeLimits({ ...base, market: 30 }, 1_000_000, 1).maxBuy).toBe(30);
    expect(tradeLimits(base, 1234, 1).maxBuy).toBe(12);
    const cap = tradeLimits({ ...base, held: 250 }, 1_000_000, 1);
    expect(cap.maxBuy).toBe(0);
    expect(cap.buyReason).toContain('250');
  });

  it('断る理由: 戦争の相手・封鎖・滅亡・自国の持ち分', () => {
    const war = tradeLimits({ ...base, held: 50, state: 'frozen' }, 1_000_000, 1);
    expect(war.buyReason).toContain('戦争の相手');
    expect(war.sellReason).toContain('凍結');
    expect(war.maxSell).toBe(0);
    const blk = tradeLimits({ ...base, held: 50, state: 'blocked' }, 1_000_000, 1);
    expect(blk.buyReason).toContain('封鎖');
    expect(blk.maxSell).toBe(50);
    expect(tradeLimits({ ...base, state: 'fallen' }, 1_000_000, 1).buyReason).toContain('滅んだ');
    const own = tradeLimits({ ...base, held: 600, market: 120 }, 1_000_000, 2);
    expect(own.maxBuy).toBe(120);
    expect(own.sellReason).toContain('自国の持ち分');
    expect(tradeLimits({ ...base, sanctioned: true }, 1_000_000, 1).buyReason).toContain('制裁');
  });

  it('sim の答えがあればそちらを使う', () => {
    const r = tradeLimits({ ...base, maxBuy: 7, buyReason: null, sellReason: 'sim の理由' }, 1_000_000, 1);
    expect(r.maxBuy).toBe(7);
    expect(r.sellReason).toBe('sim の理由');
  });

  it('売り買いの額: 売るのは 98%・明日の値段は 1 日 5% まで', () => {
    expect(tradeMoney(100_000, 10)).toEqual({ buy: 1000, sell: 980, pushPermille: 5 });
    expect(tradeMoney(100_000, 400).pushPermille).toBe(50);
  });

  it('目盛りはきりのいい数で、下と上を挟む', () => {
    const t = niceTicks(92_000, 131_000);
    expect(t.length).toBeGreaterThanOrEqual(2);
    expect(t.length).toBeLessThanOrEqual(6);
    for (const v of t) expect((v / 1000) % 5).toBe(0);
    const u = niceTicks(75_040, 84_900);
    expect(u[0]).toBeLessThanOrEqual(75_040);
    expect(u[u.length - 1]).toBeGreaterThanOrEqual(84_900);
    expect(u.length).toBeGreaterThanOrEqual(2);
  });

  it('見本: 凍結・封鎖・滅亡が 1 つずつ、持ち株のまとめは自国の持ち分を入れない', () => {
    const cs = Array.from({ length: 6 }, (_, i) => ({ id: i + 1, name: `国${i + 1}`, color: 0x111111 * (i + 1) }));
    const v = sampleMarket(1, cs, 24 * 400);
    expect(v.stocks.length).toBe(24);
    expect(v.weeks.length).toBe(52);
    expect(v.stocks.filter((s) => s.state === 'frozen').length).toBe(4);
    expect(v.stocks.filter((s) => s.state === 'fallen').every((s) => s.price === 0)).toBe(true);
    const sum = holdSummary(v);
    expect(sum.byCountry.some((b) => b.country === 1)).toBe(false);
    expect(filterStocks(v, 'self', null).every((s) => s.country === 1)).toBe(true);
    expect(filterStocks(v, 'all', 2).every((s) => s.kind === 2)).toBe(true);
    expect(sampleMarket(1, cs, 24 * 400)).toEqual(v);
  });
});
