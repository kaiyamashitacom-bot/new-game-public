// 世界を作る (STAGE1 S1-03・S1-04)。種の数字 (+ 下書き) → 世界。同じ入力なら毎回まったく同じ。
import { sketch as defaultSketch, rules, plain } from '@game/data';
import { CHUNK, prepareWorld, type NewColumn, type World } from '@game/sim';
import { generateDense, packLayout, climateOf, landTerrain, type MapGenOptions, type Sketch } from './map';
import { placeNations } from './nations';
import { fbm } from './noise';

export const WORLDGEN_VERSION = 1;
export type { MapGenOptions, Sketch };
export { generateDense, packLayout };
export { settleStrip, stripFromData, stripNationIds, type StripNations } from './strip'; // 段階 3a S3-12 (サーバー部): 世界づくり部の帯

export type WorldGenOptions = MapGenOptions;

/** 地図だけ作る (地形・川)。区画の地図で返す */
export function generateMap(opts: MapGenOptions) {
  const columns = opts.columns ?? 40;
  const rows = opts.rows ?? 20;
  const dense = generateDense(opts);
  return { dense, layout: packLayout(dense, columns, rows) };
}

/** 世界を作る (地図 + 24 か国 + 部隊) */
export function generateWorld(opts: WorldGenOptions): World {
  const sk = opts.sketch ?? defaultSketch;
  const { dense, layout } = generateMap(opts);
  const { countries, units, foundingSites } = placeNations(dense, layout, sk, opts.seed | 0);
  const world: World = {
    seed: opts.seed | 0,
    tick: 0,
    map: layout,
    mapVersion: 0,
    supply: new Uint8Array(layout.capacity << 10),
    units: new Map(units.map((u) => [u.id, u])),
    nextUnitId: units.length + 1,
    countries: [undefined as never, ...countries],
    wars: [],
    battles: [],
    nextBattleId: 1,
    tension: rules.tension.start,
    buildJobs: [],
    prodJobs: [],
    depots: [],
    nextJobId: 1,
    bigBuildings: [],
    treaties: [],
    log: [
      {
        tick: 0,
        kind: 'start',
        countries: [],
        hex: -1,
        text: `${plain.calendar.era} ${plain.calendar.startYear} 年 1 月 1 日、世界は平和のうちにある。`,
      },
    ],
    foundingSites,
    peaceOffers: [],
  };
  prepareWorld(world);
  return world;
}

/**
 * 足していく帯 (区画の列 4 本 = 横 100 列) を作る。world/MAPGEN.md 4 章の A (種から全部自動)。
 * 古い世界の側 (西) の端 10 列は浅い海、反対 (東) の端 10 列は深い海。
 */
export function generateStrip(seed: number, n: number, rows = 20): NewColumn[] {
  const W = 4 * CHUNK;
  const H = rows * CHUNK;
  const s = (seed ^ Math.imul(n + 1, 0x9e3779b1)) | 0;
  const terrain = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const cxd = Math.abs(x - W / 2) * 10; // 帯の真ん中ほど陸
      const v = fbm(x, y, 24, 4, 1 << 20, s) + 260 - cxd + (climateOf(y, H) === 'ice' ? -2000 : 0);
      const isLand = x >= 10 && x < W - 10 && v > 560;
      if (!isLand) {
        terrain[i] = x < 10 || v > 480 ? 1 : 0; // 浅い海 / 深い海
        continue;
      }
      const moist = fbm(x, y, 30, 3, 1 << 20, s + 5);
      const e = fbm(x, y, 16, 3, 1 << 20, s + 9);
      terrain[i] = landTerrain(climateOf(y, H), moist, e > 760 ? 2 : e > 660 ? 1 : 0);
    }
  const cols: NewColumn[] = [];
  for (let c = 0; c < 4; c++) {
    const chunks: NewColumn['chunks'] = [];
    for (let cy = 0; cy < rows; cy++) {
      const t = new Uint8Array(CHUNK * CHUNK);
      for (let ly = 0; ly < CHUNK; ly++)
        for (let lx = 0; lx < CHUNK; lx++)
          t[ly * CHUNK + lx] = terrain[(cy * CHUNK + ly) * W + c * CHUNK + lx];
      chunks.push({ terrain: t });
    }
    cols.push({ chunks });
  }
  return cols;
}
export {
  aggressiveOk,
  applyStartRoads,
  ensureAggressive,
  placeStartEconomy,
  generateWorldFromData,
  jitterWorld,
  layoutFromWorldData,
  type PlaceName,
} from './fromData';

/** gzip を解く (ブラウザ・Node のどちらにもある DecompressionStream を使う) */
export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as unknown as ArrayBuffer])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
