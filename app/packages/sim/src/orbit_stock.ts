// 国の在庫の軍事衛星・大陸間弾道ミサイル・衛星落とし (S2-39、GAME_RULES 6 章「打ち上げのまとめ」)。
// 生産 (production.ts・production2b.ts) と打ち上げ (orbit.ts) の両方から使うので、重い import を持たない小さな所に置く。
import { unitTypeByKey, wmdTable } from '@game/data';
import type { World } from './state';
import { b2, type OrbitStock } from './state2b';
import { techEffect } from './research';

/** 在庫の品 (units.json の key) → 在庫の欄 */
export const ORBIT_SLOT: Record<string, keyof OrbitStock> = {
  satellite: 'sat',
  icbmAmmo: 'icbm',
  asatAmmo: 'asat',
};
/** 在庫の上限 (衛星 2・大陸間弾道ミサイル 8・衛星落とし 4) */
export const ORBIT_STOCK_MAX: OrbitStock = {
  sat: wmdTable.satellite.stockMax,
  icbm: wmdTable.icbm.stockMax,
  asat: wmdTable.asat.stockMax,
};

/** その国の在庫の上限: 大陸間弾道ミサイルは研究「発射炉の格納庫」(icbmStock +100%。11/19) で増える */
export function orbitStockMaxOf(world: World, country: number): OrbitStock {
  const c = world.countries[country];
  const icbm = c
    ? Math.floor((ORBIT_STOCK_MAX.icbm * (1000 + techEffect(c, 'icbmStock'))) / 1000)
    : ORBIT_STOCK_MAX.icbm;
  return { ...ORBIT_STOCK_MAX, icbm };
}

/** 国の在庫 (なければ作る) */
export function orbitStockOf(world: World, country: number): OrbitStock {
  const s = b2(world);
  s.orbitStock ??= {};
  s.orbitStock[country] ??= { sat: 0, icbm: 0, asat: 0 };
  return s.orbitStock[country];
}

/**
 * 生産の列にあといくつ入れられるか (在庫の上限 − 持っている数 − 列に入っている数)。在庫の品でなければ null。
 * 上限を超える分は列に入れられない
 */
export function orbitStockRoom(
  world: World,
  country: number,
  unitKey: string,
): { max: number; room: number } | null {
  const slot = ORBIT_SLOT[unitKey];
  if (!slot) return null;
  const id = unitTypeByKey[unitKey].id;
  const have = world.b2?.orbitStock?.[country]?.[slot] ?? 0;
  let queued = 0;
  for (const j of world.prodJobs) if (j.country === country && j.unitType === id) queued += j.count - j.done;
  const max = orbitStockMaxOf(world, country)[slot];
  return { max, room: Math.max(0, max - have - queued) };
}
