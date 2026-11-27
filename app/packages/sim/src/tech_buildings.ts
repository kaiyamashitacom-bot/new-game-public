// 研究で開く建物 (S2-20、GAME_RULES 4 章「発電所の種類」・8 章の産業の木)。
// 大型軍需工場・合成燃料工場・合成ゴム工場・大型水力・風力・太陽・原子力・特殊研究所 (S2-29)。
// - 研究していない国は建てられない (canBuildAt から techBuildCheck を呼ぶ)
// - 風力・太陽は場所で決まる量 (運なし)。原子力は 1 国 3 つ・海/湖/川に接する平地・丘、安全停止 30 日で事故なし
import { TERRAIN, buildingsTable } from '@game/data';
import type { Country, World } from './state';
import { neighbors, rowOf } from './hex';
import { buildingNode, buildingUnlocked, hasTech } from './research';
import { buildingId } from './economy';
import { chunksControlledBy, isWaterHex, TICKS_PER_DAY, addLog } from './world';
import { shapeOf } from './shape';

const TB = (buildingsTable as unknown as { tech: TechBuildingRules }).tech;
type TechBuildingRules = {
  solarBase: number;
  solarLat: number;
  solarRow: number;
  nuclearAccident: {
    radius: number;
    wasteYears: number;
    popLoss: number;
    popRadius: number;
    tension: number;
    stability: number;
    safeDays: number;
  };
  bigHydroFlood: { hexes: number; days: number; moveCost: number };
};
type RawB = {
  key: string;
  maxPerCountry?: number;
  windCoast?: number;
  windHill?: number;
  solarDesert?: number;
};
const RAW = new Map((buildingsTable.buildings as unknown as RawB[]).map((b) => [b.key, b]));
const nb6 = new Int32Array(6);

function touchesWater(world: World, h: number): boolean {
  neighbors(world.map, h, nb6);
  for (let d = 0; d < 6; d++) if (nb6[d] >= 0 && isWaterHex(world, nb6[d])) return true;
  return false;
}

/** 風力・太陽の電力 ×1000 (場所で決まる)。ほかの建物は null (表の output のまま) */
export function techPowerOut(world: World, h: number, key: string): number | null {
  const t = world.map.hex.terrain[h];
  if (key === 'powerWind') {
    const b = RAW.get(key)!;
    if (touchesWater(world, h)) return b.windCoast! * 1000;
    if (t === TERRAIN.hill) return b.windHill! * 1000;
    return null; // 平地 25 (表)
  }
  if (key === 'powerSolar') {
    if (t === TERRAIN.desert) return RAW.get(key)!.solarDesert! * 1000;
    const row = rowOf(world.map, h);
    const lat = Math.max(0, 1000 - Math.floor((Math.abs(row - TB.solarRow) * 1000) / TB.solarRow));
    return TB.solarBase * 1000 + TB.solarLat * lat;
  }
  return null;
}

/** 1 国にいくつ持っているか (建て終わった物と建設中の物)。大きな建物は 1 つで 1 (起点のマスの持ち主で数える) */
function countOf(world: World, country: number, key: string): number {
  const jobs = world.buildJobs.filter(
    (j) => j.country === country && j.what === 'building' && j.key === key,
  ).length;
  if (shapeOf(key) !== 'single')
    return (
      world.bigBuildings.filter((b) => b.key === key && world.map.hex.owner[b.hex] === country).length + jobs
    );
  const id = buildingId(key);
  const hx = world.map.hex;
  let n = 0;
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.building[h] === id && hx.owner[h] === country) n++;
    }
  return n + jobs;
}

/**
 * 研究で開く建物を置けるか (null = よい)。canBuildAt の地形・枠の確かめの前に呼ぶ。
 * 光鉱の産地の鉱山 (原子の研究のあと) もここで許す
 */
export function techBuildCheck(world: World, country: number, hex: number, key: string): string | null {
  const c = world.countries[country];
  if (!buildingUnlocked(c, key)) return `研究「${buildingNode(key)?.name ?? '?'}」が要る`;
  const raw = RAW.get(key);
  if (raw?.maxPerCountry && countOf(world, country, key) >= raw.maxPerCountry)
    return `1 国 ${raw.maxPerCountry} つまで`;
  const t = world.map.hex.terrain[hex];
  switch (key) {
    case 'powerWind':
      if (!(t === TERRAIN.plain || t === TERRAIN.hill || touchesWater(world, hex)))
        return '風力は平地・丘・海に面した陸にだけ';
      break;
    case 'powerSolar':
      if (!(t === TERRAIN.plain || t === TERRAIN.desert || t === TERRAIN.hill))
        return '太陽は平地・砂漠・丘にだけ';
      break;
    case 'powerNuclear':
      if (
        !(t === TERRAIN.plain || t === TERRAIN.hill) ||
        !(touchesWater(world, hex) || world.map.hex.river[hex])
      )
        return '原子力は海・湖・川に接する平地・丘にだけ';
      break;
    case 'bigHydro':
      if (world.map.hex.riverSize[hex] < 3) return '大型水力は大河 (太さ 3) に接する水力の場所にだけ';
      break;
  }
  return null;
}

/** 光鉱の産地 (deposit 6、隠れた資源) に鉱山を建てられるか (原子の研究のあと) */
export function lumenDepositOk(world: World, country: number, hex: number): boolean {
  return (world.map.hex.deposit[hex] & 7) === 6 && hasTech(world.countries[country], 'atomic');
}

// ---------------------------------------------------------------- 原子力の安全停止と事故
/** 安全停止中か (shutdownReactor のマス → 止めた刻み) */
export function reactorOff(c: Country, h: number): boolean {
  return c.reactors?.[h] !== undefined;
}
/** 安全停止して 30 日たったか (事故にならない) */
export function reactorSafe(world: World, c: Country, h: number): boolean {
  const t = c.reactors?.[h];
  return t !== undefined && world.tick - t >= TB.nuclearAccident.safeDays * TICKS_PER_DAY;
}

export function orderReactor(world: World, country: number, hex: number, on: boolean): string | null {
  const hx = world.map.hex;
  if (hx.building[hex] !== buildingId('powerNuclear') || hx.owner[hex] !== country)
    return '自国の原子力発電所がない';
  const c = world.countries[country];
  c.reactors ??= {};
  if (on) {
    if (c.reactors[hex] === undefined) return 'もう動いている';
    delete c.reactors[hex];
  } else {
    if (c.reactors[hex] !== undefined) return 'もう止めている';
    c.reactors[hex] = world.tick;
  }
  return null;
}

/**
 * 原子力の事故 (壊れ度 100、安全停止 30 日でなければ): まわり 1 マスの 7 マスが荒れ地 5 年、まわり 2 マスの人口 −50%、
 * 緊張度 +10、持ち主の安定度 −15。建物の壊れ度が上がったあとに呼ぶ (爆撃・誘導弾・灰燼弾・占領)
 */
export function checkReactorAccident(
  world: World,
  hex: number,
  wasteland: (h: number, years: number) => void,
): void {
  const hx = world.map.hex;
  if (hx.building[hex] !== buildingId('powerNuclear') || hx.buildingDamage[hex] < 100) return;
  const owner = world.countries[hx.owner[hex]];
  if (owner && reactorSafe(world, owner, hex)) return;
  const A = TB.nuclearAccident;
  hx.building[hex] = 0;
  hx.buildingDamage[hex] = 0;
  for (const h of ringHexes(world, hex, A.radius)) wasteland(h, A.wasteYears);
  for (const h of ringHexes(world, hex, A.popRadius))
    hx.population[h] = Math.floor((hx.population[h] * (1000 - Math.round(A.popLoss * 1000))) / 1000);
  world.tension = Math.min(100000, world.tension + A.tension * 1000);
  if (owner) {
    owner.stability = Math.max(0, owner.stability + A.stability);
    addLog(
      world,
      'reactorAccident',
      [owner.id],
      hex,
      `${owner.name}の原子力発電所で重大な事故。周辺は立入禁止に。`,
    );
  }
}

/** h からまわり r マスまで (h を含む。番号の小さい順) */
export function ringHexes(world: World, h: number, r: number): number[] {
  const seen = new Set<number>([h]);
  let ring = [h];
  for (let d = 0; d < r; d++) {
    const next: number[] = [];
    for (const x of ring) {
      neighbors(world.map, x, nb6);
      for (let k = 0; k < 6; k++) {
        const y = nb6[k];
        if (y >= 0 && !seen.has(y)) {
          seen.add(y);
          next.push(y);
        }
      }
    }
    ring = next;
  }
  return [...seen].sort((a, b) => a - b);
}
