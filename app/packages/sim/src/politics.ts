// 政治の仕組み (S2-09、GAME_RULES 11 章)。得意・不得意を帳簿・生産・建設・結束・宣戦の決まりに。政変は 90 日。
import { stage6ProdMul } from './stage6mul';
import { politicsTable as P } from '@game/data';
import type { Country, World } from './state';
import { TICKS_PER_DAY, addLog } from './world';
import { techEffect } from './research';
import { rebelDay } from './rebels';
import { policyEffect, policyMul, policyOnGovChange } from './policy';

type Gov = (typeof P.govs)['democracy'];
const GOVS = P.govs as unknown as Record<string, Gov>;
const m = (x: number) => Math.round(x * 1000);

export const govOf = (c: Country): Gov => GOVS[c.gov] ?? GOVS.democracy;
/** 倍率 ×1000 (1000 + 差) */
export const govMul = (
  c: Country,
  k: 'money' | 'arms' | 'civ' | 'buildSpeed' | 'buildCost' | 'research',
): number => 1000 + m(govOf(c)[k]) + (k === 'money' ? policyEffect(c, 'money') : techEffect(c, k)); // 研究の効き目を足す (2b)。お金は国の歩み (S5-01) だけ
const SD = P.stabilityDaily;
const WR = P.weariness;
const CF = P.capitalFall;
/**
 * 生産の倍率 ×1000: 政変の途中 −20%、遷都の混乱 −30% (30 日)、安定度が 50 を切ると 安定度 0 で ×0.5 までまっすぐ下がる (S2-09、DQ31)
 */
export const govChangeMul = (c: Country, tick: number): number => {
  let k = c.govChange && c.govChange.until > tick ? 1000 + m(P.change.production) : 1000;
  if ((c.chaosUntil ?? -1) > tick) k = Math.floor((k * (1000 + (c.chaosMul ?? m(CF.chaosProduction)))) / 1000);
  if (c.stability < SD.lowFrom) {
    const low = m(SD.lowMinMul) + Math.floor(((1000 - m(SD.lowMinMul)) * c.stability) / SD.lowFrom);
    k = Math.floor((k * low) / 1000);
  }
  if (c.s6) k = Math.floor((k * stage6ProdMul(c, tick)) / 1000); // 総動員 +20%・立て直し −20%・合同のあと −20% (段階 6)
  return k;
};

/** 小数つきで足す (× 1000 の余りを frac に貯めて、整数の値に入れる)。戻り値 [新しい値, 新しい余り] */
function addFrac(v: number, frac: number, deltaMilli: number, lo: number, hi: number): [number, number] {
  const t = frac + deltaMilli;
  const whole = t >= 0 ? Math.floor(t / 1000) : -Math.floor(-t / 1000);
  const nv = Math.max(lo, Math.min(hi, v + whole));
  return [nv, nv === lo || nv === hi ? 0 : t - whole * 1000];
}

/**
 * 安定度と厭戦の 1 日 (S2-09、運ぶ形の世界だけ。数は politics.json、DQ31):
 * 安定度 = 借金 −1・食料切れ −2・占領された自国の都市 1 つ −0.2 (−2 まで)・厭戦 1 につき −0.02 (民主制は下がりが × 0.75)。
 * 下がるものがない日は 基準 (70、立憲君主制 80) へ +0.2。厭戦 = 失った兵員が兵員の上限の 1% ごとに +1 (民主制 × 2)、平和なら −0.5
 */
function stabilityDay(world: World, country: number): void {
  const c = world.countries[country];
  const L = c.ledger;
  const hx = world.map.hex;
  // 厭戦
  let dw = 0;
  const lost = c.lostManpower ?? 0;
  c.lostManpower = 0;
  const cap = Math.max(1, L?.manpowerCap ?? 0);
  if (lost > 0)
    dw +=
      Math.floor(
        (Math.floor((lost * 100 * m(WR.perCapPercentLost)) / (cap * 1000)) * m(govOf(c).wearinessMul)) / 1000,
      ); // 厭戦のたまり方 (民主制 ×2・連邦制と商業共和制 ×1.5。S5-06)
  if (dw > 0) dw = Math.floor((dw * (1000 + techEffect(c, 'weariness'))) / 1000); // 消費財の生産: 上がり −20% (2b)
  if (c.atWarWith.length === 0) dw += m(WR.peacePerDay);
  [c.warWeariness, c.wearinessFrac] = addFrac(c.warWeariness, c.wearinessFrac ?? 0, dw, 0, 100);
  // 安定度
  let neg = 0;
  if ((c.stock.money ?? 0) < 0) neg += m(SD.debt);
  // 国の歩み (S5-01): 人民の備蓄 = 食料不足の下がり × 0.5
  if ((c.stock.food ?? 0) <= 0) neg += Math.trunc((m(SD.foodShortage) * policyMul(c, 'foodShortageStab')) / 1000);
  let occ = 0;
  for (const h of c.startSites ? siteHexesOwned(world, country) : [])
    if (hx.controller[h] !== country) occ += m(SD.perOccupiedCity);
  occ = Math.trunc((occ * m(govOf(c).occupiedStabMul)) / 1000); // 連邦制 ×0.5 (S5-06)
  // 国の歩み: 州の自治 = 占領された都市の下がり × 0.5
  neg += Math.trunc((Math.max(m(SD.occupiedMax), occ) * policyMul(c, 'occupiedStab')) / 1000);
  neg += Math.floor(c.warWeariness * m(SD.perWeariness));
  if (c.gov === 'democracy') neg = Math.floor((neg * m(SD.democracyLossMul)) / 1000);
  if (neg < 0) neg = Math.trunc((neg * policyMul(c, 'stabilityLoss')) / 1000); // 国の歩み: 宣伝の局 = 1 日の下がり × 0.75
  const base = govStabilityBase(c) + Math.floor(techEffect(c, 'stability') / 1000); // 消費財の生産: 基準 +5 (2b)
  const d = neg < 0 ? neg : c.stability < base ? m(SD.recover) : 0;
  [c.stability, c.stabilityFrac] = addFrac(c.stability, c.stabilityFrac ?? 0, d, 0, 100);
}

/** 国が持つ都市・町・首都のマス (支配は問わない。番号の順) */
export function siteHexesOwned(world: World, country: number): number[] {
  // 決まった結果にするため毎回数える (区画の番号の順。site の層だけ読むので軽い)
  const hx = world.map.hex;
  const out: number[] = [];
  for (const cid of [...world.map.chunks.keys()].sort((a, b) => a - b))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.site[h] !== 0 && hx.owner[h] === country) out.push(h);
    }
  return out;
}
/** 安定度の基準 (はじめと戻る先): 70 + 政治の差 (立憲君主制 +10 = 80・軍政 −10 = 60。S5-06) */
export const govStabilityBase = (c: Country): number => P.stabilityStart + govOf(c).stability;
/** 政治の表の欄 (S5-06。ない欄は 0 / 倍率は 1) */
export const govField = (c: Country, k: 'manpowerCap' | 'colonizePerDay' | 'sellPrice' | 'startRelation' | 'volunteerTension'): number =>
  govOf(c)[k] ?? 0;
export const govFieldMul = (c: Country, k: 'tradeRelMul' | 'occupiedStabMul' | 'changeDaysMul' | 'econSwing'): number =>
  govOf(c)[k] ?? 1;
/** 政変の日数: 90 日 × (前と後の政治の大きい方。連邦制 ×1.5 = 135 日) */
export function govChangeDays(from: string, to: string): number {
  const a = GOVS[from]?.changeDaysMul ?? 1;
  const b = GOVS[to]?.changeDaysMul ?? 1;
  return Math.round(P.change.days * Math.max(a, b));
}
/** 遊ぶ人が宣戦できる世界の緊張度 (×1000)。独裁制は 0 (いつでも) */
export const govWarTension = (c: Country): number => govOf(c).warTension * 1000;
/** 結束の上限の上乗せ ×1000 (立憲君主制 +5) */
export const govOrgCapBonus = (c: Country): number => govOf(c).orgCap * 1000 + policyEffect(c, 'orgCap'); // 国の歩み: 近衛の伝統 +5

/** 政変の命令: 90 日で次の政治に。すぐに安定度 −30、その間 生産 −20% */
export function orderChangeGov(world: World, country: number, gov: string): string | null {
  const c = world.countries[country];
  if (!GOVS[gov]) return '政治の仕組みがない';
  if (gov === c.gov) return 'いまと同じ政治';
  if (c.govChange && c.govChange.until > world.tick) return '政変の途中';
  policyOnGovChange(c); // 進めている政治の幹の節は取りやめる (S5-01)
  c.govChange = { to: gov, until: world.tick + govChangeDays(c.gov, gov) * TICKS_PER_DAY };
  c.stability = Math.max(0, c.stability + P.change.stability);
  addLog(world, 'govChange', [country], c.capital, `${c.name}で政変。${GOVS[gov].name}へ移る。`);
  return null;
}

/** 国の 1 日: 政変が終わったら政治を変える */
export function politicsDay(world: World, country: number): void {
  const c = world.countries[country];
  if (world.logistics) {
    c.startSites ??= siteHexesOwned(world, country).length; // はじめの都市・町の数 (降伏の線。最初の日に数える)
    stabilityDay(world, country);
    rebelDay(world, country); // 安定度 20 未満で反乱軍
  }
  if (c.govChange && c.govChange.until <= world.tick) {
    c.gov = c.govChange.to;
    c.govChange = undefined;
  }
}
