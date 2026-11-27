// 相場のパネル (S4-11) へ送る形を、sim の marketView・cannotBuy・cannotSell・marketIndicators から作る (Worker の中だけ)。
// 値段は × 1000 のまま、お金と配当は帳簿と同じ整数 (÷ 1000) にする。断る理由は sim の字をそのまま (1 口で聞く)。
// 資源の相場は sim に記録がないので、ここで 1 週ごとの値段を 52 週まで覚える (読み込み直すと消える)。
import { cannotBuy, cannotSell, marketIndicators, marketView, type World } from '@game/sim';
import { resourcesTable } from '@game/data';
import { HOLD_CAP, type MarketView, type StockRow } from '../ui/market';

const TICKS_WEEK = (t: number) => t * 7;
const RES_NAME: Record<string, string> = Object.fromEntries(resourcesTable.resources.map((r) => [r.key, r.name]));

let resWeek = -1;
const resHist = new Map<string, number[]>();

/** 資源の値段を 1 週ごとに覚える (毎回呼んでよい。週が変わったときだけ足す) */
export function trackResources(world: World, ticksPerDay: number): void {
  const week = Math.floor(world.tick / TICKS_WEEK(ticksPerDay));
  if (week === resWeek) return;
  resWeek = week;
  for (const [k, p] of Object.entries(world.market?.res ?? {})) {
    const h = resHist.get(k) ?? [];
    h.push(p.price);
    if (h.length > 52) h.shift();
    resHist.set(k, h);
  }
}

/** 新しい世界・読み込みのときに忘れる */
export function resetMarketMemory(): void {
  resWeek = -1;
  resHist.clear();
}

export function buildMarketView(world: World, player: number, ticksPerDay: number, dev: boolean): MarketView {
  const v = marketView(world, player);
  const ind = dev ? new Map(marketIndicators(world).map((x) => [x.id, x])) : undefined;
  const week = TICKS_WEEK(ticksPerDay);
  const weekStart = Math.floor(world.tick / week) * week;
  const len = Math.max(1, ...v.shares.map((s) => s.hist.length + 1));
  const weeks = Array.from({ length: len }, (_, i) => Math.max(0, weekStart - (len - 1 - i) * week));
  const closed = new Set(v.shares.filter((s) => s.closed).map((s) => s.country));
  const stocks: StockRow[] = v.shares.map((s) => {
    const c = world.countries[s.country];
    const own = s.country === player;
    // 折れ線は 52 週の記録 + いまの値段 (はじめの週でも 1 点は出る)。足りない頭は空けずに詰める
    const history = [...s.hist, s.price];
    const div52 = Math.floor((s.yearYield * s.price) / 1000);
    const buyReason = cannotBuy(world, player, s.id, 1);
    const sellReason = own || s.mine > 0 ? cannotSell(world, player, s.id, 1) : 'この銘柄を持っていない';
    const money = Math.floor((world.countries[player]?.stock.money ?? 0) / 1000);
    const afford = s.price > 0 ? Math.floor((money * 1000) / s.price) : 0;
    const room = own ? s.inMarket : Math.max(0, HOLD_CAP - s.mine);
    const d = ind?.get(s.id);
    return {
      id: s.id,
      country: s.country,
      kind: s.sector,
      name: s.name,
      countryName: c?.name ?? `国 ${s.country}`,
      color: c?.color ?? 0x888888,
      price: s.price,
      weekAgo: s.weekAgo,
      history,
      divWeek: Math.floor(div52 / 52),
      div52,
      held: s.mine,
      market: s.inMarket,
      state: s.frozen ? 'frozen' : s.closed && !own ? 'blocked' : 'ok',
      frozenFrom: undefined,
      maxBuy: buyReason ? 0 : Math.min(room, s.inMarket, afford),
      buyReason,
      sellReason,
      dev: d ? { index: d.idx, base: d.idxBase, target: d.target } : undefined,
    };
  });
  return {
    country: player,
    money: Math.floor((world.countries[player]?.stock.money ?? 0) / 1000),
    stocks,
    weeks,
    divWeek: Math.floor(v.divWeek / 1000),
    divTotal: Math.floor(v.divTotal / 1000),
    selfBlocked: closed.has(player),
    resources: Object.entries(v.res)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, p]) => {
        const h = resHist.get(k) ?? [];
        const history = [...h, p.price];
        return { key: k, name: RES_NAME[k] ?? k, price: p.price, weekAgo: h.length ? h[h.length - 1] : p.price, history, target: p.target };
      }),
  };
}
