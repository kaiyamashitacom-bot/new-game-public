// 株の市場と資源の相場 (GAME_RULES 18 章、STAGE4 S4-11)。ゲームの中のお金だけの架空の仕組み。
// 本物のお金・株・会社とは一切つながらない (外へ送る・外から読む通信はない)。運なし・整数 (値段・お金は × 1000)。
// - 国ごと 4 銘柄 (重工業・石油・資源・造船・海運・民需・商い)、1 銘柄 1,000 口 (国 600 / 市場 400)
// - 毎日 (世界の 0 時): 指標 → 目標の値段 → 値段 (差 ÷ 10 を 0 に向けて丸め、最低 ±1) + その日の売り買いの押し
// - 1 週ごと: 配当 (値段 × 0.0015 × 業績、銘柄の国のお金から)・52 週の記録・コンピューターの国の売り買い
// - 戦争の相手の銘柄は買えない・凍る (売れない・配当なし)、滅ぶと 0、資本の封鎖、1 国 250 口まで、自国の持ち分は売れない
// - まだない物 (S4-09 の制裁 sanctioned・S4-04 の差し押さえ seizeValue) は council.ts・diplomacy.ts から
import { nationLevel, worldLevel } from './cycleMul';
import { policyEffect } from './policy';
import { buildingId } from './economy';
import { diplomacyTable, marketTable as M, plain, worldProfiles } from '@game/data';
import type { Country, World } from './state';
import { atWar, chunksControlledBy, countryName } from './world';
import { addRelation, relationOf } from './diplomacy';
import { researchOf } from './research';
import { isMember, sanctionedBy } from './council';

const ONE = 1000;
const ms = (x: number) => Math.round(x * ONE);
const BASE = ms(M.basePrice);
const FLOOR = ms(M.indexFloor);
const FEE = ms(M.sellFee);
const DIV = Math.round(M.dividend * 1_000_000); // 0.0015 → 1500 ppm
const PORT = buildingId('port');
const DAY = plain.ticksPerDay; // 読み込みの順で world.ts がまだのときもあるので data から
const SECTORS = M.sectors;

export type Share = {
  /** 国の番号 × 4 + 産業 (0 重工業・1 石油・資源・2 造船・海運・3 民需・商い) */
  id: number;
  country: number;
  sector: number;
  /** 1 口の値段と目標 (お金 × 1000) */
  price: number;
  target: number;
  /** 世界ができた日 (銘柄ができた日) の指標と、きのうの指標 (× 1000) */
  idxBase: number;
  idx: number;
  /** 持っている口 (国 → 口)。銘柄の国の分 = 国の持ち分 (売れない・配当なし) */
  holders: Record<number, number>;
  /** きょう市場で買われた口・売られた口 (値段の押し) */
  bought: number;
  sold: number;
  /** 52 週の値段と指標 (古い順) */
  hist: number[];
  idxHist: number[];
  /** この前の週の 1 口の配当 (お金 × 1000) */
  lastDiv: number;
};

export type ResPrice = { price: number; target: number };

export type Market = {
  /** 銘柄 (番号の小さい順) */
  shares: Share[];
  /** 資本の封鎖をしている国 (外国が新しく買えない) */
  closed: number[];
  /** 資源の相場 (資源の key → 1 単位の値段。お金 × 1000) */
  res: Record<string, ResPrice>;
  /** 国ごとのもらった配当 (この前の週・合計。お金 × 1000) */
  divWeek: Record<number, number>;
  divTotal: Record<number, number>;
};

export function marketOf(world: World): Market {
  if (!world.market) world.market = { shares: [], closed: [], res: {}, divWeek: {}, divTotal: {} };
  return world.market;
}

/** 銘柄の名前 (国名 + 産業。架空) */
export function shareName(world: World, s: Share): string {
  return `${countryName(world, s.country)}${SECTORS[s.sector].name}`;
}

const inMarket = (s: Share) => M.shares - Object.values(s.holders).reduce((a, b) => a + b, 0);
const findShare = (world: World, id: number) => world.market?.shares.find((s) => s.id === id);

// ------------------------------------------------------------------ 差し込む口 (まだない物)

/** 協約会議の制裁中か (S4-09) */
export function sanctioned(world: World, country: number): boolean {
  return sanctionedBy(world, country);
}

/**
 * 差し押さえ (S4-04): from の持つ「to の国の銘柄」の口を、値打ち value (お金 × 1000) まで to のもの (国の持ち分) にする。
 * 銘柄の番号の順・1 口ずつ値段で数え、移した値打ちを返す
 */
export function seizeValue(world: World, from: number, to: number, value: number): number {
  let got = 0;
  for (const s of marketOf(world).shares) {
    if (got >= value) break;
    if (s.country !== to) continue;
    const have = s.holders[from] ?? 0;
    const n = Math.min(have, Math.ceil((value - got) / Math.max(1, s.price)));
    if (n <= 0) continue;
    setHold(s, from, have - n);
    setHold(s, to, (s.holders[to] ?? 0) + n);
    got += n * s.price;
  }
  return got;
}

function setHold(s: Share, c: number, n: number): void {
  if (n > 0) s.holders[c] = n;
  else delete s.holders[c];
}

// ------------------------------------------------------------------ 指標と目標

type CountryStats = { owned: number; held: number; ports: number };

function countryStats(world: World, country: number): CountryStats {
  const hx = world.map.hex;
  let owned = 0;
  let held = 0;
  let ports = 0;
  // 自国が持つマス (owner) を、持ち主か支配する国の区画から数える
  const chunks = new Set<number>(chunksControlledBy(world, country));
  for (const cid of world.map.chunks.keys()) {
    if (chunks.has(cid)) continue;
    const base = cid << 10;
    for (let i = 0; i < 625; i++)
      if (hx.owner[base + i] === country) {
        chunks.add(cid);
        break;
      }
  }
  for (const cid of [...chunks].sort((a, b) => a - b)) {
    const base = cid << 10;
    for (let i = 0; i < 625; i++) {
      const h = base + i;
      if (hx.owner[h] === country) {
        owned++;
        if (hx.controller[h] === country) held++;
      }
      if (hx.controller[h] === country && hx.building[h] === PORT) ports++;
    }
  }
  return { owned, held, ports };
}

/** 銘柄の指標 (× 1000、きのうの帳簿から) */
function indexOf(world: World, c: Country, sector: number, st: CountryStats): number {
  const L = c.ledger;
  const inn = (k: string) => Math.max(0, L.in[k] ?? 0);
  switch (SECTORS[sector].key) {
    case 'heavy':
      return L.production + L.shipProduction;
    case 'resources':
      return inn('iron') + inn('coal') + inn('rubber') + inn('aluminium') + 2 * (inn('oil') + inn('lumen'));
    case 'shipping':
      return L.shipProduction + st.ports * ms(M.portIndex);
    default:
      return inn('money');
  }
}

/** 目標の値段 = 基準 × (指標 ÷ はじめの指標) × 国の様子 × 研究 (× 制裁) */
function targetOf(world: World, c: Country, s: Share, st: CountryStats): number {
  let t = Math.floor((BASE * (s.idx + FLOOR)) / (s.idxBase + FLOOR));
  const stab = Math.max(ms(M.stateMin), Math.min(ms(M.stateMax), c.stability * 10));
  t = Math.floor((t * stab) / ONE);
  if (st.owned > 0) t = Math.floor((t * st.held) / st.owned);
  if (c.capitalHeldSince >= 0) t = Math.floor((t * ms(M.capitalFallen)) / ONE);
  const done = researchOf(c).done;
  const n = SECTORS[s.sector].nodes.filter((k) => done.includes(k)).length;
  t = Math.floor((t * (ONE + n * ms(M.techBonus))) / ONE);
  if (sanctioned(world, c.id)) t = Math.floor((t * ms(M.sanction)) / ONE);
  if (world.cycle) t = Math.floor((t * nationLevel(world, c.id)) / 100_000); // 段階 5: 景気 × N'/100
  return Math.max(1, t);
}

/** 差 ÷ 10 を 0 に向けて丸め、差があって動きが 0 なら ±1 */
function stepToward(price: number, target: number): number {
  const d = target - price;
  let mv = Math.trunc(d / M.moveDiv);
  if (d !== 0 && mv === 0) mv = d > 0 ? 1 : -1;
  return mv;
}

// ------------------------------------------------------------------ 世界の 1 日

/** 世界の 0 時: 銘柄を作る・消す、値段、1 週ごとの配当と記録とコンピューターの国の売り買い、資源の相場 */
export function marketDay(world: World): void {
  const m = marketOf(world);
  const day = Math.floor(world.tick / DAY);
  // 1. 滅んだ国の銘柄は 0 (持っていた口は消える)。新しい国の銘柄を作る
  m.shares = m.shares.filter((s) => world.countries[s.country]?.alive && !world.countries[s.country].rebel);
  m.closed = m.closed.filter((c) => world.countries[c]?.alive);
  const have = new Set(m.shares.map((s) => s.country));
  const stats = new Map<number, CountryStats>();
  const statOf = (c: number) => {
    let st = stats.get(c);
    if (!st) stats.set(c, (st = countryStats(world, c)));
    return st;
  };
  for (const c of world.countries) {
    if (!c || !c.alive || c.rebel || have.has(c.id)) continue;
    // 帳簿ができてから (世界ができた日の 0 時はまだ帳簿がない。建国した国は 1 日たってから)
    if (world.tick < DAY || world.tick - (c.foundedTick ?? 0) < DAY) continue;
    for (let k = 0; k < SECTORS.length; k++) {
      const idx = indexOf(world, c, k, statOf(c.id));
      m.shares.push({
        id: c.id * 4 + k,
        country: c.id,
        sector: k,
        price: BASE,
        target: BASE,
        idxBase: idx,
        idx,
        holders: { [c.id]: M.ownShares },
        bought: 0,
        sold: 0,
        hist: [],
        idxHist: [],
        lastDiv: 0,
      });
    }
  }
  m.shares.sort((a, b) => a.id - b.id);
  // 2. 値段
  for (const s of m.shares) {
    const c = world.countries[s.country];
    s.idx = indexOf(world, c, s.sector, statOf(s.country));
    s.target = targetOf(world, c, s, statOf(s.country));
    let mv = stepToward(s.price, s.target);
    // 売り買いでも動く: (買い − 売り) ÷ 1,000 × 0.5、1 日 ±5% まで
    const net = s.bought - s.sold;
    if (net) {
      const cap = Math.floor((s.price * ms(M.pressureMax)) / ONE);
      let push = Math.trunc((s.price * net * ms(M.pressure)) / (M.shares * ONE));
      push = Math.max(-cap, Math.min(cap, push));
      mv += push;
    }
    s.price = Math.max(1, s.price + mv);
    s.bought = 0;
    s.sold = 0;
  }
  // 3. 1 週ごと
  if (day % 7 === 0) {
    m.divWeek = {};
    for (const s of m.shares) weekly(world, m, s);
    for (const c of world.countries) if (c && c.alive && !c.isPlayer && !c.rebel) aiTrade(world, c);
  }
  // 4. 資源の相場
  resourcesDay(world, m);
}

function weekly(world: World, m: Market, s: Share): void {
  // 配当: 1 口あたり 値段 × 0.0015 × 業績 (今週の指標 ÷ 52 週の平均、0.5〜1.5)
  const avg = s.idxHist.length ? Math.floor(s.idxHist.reduce((a, b) => a + b, 0) / s.idxHist.length) : s.idx;
  const perf = Math.max(
    ms(M.perfMin),
    Math.min(ms(M.perfMax), Math.floor(((s.idx + FLOOR) * ONE) / (avg + FLOOR))),
  );
  let per = Math.floor((Math.floor((s.price * DIV) / 1_000_000) * perf) / ONE);
  if (world.cycle) per = Math.floor((per * nationLevel(world, s.country)) / 100_000); // 段階 5: 配当 × N'/100
  s.lastDiv = per;
  const issuer = world.countries[s.country];
  const payees = Object.keys(s.holders)
    .map(Number)
    .filter((c) => c !== s.country && !atWar(world, c, s.country) && world.countries[c]?.alive)
    .sort((a, b) => a - b);
  let total = 0;
  for (const c of payees) total += per * s.holders[c];
  // 配当はその銘柄の国のお金から (お金が足りなければ、ある分を口の割合で)
  const money = Math.max(0, issuer.stock.money ?? 0);
  for (const c of payees) {
    const want = per * s.holders[c];
    const pay = total <= money ? want : Math.floor((want * money) / Math.max(1, total));
    if (pay <= 0) continue;
    issuer.stock.money = (issuer.stock.money ?? 0) - pay;
    const k = world.countries[c];
    // 国の歩み (S5-01)「大商会」: 受け取る配当 +20% (上乗せは出す国からは引かない)
    const got = pay + Math.floor((pay * policyEffect(k, 'dividend')) / 1000);
    k.stock.money = (k.stock.money ?? 0) + got;
    m.divWeek[c] = (m.divWeek[c] ?? 0) + got;
    m.divTotal[c] = (m.divTotal[c] ?? 0) + got;
  }
  s.hist.push(s.price);
  s.idxHist.push(s.idx);
  if (s.hist.length > M.weeks) s.hist.shift();
  if (s.idxHist.length > M.weeks) s.idxHist.shift();
}

function resourcesDay(world: World, m: Market): void {
  const R = M.resources;
  const keys = Object.keys(diplomacyTable.prices).filter((k) => !k.startsWith('_') && !R.exclude.includes(k));
  for (const k of keys.sort()) {
    let made = 0;
    let used = 0;
    for (const c of world.countries) {
      if (!c || !c.alive) continue;
      made += Math.max(0, c.ledger.in[k] ?? 0);
      used += Math.max(0, c.ledger.out[k] ?? 0);
    }
    const ratio =
      made === 0
        ? used > 0
          ? ms(R.max)
          : ONE
        : Math.max(ms(R.min), Math.min(ms(R.max), Math.floor((used * ONE) / made)));
    const base = ms(diplomacyTable.prices[k]);
    let target = Math.max(1, Math.floor((base * ratio) / ONE));
    if (world.cycle) target = Math.max(1, Math.floor((target * worldLevel(world)) / 100_000)); // 段階 5: × W/100
    const p = m.res[k] ?? { price: base, target: base };
    p.target = target;
    p.price = Math.max(1, p.price + stepToward(p.price, target));
    m.res[k] = p;
  }
}

// ------------------------------------------------------------------ 売り買い (命令)

/** 買えないなら理由 (画面のボタンもこれを使う) */
export function cannotBuy(world: World, country: number, id: number, count: number): string | null {
  const s = findShare(world, id);
  if (!s) return 'その銘柄はない';
  if (!(Number.isInteger(count) && count >= 1 && count <= M.shares)) return `口数は 1〜${M.shares}`;
  const own = s.country === country;
  if (!own) {
    if (atWar(world, country, s.country)) return '戦争している相手の銘柄は買えない';
    if (marketOf(world).closed.includes(s.country))
      return 'その国は資本の封鎖をしている (外国は新しく買えない)';
    if (sanctioned(world, s.country) && isMember(world, country))
      return '制裁中の国の銘柄は買えない (協約連盟の加盟国)';
    if ((s.holders[country] ?? 0) + count > M.maxHold)
      return `1 つの銘柄を持てるのは ${M.maxHold} 口 (${Math.floor((M.maxHold * 100) / M.shares)}%) まで`;
  }
  if (inMarket(s) < count) return `市場にあるのは ${inMarket(s)} 口`;
  if ((world.countries[country].stock.money ?? 0) < s.price * count) return 'お金が足りない';
  return null;
}

/** 売れないなら理由 */
export function cannotSell(world: World, country: number, id: number, count: number): string | null {
  const s = findShare(world, id);
  if (!s) return 'その銘柄はない';
  if (!(Number.isInteger(count) && count >= 1 && count <= M.shares)) return `口数は 1〜${M.shares}`;
  if (s.country === country) return '自国の持ち分は売れない';
  if (atWar(world, country, s.country)) return '戦争している相手の銘柄は凍っている (講和まで売れない)';
  if ((s.holders[country] ?? 0) < count) return '持っている口が足りない';
  return null;
}

export function buyShares(world: World, country: number, id: number, count: number): string | null {
  const why = cannotBuy(world, country, id, count);
  if (why) return why;
  const s = findShare(world, id)!;
  const c = world.countries[country];
  c.stock.money = (c.stock.money ?? 0) - s.price * count;
  setHold(s, country, (s.holders[country] ?? 0) + count);
  s.bought += count;
  return null;
}

export function sellShares(world: World, country: number, id: number, count: number): string | null {
  const why = cannotSell(world, country, id, count);
  if (why) return why;
  const s = findShare(world, id)!;
  const c = world.countries[country];
  c.stock.money = (c.stock.money ?? 0) + Math.floor((s.price * count * (ONE - FEE)) / ONE);
  setHold(s, country, s.holders[country] - count);
  s.sold += count;
  return null;
}

/** 資本の封鎖 (外国が新しく買うのを止める)。始めるとき、持っている国との関係 −10 */
export function setCapitalBlock(world: World, country: number, on: boolean): string | null {
  const m = marketOf(world);
  const now = m.closed.includes(country);
  if (on === now) return on ? 'もう封鎖している' : '封鎖していない';
  if (!on) {
    m.closed = m.closed.filter((c) => c !== country);
    return null;
  }
  m.closed = [...m.closed, country].sort((a, b) => a - b);
  const holders = new Set<number>();
  for (const s of m.shares)
    if (s.country === country)
      for (const k of Object.keys(s.holders).map(Number)) if (k !== country) holders.add(k);
  for (const k of [...holders].sort((a, b) => a - b)) addRelation(world, country, k, ms(M.blockRelation));
  return null;
}

// ------------------------------------------------------------------ コンピューターの国 (18 章)

/** country の持つ、target の国の銘柄の値打ち (お金 × 1000) */
export function heldValue(world: World, country: number, target: number): number {
  let v = 0;
  for (const s of world.market?.shares ?? [])
    if (s.country === target) v += (s.holders[country] ?? 0) * s.price;
  return v;
}

/** 配当の割合 (‰ / 週) */
const yieldOf = (s: Share) => Math.floor((s.lastDiv * 1_000_000) / Math.max(1, s.price));

function aiTrade(world: World, c: Country): void {
  const m = marketOf(world);
  const money = c.stock.money ?? 0;
  const income = Math.max(0, c.ledger.in.money ?? 0) - Math.max(0, c.ledger.out.money ?? 0);
  const mine = m.shares.filter((s) => s.country !== c.id && (s.holders[c.id] ?? 0) > 0);
  // お金が 30 日分の収入を切ったら、配当の割合の低い順に 1 銘柄売る
  if (mine.length && money < Math.max(0, income) * M.ai.sellDays) {
    const sell = mine
      .filter((s) => !atWar(world, c.id, s.country))
      .sort((a, b) => yieldOf(a) - yieldOf(b) || a.id - b.id)[0];
    if (sell) sellShares(world, c.id, sell.id, sell.holders[c.id]);
    return;
  }
  if (personaEconomy(c) < M.ai.economyMin) return;
  // 持ち株の値打ちをお金の 10% まで。関係 0 以上・戦争していない国の、配当の割合の高い銘柄 (同じなら番号の小さい方)
  let value = 0;
  for (const s of mine) value += s.holders[c.id] * s.price;
  const room = Math.floor((money * ms(M.ai.budget)) / ONE) - value;
  if (room <= 0) return;
  const best = m.shares
    .filter(
      (s) =>
        s.country !== c.id &&
        relationOf(world, c.id, s.country) >= 0 &&
        cannotBuy(world, c.id, s.id, 1) === null,
    )
    .sort((a, b) => yieldOf(b) - yieldOf(a) || a.id - b.id)[0];
  if (!best) return;
  const n = Math.min(Math.floor(room / best.price), M.maxHold - (best.holders[c.id] ?? 0), inMarket(best));
  if (n >= 1) buyShares(world, c.id, best.id, n);
}

/** 経済好き (世界づくり部の性格。ai2b の personaOf と同じ。建てた国・ない国は 5) */
function personaEconomy(c: Country): number {
  const p = worldProfiles.find((x) => x.key === c.key) as { persona?: { economy?: number } } | undefined;
  return p?.persona?.economy ?? 5;
}

// ------------------------------------------------------------------ 画面へ (読むだけ)

export type ShareView = {
  id: number;
  country: number;
  sector: number;
  name: string;
  price: number;
  /** 1 週前の値段 (なければ今の値段) */
  weekAgo: number;
  /** 配当の割合 (1 年あたり ‰ = この前の週の配当 × 52 ÷ 値段) */
  yearYield: number;
  inMarket: number;
  mine: number;
  /** 戦争の相手の銘柄 (凍っている) */
  frozen: boolean;
  closed: boolean;
  hist: number[];
};

/** 「相場」のパネルの銘柄の一覧 (country から見た) */
export function marketView(
  world: World,
  country: number,
): {
  shares: ShareView[];
  res: Record<string, ResPrice>;
  divWeek: number;
  divTotal: number;
} {
  const m = marketOf(world);
  return {
    shares: m.shares.map((s) => ({
      id: s.id,
      country: s.country,
      sector: s.sector,
      name: shareName(world, s),
      price: s.price,
      weekAgo: s.hist.length ? s.hist[s.hist.length - 1] : s.price,
      yearYield: Math.floor((s.lastDiv * 52 * ONE) / Math.max(1, s.price)),
      inMarket: inMarket(s),
      mine: s.holders[country] ?? 0,
      frozen: atWar(world, country, s.country),
      closed: m.closed.includes(s.country),
      hist: [...s.hist],
    })),
    res: { ...m.res },
    divWeek: m.divWeek[country] ?? 0,
    divTotal: m.divTotal[country] ?? 0,
  };
}

/** 開発用「指標を見る」: 銘柄ごとの指標・はじめの指標・目標・値段 */
export function marketIndicators(world: World): {
  id: number;
  name: string;
  idx: number;
  idxBase: number;
  target: number;
  price: number;
  lastDiv: number;
}[] {
  return marketOf(world).shares.map((s) => ({
    id: s.id,
    name: shareName(world, s),
    idx: s.idx,
    idxBase: s.idxBase,
    target: s.target,
    price: s.price,
    lastDiv: s.lastDiv,
  }));
}

export type MarketCommand =
  | { kind: 'buyShares'; share: number; count: number }
  | { kind: 'sellShares'; share: number; count: number }
  | { kind: 'setCapitalBlock'; on: boolean };

export const MARKET_COMMANDS = new Set<string>(['buyShares', 'sellShares', 'setCapitalBlock']);

export function applyMarket(world: World, country: number, cmd: MarketCommand): string | null {
  switch (cmd.kind) {
    case 'buyShares':
      return buyShares(world, country, Math.floor(Number(cmd.share)), Math.floor(Number(cmd.count)));
    case 'sellShares':
      return sellShares(world, country, Math.floor(Number(cmd.share)), Math.floor(Number(cmd.count)));
    case 'setCapitalBlock':
      return setCapitalBlock(world, country, !!cmd.on);
  }
  return 'ない命令';
}
