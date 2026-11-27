// 資源を売る (11/13 Q34 = A、GAME_RULES 3 章「お金の稼ぎを良くする」4 (b)、TO_DEV_SIM 11/13 16:5x の 4)。総合受付
// - 命令 sellResource { kind, amount }: 倉庫の資源を resources.json の sell の値段でお金にする (量は画面の単位 = 在庫 ÷ 1000)
// - 売れるのは sell に値段のある物だけ (食料・鉄・石炭・石油・ゴム・アルミ)。光鉱・弾薬・兵員・お金・電力・人口は断る
// - 1 日に倉庫の上限 × sellDailyShare (10%) まで。国ごと・資源ごとに数え、1 日の区切りで戻す (Country.sold の day が違えば 0)
// - 在庫より多くは売れない。お金はその刻みに入る。コンピューターの国は使わない (あふれた分の自動の売りだけ)
import { resourcesTable } from '@game/data';
import type { Country, World } from './state';
import { govField } from './politics';
import { policyMul } from './policy';
import { TICKS_PER_DAY } from './world';

const PRICES = resourcesTable.sell as unknown as Record<string, number | string>;
const SHARE = Number(resourcesTable.sellDailyShare ?? 0.1);

/** 1 あたりの値段 ×1000 (売れない物は 0) */
export function sellPriceMilli(kind: string): number {
  const p = PRICES[kind];
  return typeof p === 'number' && p > 0 ? Math.round(p * 1000) : 0;
}

/** その国の売る値段 ×1000 (商業共和制 +25%。S5-06) */
export function sellPriceFor(c: Country, kind: string): number {
  const p = sellPriceMilli(kind);
  return p ? Math.floor((p * (1000 + Math.round(govField(c, 'sellPrice') * 1000))) / 1000) : 0;
}

/** 売れる資源の key */
export const SELLABLE: readonly string[] = Object.keys(PRICES).filter((k) => sellPriceMilli(k) > 0);

/** きょう、この資源をあと何 (画面の単位) 売れるか。上限 (倉庫の上限 × 10%) − きょう売った量、在庫も超えない */
export function sellLeftToday(world: World, country: number, kind: string): number {
  const c = world.countries[country];
  if (!c || !sellPriceMilli(kind)) return 0;
  const cap = Math.floor(((c.ledger?.storeCap ?? 0) / 1000) * SHARE);
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  const done = c.sold && c.sold.day === day ? (c.sold.amt[kind] ?? 0) : 0;
  return Math.max(0, Math.min(cap - done, Math.floor((c.stock[kind] ?? 0) / 1000)));
}

/** 命令 sellResource。だめなら理由 */
export function orderSellResource(world: World, country: number, kind: string, amount: number): string | null {
  const c = world.countries[country];
  if (!c?.alive) return '国がない';
  if (!sellPriceMilli(kind)) return 'この資源は売れない';
  const n = Math.floor(Number(amount));
  if (!Number.isFinite(n) || n <= 0) return '量が正しくない';
  const left = sellLeftToday(world, country, kind);
  if (n > left) return left <= 0 ? 'きょうはもう売れない' : `きょう売れるのはあと ${left} まで`;
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  if (!c.sold || c.sold.day !== day) c.sold = { day, amt: {} };
  c.sold.amt[kind] = (c.sold.amt[kind] ?? 0) + n;
  c.stock[kind] = (c.stock[kind] ?? 0) - n * 1000;
  // 国の歩み (S5-01): 商人の組合 = 売る値段 +15%
  c.stock.money = (c.stock.money ?? 0) + Math.floor((n * sellPriceFor(c, kind) * policyMul(c, 'sellPrice')) / 1000);
  return null;
}
