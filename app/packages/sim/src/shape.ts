// 大きな建物の形 (22:48 JST ユーザーの決定「建物によって大きさを変えてよい」。GAME_RULES 4 章「大きな建物」)。
// shapeCells は sim と画面で共有する (画面は同じ関数で影を出す)。
// 方向: 0 東 / 1 北東 / 2 北西 / 3 西 / 4 南西 / 5 南東 (hex.ts と同じ)
import { SHAPE_ROTS, stage2Tables, type Shape } from '@game/data';
import { neighbor, type MapLayout } from './hex';
import type { BigBuilding, World } from './state';

export { SHAPE_ROTS };
export type { Shape };

/**
 * 形 shape を向き rot で hex に置いたときのマス (決まった順。地図の外は -1)。
 * - single: [hex]
 * - pair (向き 3): [hex, となり rot]
 * - tri (向き 2): rot 0 = [hex, 東, 北東] / rot 1 = [hex, 東, 南東] (三角が上向き・下向きの 2 通り)
 * - line3 (向き 3、空港): [となり rot, hex, となり rot+3] (hex = まん中)
 * - diamond4 (向き 3、大要塞): [hex, となり rot, となり rot+1, となり rot+5] (2 つ並びの両わきに 1 つずつ)
 * 向きが範囲の外なら空の配列。
 */
export function shapeCells(layout: MapLayout, hex: number, shape: Shape, rot: number): number[] {
  if (!(rot >= 0 && rot < SHAPE_ROTS[shape] && Number.isInteger(rot))) return shape === 'single' ? [hex] : [];
  const n = (d: number) => neighbor(layout, hex, d % 6);
  switch (shape) {
    case 'single':
      return [hex];
    case 'pair':
      return [hex, n(rot)];
    case 'tri':
      return rot === 0 ? [hex, n(0), n(1)] : [hex, n(0), n(5)];
    case 'line3':
      return [n(rot), hex, n(rot + 3)];
    case 'diamond4':
      return [hex, n(rot), n(rot + 1), n(rot + 5)];
  }
}

// ---- 大きな建物の一覧 (world.bigBuildings) ----

const SHAPE_OF = new Map<string, Shape>([
  ...stage2Tables.buildings.map((b) => [b.key, b.shape] as const),
  ...stage2Tables.forts.map((f) => [f.key, f.shape] as const),
]);
const FORT_KEYS = new Set(stage2Tables.forts.map((f) => f.key));

/** 建物・防御物の形 (表にない key は single) */
export function shapeOf(key: string): Shape {
  return SHAPE_OF.get(key) ?? 'single';
}

/** 大きな建物のマス (rot = -1 は 1 マス) */
export function bigCells(world: World, b: BigBuilding): number[] {
  return b.rot < 0 ? [b.hex] : shapeCells(world.map, b.hex, shapeOf(b.key), b.rot);
}

/** マス h を含む大きな建物 (kind で建物か防御物 (大要塞) か選ぶ) */
export function bigAt(
  world: World,
  h: number,
  kind: 'building' | 'fort' = 'building',
): BigBuilding | undefined {
  const fort = kind === 'fort';
  return world.bigBuildings.find((b) => FORT_KEYS.has(b.key) === fort && bigCells(world, b).includes(h));
}

/** 一覧に足す (起点のマスの番号の小さい順) */
export function addBig(world: World, b: BigBuilding): void {
  linkBigRoads(world, b);
  world.bigBuildings.push(b);
  world.bigBuildings.sort((x, y) => x.hex - y.hex || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
}

export function removeBig(world: World, b: BigBuilding): void {
  const k = world.bigBuildings.indexOf(b);
  if (k >= 0) world.bigBuildings.splice(k, 1);
}

/** 大きな建物の働き ‰ = 全部のマスの (100 − 壊れ度) の平均。1 マスでも country が支配していなければ 0 (誰も使えない) */
export function bigWork(world: World, b: BigBuilding, country: number): number {
  const hx = world.map.hex;
  const hs = bigCells(world, b);
  if (hs.some((h) => h < 0 || hx.controller[h] !== country)) return 0;
  return Math.floor(hs.reduce((s, h) => s + (100 - hx.buildingDamage[h]) * 10, 0) / hs.length);
}

/** 大きな建物のマスどうしの辺は道路ありとみなす (4 章の 6): 建ったときに中のとなり合う辺へ道路を引く */
export function linkBigRoads(world: World, b: BigBuilding): void {
  const hs = bigCells(world, b).filter((h) => h >= 0);
  const hx = world.map.hex;
  for (const a of hs)
    for (let d = 0; d < 6; d++) {
      const n = neighbor(world.map, a, d);
      if (n >= 0 && n !== a && hs.includes(n)) hx.roads[a] |= 1 << d;
    }
}
