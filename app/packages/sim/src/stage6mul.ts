// 段階 6 の倍率だけ (帳簿・研究・生産・戦い・猶予から使う)。import の輪を作らないよう、表と型のほかは読まない。
import { mobilizeTable as M, plain, surpriseTable as S } from '@game/data';
import type { Country, World } from './state';

const K = 1000;
const m = (x: number) => Math.round(x * K);
const TICKS_PER_DAY = plain.ticksPerDay;

/** 兵員の上限の倍率 ×1000 (economy.ts が使う) */
export const resistManpowerMul = (c: Country): number => (c.s6?.mob ? K + m(M.manpowerCap) : K);

/** 研究の倍率 ×1000 (research.ts が使う) */
export const resistResearchMul = (c: Country): number => (c.s6?.mob ? K + m(M.research) : K);

/** 生産の倍率 ×1000 (politics.ts の govChangeMul が使う): 総抵抗の途中 軍需 +20%、立て直し −20%、合同のあと −20% */
export function stage6ProdMul(c: Country, tick: number): number {
  const s = c.s6;
  if (!s) return K;
  let k = K;
  if (s.mob) k = Math.floor((k * (K + m(M.arms))) / K);
  if ((s.afterUntil ?? -1) > tick) k = Math.floor((k * (K + m(M.afterProd))) / K);
  if ((s.mergeProdUntil ?? -1) > tick) k = Math.floor((k * 800) / K);
  return k;
}

/** 自国の土地で守る部隊の守りの上乗せ ×1000 (combat.ts の block が使う) */
export function resistDefenseAdd(world: World, country: number, hex: number): number {
  const c = world.countries[country];
  return c?.s6?.mob && world.map.hex.owner[hex] === country ? m(M.defense) : 0;
}

/** a → b の奇襲の戦争の猶予の日数 (人の国へ 3 日)。奇襲でなければ undefined (ai/index.ts の inGrace が使う) */
export function surpriseGraceDays(world: World, a: number, b: number, start: number): number | undefined {
  const x = world.s6?.surprises.find((s) => s.a === a && s.b === b && s.start === start);
  return x ? (x.human ? S.humanGraceDays : S.aiGraceDays) : undefined;
}

/** 攻める側の陸の打撃の上乗せ ×1000 (奇襲から 3 日、combat.ts の strike が使う) */
export function surpriseAttackAdd(world: World, attacker: number, defender: number): number {
  const s = world.s6;
  if (!s?.surprises.length) return 0;
  const x = s.surprises.find((y) => y.a === attacker && y.b === defender);
  if (!x) return 0;
  // 人の国へは猶予の 3 日が過ぎてから戦いが始まるので、効き目の 3 日もそこから数える
  const from = x.start + (x.human ? S.humanGraceDays * TICKS_PER_DAY : 0);
  if (world.tick < from || world.tick >= from + S.days * TICKS_PER_DAY) return 0;
  return Math.round(S.attackMul * K * (x.half ? S.preparedMul : 1));
}
