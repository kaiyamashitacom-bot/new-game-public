// 数値の表 (data/*.json) を読み、sim が使う「1000 倍の整数」に直して渡す。
// 小数を整数に直すのはここだけ。読み込みは決まった計算 (Math.round(x * 1000)) なので、どの端末でも同じ値になる。
import terrainJson from './json/terrain.json';
import unitsJson from './json/units.json';
import rulesJson from './json/rules.json';
import combatJson from './json/combat.json';
import stage1Json from './json/stage1.json';
import foundJson from './json/found.json';
import supplyJson from './json/supply.json';
import nationsJson from './json/nations.json';
import sketchJson from './json/sketch.json';
import namesJson from './json/names.json';
import worldNationsJson from '../world/nations.json';
import worldSitesJson from '../world/sites.json';
import worldZonesJson from '../world/zones.json';
import worldStartBuildingsJson from '../world/start_buildings.json';
import worldProfilesJson from '../world/nation_profiles.json';
import worldMetaJson from '../world/map_meta.json';
import worldHeritageJson from '../world/heritage.json';
import heritageJson from './json/stage5/heritage.json';

export const DATA_VERSION = 1;

/** 小数 → 1000 倍の整数 */
export const milli = (x: number): number => Math.round(x * 1000);

export type TerrainDef = {
  id: number;
  key: string;
  name: string;
  water: boolean;
  passable: boolean;
  /** 移動の重さ ×1000 (平地 1000) */
  moveCost: number;
  /** 守りの上乗せ ×1000 (+20% = 200) */
  defense: number;
  /** 戦える幅の割合 ×1000 */
  width: number;
  /** 戦車・車両の攻撃の増減 ×1000 (−20% = −200) */
  armorAttack: number;
  /** 補給の重さの倍率 ×1000 */
  supplyCost: number;
};

export type UnitDef = {
  id: number;
  key: string;
  name: string;
  short: string;
  soft: number;
  hard: number;
  defense: number;
  breakthrough: number;
  armor: number;
  piercing: number;
  /** 硬さ ×1000 */
  hardness: number;
  /** 速さ (平地のマス/日) ×1000 */
  speed: number;
  width: number;
  vehicle: boolean;
  /** 山・丘での攻守の上乗せ ×1000 */
  mountainBonus: number;
  /** 対空 (段階 2b) */
  antiAir: number;
  /** 段階 2 の費用 (S2-04): 兵員 (人)・生産点・材料 (1 部隊分)・石油/日 */
  manpower: number;
  production: number;
  cost: Record<string, number>;
  oilPerDay: number;
  /** 段階 2b: 陸・海・空 (海と空の部隊は world.ships / world.wings に入る) */
  domain: 'land' | 'sea' | 'air' | 'stock';
  /** 海の数 (整数のまま。speed はマス/日、range はマス) */
  sea?: SeaStats;
  /** 空の数 (整数のまま。range はマス、speed は 'fast' / 'mid') */
  air?: AirStats;
  /** 隠しの時代の部隊 (国の部隊の数の 20% まで) */
  newEra?: boolean;
  /** 地対地誘導弾旅団 / 防空誘導弾旅団 */
  missile?: boolean;
  sam?: boolean;
};
export type SeaStats = {
  antiShip: number;
  antiSub: number;
  antiAir: number;
  defense: number;
  armor: number;
  stealth: number;
  detection: number;
  speed: number;
  range: number;
  /** 戦艦の艦砲射撃 (軽攻 +)・空母の艦上機の数・輸送船団の幅 */
  shore?: number;
  deck?: number;
  cargo?: number;
};
export type AirStats = {
  airAttack: number;
  ground: number;
  naval: number;
  defense: number;
  speed: string;
  range: number;
  noAirport?: boolean;
};

export type NationDef = {
  id: number;
  letter: string;
  name: string;
  size: string;
  gov: string;
  capital: string;
  persona: {
    aggression: number;
    caution: number;
    economy: number;
    alliance: number;
    navy: number;
    grudge: number;
  };
  color: string;
};

type Num = number;
/** JSON の中の数をすべて 1000 倍の整数にする (_ で始まる鍵は説明なので捨てる) */
function milliDeep<T>(o: T): T {
  if (typeof o === 'number') return milli(o) as T;
  if (Array.isArray(o)) return o.map(milliDeep) as T;
  if (o && typeof o === 'object') {
    const r: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) if (!k.startsWith('_')) r[k] = milliDeep(v);
    return r as T;
  }
  return o;
}

const T = terrainJson;
export const terrains: TerrainDef[] = T.terrain.map((t) => ({
  ...t,
  moveCost: milli(t.moveCost),
  defense: milli(t.defense),
  width: milli(t.width),
  armorAttack: milli(t.armorAttack),
  supplyCost: milli(t.supplyCost),
}));
export const terrainByKey = Object.fromEntries(terrains.map((t) => [t.key, t])) as Record<string, TerrainDef>;
export const TERRAIN = {
  deepSea: 0,
  shallowSea: 1,
  plain: 2,
  forest: 3,
  hill: 4,
  mountain: 5,
  marsh: 6,
  desert: 7,
  tundra: 8,
  jungle: 9,
  ice: 10,
  storm: 11,
  highMountain: 12,
} as const;
export const cityTerrain = {
  moveCost: milli(T.city.moveCost),
  defense: milli(T.city.defense),
  width: milli(T.city.width),
  armorAttack: milli(T.city.armorAttack),
};
/** 川の太さ (1 小・2 中・3 大河) ごとの越える移動の重さ・攻めの倍率 (×1000。添字 = 太さ) */
export const riverRule = {
  crossMoveCost: T.river.crossMoveCost.map(milli),
  crossAttack: T.river.crossAttack.map(milli),
};
export const infraRule = {
  roadMove: milli(T.infra.roadMove),
  railMove: milli(T.infra.railMove),
  roadSupply: milli(T.infra.roadSupply),
  railSupply: milli(T.infra.railSupply),
};

export const unitDefs: UnitDef[] = unitsJson.units.map(
  (u) =>
    ({
      ...u,
      soft: milli(u.soft),
      hard: milli(u.hard),
      defense: milli(u.defense),
      breakthrough: milli(u.breakthrough),
      armor: milli(u.armor),
      piercing: milli(u.piercing),
      hardness: milli(u.hardness),
      speed: milli(u.speed),
      mountainBonus: milli(u.mountainBonus),
      cost: u.cost as unknown as Record<string, number>,
      domain: ((u as { domain?: string }).domain ?? 'land') as UnitDef['domain'],
    }) as UnitDef,
);
export const unitTypeByKey = Object.fromEntries(unitDefs.map((u) => [u.key, u])) as Record<string, UnitDef>;

type RulesJson = typeof rulesJson;
type Milli<T> = T extends number
  ? Num
  : T extends (infer U)[]
    ? Milli<U>[]
    : T extends object
      ? { [K in keyof T]: Milli<T[K]> }
      : T;
/** ルールの数値。すべて 1000 倍の整数 (例: rules.time.ticksPerDay = 24000)。使うときは fixed.ts の関数で */
export const rules: Milli<RulesJson> = milliDeep(rulesJson);
/** 1000 倍にしない数 (回数・日数など、整数のまま使うもの) */
export const plain = {
  ticksPerDay: rulesJson.time.ticksPerDay,
  ticksPerRealHour: rulesJson.time.ticksPerRealHour,
  daysPerWeek: rulesJson.time.daysPerWeek,
  calendar: rulesJson.calendar,
  maxWidthPerHex: rulesJson.stacking.maxWidthPerHex,
  railHexesPerDay: rulesJson.movement.railHexesPerDay,
  moveSpeedMul: rulesJson.movement.moveSpeedMul,
  daysPerCityDivision: rulesJson.reinforce.daysPerCityDivision,
  reinforceUnitType: rulesJson.reinforce.unitType,
  peaceAfterDays: rulesJson.ai.peaceAfterDays,
  peaceNoWarDays: rulesJson.ai.peaceNoWarDays,
  nearWarRange: rulesJson.ai.nearWarRange,
  maxWarsDefender: rulesJson.ai.maxWarsDefender,
  maxNewWarsPerWeek: rulesJson.ai.maxNewWarsPerWeek,
  worldJitter: rulesJson.worldJitter,
  maxWars: rulesJson.ai.maxWars,
  capitalGuard: rulesJson.ai.capitalGuard,
  maxHumanTargets: rulesJson.ai.maxHumanTargets,
  seaHexesPerDay: rulesJson.transport.seaHexesPerDay,
  supplySources: supplyJson.sources,
};

/** 戦いの数 (data/combat.json)。すべて 1000 倍の整数 */
export const combat: Milli<typeof combatJson> = milliDeep(combatJson);
/** 補給の数 (data/supply.json)。すべて 1000 倍の整数 */
export const supplyRules: Milli<typeof supplyJson> = milliDeep(supplyJson);

/** 建国・補充・遊ぶ人への扱い (data/found.json)。整数のまま */
export const found = foundJson;

/** 段階 1 だけの設定 (data/stage1.json)。capitalDefense は 1000 倍、capitalFallTicks はそのまま */
export const stage1 = {
  capitalDefense: milli(stage1Json.capitalDefense),
  capitalFallTicks: stage1Json.capitalFallTicks,
};

export const nations: NationDef[] = nationsJson.nations;
export const sketch = sketchJson as {
  cellCols: number;
  cellRows: number;
  legend: {
    storm: string;
    ice: string;
    sea: string;
    wild: string;
    candidates: string;
    colonies: Record<string, string>;
  };
  rows: string[];
};
export const nameParts = { head: namesJson.head, tail: namesJson.tail };

// ---------------------------------------------------------------- 世界づくり部のデータ (world/data の写し。npm run sync-world)
// 地図 (map.bin.gz) はバイナリなので、ここでは読まない。呼ぶ側が gzip を解いて worldgen に渡す
// (ブラウザは import url from '@game/data/world/map.bin.gz?url'、試験は node:fs)。
export const worldMeta = worldMetaJson as {
  width: number;
  height: number;
  layers: string[];
  layerBytes: number;
  seed: number;
};
export type WorldNation = {
  id: number;
  key: string;
  name: string;
  capital: string;
  capitalHex: [number, number];
  gov: string;
  color: string;
};
export const worldNations = worldNationsJson as unknown as WorldNation[];
export type WorldSite = {
  kind: 'capital' | 'city' | 'town';
  nation: number;
  name?: string;
  q: number;
  r: number;
};
export const worldSites = worldSitesJson as unknown as WorldSite[];
export type WorldZone = { id: number; name: string; danger: string; dev: number };
export const worldZones = worldZonesJson as WorldZone[];
/** 世界づくり部: もとからある国のはじめの建物 (段階 2。GAME_RULES 17 章)。q = 列・r = 行 */
export const worldStartBuildings = worldStartBuildingsJson.buildings as {
  nation: number;
  key: string;
  q: number;
  r: number;
  /** 空港 (地図 v4): 一直線の 3 マスの向き (0 東西 / 1 北東-南西 / 2 北西-南東) と 3 マスの [q, r] */
  dir?: number;
  line?: [number, number][];
  /** 空港 (地図 v4): 1 マスの小さな飛行場 */
  small?: boolean;
}[];
/** 世界づくり部: 国ごとの経済の性格・はじめの在庫など (段階 2) */
export const worldProfiles = worldProfilesJson.profiles as unknown as {
  id: number;
  key: string;
  name: string;
  buildings: Record<string, number>;
  dailyFromBuildings: Record<string, number>;
  startStock: Record<string, number>;
  mapFoodPerDay: number;
  mapPopulationSum: number;
}[];
/** 世界遺産 (11/16 STAGE5 S5-08)。場所と名前は世界づくりの道具 (world/tools/heritage.mjs)。ゲームの数には何も効かない。q = 列・r = 行 */
export type HeritageKind = keyof typeof heritageJson.kinds;
export type WorldHeritage = { id: number; kind: HeritageKind; name: string; q: number; r: number };
export const worldHeritage = worldHeritageJson as unknown as WorldHeritage[];
export const heritageTable = heritageJson as typeof heritageJson & {
  kinds: Record<HeritageKind, { name: string; group: string; desc: string }>;
};
export * from './stage2';
export * from './stage6a';
export * from './stage5d';
