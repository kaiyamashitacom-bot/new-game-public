// 段階 2b の刻みと 1 日のつなぎ (tick.ts・daily.ts から 1 行ずつ呼ぶ)。
import type { World } from './state';
import type { Changes } from './occupy';
import { navalDay, navalTick } from './naval';
import { airDay, airTick } from './air';
import { ai2bDay } from './ai2b';
import { strikesTick } from './missile';
import { orbitDay, orbitTick } from './orbit';
import { wasteDay } from './wmd';
import { autoColonizeDay } from './autocolonize';
import { delegateDay, delegateTick } from './delegate';
import { TICKS_PER_DAY } from './world';
import { isAI } from './ai/index';
import { policyTick } from './policy_ai';

/** 毎刻み (陸の戦いのあと): 艦の移動と海戦 */
export function tick2b(world: World, ch: Changes): void {
  policyTick(world); // 国の歩み (S5-01): 進めている節を 1 刻み進める
  autoColonizeDay(world); // 自動の開拓・コンピューターの開拓 (S2-34、1 日の終わりの刻み)
  delegateTick(world); // 任せた部隊の下がる決まり (S2-36)
  if (!world.b2) return;
  if (world.tick % TICKS_PER_DAY === 0) wasteDay(world);
  orbitTick(world, ch, strikesTick(world, ch)); // 衛星・衛星落とし・大陸間弾道ミサイル (S2-39。ふつうの誘導弾を先に止める)
  navalTick(world, ch);
  airTick(world, ch);
}

/** 国の 1 日 (研究のあと)。コンピューターの国は研究・設計・改装・海と空 (S2-24) */
export function day2b(world: World, country: number, inBattle: Set<number>): void {
  if (isAI(world, country)) ai2bDay(world, country, inBattle);
  else delegateDay(world, country, inBattle); // 任せた部隊 (S2-36)
  if (!world.b2) return;
  orbitDay(world, country); // 衛星の維持 (S2-39)
  navalDay(world, country);
  airDay(world, country);
}
