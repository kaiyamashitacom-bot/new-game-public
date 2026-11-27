// 「時刻の決まった出来事」の次の刻み (TO_DEV_SIM 頼み 4 の、サーバーの側の見積もり)。サーバー部。
// だれもいない間は 10 分ごとにまとめて進めるが、この刻みがその前に来るなら、その刻みに起きる (朝刊・サーバーの出来事が遅れないように)。
// 起きる時刻が変わるだけで、世界の結果は同じ (まとめて進めても 1 つずつでも同じ指紋。S3-02)。sim に nextEventTick が入ったら差し替える
import { found, stage1 } from '@game/data';
import { TICKS_PER_DAY, type World } from '@game/sim';

/** いまより後でいちばん近い出来事の刻み (なければ undefined): 建国の保護の終わり・不戦の終わり・宣戦の猶予の終わり・首都の陥落 */
export function nextEventTick(w: World): number | undefined {
  const t = w.tick;
  let best = Infinity;
  const add = (x: number) => {
    if (x > t && x < best) best = x;
  };
  for (const c of w.countries) {
    if (!c || !c.alive) continue;
    add(c.protectedUntilTick);
    for (const v of Object.values(c.noWarUntil ?? {})) add(v);
    if (c.capitalHeldSince >= 0) add(c.capitalHeldSince + stage1.capitalFallTicks - 1);
  }
  for (const war of w.wars) add(war.startTick + found.warGraceDays * TICKS_PER_DAY);
  return best === Infinity ? undefined : best;
}
