// 段階 6 の外交と軍事の命令の入り口と世界の 1 日 (design/STAGE6_DIPLO_MILITARY.md 6・8・10・3・7・9 章)。
// commands.ts の applyOne は STAGE6_COMMANDS のときここを呼ぶ (既存のファイルへの足しを少なく)。
// 奇襲は宣戦の命令 declareWar に surprise: true を付ける (commands.ts)。
import type { World } from './state';
import type { Occupancy } from './world';
import type { Changes } from './occupy';
import {
  answerUltimatum,
  issueUltimatum,
  ultimatumDay,
  withdrawUltimatum,
  type UltimatumCommand,
} from './ultimatum';
import { surpriseDay } from './surprise';
import { endResistance, startResistance } from './mobilize';
import {
  answerIndependence,
  answerMerge,
  cancelMerge,
  declareIndependence,
  orderProtectorate,
  orderVassal,
  protectorateRegion,
  proposeMerge,
  releaseVassal,
  vassalDay,
  type VassalHooks,
  type VassalOrder,
} from './vassal';

export type Stage6Command =
  | UltimatumCommand
  | { kind: 'answerUltimatum'; id: number; accept: boolean }
  | { kind: 'withdrawUltimatum'; id: number }
  /** 最後の総動員 (総抵抗) を始める / 途中でやめる (安定度 −10) */
  | { kind: 'totalResistance'; on: boolean }
  /** 保護国をつくる (30 日後に生まれる) */
  /** hexes を渡すか、from (自国のマス) と size (マス数、はじめ 40) で sim が広がり順に選ぶ */
  | { kind: 'makeProtectorate'; hexes?: number[]; from?: number; size?: number; name: string; gov?: string }
  | VassalOrder
  | { kind: 'releaseVassal'; vassal: number }
  /** 傀儡国の独立: 宣言 (気運 100) / 本国が交渉に答える */
  | { kind: 'declareIndependence' }
  | { kind: 'answerIndependence'; puppet: number; accept: boolean }
  /** 平和の合同 (target = 入る国) */
  | { kind: 'proposeMerge'; target: number }
  | { kind: 'answerMerge'; id: number; accept: boolean }
  | { kind: 'cancelMerge'; id: number };

export const STAGE6_COMMANDS: ReadonlySet<string> = new Set([
  'ultimatum',
  'answerUltimatum',
  'withdrawUltimatum',
  'totalResistance',
  'makeProtectorate',
  'vassalOrder',
  'releaseVassal',
  'declareIndependence',
  'answerIndependence',
  'proposeMerge',
  'answerMerge',
  'cancelMerge',
]);

/** 命令を 1 つ処理する。だめなら理由 */
export function applyStage6(
  world: World,
  country: number,
  cmd: Stage6Command,
  hooks: VassalHooks,
  ch?: Changes,
): string | null {
  switch (cmd.kind) {
    case 'ultimatum':
      return issueUltimatum(world, country, cmd);
    case 'answerUltimatum':
      return answerUltimatum(world, country, cmd.id, !!cmd.accept, hooks.declare, null, ch ?? null);
    case 'withdrawUltimatum':
      return withdrawUltimatum(world, country, cmd.id);
    case 'totalResistance':
      return cmd.on ? startResistance(world, country, ch) : endResistance(world, country, true, ch);
    case 'makeProtectorate':
      return orderProtectorate(
        world,
        country,
        cmd.from !== undefined
          ? protectorateRegion(world, country, Number(cmd.from), Math.floor(Number(cmd.size ?? 40)))
          : (cmd.hexes ?? []),
        cmd.name,
        cmd.gov,
      );
    case 'vassalOrder':
      return orderVassal(world, country, cmd);
    case 'releaseVassal':
      return releaseVassal(world, country, cmd.vassal);
    case 'declareIndependence':
      return declareIndependence(world, country, hooks);
    case 'answerIndependence':
      return answerIndependence(world, country, cmd.puppet, !!cmd.accept);
    case 'proposeMerge':
      return proposeMerge(world, country, cmd.target);
    case 'answerMerge':
      return answerMerge(world, country, cmd.id, !!cmd.accept);
    case 'cancelMerge':
      return cancelMerge(world, country, cmd.id);
  }
  return 'ない命令';
}

/** 世界の 1 日 (tick.ts、diploDay のあと) */
export function stage6Day(world: World, hooks: VassalHooks, occ: Occupancy | null, ch: Changes | null): void {
  ultimatumDay(world, hooks.declare, occ, ch);
  surpriseDay(world);
  vassalDay(world, hooks, ch);
}
