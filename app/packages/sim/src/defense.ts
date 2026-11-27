// 防衛の木の効き目 (11/13 S2-40、GAME_RULES 8 章「防衛の木」・6 章「要塞・防衛線」)。総合受付
// 同じ物にかかる % は足し合わせてから 1 回かける (堅い守り +10% と防壁の改良 +25% → 防壁の耐久 ×1.35)。1000 倍の整数で切り捨て
import { stage2Tables } from '@game/data';
import type { Country, World } from './state';
import { techEffect } from './research';
import { chunksControlledBy } from './world';
import { FORTS, FORT_HP_SCALE, fortController } from './fort';

const FORT_BY_KEY = new Map(stage2Tables.forts.map((f) => [f.key, f]));
/** 塹壕・鉄条網・地雷原・対戦車障害物 (縦深陣地で建設 ×2) */
const LIGHT = new Set(['trench', 'wire', 'mines', 'antiTank']);
const HP_MAX = 65535; // マスの fortHp は Uint16

/** 防御物の耐久の倍率 ×1000 (堅い守り fortHp + 防壁・城門 wallHp + 大要塞 fortressHp) */
export function fortHpMul(c: Country | undefined, key: string): number {
  if (!c) return 1000;
  let e = techEffect(c, 'fortHp');
  if (key === 'wall' || key === 'gate') e += techEffect(c, 'wallHp');
  if (key === 'fortress') e += techEffect(c, 'fortressHp');
  return 1000 + e;
}

/** 国 country が建て終えた防御物 key の耐久 (マスの fortHp の単位 = 耐久 × HP_SCALE) */
export function fortFullHp(world: World, country: number, key: string): number {
  const f = FORT_BY_KEY.get(key);
  if (!f) return 0;
  return Math.min(HP_MAX, Math.floor((f.hp * FORT_HP_SCALE * fortHpMul(world.countries[country], key)) / 1000));
}

/** 防御物の工事の 1 日の進みの倍率 ×1000 (工事の段取り fortBuild、縦深陣地の lightFortBuild は軽い物だけ) */
export function fortBuildMul(c: Country | undefined, key: string): number {
  if (!c) return 1000;
  return 1000 + techEffect(c, 'fortBuild') + (LIGHT.has(key) ? techEffect(c, 'lightFortBuild') : 0);
}

/** 防御物の建てる費用の倍率 ×1000 (大要塞の改良 fortressCost −20%) */
export function fortCostMul(c: Country | undefined, key: string): number {
  if (!c || key !== 'fortress') return 1000;
  return Math.max(0, 1000 + techEffect(c, 'fortressCost'));
}

/** 城門の作りかえの日数の差 (防壁の改良 gateDays −5)。表の日数に足す (1 日より短くはしない) */
export function gateDaysAdd(c: Country | undefined): number {
  return c ? Math.trunc(techEffect(c, 'gateDays') / 1000) : 0;
}

/** 撃ち返し (砲台・トーチカ・大要塞) の倍率 ×1000 (要塞砲 fortFire +30%) */
export function fortFireMul(c: Country | undefined, key: string): number {
  if (!c || !(key === 'artillery' || key === 'pillbox' || key === 'fortress')) return 1000;
  return 1000 + techEffect(c, 'fortFire');
}

/** 砲台 (陸) の射程の足し (要塞砲 artyRange +1) */
export function artyRangeAdd(c: Country | undefined, key: string): number {
  return c && key === 'artillery' ? Math.trunc(techEffect(c, 'artyRange') / 1000) : 0;
}

/** 塹壕の受け止めの足し ×1000 (縦深陣地 trenchDef +10% → 15% + 10% = 25%) */
export function trenchDefAdd(c: Country | undefined, key: string): number {
  return c && key === 'trench' ? techEffect(c, 'trenchDef') : 0;
}

/** 地雷原の兵力の減りの倍率 ×1000 (縦深陣地 mineLoss ×1.5) */
export function mineLossMul(c: Country | undefined, key: string): number {
  return c && key === 'mines' ? 1000 + techEffect(c, 'mineLoss') : 1000;
}

/** 自国の空で、敵の戦略爆撃・地上支援の効き目の倍率 ×1000 (空の見張り enemyAirEffect −20%) */
export function enemyAirMul(c: Country | undefined): number {
  return c ? Math.max(0, 1000 + techEffect(c, 'enemyAirEffect')) : 1000;
}

/** 高射砲旅団・高射砲陣地の対空の倍率 ×1000 (空の見張り aaFire +20%) */
export function aaFireMul(c: Country | undefined): number {
  return c ? 1000 + techEffect(c, 'aaFire') : 1000;
}

/** 沿岸砲台の対艦の倍率 ×1000 (沿岸の守り coastal +20%) */
export function coastalMul(c: Country | undefined, key: string): number {
  return c && key === 'coastal' ? 1000 + techEffect(c, 'coastal') : 1000;
}

/**
 * 耐久が上がる研究を済ませた刻みに、国 c の今ある防御物の耐久を同じ割合で上げる (壊れ具合の割合は保つ)。
 * before = 研究の前の fortHpMul を key ごとに (finishNode が呼ぶ)
 */
export function rescaleFortHp(world: World, c: Country, before: Map<string, number>): void {
  const hx = world.map.hex;
  const seen = new Set<number>();
  const visit = (h: number) => {
    if (seen.has(h)) return;
    seen.add(h);
    const id = hx.fort[h];
    if (!id || hx.fortHp[h] <= 0 || fortController(world, h) !== c.id) return;
    const key = FORTS[id]?.key;
    if (!key) return;
    const a = before.get(key) ?? 1000;
    const b = fortHpMul(c, key);
    if (a === b) return;
    hx.fortHp[h] = Math.min(HP_MAX, Math.max(1, Math.floor((hx.fortHp[h] * b) / a)));
  };
  for (const cid of chunksControlledBy(world, c.id)) for (let i = 0; i < 625; i++) visit((cid << 10) + i);
  // 無主地の防壁 (建てた国の物)
  for (const k of Object.keys(world.freeForts ?? {})) visit(Number(k));
}

/** 耐久に効く研究か (finishNode で前の倍率を取っておくため) */
export function touchesFortHp(effect: Record<string, number> | undefined): boolean {
  return !!effect && ('fortHp' in effect || 'wallHp' in effect || 'fortressHp' in effect);
}

/** rescaleFortHp に渡す「研究の前の倍率」 */
export function fortHpMulsOf(c: Country): Map<string, number> {
  const m = new Map<string, number>();
  for (const f of stage2Tables.forts) m.set(f.key, fortHpMul(c, f.key));
  return m;
}
