// 国の帳簿の見せ方 (STAGE2 S2-11)。数は sim の整数をそのまま。画面は割り算で式を作らない (表示の丸めだけ)。
import { politicsTable, resourcesTable } from '@game/data';
import { bigNum, signedNum } from './numText';
import type { LedgerLine, LedgerView, ResKey } from '../worker/protocol';

/** 資源の名前 (表の順) */
export const RES_ORDER: ResKey[] = resourcesTable.resources.map((r) => r.key as ResKey);
export const RES_NAME: Record<ResKey, string> = Object.fromEntries(resourcesTable.resources.map((r) => [r.key, r.name])) as Record<ResKey, string>;

/** 上の帯に出すもの: PC は 5 つ、スマホは 3 つ (S2-11) */
export const BAR_RES_WIDE: ResKey[] = ['money', 'food', 'iron', 'oil', 'power'];
export const BAR_RES_NARROW: ResKey[] = ['money', 'oil', 'power'];

/** 1 日の増減 (電力は 作った − 使った) */
export function netPerDay(l: LedgerLine): number {
  return l.inPerDay - l.outPerDay;
}

/** 足りないか: ためられる物は残りが 0 で減っている、電力は使う方が多い */
export function isShort(key: ResKey, l: LedgerLine): boolean {
  if (key === 'power') return l.outPerDay > l.inPerDay;
  if (key === 'population') return false;
  return l.stock <= 0 && netPerDay(l) <= 0 && l.outPerDay > 0;
}

/** 数の短い形 (numText の bigNum): 1,234 / 1.23万 / 12.3万 / 1,234万 / 1.23億 */
export const shortNum = bigNum;

/** 増減の形: +450 / −30 / ±0 */
export const signed = signedNum;

/** 政治の仕組みの名前 (data/found.json govs の key。GAME_RULES 11 章) */
export const GOV_NAME: Record<string, string> = {
  democracy: '民主制',
  constitutional: '立憲君主制',
  dictatorship: '独裁制',
  council: '評議会制',
  // S5-06 (11/16): 足した 3 つ
  federal: '連邦制',
  mercantile: '商業共和制',
  military: '軍政',
};

type GovRow = Record<string, number | string>;
const pct = (x: number) => `${x > 0 ? '+' : '−'}${Math.round(Math.abs(x) * 100)}%`;
const num = (x: number) => `${x > 0 ? '+' : '−'}${Math.abs(x)}`;
/** 政変の日数 (sim の govChangeDays と同じ: 90 日 × 前と後の大きい方) */
export function govChangeDaysOf(from: string, to: string): number {
  const G = politicsTable.govs as unknown as Record<string, GovRow>;
  const mul = Math.max(Number(G[from]?.changeDaysMul ?? 1), Number(G[to]?.changeDaysMul ?? 1));
  return Math.round(politicsTable.change.days * mul);
}
/**
 * 政治の仕組みの得意・不得意を短く (politics.json と resources.json の動員率の値をそのまま。S2-08・S2-09・S5-06)。
 * 例「兵員 5%・お金 +5%・研究 +5%・建設の速さ −10%・宣戦は緊張度 45 から・厭戦 ×1.5・開拓 +1/日・政変 135 日」
 */
export function govNote(g: string): string {
  const r = (politicsTable.govs as unknown as Record<string, GovRow>)[g];
  if (!r) return '';
  const v = (k: string) => Number(r[k] ?? 0);
  const mob = (resourcesTable.mobilization as unknown as Record<string, number>)[g];
  const out: string[] = [];
  if (mob) out.push(`兵員 ${Math.round(mob * 100)}%${v('manpowerCap') ? ` (上限 ${pct(v('manpowerCap'))})` : ''}`);
  const P: [string, string][] = [['money', 'お金'], ['research', '研究'], ['arms', '軍需工場'], ['civ', '民需工場'], ['buildSpeed', '建設の速さ'], ['buildCost', '建設の費用'], ['sellPrice', '資源の売値']];
  for (const [k, n] of P) if (v(k)) out.push(`${n} ${pct(v(k))}`);
  if (v('stability')) out.push(`安定度 ${num(v('stability'))}`);
  if (v('orgCap')) out.push(`結束の上限 ${num(v('orgCap'))}`);
  out.push(v('warTension') ? `宣戦は緊張度 ${v('warTension')} から` : 'いつでも宣戦できる');
  if (v('wearinessMul') !== 1) out.push(`厭戦 ×${v('wearinessMul')}`);
  if (v('colonizePerDay')) out.push(`開拓 ${num(v('colonizePerDay'))}/日`);
  if (Number(r.tradeRelMul ?? 1) !== 1) out.push(`取り決めの関係の伸び ×${r.tradeRelMul}`);
  if (Number(r.occupiedStabMul ?? 1) !== 1) out.push(`都市を取られたときの安定度の下がり ×${r.occupiedStabMul}`);
  if (v('startRelation')) out.push(`ほかの国との関係 ${num(v('startRelation'))} から`);
  if (Number(r.changeDaysMul ?? 1) !== 1) out.push(`政変 ${Math.round(politicsTable.change.days * Number(r.changeDaysMul))} 日`);
  return out.join('・');
}

/** 開発用の見本 (sim の ledger が入るまで、画面の形を見る用。本番では使わない) */
export function sampleLedger(country: number, tick: number): LedgerView {
  const line = (stock: number, inPerDay: number, outPerDay: number, cap?: number): LedgerLine => ({ stock, inPerDay, outPerDay, cap });
  return {
    country,
    tick,
    res: {
      money: line(3_000, 620, 480),
      population: line(1_240_000, 34, 0),
      manpower: line(41_000, 12, 0, 62_000),
      food: line(3_000, 58, 62, 20_000),
      iron: line(300, 40, 22, 5_000),
      coal: line(200, 0, 18, 5_000),
      oil: line(300, 0, 6, 5_000),
      rubber: line(0, 0, 0, 2_000),
      aluminium: line(0, 0, 0, 2_000),
      power: line(400, 400, 430),
      ammo: line(500, 12, 0, 10_000),
      lumen: line(0, 0, 0, 500),
    },
    debt: 0,
    debtCap: 18_600,
    powerRatio: 930,
    stability: 70,
    warWeariness: 0,
    manpowerCap: 62_000,
    gov: 'constitutional',
  };
}
