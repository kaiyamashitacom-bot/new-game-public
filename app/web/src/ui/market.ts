// 相場のパネル (段階 4 S4-11、GAME_RULES 18 章「株の市場」・アイデア部 B1「資源の相場」) が読む形と、数えるだけの小さな関数。
// ゲームの中のお金だけの架空の仕組み。本物のお金・株・会社とは一切つながらない (外へ送る・外から読む通信もない)。
// 値段は sim と同じく 1000 倍の整数 (100000 = 100.000)。お金は帳簿と同じ整数。
// sim の形 (中身 4 代目の S4-11) が入ったら Worker / サーバーの答えをこの形にして渡す。入るまでは sampleMarket の見本で形だけ見る。
import { plain } from '@game/data';
import { bigNum } from './numText';

/** 銘柄の種類 (18 章の 4 つ、この並び) */
export const STOCK_KINDS = ['重工業', '石油・資源', '造船・海運', '民需・商い'] as const;
export const STOCK_INDEX_TEXT = [
  '軍需工場・造船所の生産点の合計 × 電力の足り具合',
  '鉱山・油井などの 1 日の産出 (石油と光鉱は ×2)',
  '造船所の生産点 + 港の数 × 10 + 海の道で運んだ量 ÷ 10',
  '民需工場のお金 + 税',
];
/** 1 銘柄の口数・国の持ち分・1 国の上限・売るときの手数料 (18 章) */
export const SHARES_TOTAL = 1000;
export const SHARES_STATE = 600;
export const HOLD_CAP = 250;
export const SELL_RATE = 0.98;

/** ok = ふつう / frozen = 戦争の相手 (売れない・配当なし) / blocked = 資本の封鎖 (新しく買えない) / fallen = 滅んだ (値打ち 0) */
export type StockState = 'ok' | 'frozen' | 'blocked' | 'fallen';

export type StockRow = {
  /** 銘柄の番号 (命令に使う) */
  id: number;
  country: number;
  /** 0 重工業 / 1 石油・資源 / 2 造船・海運 / 3 民需・商い */
  kind: number;
  /** 国名 + 産業 (架空) */
  name: string;
  countryName: string;
  color: number;
  /** いまの値段・1 週前の値段 (× 1000) */
  price: number;
  weekAgo: number;
  /** 52 週の週の終わりの値段 (× 1000、古い順。いちばん後ろが今週) */
  history: number[];
  /** 1 口の今週の配当・52 週分の配当 (お金 × 1000) */
  divWeek: number;
  div52: number;
  /** 自分の国が持つ口 (自国の銘柄なら国の持ち分 600 + 買い戻した口) */
  held: number;
  /** 市場に残っている口 */
  market: number;
  state: StockState;
  /** 制裁中 (S4-09 が入るまではいつも false) */
  sanctioned?: boolean;
  /** 出来事 (history の位置と短い字: 開戦・首都陥落・滅亡・封鎖) */
  events?: { at: number; label: string }[];
  /** 凍結が始まった history の位置 */
  frozenFrom?: number;
  /** sim が数えた「いま買える口」と断る理由 (あればこちらを使う。なければ下の tradeLimits で数える) */
  maxBuy?: number;
  buyReason?: string | null;
  sellReason?: string | null;
  /** 開発用「指標を見る」: 指標のいま・世界ができた日の指標・目標の値段 (× 1000) */
  dev?: { index: number; base: number; target: number };
};

/** 資源の世界の値段 (アイデア部 B1、段階 4 では目安だけ) */
export type ResourcePriceRow = { key: string; name: string; price: number; weekAgo: number; history: number[]; /** 目標の値段 (余り ÷ 足りない量から) */ target?: number };

export type MarketView = {
  /** 自分の国 */
  country: number;
  /** 使えるお金 */
  money: number;
  stocks: StockRow[];
  /** 52 週の点の刻み (history の位置ごと。すべての銘柄で同じ) */
  weeks: number[];
  /** この前の週にもらった配当・これまでにもらった配当の合計 (お金) */
  divWeek: number;
  divTotal: number;
  /** 滅んで消えた持ち株 (記録) */
  lost?: { name: string; shares: number }[];
  /** 自分の国が資本の封鎖をしているか (外国の新しい買いを止める) */
  selfBlocked?: boolean;
  resources?: ResourcePriceRow[];
};

// ------------------------------------------------------------------ 字

/** 値段 (× 1000) → 「100.4」(10 より小さいときは「2.35」) */
export function fmtPrice(p: number): string {
  // 10 より小さい値段 (資源の相場) は 2 桁まで
  if (p < 10_000) return (Math.floor(p / 10) / 100).toFixed(2);
  return (Math.floor(p / 100) / 10).toFixed(1);
}
/** お金 → 「9,600」「2.46万」「1.23億」(numText の bigNum) */
export const fmtMoney = bigNum;
/** 上げ下げの割合 (前 → 今) → { 字, 向き }。▲ ▼ ±0 は色だけに頼らないため */
export function change(prev: number, now: number): { text: string; dir: 'up' | 'down' | 'flat' } {
  if (prev <= 0 || prev === now) return { text: '±0.0%', dir: 'flat' };
  const pct = ((now - prev) / prev) * 100;
  const s = Math.abs(pct).toFixed(1);
  if (s === '0.0') return { text: '±0.0%', dir: 'flat' };
  return pct > 0 ? { text: `▲${s}%`, dir: 'up' } : { text: `▼${s}%`, dir: 'down' };
}
/** 配当の割合 (1 口の 52 週分の配当 ÷ 値段) → 「8.1%」 */
export function yieldText(r: Pick<StockRow, 'div52' | 'price' | 'state'>): string {
  if (r.state === 'frozen') return '止';
  if (r.state === 'fallen' || r.price <= 0) return '—';
  return `${((r.div52 / r.price) * 100).toFixed(1)}%`;
}

// ------------------------------------------------------------------ 売り買い

export type TradeLimits = {
  /** いま買える口 (0 なら buyReason) */
  maxBuy: number;
  /** いま売れる口 (0 なら sellReason) */
  maxSell: number;
  buyReason: string | null;
  sellReason: string | null;
  /** あと何口持てるか (1 国 250 まで。自国の買い戻しは市場の残りまで) */
  room: number;
};

/** 買える口・売れる口と断る理由 (18 章)。sim が maxBuy・理由を送ってきたらそちらを優先する */
export function tradeLimits(r: StockRow, money: number, self: number): TradeLimits {
  const own = r.country === self;
  const room = own ? r.market : Math.max(0, HOLD_CAP - r.held);
  const afford = r.price > 0 ? Math.floor((money * 1000) / r.price) : 0;
  let buyReason: string | null = null;
  if (r.state === 'fallen') buyReason = 'この国は滅んだ (値打ち 0)';
  else if (r.state === 'frozen') buyReason = '戦争の相手の銘柄は買えない';
  else if (r.sanctioned) buyReason = '制裁中の国の銘柄は新しく買えない';
  else if (r.state === 'blocked' && !own) buyReason = '資本の封鎖: この国が外国の新しい買いを止めている';
  else if (!own && room <= 0) buyReason = `上限: 1 国が持てるのは ${HOLD_CAP} 口まで`;
  else if (r.market <= 0) buyReason = '市場に口が残っていない';
  else if (afford <= 0) buyReason = `お金が足りない (1 口 ${fmtPrice(r.price)})`;
  let maxBuy = buyReason ? 0 : Math.min(room, r.market, afford);
  if (r.maxBuy !== undefined) maxBuy = r.maxBuy;
  if (r.buyReason !== undefined) buyReason = r.buyReason;
  let sellReason: string | null = null;
  if (r.state === 'fallen') sellReason = 'この国は滅んだ (持っていた口は消えた)';
  else if (own) sellReason = '自国の持ち分 (はじめの 600 口と買い戻した口) は売れない';
  else if (r.held <= 0) sellReason = 'この銘柄を持っていない';
  else if (r.state === 'frozen') sellReason = '凍結中: 戦争の相手の銘柄は売れない (講和で戻る)';
  if (r.sellReason !== undefined) sellReason = r.sellReason;
  const maxSell = sellReason ? 0 : r.held;
  return { maxBuy: Math.max(0, maxBuy), maxSell, buyReason, sellReason, room };
}

/** n 口を買う額・売って入る額 (お金、切り捨て) と、明日の値段への動き (‰、1 日 ±5% まで) */
export function tradeMoney(price: number, n: number): { buy: number; sell: number; pushPermille: number } {
  return {
    buy: Math.ceil((price * n) / 1000),
    sell: Math.floor((price * n * SELL_RATE) / 1000),
    pushPermille: Math.min(50, Math.floor((n * 1000 * 0.5) / SHARES_TOTAL)),
  };
}

// ------------------------------------------------------------------ 一覧・まとめ

export type Filter = 'self' | 'held' | 'all';

/** 絞り込みと並び (自国 → 国の番号 → 種類。持ち株は値打ちの大きい順) */
export function filterStocks(v: MarketView, f: Filter, kind: number | null): StockRow[] {
  let rows = v.stocks.filter((r) => kind === null || r.kind === kind);
  if (f === 'self') rows = rows.filter((r) => r.country === v.country);
  if (f === 'held') rows = rows.filter((r) => r.held > 0 && r.country !== v.country);
  const key = (r: StockRow) => (r.country === v.country ? -1 : r.country) * 4 + r.kind;
  if (f === 'held') return [...rows].sort((a, b) => b.price * b.held - a.price * a.held || key(a) - key(b));
  return [...rows].sort((a, b) => key(a) - key(b));
}

export type HoldSummary = {
  /** 持ち株 (自国の持ち分は入れない) の値打ち・1 週前の値打ち・凍結中の値打ち */
  value: number;
  weekAgo: number;
  frozen: number;
  /** 国ごとの値打ち (大きい順) */
  byCountry: { country: number; name: string; color: number; value: number; shares: number; frozen: boolean; fallen: boolean }[];
};

export function holdSummary(v: MarketView): HoldSummary {
  const m = new Map<number, HoldSummary['byCountry'][number]>();
  let value = 0;
  let weekAgo = 0;
  let frozen = 0;
  for (const r of v.stocks) {
    if (r.country === v.country || r.held <= 0) continue;
    const val = Math.floor((r.price * r.held) / 1000);
    value += val;
    weekAgo += Math.floor((r.weekAgo * r.held) / 1000);
    if (r.state === 'frozen') frozen += val;
    const c = m.get(r.country) ?? { country: r.country, name: r.countryName, color: r.color, value: 0, shares: 0, frozen: r.state === 'frozen', fallen: r.state === 'fallen' };
    c.value += val;
    c.shares += r.held;
    m.set(r.country, c);
  }
  return { value, weekAgo, frozen, byCountry: [...m.values()].sort((a, b) => b.value - a.value || a.country - b.country) };
}

// ------------------------------------------------------------------ 折れ線の目盛り

/** きりのいい目盛り (1・2・5 × 10ⁿ) を 2〜6 本 (下と上を挟む)。値は × 1000 */
export function niceTicks(min: number, max: number): number[] {
  const lo = min / 1000;
  const hi = max / 1000;
  const span = Math.max(hi - lo, 1);
  const raw = span / 3;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * p).find((s) => span / s <= 4) ?? 10 * p;
  const out: number[] = [];
  // 下と上はきりのいい数まで広げる (線が 1 本だけにならないように)
  for (let t = Math.floor(lo / step) * step; t <= Math.ceil(hi / step) * step + 1e-9; t += step) out.push(Math.round(t * 1000));
  return out;
}

// ------------------------------------------------------------------ 見本 (sim が入るまで、形を見る用)

function rng(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 見本の相場 (18 章の「差 ÷ 10、0 に向けて丸め、最低 ±1」で 52 週を回した架空の数)。
 * countries の 2 番目を戦争の相手 (凍結)、3 番目を資本の封鎖、4 番目を滅んだ国にする。
 */
export function sampleMarket(self: number, countries: { id: number; name: string; color: number; alive?: boolean }[], tick: number, money = 24_600): MarketView {
  const others = countries.filter((c) => c.id !== self).slice(0, 11);
  const me = countries.find((c) => c.id === self) ?? { id: self, name: '自国', color: 0xd9b25a };
  const list = [me, ...others];
  const week = plain.ticksPerDay * 7;
  const weeks = Array.from({ length: 52 }, (_, i) => Math.max(0, tick - (51 - i) * week));
  const enemy = others[0]?.id;
  const block = others[1]?.id;
  const fallen = others[2]?.id;
  const stocks: StockRow[] = [];
  for (const c of list) {
    for (let k = 0; k < 4; k++) {
      const r = rng(c.id * 101 + k * 17 + 5);
      const growth = 0.85 + r() * 0.5;
      let p = 100_000;
      const hist: number[] = [];
      let target = 100_000;
      for (let w = 0; w < 52; w++) {
        target = Math.floor(100_000 * (1 + ((growth - 1) * w) / 52) * (0.97 + r() * 0.06));
        if (c.id === enemy && w >= 40) target = Math.floor(target * (1 - [0.22, 0.12, 0.38, 0.16][k] * Math.min(1, (w - 40) / 8)));
        if (c.id === fallen && w >= 30) target = Math.floor(target * Math.max(0.2, 1 - (w - 30) / 12));
        for (let d = 0; d < 7; d++) {
          const diff = target - p;
          let mv = Math.trunc(diff / 10);
          if (mv === 0 && diff !== 0) mv = diff > 0 ? 1 : -1;
          p += mv;
        }
        if (c.id === fallen && w >= 46) p = 0;
        hist.push(p);
      }
      const state: StockState = c.id === fallen ? 'fallen' : c.id === enemy ? 'frozen' : c.id === block ? 'blocked' : 'ok';
      const held = c.id === self ? SHARES_STATE + (k === 0 ? 30 : 0) : state === 'fallen' ? 0 : [120, 60, 200, 0, 150, 0, 250, 40, 0, 70][(c.id * 4 + k) % 10];
      const market = state === 'fallen' ? 0 : c.id === self ? 400 - 30 * (k === 0 ? 1 : 0) - Math.floor(r() * 120) : Math.max(0, 400 - held - Math.floor(r() * 200));
      const price = hist[51];
      const perf = 0.8 + r() * 0.5;
      const divWeek = state === 'frozen' || state === 'fallen' ? 0 : Math.floor(price * 0.0015 * perf);
      const events: StockRow['events'] = [];
      if (c.id === enemy || c.id === self) events.push({ at: 40, label: '開戦' });
      if (c.id === block) events.push({ at: 45, label: '封鎖' });
      if (c.id === fallen) events.push({ at: 38, label: '首都陥落' }, { at: 46, label: '滅亡' });
      stocks.push({
        id: c.id * 4 + k,
        country: c.id,
        kind: k,
        name: `${c.name}${STOCK_KINDS[k]}`,
        countryName: c.name,
        color: c.color,
        price,
        weekAgo: hist[50],
        history: hist,
        divWeek,
        div52: state === 'fallen' ? 0 : Math.floor(price * 0.0015 * 52 * perf),
        held,
        market,
        state,
        events,
        frozenFrom: c.id === enemy ? 40 : undefined,
        dev: { index: Math.floor(5000 * growth), base: 5000, target },
      });
    }
  }
  const view: MarketView = { country: self, money, stocks, weeks, divWeek: 0, divTotal: 0, selfBlocked: false };
  for (const s of stocks) {
    if (s.country === self) continue;
    view.divWeek += Math.floor((s.divWeek * s.held) / 1000);
    view.divTotal += Math.floor((s.div52 * s.held) / 1000);
  }
  if (fallen !== undefined) view.lost = [{ name: `${others[2].name}${STOCK_KINDS[3]}`, shares: 90 }];
  view.resources = ['食料', '鉄', '石炭', '石油', 'ゴム', 'アルミ', '光鉱'].map((name, i) => {
    const r = rng(900 + i);
    let p = 10_000 * (1 + i);
    const hist: number[] = [];
    for (let w = 0; w < 52; w++) {
      p = Math.max(1000, Math.floor(p * (0.96 + r() * 0.085)));
      hist.push(p);
    }
    return { key: String(i), name, price: hist[51], weekAgo: hist[50], history: hist };
  });
  return view;
}
