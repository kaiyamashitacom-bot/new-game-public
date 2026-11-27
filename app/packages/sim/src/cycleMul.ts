// 景気の波の倍率だけ (cycle.ts から分けた。economy.ts・market.ts が読む。import の輪を作らないよう data と mods だけ使う)。開発部 11/16
import { cycleTable } from '@game/data';
import { modSum } from './mods';
import type { Country, World } from './state';

const T = cycleTable;
const ONE = 1000;
const MID = 100 * ONE;

/** 段階 (N' ×1000 から) */
export function stageOf(e: number): (typeof T.stages)[number] {
  return T.stages.find((s) => e < s.below * ONE) ?? T.stages[T.stages.length - 1];
}

/** 国の効く景気 N' ×1000 (景気がまだなければ 100,000) */
export function nationLevel(world: World, country: number): number {
  return world.cycle?.nations[country]?.e ?? MID;
}

/** 世界の景気 W ×1000 */
export function worldLevel(world: World): number {
  return world.cycle?.w ?? MID;
}

/**
 * 帳簿の倍率 ×1000 (economy.ts が使う)。money = 税と民需工場のお金 (N'/100 と出来事の money)、
 * arms = 軍需工場・造船所の生産点 (段階の ±5〜10% と出来事の arms)、civ = 民需工場のお金 (出来事の civ)
 */
export function cycleMul(world: World, c: Country, kind: 'money' | 'arms' | 'civ'): number {
  if (!world.cycle && !c.mods) return ONE;
  if (kind === 'civ') return ONE + modSum(world, c, 'civ');
  if (kind === 'arms') {
    const st = world.cycle?.nations[c.id] ? stageOf(world.cycle.nations[c.id].e).military : 0;
    return Math.max(0, ONE + Math.round(st * ONE) + modSum(world, c, 'arms'));
  }
  const e = nationLevel(world, c.id);
  return Math.max(0, Math.floor((Math.floor(e / 100) * (ONE + modSum(world, c, 'money'))) / ONE));
}
