// 段階 5 のうち 3 つ (景気の波 S5-05・世界の出来事 S5-04・運河と海峡の封鎖 S5-07) の入口。開発部 11/16
// tick.ts の世界の 1 日 (0 時、marketDay の前) と daily.ts の国の 1 日 (economyDay のあと) から呼ぶ。命令もここから。
import { cycleCountryDay, cycleMonth, cycleWorldDay, economyPolicy } from './cycle';
import { pruneMods } from './mods';
import type { Changes } from './occupy';
import type { World } from './state';
import { setStraitMode, straitsDay, type StraitCommand } from './straits';
import { answerEvent, eventsDay, eventsMonth, type EventCommand } from './worldEvents';
import { dateOf } from './world';

export type EconomyCommand = { kind: 'economyPolicy'; policy: 'public' | 'tighten' };
export type Stage5dCommand = EventCommand | StraitCommand | EconomyCommand;
export const STAGE5D_COMMANDS: ReadonlySet<string> = new Set([
  'answerEvent',
  'setStraitMode',
  'economyPolicy',
]);

/** 命令。断るときは理由 */
export function applyStage5d(
  world: World,
  country: number,
  cmd: Stage5dCommand,
  ch?: Changes,
): string | null {
  switch (cmd.kind) {
    case 'answerEvent':
      return answerEvent(world, country, cmd.id, Number(cmd.option), ch);
    case 'setStraitMode':
      return setStraitMode(world, country, cmd);
    case 'economyPolicy':
      return economyPolicy(world, country, cmd.policy);
  }
  return '知らない命令';
}

/** 世界の 1 日 (0 時)。月の 1 日には景気を動かし、世界の出来事を起こす */
export function stage5dDay(world: World, ch: Changes): void {
  if (dateOf(world.tick).day === 1) {
    cycleMonth(world);
    eventsMonth(world, ch);
  }
  cycleWorldDay(world);
  eventsDay(world, ch);
  straitsDay(world);
}

/** 国の 1 日 (economyDay のあと) */
export function stage5dCountryDay(world: World, country: number): void {
  const c = world.countries[country];
  if (!c || !c.alive || c.rebel) return;
  pruneMods(world, c);
  cycleCountryDay(world, c);
}
