// STAGE6 の植民地・協約連盟・共同軍事演習の命令 (サーバーの受け口もこの一覧から受ける)
import { COLONY_COMMANDS } from './colony';
import { EXERCISE_COMMANDS } from './exercise';

export const STAGE6B_COMMANDS: ReadonlySet<string> = new Set<string>([
  ...COLONY_COMMANDS,
  ...EXERCISE_COMMANDS,
  'joinLeagueWar',
]);
