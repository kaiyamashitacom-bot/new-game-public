// sim の中で共通に使う小さな道具 (地形の値・戦争・マスにいる部隊・記録・暦)。
import {
  cityTerrain,
  plain,
  terrains,
  unitDefs,
  veterancyTable,
  type TerrainDef,
  type UnitDef,
} from '@game/data';
import { SITE, neighbors } from './hex';
import { mergeDef } from './models';
import type { LogEntry, LogKind, Unit, World } from './state';

export const TICKS_PER_DAY = plain.ticksPerDay;

export function unitDef(u: Unit): UnitDef {
  return u.stats ? mergeDef(unitDefs[u.type], u.stats) : unitDefs[u.type]; // 型の数値 (2b)
}

export type HexTerrain = Pick<
  TerrainDef,
  'moveCost' | 'defense' | 'width' | 'armorAttack' | 'water' | 'passable' | 'supplyCost'
> & {
  id: number;
};

/**
 * マスの地形の値。都市は「都市 (建物)」の値で上書き。
 * 首都はもとの地形のまま (守りは戦いで ×1.5。GAME_RULES 6 章の目安の表と同じ。STAGE1 1.5 章 ④)
 */
export function terrainAt(world: World, h: number): HexTerrain {
  const t = terrains[world.map.hex.terrain[h]];
  const site = world.map.hex.site[h];
  if (site === SITE.city) {
    return {
      id: t.id,
      water: t.water,
      passable: t.passable,
      supplyCost: t.supplyCost,
      moveCost: cityTerrain.moveCost,
      defense: cityTerrain.defense,
      width: cityTerrain.width,
      armorAttack: cityTerrain.armorAttack,
    };
  }
  return t;
}

export function isLandHex(world: World, h: number): boolean {
  const t = terrains[world.map.hex.terrain[h]];
  return !t.water && t.passable;
}

export function isWaterHex(world: World, h: number): boolean {
  const t = terrains[world.map.hex.terrain[h]];
  return t.water && t.id !== 11; // 嵐の帯は通れない
}

export function atWar(world: World, a: number, b: number): boolean {
  if (a === 0 || b === 0 || a === b) return false;
  return world.countries[a].atWarWith.includes(b);
}

/** マス → そこにいる部隊の番号 (小さい順)。刻みのはじめに作り、動いたら直す */
export class Occupancy {
  private m = new Map<number, number[]>();
  private units: World['units'];
  constructor(world: World) {
    this.units = world.units;
    for (const u of world.units.values()) this.add(u.hex, u.id);
  }
  /** マスの部隊の番号。消えた部隊 (国が滅んで部隊がまとめて消えたときなど) は ここで外す */
  get(h: number): readonly number[] {
    const a = this.m.get(h);
    if (!a) return EMPTY;
    for (let i = a.length - 1; i >= 0; i--) if (!this.units.has(a[i])) a.splice(i, 1);
    return a;
  }
  add(h: number, id: number): void {
    const a = this.m.get(h);
    if (!a) {
      this.m.set(h, [id]);
      return;
    }
    let i = a.length;
    while (i > 0 && a[i - 1] > id) i--;
    a.splice(i, 0, id);
  }
  remove(h: number, id: number): void {
    const a = this.m.get(h);
    if (!a) return;
    const i = a.indexOf(id);
    if (i >= 0) a.splice(i, 1);
    if (a.length === 0) this.m.delete(h);
  }
  move(id: number, from: number, to: number): void {
    this.remove(from, id);
    this.add(to, id);
  }
}
const EMPTY: readonly number[] = [];

/** マスにいる部隊の幅の合計 */
export function widthAt(world: World, occ: Occupancy, h: number): number {
  let w = 0;
  for (const id of occ.get(h)) {
    const u = world.units.get(id);
    if (u) w += unitDef(u).width;
  }
  return w;
}

/** マスにいる部隊の国 (いなければ 0。陸のマスには 1 つの側しかいない) */
export function unitsSideAt(world: World, occ: Occupancy, h: number): number {
  for (const id of occ.get(h)) {
    const u = world.units.get(id);
    if (u && !u.atSea) return u.country;
  }
  return 0;
}

export function addLog(
  world: World,
  kind: LogKind,
  countries: number[],
  hex: number,
  text: string,
): LogEntry {
  const e: LogEntry = { tick: world.tick, kind, countries, hex, text };
  world.log.push(e);
  return e;
}

/** 刻み → 暦 (年・月・日・時)。1 年 365 日 */
export function dateOf(tick: number): { year: number; month: number; day: number; hour: number } {
  const cal = plain.calendar;
  const hour = tick % TICKS_PER_DAY;
  let days = Math.floor(tick / TICKS_PER_DAY);
  const year = cal.startYear + Math.floor(days / 365);
  days %= 365;
  let month = 0;
  while (days >= cal.monthDays[month]) {
    days -= cal.monthDays[month];
    month++;
  }
  return { year, month: month + 1, day: days + 1, hour };
}

/** 「協約暦 18 年 3 月 14 日 06:00」 */
export function dateText(tick: number, withHour = true): string {
  const d = dateOf(tick);
  const base = `${plain.calendar.era} ${d.year} 年 ${d.month} 月 ${d.day} 日`;
  return withHour ? `${base} ${String(d.hour).padStart(2, '0')}:00` : base;
}

/** 国の名前 (0 なら「無主地」) */
export function countryName(world: World, id: number): string {
  return id ? world.countries[id].name : '無主地';
}

// ---------------------------------------------------------------- 国ごとの区画の引き表 (状態ではなく、計算を速くするための写し)
// 「その国が支配するマスがある区画」の一覧。支配が変わったら touchControl で作り直しの印をつける。
const controlIndex = new WeakMap<World, { dirty: boolean; byCountry: Map<number, number[]> }>();

export function touchControl(world: World): void {
  const c = controlIndex.get(world);
  if (c) c.dirty = true;
}

/** 国 country が支配するマスがある区画の番号 (小さい順) */
export function chunksControlledBy(world: World, country: number): readonly number[] {
  let c = controlIndex.get(world);
  if (!c || c.dirty || c.byCountry.size === 0) {
    const by = new Map<number, number[]>();
    const ctl = world.map.hex.controller;
    const ids = [...world.map.chunks.keys()].sort((a, b) => a - b);
    for (const cid of ids) {
      const base = cid << 10;
      let last = -1;
      const seen = new Set<number>();
      for (let i = 0; i < 625; i++) {
        const o = ctl[base + i];
        if (o === 0 || o === last) continue;
        last = o;
        if (seen.has(o)) continue;
        seen.add(o);
        let a = by.get(o);
        if (!a) by.set(o, (a = []));
        a.push(cid);
      }
    }
    c = { dirty: false, byCountry: by };
    controlIndex.set(world, c);
  }
  return c.byCountry.get(country) ?? EMPTY;
}

/** 新しい部隊 (結束 100・兵力 100%)。番号は world.nextUnitId から。世界に入れるのは呼ぶ側 */
export function makeUnit(world: World, country: number, type: number, hex: number): Unit {
  return {
    id: world.nextUnitId++,
    country,
    type,
    hex,
    strength: 100000,
    org: 100000,
    entrench: 0,
    stillTicks: 0,
    order: { kind: 'idle' },
    path: [],
    moveProgress: 0,
    trapped: false,
    atSea: false,
    regroupUntil: 0,
    supplyFood: 1000,
    supplyFuel: 1000,
    supplyAmmo: 1000,
    exp: veterancyTable.startExp,
    training: false,
  };
}

/** 陸のつながり (陸づたいに行けるマスどうしは同じ番号。-1 = 陸でない)。地図が広がったら作り直す */
const landCache = new WeakMap<World, { version: number; comp: Int32Array }>();
export function landComponents(world: World): Int32Array {
  const c = landCache.get(world);
  if (c && c.version === world.mapVersion && c.comp.length === world.map.capacity << 10) return c.comp;
  const n = world.map.capacity << 10;
  const comp = new Int32Array(n).fill(-1);
  const q: number[] = [];
  const nb = new Int32Array(6);
  for (const cid of [...world.map.chunks.keys()].sort((a, b) => a - b))
    for (let i = 0; i < 625; i++) {
      const s = (cid << 10) + i;
      if (comp[s] >= 0 || !isLandHex(world, s)) continue;
      comp[s] = s;
      q.length = 0;
      q.push(s);
      for (let k = 0; k < q.length; k++) {
        neighbors(world.map, q[k], nb);
        for (let d = 0; d < 6; d++) {
          const j = nb[d];
          if (j >= 0 && comp[j] < 0 && isLandHex(world, j)) {
            comp[j] = s;
            q.push(j);
          }
        }
      }
    }
  landCache.set(world, { version: world.mapVersion, comp });
  return comp;
}

/**
 * 部隊の入れ物 (Map) を番号の小さい順にそろえる (検証部 DET-08)。sim は部隊を Map の順に回すので、
 * どこで組み立てた世界 (保存の読み込み・サーバー) でも同じ順になるよう、毎刻みのはじめに確かめる。
 * 新しい部隊は番号が増える順に足すので、ふだんは並べかえない (確かめるだけ)
 */
export function sortUnits(world: World): void {
  let prev = -1;
  let sorted = true;
  for (const id of world.units.keys()) {
    if (id < prev) {
      sorted = false;
      break;
    }
    prev = id;
  }
  if (sorted) return;
  const list = [...world.units.values()].sort((a, b) => a.id - b.id);
  world.units = new Map(list.map((u) => [u.id, u]));
}

/** 国の戦争の数 (反乱軍との戦争は数えない。宣戦の上限 2 か国の判断用。S2-09) */
export function warsCount(world: World, c: { atWarWith: number[]; id?: number }): number {
  let n = 0;
  for (const o of c.atWarWith) if (!world.countries[o]?.rebel) n++;
  // 同盟の約束で参戦した戦争は数えない (S4-06。diplomacy.ts の defensive)
  const d = world.diplo?.defensive;
  if (d?.length && c.id !== undefined)
    for (const k of d) {
      const [a, b] = k.split(',').map(Number);
      if (a === c.id || b === c.id) n--;
    }
  return n;
}
