// 段階 2 の建物と建設 (S2-03、GAME_RULES 4 章)。
// - 枠の確かめは canBuildAt 1 つ (Q1・Q2 が変わってもここだけ直す)。道路・鉄道は辺で canBuildEdge (Q1 = B、建物の枠を使わない)
// - 費用ははじめに全部払う。建設の列は国ごとに受け付けた順。同時に進むのは建設力 (都市・首都 2、町 1) の数まで
// - 1 日に 1 回 (国の 1 日の計算の中で)、進む列の残り日数を 1 減らし、0 で建つ
// - 町・都市は「マスの建物の枠」を使う (町の上に工場は置けない。港だけは重ねられる)。都市は町の上にだけ (DQ22)
import {
  TERRAIN,
  buildingsTable,
  found,
  fortsTable,
  logisticsTable,
  stage2Tables,
  unitDefs,
  type BuildingDef,
} from '@game/data';
import { SITE, neighbors, riverEdgeSize } from './hex';
import { lumenDepositOk, techBuildCheck } from './tech_buildings';
import { nearOwnSite } from './autocolonize';
import { isCoastal } from './move';
import type { Changes } from './occupy';
import type { BigBuilding, BuildJob, BuildPace, Stock, World } from './state';
import { FORT_EROSION, FORT_EROSION_ENGINEER, FORT_EROSION_WALL, FORT_HP_SCALE, FORTS } from './fort';
import { fortBuildMul, fortCostMul, fortFullHp, gateDaysAdd } from './defense';
import { SHAPE_ROTS, addBig, bigAt, bigCells, bigWork, removeBig, shapeCells, shapeOf } from './shape';
import { govField, govMul } from './politics';
import { techEffect } from './research';
import { policyBorderFort, policyCount, policyEffect, policyMul } from './policy';
import { TICKS_PER_DAY, addLog, chunksControlledBy, isLandHex, touchControl } from './world';
import { treatyBlock } from './diplomacy';
import { boosted } from './boost';

export type BuildCheck = { ok: boolean; reason?: string; cost: Record<string, number>; days: number };

const DEF_BY_KEY = new Map(stage2Tables.buildings.map((b) => [b.key, b]));
const RAW_BY_KEY = new Map(
  (buildingsTable.buildings as unknown as { key: string; mountainCostMul?: number }[]).map((b) => [b.key, b]),
);
const HYDRO_FLAG = 1 << 1;
const HIDDEN = 1 << 5;

/** 建設力 = 自国の都市・首都 2、町 1 (占領中のマスは数えない) */
export function buildPower(world: World, country: number): number {
  const hx = world.map.hex;
  let n = 0;
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== country || hx.owner[h] !== country) continue;
      if (hx.site[h] === SITE.town) n += 1;
      else if (hx.site[h] >= SITE.city) n += 2;
    }
  return n + Math.floor(techEffect(world.countries[country], 'buildPower') / 1000); // 建設の改良 +1 (2b)
}

/** 費用 (評議会制は −10%。S2-09) */
function costOf(
  world: World,
  country: number,
  def: { cost: Record<string, number> },
  share = 1000,
): Record<string, number> {
  const g = govMul(world.countries[country], 'buildCost');
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(def.cost)) out[k] = Math.ceil((v * share * g) / 1000 / 1000);
  return out;
}
/** 日数 (独裁制は建設の速さ +15% = 日数 ÷ 1.15。S2-09) */
/** 建設の日数の倍率 ‰ (11/13 ユーザー「全員の建設の日数を 1/20 に」。buildings.json buildDaysMul) */
const TABLE_DAYS_MUL = Math.round(
  ((buildingsTable as unknown as { buildDaysMul?: number }).buildDaysMul ?? 1) * 1000,
);
let DAYS_MUL = TABLE_DAYS_MUL;
/** 試験用: 建設の日数の倍率 ‰ を変える (表の日数そのものを確かめる試験は 1000)。引数なしで表の値に戻す */
export function setBuildDaysMul(permille: number = TABLE_DAYS_MUL): void {
  DAYS_MUL = permille;
}
function daysOf(world: World, country: number, days: number): number {
  return Math.max(1, Math.ceil((days * DAYS_MUL) / govMul(world.countries[country], 'buildSpeed')));
}

function lacking(stock: Stock, cost: Record<string, number>): string | null {
  for (const [k, v] of Object.entries(cost)) if ((stock[k] ?? 0) < v * 1000) return k;
  return null;
}

const RES_NAME: Record<string, string> = {
  money: 'お金',
  iron: '鉄',
  coal: '石炭',
  oil: '石油',
  rubber: 'ゴム',
  aluminium: 'アルミ',
  food: '食料',
  ammo: '弾薬',
  manpower: '兵員',
};

/** 自国のマスか (占領中・無主地は不可)。highOk = 高山も可 (大要塞) */
function ownHex(world: World, country: number, h: number, highOk = false): string | null {
  const hx = world.map.hex;
  if (h < 0 || h >= hx.owner.length || !world.map.chunks.has(h >> 10)) return 'そのマスはない';
  if (hx.owner[h] !== country || hx.controller[h] !== country) return '自国のマスではない (占領中も不可)';
  if (!isLandHex(world, h) && !(highOk && hx.terrain[h] === TERRAIN.highMountain)) return '陸ではない';
  return null;
}

/**
 * 線の物 (道路・鉄道) と防壁・城門を置けるマスか (11/13 00:1x ユーザーの決定): 自国のマスか、どの国も持っていない土地 (無主地)。
 * ほかの国の土地 (占領中も) は断る
 */
function ownOrFreeHex(world: World, country: number, h: number): string | null {
  const hx = world.map.hex;
  if (h < 0 || h >= hx.owner.length || !world.map.chunks.has(h >> 10)) return 'そのマスはない';
  const o = hx.owner[h];
  const c = hx.controller[h];
  if ((o !== country && o !== 0) || (c !== country && c !== 0))
    return 'ほかの国の土地には置けない (自国の土地か、どの国も持っていない土地だけ)';
  if (o === country && c !== country) return '自国のマスではない (占領中も不可)';
  if (!isLandHex(world, h)) return '陸ではない';
  return null;
}

/** 無主地の工事・防壁か (線の物・防壁・城門の作りかえ) */
const FREE_OK = (j: { what: string; key: string }) =>
  j.what === 'edge' || j.what === 'convert' || (j.what === 'fort' && (j.key === 'wall' || j.key === 'gate'));

// ---- 大きな建物 (22:48。GAME_RULES 4 章「大きな建物」) と空港 (21:46: 一直線の 3 マス) ----
// 22:08: 空港の 3 マスは平地か砂漠だけ (平らな所)
const AIRPORT_TERRAIN = new Set<number>([TERRAIN.plain, TERRAIN.desert]);
// 造船所 (2 つ並び): 平地・丘・砂漠・森で、1 マス以上が海に面する
const SHIPYARD_TERRAIN = new Set<number>([TERRAIN.plain, TERRAIN.hill, TERRAIN.desert, TERRAIN.forest]);
// ミサイル発射炉 (S2-39、2 つ並び): 2 マスとも平地・砂漠・凍土 (平らで、人の少ない所)
const LAUNCH_TERRAIN = new Set<number>([TERRAIN.plain, TERRAIN.desert, TERRAIN.tundra]);

/** 空港のマス (まん中と両端。dir = -1 は 1 マスの小さな飛行場)。地図の外は -1 */
export function airportHexes(world: World, hex: number, dir: number): number[] {
  return dir < 0 ? [hex] : shapeCells(world.map, hex, 'line3', dir);
}

/** マス h を含む空港 */
export function airportAt(world: World, h: number): BigBuilding | undefined {
  const b = bigAt(world, h);
  return b?.key === 'airport' ? b : undefined;
}

/** 空港の働き ‰ (bigWork と同じ) */
export const airportWork = bigWork;

/** 建設の列の 1 つが使うマス (大きな建物・大要塞は形のマス全部) */
function jobHexes(world: World, j: BuildJob): number[] {
  if ((j.what === 'building' || j.what === 'fort') && j.rot !== undefined && shapeOf(j.key) !== 'single')
    return shapeCells(world.map, j.hex, shapeOf(j.key), j.rot);
  return [j.hex];
}

/** マスで建物の工事 (建てる・直す) が進んでいるか */
function buildingJobAt(world: World, h: number): boolean {
  return world.buildJobs.some(
    (j) => (j.what === 'building' || j.what === 'repair') && jobHexes(world, j).includes(h),
  );
}

function canBuildBig(world: World, country: number, hex: number, rot: number, def: BuildingDef): BuildCheck {
  const hx = world.map.hex;
  const hs = shapeCells(world.map, hex, def.shape, rot);
  const cost = costOf(world, country, def);
  const res = (reason: string | null): BuildCheck =>
    reason
      ? { ok: false, reason, cost, days: daysOf(world, country, def.days) }
      : { ok: true, cost, days: daysOf(world, country, def.days) };
  const n = SHAPE_ROTS[def.shape];
  if (!hs.length) return res(`${def.name}の向きは 0〜${n - 1}`);
  const all = `${hs.length} マスとも`;
  const tech = techBuildCheck(world, country, hex, def.key); // 研究で開く大きな建物 (ミサイル発射炉、S2-39) と 1 国の上限
  if (tech) return res(tech);
  const exclave = def.place === 'launchSite' ? new Set(world.countries[country].exclave ?? []) : null;
  for (const h of hs) {
    if (h < 0) return res(`${hs.length} マスが地図に入らない`);
    const why = ownHex(world, country, h);
    if (why) return res(`${all}${why}`);
    if (hx.building[h] || hx.site[h] !== SITE.none) return res(`${hs.length} マスのどこかにもう建物がある`);
    if (def.place === 'airport' && !AIRPORT_TERRAIN.has(hx.terrain[h]))
      return res('空港は平地か砂漠にだけ (3 マスとも)');
    if (def.place === 'coastBig' && !SHIPYARD_TERRAIN.has(hx.terrain[h]))
      return res(`${def.name}は平地・丘・砂漠・森にだけ (${all})`);
    if (def.place === 'launchSite' && !LAUNCH_TERRAIN.has(hx.terrain[h]))
      return res(`${def.name}は平地・砂漠・凍土にだけ (${all})`);
    if (exclave?.has(h)) return res(`${def.name}は本土にだけ (飛び地には置けない。${all})`);
    if (buildingJobAt(world, h)) return res(`${hs.length} マスのどこかで建設中`);
  }
  if (
    def.place === 'airport' &&
    (riverEdgeSize(world.map, hex, rot) === 3 || riverEdgeSize(world.map, hex, rot + 3) === 3)
  )
    return res('3 マスのあいだに大河がある');
  if (def.place === 'coastBig' && !hs.some((h) => isCoastal(world, h)))
    return res(`${def.name}は 1 マス以上が海に面していないと建てられない`);
  if (world.countries[country].ledger.overDebt) return res('借金が上限を超えている');
  const miss = lacking(world.countries[country].stock, cost);
  if (miss) return res(`${RES_NAME[miss] ?? miss}が足りない`);
  return res(null);
}

/** 建物を置けるか (理由つき)。費用と日数も返す (画面の P1 もこれを使う)。大きな建物は rot (向き、shapeCells) も */
export function canBuildAt(world: World, country: number, hex: number, key: string, rot = 0): BuildCheck {
  const def = DEF_BY_KEY.get(key);
  if (!def || def.slot !== 'building') return { ok: false, reason: '建物の種類がない', cost: {}, days: 0 };
  if (!def.buildable) return { ok: false, reason: `${def.name}は新しく建てられない`, cost: {}, days: 0 };
  if (def.shape !== 'single') return canBuildBig(world, country, hex, rot, def);
  const cost = costOf(world, country, def);
  const res = (reason: string | null): BuildCheck =>
    reason
      ? { ok: false, reason, cost, days: daysOf(world, country, def.days) }
      : { ok: true, cost, days: daysOf(world, country, def.days) };
  const why =
    ownHex(world, country, hex) ??
    techBuildCheck(world, country, hex, key) ?? // 研究で開く建物 (2b)
    treatyBlock(world, country, { kind: 'build', hex } as { kind: string })?.reason; // 非武装の帯 (S4-03)
  if (why) return res(why);
  const hx = world.map.hex;
  const t = hx.terrain[hex];
  // 枠: マス 1 つに建物 1 つ (町・都市・首都も建物)。都市は町の上にだけ
  if (def.place === 'town') {
    if (hx.site[hex] !== SITE.town) return res('都市は町の上にだけ建てられる');
  } else if (hx.building[hex] || (hx.site[hex] !== SITE.none && def.key !== 'port'))
    return res('このマスにはもう建物がある'); // 港だけは海に面した町・都市・首都に重ねて置ける (DQ22)
  if (buildingJobAt(world, hex)) return res('このマスで建設中');
  switch (def.place) {
    case 'coast':
      if (!isCoastal(world, hex)) return res('海に面した陸にだけ建てられる');
      break;
    case 'hydro':
      if (!(hx.flags[hex] & HYDRO_FLAG) || (t !== TERRAIN.hill && t !== TERRAIN.mountain))
        return res('水力に向く川沿いの丘・山にだけ建てられる');
      break;
    case 'deposit':
      if (!(hx.deposit[hex] & 7) || (hx.deposit[hex] & HIDDEN && !lumenDepositOk(world, country, hex)))
        return res('資源の産地にだけ建てられる');
      break;
    case 'landNoMountainMarsh':
      if (t === TERRAIN.mountain || t === TERRAIN.marsh) return res('山・湿地には建てられない');
      break;
    case 'nearSite':
      if (!nearSitePlaceOk(world, country, hex, key))
        return res(
          key === 'lab'
            ? '研究所は自国の都市・町から 3 マス以内の平地・丘・森にだけ'
            : `${def.name}は自国の都市・町から 3 マス以内の平地・丘・森・砂漠にだけ`,
        );
      break;
  }
  if (world.countries[country].ledger.overDebt) return res('借金が上限を超えている');
  const miss = lacking(world.countries[country].stock, cost);
  if (miss) return res(`${RES_NAME[miss] ?? miss}が足りない`);
  return res(null);
}

const NEAR_SITE = new Map(
  (
    buildingsTable as unknown as {
      buildings: { key: string; nearSiteRange?: number; nearSiteTerrain?: string[] }[];
    }
  ).buildings
    .filter((b) => b.nearSiteRange)
    .map((b) => [
      b.key,
      {
        range: b.nearSiteRange!,
        terrain: new Set<number>((b.nearSiteTerrain ?? []).map((t) => TERRAIN[t as keyof typeof TERRAIN])),
      },
    ]),
);
/** 研究所を置ける地形・場所か (自国の都市・町・首都から 3 マス以内。GAME_RULES 8 章) */
export function labPlaceOk(world: World, country: number, hex: number): boolean {
  return nearSitePlaceOk(world, country, hex, 'lab');
}
/** 研究所・作業所を置ける地形・場所か (自国の都市・町・首都から 3 マス以内) */
export function nearSitePlaceOk(world: World, country: number, hex: number, key: string): boolean {
  const hx = world.map.hex;
  const rule = NEAR_SITE.get(key)!;
  if (!rule.terrain.has(hx.terrain[hex])) return false;
  const range = rule.range;
  const seen = new Set<number>([hex]);
  let ring = [hex];
  const nb6 = new Int32Array(6);
  for (let d = 0; d <= range; d++) {
    for (const x of ring)
      if (hx.site[x] !== SITE.none && hx.owner[x] === country && hx.controller[x] === country) return true;
    if (d === range) break;
    const next: number[] = [];
    for (const x of ring) {
      neighbors(world.map, x, nb6);
      for (const y of nb6)
        if (y >= 0 && !seen.has(y)) {
          seen.add(y);
          next.push(y);
        }
    }
    ring = next;
  }
  return false;
}

/** 辺の向き (a から見て b が何番目のとなりか。-1 = となりではない) */
export function edgeDir(world: World, a: number, b: number): number {
  const nb = new Int32Array(6);
  neighbors(world.map, a, nb);
  return nb.indexOf(b);
}

/** 道路・鉄道を 1 辺引けるか (理由つき)。山のマスに入る道路は費用 ×3 */
export function canBuildEdge(
  world: World,
  country: number,
  hexA: number,
  hexB: number,
  edge: 'road' | 'rail',
): BuildCheck {
  const def = DEF_BY_KEY.get(edge)!;
  const raw = RAW_BY_KEY.get(edge)!;
  const hx = world.map.hex;
  const mountain = hx.terrain[hexA] === TERRAIN.mountain || hx.terrain[hexB] === TERRAIN.mountain;
  const cost = costOf(
    world,
    country,
    def,
    Math.floor(
      ((mountain && raw.mountainCostMul ? raw.mountainCostMul * 1000 : 1000) *
        // 国の歩み (S5-01): 州の道 −15%・辺境の道 = 無主地に引く辺 −20% (割合は足してからかける)
        Math.max(
          0,
          1000 +
            policyEffect(world.countries[country], 'edgeCost') +
            (hx.owner[hexA] === 0 || hx.owner[hexB] === 0
              ? policyEffect(world.countries[country], 'frontierEdgeCost')
              : 0),
        )) /
        1000,
    ),
  );
  const res = (reason: string | null): BuildCheck =>
    reason
      ? { ok: false, reason, cost, days: daysOf(world, country, def.days) }
      : { ok: true, cost, days: daysOf(world, country, def.days) };
  const why = ownOrFreeHex(world, country, hexA) ?? ownOrFreeHex(world, country, hexB);
  if (why) return res(why);
  const d = edgeDir(world, hexA, hexB);
  if (d < 0) return res('となりのマスではない');
  const layer = edge === 'rail' ? hx.rails : hx.roads;
  if (layer[hexA] & (1 << d) && !(edge === 'rail' && hx.railDamage[hexA] & (1 << d)))
    return res(edge === 'rail' ? 'もう鉄道がある' : 'もう道路がある');
  if (
    world.buildJobs.some(
      (j) =>
        j.what === 'edge' &&
        j.key === edge &&
        ((j.hex === hexA && j.hexB === hexB) || (j.hex === hexB && j.hexB === hexA)),
    )
  )
    return res('この辺で建設中');
  if (world.countries[country].ledger.overDebt) return res('借金が上限を超えている');
  const miss = lacking(world.countries[country].stock, cost);
  if (miss) return res(`${RES_NAME[miss] ?? miss}が足りない`);
  return res(null);
}

const FORT_BY_KEY = new Map(stage2Tables.forts.map((f) => [f.key, f]));

/** 防御物の工事 (作りかえも) がマス h で進んでいるか (大要塞は 4 マス) */
function fortJobAt(world: World, h: number): boolean {
  return world.buildJobs.some(
    (j) => (j.what === 'fort' || j.what === 'convert') && jobHexes(world, j).includes(h),
  );
}

/** 防御物を置けるか (理由つき)。1 マス 1 つ (Q2)、建物の枠とは別。自国のマスだけ (RC-27)。大要塞はひし形の 4 マス (rot) */
export function canBuildFort(
  world: World,
  country: number,
  hex: number,
  key: string,
  rot = 0,
  opt: { noStock?: boolean; replace?: boolean } = {},
): BuildCheck {
  const def = FORT_BY_KEY.get(key);
  if (!def) return { ok: false, reason: '防御物の種類がない', cost: {}, days: 0 };
  if (key === 'gate') return canConvertGate(world, country, hex); // 城門は防壁の上から作りかえる (23:1x)
  const tb = treatyBlock(world, country, { kind: 'buildFort', hex } as { kind: string }); // 非武装の帯 (S4-03)
  if (tb) return { ok: false, reason: tb.reason, cost: {}, days: 0 };
  const cost = costOf(world, country, def, fortCostMul(world.countries[country], key)); // 大要塞の改良 −20% (S2-40)
  const res = (reason: string | null): BuildCheck =>
    reason
      ? { ok: false, reason, cost, days: daysOf(world, country, def.days) }
      : { ok: true, cost, days: daysOf(world, country, def.days) };
  if (def.shape !== 'single') {
    // 大要塞 (22:48): 4 マスとも自国の陸 (山・高山も可) で、防御物の枠が空き
    const hs = shapeCells(world.map, hex, def.shape, rot);
    if (!hs.length) return res(`${def.name}の向きは 0〜${SHAPE_ROTS[def.shape] - 1}`);
    for (const h of hs) {
      if (h < 0) return res(`${hs.length} マスが地図に入らない`);
      const why = ownHex(world, country, h, true);
      if (why) return res(`${hs.length} マスとも${why}`);
      if (world.map.hex.fort[h]) return res(`${hs.length} マスのどこかにもう防御物がある`);
      if (fortJobAt(world, h)) return res(`${hs.length} マスのどこかで防御物を建設中`);
    }
  } else {
    // 防壁は無主地にも置ける (11/13 00:1x)。ほかの防御物は自国のマスだけ
    const why = key === 'wall' ? ownOrFreeHex(world, country, hex) : ownHex(world, country, hex);
    if (why) return res(why);
    const now = world.map.hex.fort[hex];
    if (now === def.id) return res('すでに同じ物がある');
    if (now && !opt.replace) return res('このマスにはもう防御物がある (置きかえるときは先に壊す)');
    if (fortJobAt(world, hex)) return res('このマスで防御物を建設中');
  }
  if (key === 'coastal' && !isCoastal(world, hex)) return res('海に面した陸にだけ置ける');
  if (opt.noStock) return res(null);
  if (world.countries[country].ledger.overDebt) return res('借金が上限を超えている');
  const miss = lacking(world.countries[country].stock, cost);
  if (miss) return res(`${RES_NAME[miss] ?? miss}が足りない`);
  return res(null);
}

/** マスで置ける防御物を全部 (表の順、理由つき。画面 P1)。大要塞は置ける向きの最初 (rot) */
export function fortOptions(world: World, country: number, hex: number) {
  return stage2Tables.forts.map((f) => {
    if (f.shape === 'single') return { fort: f.key, ...canBuildFort(world, country, hex, f.key) };
    const tries = [...Array(SHAPE_ROTS[f.shape]).keys()].map((rot) => ({
      fort: f.key,
      rot,
      ...canBuildFort(world, country, hex, f.key, rot),
    }));
    return tries.find((t) => t.ok) ?? tries[0];
  });
}

export function orderBuildFort(
  world: World,
  country: number,
  hex: number,
  key: string,
  rot = 0,
  pace: BuildPace = 'normal',
): string | null {
  const r = canBuildFort(world, country, hex, key, rot);
  if (!r.ok) return r.reason!;
  const job = { country, what: 'fort' as const, key, hex, hexB: -1, daysTotal: r.days };
  return enqueue(world, shapeOf(key) !== 'single' ? { ...job, rot } : job, r.cost, pace);
}

// ---- 鉄道を直す・壊す (S2-06、GAME_RULES 7-2) ----
const LT_FIX_ENGINEER = logisticsTable.railFixEngineerEdges;

/** 鉄道の辺を直す (repairEdge) / 壊す (destroyEdge) 命令の確かめ。どちらも自国が支配する 2 マスの鉄道の辺・1 日・費用なし */
export function canRailWork(
  world: World,
  country: number,
  hexA: number,
  hexB: number,
  fix: boolean,
): BuildCheck {
  const days = fix ? logisticsTable.railFixDays : logisticsTable.railRazeDays;
  const res = (reason: string | null): BuildCheck =>
    reason ? { ok: false, reason, cost: {}, days } : { ok: true, cost: {}, days };
  const hx = world.map.hex;
  const d = edgeDir(world, hexA, hexB);
  if (d < 0) return res('となりのマスではない');
  if (hx.controller[hexA] !== country || hx.controller[hexB] !== country)
    return res('自国が支配するマスではない');
  if (!(hx.rails[hexA] & (1 << d))) return res('鉄道がない');
  const broken = (hx.railDamage[hexA] & (1 << d)) !== 0;
  if (fix && !broken) return res('壊れていない');
  if (!fix && broken) return res('もう壊れている');
  const key = fix ? 'railFix' : 'railRaze';
  if (
    world.buildJobs.some(
      (j) =>
        j.what === 'edge' &&
        j.key === key &&
        ((j.hex === hexA && j.hexB === hexB) || (j.hex === hexB && j.hexB === hexA)),
    )
  )
    return res('この辺で工事中');
  return res(null);
}

export function orderRailWork(
  world: World,
  country: number,
  hexA: number,
  hexB: number,
  fix: boolean,
): string | null {
  const r = canRailWork(world, country, hexA, hexB, fix);
  if (!r.ok) return r.reason!;
  return enqueue(
    world,
    { country, what: 'edge', key: fix ? 'railFix' : 'railRaze', hex: hexA, hexB, daysTotal: r.days },
    {},
    'normal',
  );
}

// ---- 城門 (23:1x、GAME_RULES 6 章「城門」) ----
const GATE = FORT_BY_KEY.get('gate')!;
const WALL = FORT_BY_KEY.get('wall')!;
const GATE_TO_WALL_DAYS = (fortsTable.forts as unknown as { key: string; toWallDays?: number }[]).find(
  (f) => f.key === 'gate',
)!.toWallDays!;

/** 建設中の防壁・城門の工事 (1 マスの防御物の工事) */
function fortJobOn(world: World, country: number, h: number, key: string): BuildJob | undefined {
  return world.buildJobs.find(
    (j) => j.country === country && j.what === 'fort' && j.key === key && j.hex === h,
  );
}

/**
 * 防壁のマスを城門に作りかえられるか (理由つき)。
 * 建て終わった防壁: お金 150・鉄 50・10 日 (作業所・工期が効く。作りかえのあいだは壁のまま)。
 * 建設中の防壁: その工事が城門の工事に変わる (進みはそのまま、日数 +10、差の費用 お金 150・鉄 50)
 */
export function canConvertGate(world: World, country: number, hex: number): BuildCheck {
  const cost = costOf(world, country, GATE);
  const days = daysOf(world, country, Math.max(1, GATE.days + gateDaysAdd(world.countries[country]))); // 防壁の改良 −5 日 (S2-40)
  const res = (reason: string | null): BuildCheck =>
    reason ? { ok: false, reason, cost, days } : { ok: true, cost, days };
  const why = ownOrFreeHex(world, country, hex);
  if (why) return res(why);
  const hx = world.map.hex;
  const building = fortJobOn(world, country, hex, 'wall');
  if (!building) {
    if (hx.fort[hex] === GATE.id) return res('もう城門');
    if (hx.fort[hex] !== WALL.id || hx.fortHp[hex] <= 0)
      return res('城門は防壁 (建設中も可) の上にだけ作れる');
    if (fortJobAt(world, hex)) return res('このマスで作りかえ中');
  }
  if (world.countries[country].ledger.overDebt) return res('借金が上限を超えている');
  const miss = lacking(world.countries[country].stock, building ? paceCost(cost, building.pace) : cost);
  if (miss) return res(`${RES_NAME[miss] ?? miss}が足りない`);
  return res(null);
}

/** 命令 convertGate { hex } (理由を返す。null = 受け付けた) */
export function orderConvertGate(
  world: World,
  country: number,
  hex: number,
  pace: BuildPace = 'normal',
): string | null {
  const r = canConvertGate(world, country, hex);
  if (!r.ok) return r.reason!;
  const j = fortJobOn(world, country, hex, 'wall');
  if (j) {
    // 建設中の壁: 工事を城門に (進みはそのまま、日数 +10)。差の費用は始まっていればいま払い、順番待ちなら始まる日に
    const add = paceCost(r.cost, j.pace);
    if (j.paid) pay(world, country, add);
    for (const [k, v] of Object.entries(r.cost)) j.base[k] = (j.base[k] ?? 0) + v;
    for (const [k, v] of Object.entries(add)) j.cost[k] = (j.cost[k] ?? 0) + v;
    j.key = 'gate';
    j.daysTotal += r.days;
    j.daysLeft = estimateDays(world, j);
    return null;
  }
  return enqueue(
    world,
    { country, what: 'convert', key: 'gate', hex, hexB: -1, daysTotal: r.days },
    r.cost,
    pace,
  );
}

/** 城門を壁に戻せるか: 建て終わった城門 (費用なし・5 日、そのあいだは城門のまま) か、建設中の城門の工事 (壁の工事に戻す。差の費用は戻らない) */
export function canConvertWall(world: World, country: number, hex: number): BuildCheck {
  const days = daysOf(world, country, GATE_TO_WALL_DAYS);
  const res = (reason: string | null): BuildCheck =>
    reason ? { ok: false, reason, cost: {}, days } : { ok: true, cost: {}, days };
  const why = ownOrFreeHex(world, country, hex);
  if (why) return res(why);
  if (fortJobOn(world, country, hex, 'gate')) return res(null);
  const hx = world.map.hex;
  if (hx.fort[hex] !== GATE.id || hx.fortHp[hex] <= 0) return res('城門がない');
  if (fortJobAt(world, hex)) return res('このマスで作りかえ中');
  return res(null);
}

/** 命令 convertWall { hex } */
export function orderConvertWall(world: World, country: number, hex: number): string | null {
  const r = canConvertWall(world, country, hex);
  if (!r.ok) return r.reason!;
  const j = fortJobOn(world, country, hex, 'gate');
  if (j) {
    j.key = 'wall';
    j.daysTotal = Math.max(1, j.daysTotal - daysOf(world, country, Math.max(1, GATE.days + gateDaysAdd(world.countries[country]))));
    if (j.progress >= jobNeed(j)) j.progress = jobNeed(j) - 1;
    j.daysLeft = estimateDays(world, j);
    return null;
  }
  return enqueue(
    world,
    { country, what: 'convert', key: 'wall', hex, hexB: -1, daysTotal: r.days },
    {},
    'normal',
  );
}

/** マスで建てられる物を全部 (表の順、理由つき。画面 P1) */
export function buildOptions(world: World, country: number, hex: number) {
  return stage2Tables.buildings
    .filter((b) => b.slot === 'building' && b.buildable)
    .map((b) => {
      if (b.shape === 'single') return { building: b.key, ...canBuildAt(world, country, hex, b.key) };
      // 大きな建物: 置ける向きの最初 (rot の小さい順。空港は 東西 → 北東〜南西 → 北西〜南東)
      const tries = [...Array(SHAPE_ROTS[b.shape]).keys()].map((rot) => ({
        building: b.key,
        rot,
        dir: rot,
        ...canBuildAt(world, country, hex, b.key, rot),
      }));
      return tries.find((t) => t.ok) ?? tries[0];
    });
}

/** なぞったマスの並びの見積もり (画面 P2)。最初にだめな辺の位置と理由 */
export function planEdges(world: World, country: number, hexes: number[], edge: 'road' | 'rail') {
  const total: Record<string, number> = {};
  let days = 0;
  // 費用は 1 辺ずつ足して確かめる (はじめの在庫から引いていく)
  const stock = { ...world.countries[country].stock };
  for (let k = 0; k + 1 < hexes.length; k++) {
    const r = canBuildEdge(world, country, hexes[k], hexes[k + 1], edge);
    const miss = r.ok ? lacking(stock, r.cost) : null;
    if (!r.ok || miss)
      return {
        ok: false,
        cost: total,
        days,
        badIndex: k,
        reason: r.reason ?? `${RES_NAME[miss!] ?? miss}が足りない`,
      };
    for (const [key, v] of Object.entries(r.cost)) {
      total[key] = (total[key] ?? 0) + v;
      stock[key] -= v * 1000;
    }
    days = Math.max(days, r.days);
  }
  return { ok: true, cost: total, days };
}

function pay(world: World, country: number, cost: Record<string, number>): void {
  const s = world.countries[country].stock;
  for (const [k, v] of Object.entries(cost)) s[k] = (s[k] ?? 0) - v * 1000;
}

// ---- S2-32 (23:05): 進み・作業所・工期・一括 ----
const PACE = buildingsTable.pace as Record<BuildPace, { days: number; cost: number; slot: number }>;
const PACES = new Set<string>(['rush', 'normal', 'slow']);
const milli = (x: number) => Math.round(x * 1000);

/** 工期の費用 (切り上げ) */
export function paceCost(cost: Record<string, number>, pace: BuildPace): Record<string, number> {
  const k = milli(PACE[pace].cost);
  const out: Record<string, number> = {};
  for (const [r, v] of Object.entries(cost)) out[r] = Math.ceil((v * k) / 1000);
  return out;
}
/** 工事 1 つが使う建設力の枠 × 1000 (ゆっくりは 0.5) */
function slotOf(j: Pick<BuildJob, 'pace' | 'what'>): number {
  return j.what === 'colonize' ? 0 : milli(PACE[j.pace].slot); // 開拓は建設力を使わない (11/13、開拓の枠 10 は別)
}
/** 工兵旅団がそのマスかとなりにいるか (防御物の工事の人手 +1.0) */
function engineerNear(world: World, country: number, hex: number): boolean {
  const nb = new Int32Array(6);
  neighbors(world.map, hex, nb);
  const near = new Set<number>([hex, ...nb]);
  for (const u of world.units.values())
    if (u.country === country && !u.atSea && near.has(u.hex) && unitDefs[u.type]?.key === 'engineer')
      return true;
  return false;
}
/** 工事 1 つの 1 日の進み × 1000 = 1000 × 人手 H × 作業所の倍率 W ÷ 工期の日数の倍率 T (どれも 1000 倍、切り捨て)。開拓は 1000 のまま */
export function jobRate(world: World, j: BuildJob): number {
  if (j.what === 'colonize') return 1000;
  const eng =
    (j.what === 'fort' || j.what === 'convert' || j.key === 'railFix') &&
    engineerNear(world, j.country, j.hex);
  // 工兵: 防御物は人手 +1.0、鉄道を直すのは 1 日 3 辺 (7-2)
  const H = !eng ? 1000 : j.key === 'railFix' ? LT_FIX_ENGINEER * 1000 : 2000;
  const W = world.countries[j.country].ledger.workshopMul || 1000;
  const T = milli(PACE[j.pace].days);
  // 防衛の木 (S2-40): 工事の段取り ×1.25・縦深陣地 (塹壕など) ×2
  // 国の歩み (S5-01)「固い国」: 国境から 3 マス以内の防御物は進み × 1.5
  const F =
    j.what === 'fort'
      ? Math.floor(
          (fortBuildMul(world.countries[j.country], j.key) * (1000 + policyBorderFort(world, j.country, j.hex))) / 1000,
        )
      : 1000;
  return Math.max(1, Math.floor((Math.floor((Math.floor((H * W) / 1000) * F) / 1000) * 1000) / T));
}
function jobNeed(j: BuildJob): number {
  return j.daysTotal * 1000;
}
function estimateDays(world: World, j: BuildJob): number {
  return Math.max(1, Math.ceil((jobNeed(j) - j.progress) / jobRate(world, j)));
}
/** いま始まっている工事が使っている枠 × 1000 */
function usedSlots(world: World, country: number): number {
  let n = 0;
  for (const j of world.buildJobs) if (j.country === country && j.paid) n += slotOf(j);
  return n;
}

/**
 * 建設の列に入れる。費用は工事を始める日に払う (23:05)。枠と費用がそろっていればその場で始める (払う)。
 * そろわなければ順番待ち (buildDay で始まる)。理由を返す (null = 受け付けた)
 */
function enqueue(
  world: World,
  j: Omit<BuildJob, 'id' | 'progress' | 'pace' | 'base' | 'cost' | 'paid' | 'daysLeft'>,
  base: Record<string, number>,
  pace: BuildPace = 'normal',
  extra: Partial<BuildJob> = {},
): string | null {
  if (!PACES.has(pace)) return '工期は rush・normal・slow';
  const c = world.countries[j.country];
  if (world.buildJobs.filter((x) => x.country === j.country).length >= buildingsTable.batch.maxQueue)
    return `建設の列は 1 国 ${buildingsTable.batch.maxQueue} まで`;
  const cost = paceCost(base, pace);
  const job: BuildJob = {
    id: world.nextJobId++,
    ...j,
    daysLeft: 0,
    progress: 0,
    pace,
    base,
    cost,
    paid: false,
    ...extra,
  };
  if (!extra.batch && (lacking(c.stock, cost) !== null || c.ledger.overDebt))
    return `${RES_NAME[lacking(c.stock, cost) ?? 'money'] ?? 'お金'}が足りない`;
  if (
    buildPower(world, j.country) * 1000 - usedSlots(world, j.country) >= slotOf(job) &&
    !c.ledger.overDebt &&
    !lacking(c.stock, cost)
  ) {
    pay(world, j.country, cost);
    job.paid = true;
  }
  job.daysLeft = estimateDays(world, job);
  world.buildJobs.push(job);
  return null;
}

/** 建物を建てる命令 (理由を返す。null = 受け付けた) */
export function orderBuild(
  world: World,
  country: number,
  hex: number,
  key: string,
  rot = 0,
  pace: BuildPace = 'normal',
): string | null {
  const r = canBuildAt(world, country, hex, key, rot);
  if (!r.ok) return r.reason!;
  const job = { country, what: 'building' as const, key, hex, hexB: -1, daysTotal: r.days };
  return enqueue(world, shapeOf(key) !== 'single' ? { ...job, rot } : job, r.cost, pace);
}

export function orderBuildEdge(
  world: World,
  country: number,
  hexA: number,
  hexB: number,
  edge: 'road' | 'rail',
  pace: BuildPace = 'normal',
): string | null {
  const r = canBuildEdge(world, country, hexA, hexB, edge);
  if (!r.ok) return r.reason!;
  return enqueue(
    world,
    { country, what: 'edge', key: edge, hex: hexA, hexB, daysTotal: r.days },
    r.cost,
    pace,
  );
}

/** 防御物の一括の見積もり (23:05。画面もこれを使う): 置けるマス (並び順)・とばすマスと理由・合計の費用・いま始められる数・全部の日数の目安 */
export function planBuildMany(
  world: World,
  country: number,
  key: string,
  hexes: number[],
  pace: BuildPace = 'normal',
  replace = false,
) {
  const def = FORT_BY_KEY.get(key);
  const empty = {
    ok: false,
    hexes: [] as number[],
    skipped: [] as { hex: number; reason: string }[],
    cost: {},
    startNow: 0,
    days: 0,
  };
  if (!def || def.shape !== 'single') return { ...empty, reason: '一括で建てられるのは 1 マスの防御物だけ' };
  if (key === 'gate')
    return { ...empty, reason: '城門は一括に混ぜない (壁を建ててから 1 マスずつ作りかえる)' };
  if (!PACES.has(pace)) return { ...empty, reason: '工期は rush・normal・slow' };
  if (hexes.length > buildingsTable.batch.maxHexes)
    return { ...empty, reason: `一括は ${buildingsTable.batch.maxHexes} マスまで` };
  const ok: number[] = [];
  const skipped: { hex: number; reason: string }[] = [];
  let base: Record<string, number> = {};
  let days = 0;
  const seen = new Set<number>();
  for (const h of hexes) {
    if (seen.has(h)) continue;
    seen.add(h);
    const r = canBuildFort(world, country, h, key, 0, { noStock: true, replace });
    if (!r.ok) skipped.push({ hex: h, reason: r.reason! });
    else {
      ok.push(h);
      base = r.cost;
      days = r.days;
    }
  }
  const one = paceCost(base, pace);
  const cost: Record<string, number> = {};
  for (const [k, v] of Object.entries(one)) cost[k] = v * ok.length;
  // いま始められる数: 空いた枠と在庫の分だけ
  const c = world.countries[country];
  const slot = milli(PACE[pace].slot);
  let free = buildPower(world, country) * 1000 - usedSlots(world, country);
  const stock = { ...c.stock };
  let startNow = 0;
  for (let k = 0; k < ok.length && free >= slot && !c.ledger.overDebt && !lacking(stock, one); k++) {
    free -= slot;
    for (const [r, v] of Object.entries(one)) stock[r] -= v * 1000;
    startNow++;
  }
  // 全部の日数の目安 = 1 つの日数 × 枠に入る回数
  const per = Math.max(
    1,
    Math.ceil((days * 1000 * milli(PACE[pace].days)) / 1000 / (c.ledger.workshopMul || 1000)),
  );
  const lanes = Math.max(1, Math.floor((buildPower(world, country) * 1000) / slot));
  const total = ok.length ? per * Math.ceil(ok.length / lanes) : 0;
  return {
    ok: ok.length > 0,
    reason: ok.length ? undefined : (skipped[0]?.reason ?? 'マスがない'),
    hexes: ok,
    skipped,
    cost,
    startNow,
    days: total,
  };
}

/** 防御物の一括の建設 `buildMany` (23:05)。置けないマスはとばす。置けるマスは並び順に列へ (費用は始める日に) */
export function orderBuildMany(
  world: World,
  country: number,
  key: string,
  hexes: number[],
  pace: BuildPace = 'normal',
  replace = false,
): string | null {
  const plan = planBuildMany(world, country, key, hexes, pace, replace);
  if (!plan.ok) return plan.reason!;
  const def = FORT_BY_KEY.get(key)!;
  const batch = world.nextJobId++;
  for (const h of plan.hexes) {
    const why = enqueue(
      world,
      { country, what: 'fort', key, hex: h, hexB: -1, daysTotal: daysOf(world, country, def.days) },
      costOf(world, country, def, fortCostMul(world.countries[country], key)),
      pace,
      replace ? { batch, replace: true } : { batch },
    );
    if (why) return why;
  }
  return null;
}

/** 工事を途中から急ぎに上げる `rushBuild` (残りの進みの割合 × 費用の差を払う。下げられない) */
/**
 * 急ぎに上げると払う差額 (資源の単位。画面の見積もり)。始まっていない工事は 0 (始まる日に急ぎの費用を払う)。ない工事は null。
 * 差額 = (急ぎの費用 − 払った費用) × 残りの割合 (切り上げ)
 */
export function rushExtra(world: World, jobId: number): Record<string, number> | null {
  const j = world.buildJobs.find((x) => x.id === jobId);
  if (!j || j.what === 'colonize' || j.pace === 'rush') return null;
  if (!j.paid) return {};
  const rush = paceCost(j.base, 'rush');
  const left = jobNeed(j) - j.progress;
  const extra: Record<string, number> = {};
  for (const [k, v] of Object.entries(rush))
    extra[k] = Math.max(0, Math.ceil(((v - (j.cost[k] ?? 0)) * left) / jobNeed(j)));
  return extra;
}

/** 取りやめで戻る資源 (資源の単位、切り捨て。画面の見積もり): 払った × (1 − 進み) × 0.5。始まっていなければ 0。ない工事は null */
export function cancelRefund(world: World, jobId: number): Record<string, number> | null {
  const j = world.buildJobs.find((x) => x.id === jobId);
  if (!j) return null;
  const out: Record<string, number> = {};
  if (!j.paid || j.what === 'colonize') return out;
  for (const [r, v] of Object.entries(refundOf(j))) out[r] = Math.floor(v / 1000);
  return out;
}
/** 取りやめの戻り (× 1000) */
function refundOf(j: BuildJob): Record<string, number> {
  const left = Math.max(0, jobNeed(j) - j.progress);
  const back = milli(buildingsTable.batch.cancelRefund);
  const out: Record<string, number> = {};
  for (const [r, v] of Object.entries(j.cost))
    out[r] = Math.floor((Math.floor((v * 1000 * left) / jobNeed(j)) * back) / 1000);
  return out;
}

export function orderRushBuild(world: World, country: number, jobId: number): string | null {
  const j = world.buildJobs.find((x) => x.id === jobId && x.country === country);
  if (!j) return 'その建設はない';
  if (j.what === 'colonize') return '開拓は急がせられない';
  if (j.pace === 'rush') return 'もう急ぎ';
  const rush = paceCost(j.base, 'rush');
  if (!j.paid) {
    j.pace = 'rush';
    j.cost = rush;
    j.daysLeft = estimateDays(world, j);
    return null;
  }
  const extra = rushExtra(world, jobId)!;
  const miss = lacking(world.countries[country].stock, extra);
  if (miss) return `${RES_NAME[miss] ?? miss}が足りない`;
  pay(world, country, extra);
  for (const [k, v] of Object.entries(extra)) j.cost[k] = (j.cost[k] ?? 0) + v;
  j.pace = 'rush';
  j.daysLeft = estimateDays(world, j);
  return null;
}

/** 壊れた建物を直す (費用・日数 = 建てる時の 30% × 壊れ度。DQ22) */
export function orderRepair(
  world: World,
  country: number,
  hex: number,
  pace: BuildPace = 'normal',
): string | null {
  const hx = world.map.hex;
  if (hx.controller[hex] !== country) return '自分が支配するマスではない';
  const def = stage2Tables.buildings[hx.building[hex] - 1];
  if (!def) return '建物がない';
  if (!hx.buildingDamage[hex]) return '壊れていない';
  if (buildingJobAt(world, hex)) return 'このマスで建設中';
  // 大きな建物はマスごとに直す (費用は建てる費用 × 30% ÷ マス数。4 章の 3)
  const big = bigAt(world, hex);
  const cells = big ? bigCells(world, big).length : 1;
  const share = Math.floor(
    (Math.round(buildingsTable.repairCostShare * 1000) * hx.buildingDamage[hex]) / 100 / cells,
  );
  const cost = costOf(world, country, def, share);
  const days = Math.max(1, Math.ceil((def.days * DAYS_MUL * share) / 1_000_000)); // 1/20 も (11/13)
  return enqueue(
    world,
    { country, what: 'repair', key: def.key, hex, hexB: -1, daysTotal: days },
    cost,
    pace,
  );
}

/** 自分で壊す (占領中は支配する国が壊せる。RC-20) */
export function orderDemolish(
  world: World,
  country: number,
  hex: number,
  what: 'building' | 'fort' = 'building',
  ch?: Changes,
): string | null {
  const hx = world.map.hex;
  if (hx.controller[hex] !== country) return '自分が支配するマスではない';
  if (what === 'fort') {
    if (!hx.fort[hex]) return '防御物がない';
    const bf = bigAt(world, hex, 'fort');
    // 大要塞は 4 マスまとめて壊す (自分が支配するマスの分だけ)
    for (const h of bf ? bigCells(world, bf) : [hex]) {
      if (h < 0 || hx.controller[h] !== country) continue;
      hx.fort[h] = 0;
      hx.fortHp[h] = 0;
      ch?.hexes.add(h);
    }
    if (bf) removeBig(world, bf);
    return null;
  }
  if (!hx.building[hex]) return '建物がない';
  const big = bigAt(world, hex);
  // 壊す建物の「直す」工事は取りやめる (11/14 ユーザー「研究所壊せるようにして」。取り消しと同じく残りの半分が戻る)
  const gone = new Set(big ? bigCells(world, big) : [hex]);
  for (const j of world.buildJobs.filter((j) => j.what === 'repair' && j.country === country && gone.has(j.hex)))
    orderCancelBuild(world, country, j.id);
  if (big) {
    // 大きな建物 (空港 3 マス・造船所 2 マスなど) はまとめて壊す
    for (const h of bigCells(world, big)) {
      if (h < 0) continue;
      hx.building[h] = 0;
      hx.buildingDamage[h] = 0;
      ch?.hexes.add(h);
    }
    removeBig(world, big);
    return null;
  }
  hx.building[hex] = 0;
  hx.buildingDamage[hex] = 0;
  ch?.hexes.add(hex);
  return null;
}

/** 建設の列から取りやめる (23:09: 払った費用 × (1 − 進みの割合) × 0.5 が戻る。始まっていなければ何も払っていない) */
export function orderCancelBuild(world: World, country: number, jobId: number): string | null {
  const k = world.buildJobs.findIndex((j) => j.id === jobId && j.country === country);
  if (k < 0) return 'その建設はない';
  const j = world.buildJobs[k];
  if (j.paid && j.what !== 'colonize') {
    const s = world.countries[country].stock;
    for (const [r, v] of Object.entries(refundOf(j))) s[r] = (s[r] ?? 0) + v;
  }
  world.buildJobs.splice(k, 1);
  return null;
}

/** 工事が使うマスをいま country が持っているか (開拓は無主地のまま) */
function placeHeld(world: World, j: BuildJob): boolean {
  const hx = world.map.hex;
  const at = j.what === 'colonize' ? 0 : j.country;
  // 線の物・防壁は無主地のままでも進む (ほかの国に支配されたら止まる)
  const ok = (h: number) =>
    hx.controller[h] === at || (FREE_OK(j) && hx.controller[h] === 0 && hx.owner[h] === 0);
  if (j.hexB >= 0 && !ok(j.hexB)) return false;
  return jobHexes(world, j).every((h) => h >= 0 && ok(h));
}

/** 占領でマス h の工事はなくなる (始まっている物。費用は戻らない。23:09)。順番待ちの物は buildDay で 30 日待つ */
export function jobsOnCapture(world: World, h: number): void {
  const c = world.map.hex.controller[h];
  world.buildJobs = world.buildJobs.filter(
    (j) =>
      j.what === 'colonize' ||
      !j.paid ||
      j.country === c ||
      !(j.hexB === h || jobHexes(world, j).includes(h)),
  );
}

/**
 * 戦場になったマス h の工事 (23:09): 防御物は「建設中の耐久 = できあがり × 進みの割合 × 0.5」を 6 章の式で削る。
 * 建物・辺・修理は 刻みごとに 進み −1%。進み 0 でなくなる。attackS = 攻める側の打撃 S (× 1000)
 */
export function jobsUnderAttack(world: World, h: number, attackS: number, engineer: boolean): void {
  const AT = buildingsTable.attacked;
  const share = milli(AT.fortHpShare);
  const lost = new Set<BuildJob>();
  for (const j of world.buildJobs) {
    if (!j.paid || j.what === 'colonize' || !(j.hexB === h || jobHexes(world, j).includes(h))) continue;
    const need = jobNeed(j);
    if (j.what === 'fort') {
      const f = FORT_BY_KEY.get(j.key)!;
      const wall = !!FORTS[f.id]?.blocksEntry;
      const full = Math.floor((f.hp * FORT_HP_SCALE * share) / 1000); // 耐久 × 10 × 0.5
      const hp = Math.floor((full * j.progress) / need);
      const rate = (wall ? FORT_EROSION_WALL : FORT_EROSION) * (engineer ? FORT_EROSION_ENGINEER : 1);
      const hit = Math.max(1, Math.floor((attackS * rate * FORT_HP_SCALE) / 1000 / 1000));
      const left = Math.max(0, hp - hit);
      j.progress = full ? Math.floor((left * need) / full) : 0;
    } else j.progress -= Math.floor((need * milli(AT.buildingLossPerTick)) / 1000);
    if (j.progress <= 0) lost.add(j);
  }
  if (lost.size) world.buildJobs = world.buildJobs.filter((j) => !lost.has(j));
}

/**
 * 国 country の 1 日の建設 (S2-32): 始まっている工事 → 順番待ちの工事 の順に、列の前から建設力の枠の分だけ進める。
 * 進み += 1000 × H × W ÷ T。戦場のマスの工事は進まない。順番待ちは枠と費用がそろったら払って始まる
 */
export function buildDay(world: World, country: number, ch: Changes): void {
  let power = buildPower(world, country) * 1000;
  const c = world.countries[country];
  const battle = new Set(world.battles.map((b) => b.hex));
  const done: BuildJob[] = [];
  const drop = new Set<BuildJob>();
  // 作りかえの工事は、壁 (城門) が壊れたらなくなる (23:1x)
  const hx = world.map.hex;
  world.buildJobs = world.buildJobs.filter(
    (j) =>
      j.country !== country ||
      j.what !== 'convert' ||
      (hx.fort[j.hex] === (j.key === 'gate' ? WALL.id : GATE.id) && hx.fortHp[j.hex] > 0),
  );
  const mine = world.buildJobs.filter((j) => j.country === country);
  const advance = (j: BuildJob) => {
    if (jobHexes(world, j).some((h) => battle.has(h)) || (j.hexB >= 0 && battle.has(j.hexB))) return;
    j.progress += boosted(
      jobRate(world, j),
      jobNeed(j) - j.progress,
      world.countries[j.country].boost?.build,
    );
    if (j.progress >= jobNeed(j)) done.push(j);
  };
  for (const j of mine) {
    if (!j.paid) continue;
    const s = slotOf(j);
    if (power < s) continue;
    power -= s;
    // 建てるマスを失っている間は止まる (開拓は無主地のマス)
    if (placeHeld(world, j)) advance(j);
  }
  const blocked = buildingsTable.batch.blockedDays * TICKS_PER_DAY;
  for (const j of mine) {
    if (j.paid) continue;
    if (!placeHeld(world, j)) {
      j.blockedSince ??= world.tick;
      if (world.tick - j.blockedSince >= blocked) drop.add(j);
      continue;
    }
    delete j.blockedSince;
    const s = slotOf(j);
    if (power < s || c.ledger.overDebt || lacking(c.stock, j.cost)) continue;
    pay(world, country, j.cost);
    j.paid = true;
    power -= s;
    advance(j);
  }
  if (drop.size) world.buildJobs = world.buildJobs.filter((j) => !drop.has(j));
  for (const j of mine) if (!done.includes(j)) j.daysLeft = estimateDays(world, j);
  for (const j of done) {
    world.buildJobs.splice(world.buildJobs.indexOf(j), 1);
    finish(world, j, ch);
  }
}

/**
 * 管理する人のコード「完成」(11/19): country の工事を全部いますぐ仕上げる。順番待ちの物も費用なしで。
 * 建てるマスを失っている工事 (敵に支配されている) はそのまま残す。仕上げた数
 */
export function finishJobsNow(world: World, country: number, ch: Changes): number {
  const now = world.buildJobs.filter((j) => j.country === country && placeHeld(world, j));
  if (!now.length) return 0;
  const set = new Set(now);
  world.buildJobs = world.buildJobs.filter((j) => !set.has(j));
  for (const j of now) finish(world, j, ch);
  return now.length;
}

function finish(world: World, j: BuildJob, ch: Changes): void {
  const hx = world.map.hex;
  ch.hexes.add(j.hex);
  if (j.what === 'colonize') {
    // 5 日のあいだにほかの国が取っていなければ自国に
    if (hx.owner[j.hex] === 0 && hx.controller[j.hex] === 0) {
      hx.owner[j.hex] = j.country;
      hx.controller[j.hex] = j.country;
      touchControl(world);
    }
    return;
  }
  if (j.what === 'repair') {
    hx.buildingDamage[j.hex] = 0;
    return;
  }
  if (j.what === 'convert') {
    // 防壁 ⇄ 城門: そのときの耐久のまま (作りかえのあいだに壊れていたら何もしない)
    const from = j.key === 'gate' ? WALL.id : GATE.id;
    if (hx.fort[j.hex] === from && hx.fortHp[j.hex] > 0)
      hx.fort[j.hex] = j.key === 'gate' ? GATE.id : WALL.id;
    return;
  }
  if (j.what === 'fort') {
    const f = FORT_BY_KEY.get(j.key)!;
    for (const h of jobHexes(world, j)) {
      hx.fort[h] = f.id;
      hx.fortHp[h] = fortFullHp(world, j.country, f.key); // 防衛の木の耐久 + (S2-40)
      ch.hexes.add(h);
    }
    if (f.shape !== 'single') addBig(world, { key: f.key, hex: j.hex, rot: j.rot ?? 0 });
    // 無主地の防壁は建てた国の物 (支配する国が決まるまで。fort.ts の freeFortOwner)
    if (hx.controller[j.hex] === 0) world.freeForts = { ...(world.freeForts ?? {}), [j.hex]: j.country };
    return;
  }
  if (j.what === 'edge') {
    const d = edgeDir(world, j.hex, j.hexB);
    if (d < 0) return;
    const back = edgeDir(world, j.hexB, j.hex);
    if (j.key === 'railFix' || j.key === 'railRaze') {
      // 鉄道を直す・壊す (S2-06、7-2): 壊れた鉄道は量 0 (道路の扱い)
      const on = j.key === 'railRaze';
      hx.railDamage[j.hex] = on ? hx.railDamage[j.hex] | (1 << d) : hx.railDamage[j.hex] & ~(1 << d);
      hx.railDamage[j.hexB] = on ? hx.railDamage[j.hexB] | (1 << back) : hx.railDamage[j.hexB] & ~(1 << back);
      ch.hexes.add(j.hexB);
      return;
    }
    const layer = j.key === 'rail' ? hx.rails : hx.roads;
    layer[j.hex] |= 1 << d;
    layer[j.hexB] |= 1 << back;
    if (j.key === 'rail') {
      hx.railDamage[j.hex] &= ~(1 << d);
      hx.railDamage[j.hexB] &= ~(1 << back);
    }
    ch.hexes.add(j.hexB);
    return;
  }
  const def = DEF_BY_KEY.get(j.key)!;
  if (def.key === 'town') hx.site[j.hex] = SITE.town;
  else if (def.key === 'city') hx.site[j.hex] = SITE.city;
  else if (def.shape !== 'single') {
    for (const h of jobHexes(world, j)) {
      hx.building[h] = def.id;
      hx.buildingDamage[h] = 0;
      ch.hexes.add(h);
    }
    addBig(world, { key: def.key, hex: j.hex, rot: j.rot ?? 0 });
  } else {
    hx.building[j.hex] = def.id;
    hx.buildingDamage[j.hex] = 0;
  }
  if (world.countries[j.country].isPlayer) addLog(world, 'built', [j.country], j.hex, `${def.name}が完成。`);
  // ミサイル発射炉は世界の記録に固い 1 行 (S2-39。全員に見える)
  if (def.key === 'launchSite')
    addLog(world, 'orbit', [j.country], j.hex, `${world.countries[j.country].name}、ミサイル発射炉を完成。`);
}

/** 空港の一覧に足す (worldgen。rot = -1 は小さな飛行場) */
export function addAirport(world: World, a: { hex: number; dir: number }): void {
  addBig(world, { key: 'airport', hex: a.hex, rot: a.dir });
}

/** 自国のマス数 (持ち主かつ支配) */
function territoryOf(world: World, country: number): number {
  const hx = world.map.hex;
  let n = 0;
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.owner[h] === country && hx.controller[h] === country && hx.terrain[h] !== TERRAIN.highMountain)
        n++;
    }
  return n;
}

/** 開拓できる場所か (お金・1 日の上限を除く。画面の P3 の印もこれ): 自国のとなりの無主地の陸で、自国の部隊がそこかとなりにいる */
export function colonizePlace(world: World, country: number, hex: number, nbBuf: Int32Array): string | null {
  const hx = world.map.hex;
  if (!world.map.chunks.has(hex >> 10) || !isLandHex(world, hex)) return '陸ではない';
  if (hx.owner[hex] !== 0 || hx.controller[hex] !== 0) return '無主地ではない';
  neighbors(world.map, hex, nbBuf);
  let touches = false;
  for (const n of nbBuf)
    if (n >= 0 && hx.owner[n] === country && hx.controller[n] === country) touches = true;
  if (!touches) return '自国のとなりではない';
  if (nearOwnSite(world, country, hex)) return null; // 都市・町から 15 マス以内は部隊なしで取れる (S2-34)
  const near = new Set<number>([hex, ...[...nbBuf].filter((n) => n >= 0)]);
  let unit = false;
  for (const u of world.units.values()) if (u.country === country && !u.atSea && near.has(u.hex)) unit = true;
  if (!unit) return '自国の部隊がそのマスかとなりにいない';
  return null;
}

/** 開拓 (RC-31): お金 20 × (1 + 自国のマス数 ÷ 500)、5 日、建設力 1。1 国 1 日 6 マス (コンピューター 2) まで */
export function canColonize(world: World, country: number, hex: number): BuildCheck {
  const K = found.colonizeCost;
  // 国の歩み (S5-01): 境の測量 = 開拓の費用 −10%・1 日の上限 +1 (広い国 さらに +2)
  const cost = {
    money: Math.floor(
      (Math.floor((K.money * (K.per + territoryOf(world, country))) / K.per) *
        policyMul(world.countries[country], 'colonizeCost')) /
        1000,
    ),
  };
  const res = (reason: string | null): BuildCheck =>
    reason ? { ok: false, reason, cost, days: K.days } : { ok: true, cost, days: K.days };
  const why = colonizePlace(world, country, hex, new Int32Array(6));
  if (why) return res(why);
  if (world.buildJobs.some((j) => j.what === 'colonize' && j.hex === hex)) return res('このマスで開拓中');
  const c = world.countries[country];
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  const limit = (c.isPlayer ? found.colonizePerDay + govField(c, 'colonizePerDay') : found.aiColonizePerDay) + policyCount(c, 'colonizePerDay'); // 連邦制 +1 (S5-06)・国の歩み (S5-01)
  if (c.colonized.day === day && c.colonized.count >= limit) return res(`開拓は 1 日 ${limit} マスまで`);
  if (
    world.buildJobs.filter((j) => j.country === country && j.what === 'colonize').length >=
    found.colonizeSlots
  )
    return res(`開拓は同時に ${found.colonizeSlots} マスまで (開拓の枠)`);
  if (c.ledger.overDebt) return res('借金が上限を超えている');
  const miss = lacking(c.stock, cost);
  if (miss) return res(`${RES_NAME[miss] ?? miss}が足りない`);
  return res(null);
}

export function orderColonize(world: World, country: number, hex: number): string | null {
  const r = canColonize(world, country, hex);
  if (!r.ok) return r.reason!;
  pay(world, country, r.cost);
  const c = world.countries[country];
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  if (c.colonized.day !== day) c.colonized = { day, count: 0 };
  c.colonized.count++;
  world.buildJobs.push({
    id: world.nextJobId++,
    country,
    what: 'colonize',
    key: 'colonize',
    hex,
    hexB: -1,
    daysLeft: r.days,
    daysTotal: r.days,
    progress: 0,
    pace: 'normal',
    base: r.cost,
    cost: r.cost,
    paid: true,
  });
  return null;
}

/** 開拓できるマスの印 (画面 P3。お金と 1 日の上限は見ない。1 = できる) */
export function colonizeMask(world: World, country: number): Uint8Array {
  const out = new Uint8Array(world.map.capacity << 10);
  const hx = world.map.hex;
  const nbBuf = new Int32Array(6);
  const seen = new Set<number>();
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.owner[h] !== country || hx.controller[h] !== country) continue;
      neighbors(world.map, h, nbBuf);
      for (const n of [...nbBuf]) {
        if (n < 0 || seen.has(n) || hx.owner[n] !== 0) continue;
        seen.add(n);
        if (!colonizePlace(world, country, n, new Int32Array(6))) out[n] = 1;
      }
    }
  return out;
}

/** 建設の列 (画面へ。自分の国だけ送る。P9)。waiting = まだ始まっていない (枠か費用を待つ順番待ち)、progressPermille = 進み ‰ */
export function buildQueue(world: World, country: number) {
  return world.buildJobs
    .filter((j) => j.country === country)
    .map((j) => ({
      ...j,
      waiting: !j.paid,
      blocked: j.blockedSince !== undefined,
      progressPermille: Math.min(1000, Math.floor(j.progress / Math.max(1, j.daysTotal))),
    }));
}

/** 占領した時点で建物の壊れ度 +50 (RC-20)。鉄道の辺は「壊れ」から (7-2「鉄道の取り合い」) */
export function damageOnCapture(world: World, h: number): void {
  const hx = world.map.hex;
  if (hx.rails[h]) {
    const nb = new Int32Array(6);
    neighbors(world.map, h, nb);
    for (let d = 0; d < 6; d++)
      if (hx.rails[h] & (1 << d) && nb[d] >= 0) {
        hx.railDamage[h] |= 1 << d;
        hx.railDamage[nb[d]] |= 1 << ((d + 3) % 6);
      }
  }
  if (hx.building[h])
    hx.buildingDamage[h] = Math.min(100, hx.buildingDamage[h] + buildingsTable.occupiedDamage);
  // 防御物は耐久 −50% (RC-20 の「壊れ度 +50%」を耐久で)
  if (hx.fort[h])
    hx.fortHp[h] = Math.max(1, Math.floor((hx.fortHp[h] * (100 - fortsTable.occupiedDamage)) / 100));
}

// ---------------------------------------------------------------- まとめて建てる (11/13 00:1x ユーザー「建築メニューで一気に」)

/** まとめて建てる 1 つ。what: building = 建物 (key は buildings.json)・fort = 防御物 (fortifications.json。gate は防壁の作りかえ)・edge = 道路・鉄道 (key は road / rail、hexB が要る) */
export type BatchItem = {
  what: 'building' | 'fort' | 'edge';
  key: string;
  hex: number;
  hexB?: number;
  rot?: number;
  pace?: BuildPace;
};
/** 1 回に入れられる数 (建設の列も 1 国 200 まで) */
export const BATCH_MAX = 200;

function checkItem(world: World, country: number, it: BatchItem): BuildCheck {
  const no = (reason: string): BuildCheck => ({ ok: false, reason, cost: {}, days: 0 });
  if (!it || typeof it !== 'object') return no('形が違う');
  const hex = Math.floor(Number(it.hex));
  switch (it.what) {
    case 'building':
      return canBuildAt(world, country, hex, String(it.key), Math.floor(Number(it.rot ?? 0)));
    case 'fort':
      return canBuildFort(world, country, hex, String(it.key), Math.floor(Number(it.rot ?? 0)));
    case 'edge':
      if (it.key !== 'road' && it.key !== 'rail') return no('道は road か rail');
      return canBuildEdge(world, country, hex, Math.floor(Number(it.hexB)), it.key);
  }
  return no('what は building・fort・edge');
}

const itemSpot = (it: BatchItem) =>
  it.what === 'edge'
    ? `e${Math.min(it.hex, it.hexB ?? -1)},${Math.max(it.hex, it.hexB ?? -1)},${it.key}`
    : `${it.what === 'building' ? 'b' : 'f'}${it.hex}`;

/**
 * まとめての見積もり (画面が先に見る。世界は変えない): 置ける物の番号・断る物と理由・合計の費用。
 * 1 つずつ今の建てる命令と同じ確かめ (まとめの中で同じ所が 2 回なら 2 つ目を断る)
 */
export function planBuildBatch(world: World, country: number, items: BatchItem[]) {
  const list = Array.isArray(items) ? items : [];
  const ok: number[] = [];
  const refused: { item: number; reason: string }[] = [];
  const cost: Record<string, number> = {};
  if (list.length > BATCH_MAX)
    return { ok, refused: [{ item: -1, reason: `まとめて入れられるのは ${BATCH_MAX} まで` }], cost };
  const seen = new Set<string>();
  list.forEach((it, i) => {
    const r = checkItem(world, country, it);
    if (!r.ok) return refused.push({ item: i, reason: r.reason! });
    const spot = itemSpot(it);
    if (seen.has(spot)) return refused.push({ item: i, reason: '同じ所がまとめの中で 2 回' });
    seen.add(spot);
    ok.push(i);
    for (const [k, v] of Object.entries(r.cost)) cost[k] = (cost[k] ?? 0) + v;
  });
  return { ok, refused, cost };
}

/**
 * 命令 buildBatch { items, pace? }: 置ける物を並び順に建設の列へ (1 つの束。費用は始める日に払う)、置けない物は理由つきでとばす。
 * 返す: 束の番号・入れた工事の番号・断った物 (item = items の何番目か)
 */
export function orderBuildBatch(
  world: World,
  country: number,
  items: BatchItem[],
  pace: BuildPace = 'normal',
): { batch: number; jobs: number[]; refused: { item: number; reason: string }[] } {
  const list = Array.isArray(items) ? items : [];
  const out = { batch: -1, jobs: [] as number[], refused: [] as { item: number; reason: string }[] };
  if (list.length > BATCH_MAX) {
    out.refused.push({ item: -1, reason: `まとめて入れられるのは ${BATCH_MAX} まで` });
    return out;
  }
  out.batch = world.nextJobId++;
  list.forEach((it, i) => {
    const r = checkItem(world, country, it);
    if (!r.ok) return out.refused.push({ item: i, reason: r.reason! });
    const p = it.pace ?? pace;
    const hex = Math.floor(Number(it.hex));
    const rot = Math.floor(Number(it.rot ?? 0));
    const before = world.buildJobs.length;
    let why: string | null;
    if (it.what === 'fort' && it.key === 'gate') why = orderConvertGate(world, country, hex, p);
    else if (it.what === 'edge')
      why = enqueue(
        world,
        { country, what: 'edge', key: it.key, hex, hexB: Math.floor(Number(it.hexB)), daysTotal: r.days },
        r.cost,
        p,
        { batch: out.batch },
      );
    else {
      const what = it.what === 'fort' ? ('fort' as const) : ('building' as const);
      const job = { country, what, key: it.key, hex, hexB: -1, daysTotal: r.days };
      why = enqueue(world, shapeOf(it.key) !== 'single' ? { ...job, rot } : job, r.cost, p, {
        batch: out.batch,
      });
    }
    if (why) return out.refused.push({ item: i, reason: why });
    if (world.buildJobs.length > before) out.jobs.push(world.buildJobs[world.buildJobs.length - 1].id);
  });
  return out;
}

/** 命令 cancelBuildMany { ids?, batch? }: まとめて取り消す (1 つずつ cancelBuild と同じ。戻りも同じ)。断った番号と理由を返す */
export function orderCancelBuildMany(
  world: World,
  country: number,
  ids: number[] | undefined,
  batch: number | undefined,
): { id: number; reason: string }[] {
  const want = new Set<number>((Array.isArray(ids) ? ids : []).map((x) => Math.floor(Number(x))));
  if (batch !== undefined)
    for (const j of world.buildJobs)
      if (j.country === country && j.batch === Math.floor(Number(batch))) want.add(j.id);
  const out: { id: number; reason: string }[] = [];
  for (const id of [...want].sort((a, b) => a - b)) {
    const why = orderCancelBuild(world, country, id);
    if (why) out.push({ id, reason: why });
  }
  return out;
}
