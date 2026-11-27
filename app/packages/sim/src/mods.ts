// 段階 5 の一時の効き目 (STAGE5_NEW_RULES 0 章 mods) と、安定度・緊張度・お金を動かす小道具。開発部 11/16
// mods は国ごとの [{ key, value, until }] (value ×1000 = 割合。0.1 → 100、until = 刻み、-1 = ずっと)。使ったときだけ Country.mods を作る。
// key: arms (軍需工場・造船所の生産点) / civ (民需工場のお金) / money (お金の入り全部) / watch (諜報の見張り。value = 相手の国)
import { rules } from '@game/data';
import type { Country, World } from './state';

export type Mod = { key: string; value: number; until: number };

/** いま効いている key の値の合計 ×1000 (watch のような印は数えない) */
export function modSum(world: World, c: Country, key: string): number {
  let s = 0;
  for (const m of c.mods ?? []) if (m.key === key && (m.until === -1 || m.until > world.tick)) s += m.value;
  return s;
}

export function addMod(
  world: World,
  c: Country,
  key: string,
  value: number,
  days: number,
  ticksPerDay: number,
): void {
  (c.mods ??= []).push({ key, value, until: days < 0 ? -1 : world.tick + days * ticksPerDay });
}

/** 切れた効き目を消す (国の 1 日)。空になったら欄ごと消す */
export function pruneMods(world: World, c: Country): void {
  if (!c.mods) return;
  c.mods = c.mods.filter((m) => m.until === -1 || m.until > world.tick);
  if (!c.mods.length) delete c.mods;
}

/** 安定度を動かす (delta ×1000。端数は stabilityFrac に、politics.ts の addFrac と同じ数え方。0〜100) */
export function addStability(c: Country, delta: number): void {
  const t = (c.stabilityFrac ?? 0) + delta;
  const whole = t >= 0 ? Math.floor(t / 1000) : -Math.floor(-t / 1000);
  const nv = Math.max(0, Math.min(100, c.stability + whole));
  const frac = nv === 0 || nv === 100 ? 0 : t - whole * 1000;
  c.stability = nv;
  if (frac || c.stabilityFrac !== undefined) c.stabilityFrac = frac;
}

/** 世界の緊張度を動かす (×1000。0〜上限) */
export function moveTension(world: World, delta: number): void {
  world.tension = Math.max(0, Math.min(rules.tension.max, world.tension + delta));
}

/** 国の生きている・反乱軍でない国 (番号の順) */
export function nations(world: World): Country[] {
  return world.countries.filter((c): c is Country => !!c && c.alive && !c.rebel);
}
