// 世界の記録 (world.log) の古いものを消す (11/19 ユーザー「世界の記憶を古いものを消していけばいい。重要なやつだけ残そう。崩壊だけとか」)。
// 直近 LOG_KEEP_DAYS 日 (2 日。ユーザー「直近2日分だけでいいよ」) は全部残す。灰燼弾の着弾 (wmd) は 30 日 (コンピューターの国の仕返し ai2b.ts が 30 日を見る)。それより古いものは LOG_KEEP_KINDS (国の崩壊・建国・合同・世界の始まり) だけ残す。
// 世界の 1 日 (0 時) に 1 回。sim の中なので、同じ命令の記録から同じ結果
import type { LogKind, World } from './state';
import { TICKS_PER_DAY } from './world';

export const LOG_KEEP_DAYS = 2;
export const LOG_WMD_DAYS = 30;
export const LOG_KEEP_KINDS: ReadonlySet<LogKind> = new Set<LogKind>([
  'start',
  'countryDefeated',
  'founded',
  'merge',
]);

/** 消した数 */
export function pruneLog(world: World): number {
  const cut = world.tick - LOG_KEEP_DAYS * TICKS_PER_DAY;
  const wmdCut = world.tick - LOG_WMD_DAYS * TICKS_PER_DAY;
  const keep = (e: World['log'][number]) =>
    e.tick >= cut || LOG_KEEP_KINDS.has(e.kind) || (e.kind === 'wmd' && e.tick >= wmdCut);
  const log = world.log;
  // 古い順に並んでいる。消す物がなければ何もしない (毎日 全部を作り直さない)
  let i = 0;
  while (i < log.length && log[i].tick < cut && keep(log[i])) i++;
  if (i >= log.length || log[i].tick >= cut) return 0;
  const kept = log.filter(keep);
  const n = log.length - kept.length;
  world.log = kept;
  return n;
}
