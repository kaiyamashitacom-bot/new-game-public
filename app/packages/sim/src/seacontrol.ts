// 制海権 (S6-01、design/STAGE6_DIPLO_MILITARY.md 1 章)。空の制空 (air.ts の airControl) の海の版。
// - 海の区画 = 空域と同じ 25 × 25 の区画 (chunkOf)
// - 国 c の区画 z での海の力 P (×1000 の点) = 艦の点 × 兵力 % (退いている艦は数えない)
//   + 区画に任務の航空団の点 × 兵力 % × その空域の自国の制空 ‰ + 区画の自国の沿岸砲台 (海に面した陸にだけ建つ)
//   潜水艦は自分の制海には subOwnMul だけ (相手の制海を下げるには全部効く。「奪えるが、持てない」)
// - 自分の側 = 自分と、同じ敵と戦争している同盟国。相手の側 = 自分の側のどれかと戦争している国
// - 制海 ‰ = 相手の P の合計が 0 なら 1000、ほかは clamp(floor(自分 × 1000 ÷ 相手) − 1000, 0, 1000)
// - 区画ごとの P は 1 刻みに 1 回 (step の命令のあとに seaControlTick で作り直す。艦のいる区画だけ)。保存にも指紋にも入れない
//   (艦・航空団・防御物から毎刻み作り直せる。古い保存も同じ指紋のまま)
// - 使う所: 海の道の太さ (sealanes.ts)・上陸の命令と攻めの倍率 (naval.ts・combat.ts)・艦砲射撃 (air.ts)・輸送船団 (naval.ts)・
//   コンピューターの上陸の場所と海の道を守る艦 (ai)・画面 (seaZonesView)
import { logisticsTable, milli, unitDefs } from '@game/data';
import type { World } from './state';
import type { Ship } from './state2b';
import { chunkOf } from './hex';
import { atWar, isLandHex, TICKS_PER_DAY } from './world';
import { isCoastal } from './move';
import { airControl } from './air';
import { FORTS, fortController } from './fort';
import { alliesOf } from './diplomacy';

const SC = logisticsTable.seaControl;
const POINTS = SC.points as Record<string, number>;
const AIR = SC.air as Record<string, number>;
const SUB_OWN = milli(SC.subOwnMul);
const BATTERY = SC.coastalBattery * 1000;
export const SEA_LANDING_MIN = SC.landingMin;
export const SEA_TRANSPORT_MIN = SC.transportMin;
/** 上陸の攻めの倍率 [制海 landingMin, 500, 1000] の ×1000 */
const LANDING_MUL = SC.landingMul.map(milli);
const LANDING_MID = 500;
const EMPTY_SLOW = milli(SC.emptySlow);
const COASTAL = FORTS.findIndex((f) => f?.key === 'coastal');

/** 国ごとの海の力 ×1000。full = 相手の制海を下げる分、own = 自分の制海に数える分 (潜水艦は半分) */
type Power = { full: number; own: number };
type Cache = {
  tick: number;
  ships: number;
  wings: number;
  zones: Map<number, Map<number, Power>>;
  /** 国 → 同盟国 (同じ刻みの中で使い回す) */
  allies: Map<number, number[]>;
};
const cache = new WeakMap<World, Cache>();

function add(m: Map<number, Power>, c: number, full: number, own: number): void {
  const p = m.get(c);
  if (p) {
    p.full += full;
    p.own += own;
  } else m.set(c, { full, own });
}

function build(world: World): Cache {
  const s = world.b2;
  const zones = new Map<number, Map<number, Power>>();
  const ships = s?.ships ?? [];
  const wings = s?.wings ?? [];
  for (const x of ships) {
    if (x.strength <= 0 || x.retreating) continue;
    const z = chunkOf(x.hex);
    let m = zones.get(z);
    if (!m) zones.set(z, (m = new Map()));
    const key = unitDefs[x.type].key;
    const full = Math.floor(((POINTS[key] ?? 0) * x.strength) / 100);
    add(m, x.country, full, key === 'submarine' ? Math.floor((full * SUB_OWN) / 1000) : full);
  }
  if (zones.size) {
    // 空: 艦のいる区画に任務の航空団 (補充中・燃料のない日を除く) の点 × 兵力 % × 自国の制空 ‰
    const day = Math.floor(world.tick / TICKS_PER_DAY);
    for (const w of wings) {
      if (!w.mission || w.resting || w.grounded === day || w.strength <= 0) continue;
      const m = zones.get(w.mission.zone);
      const pt = AIR[unitDefs[w.type].key];
      if (!m || !pt) continue;
      const v = Math.floor(
        (Math.floor((pt * w.strength) / 100) * airControl(world, w.mission.zone, w.country)) / 1000,
      );
      add(m, w.country, v, v);
    }
    // 沿岸砲台: 区画の中の、耐久の残っている沿岸砲台 1 つ 2 点 (持ち主 = マスを支配する国)
    if (COASTAL > 0) {
      const hx = world.map.hex;
      for (const [z, m] of zones)
        for (const h of shoreOf(world, z)) {
          if (hx.fort[h] !== COASTAL || hx.fortHp[h] <= 0) continue;
          const c = fortController(world, h);
          if (c) add(m, c, BATTERY, BATTERY);
        }
    }
  }
  return { tick: world.tick, ships: ships.length, wings: wings.length, zones, allies: new Map() };
}

/**
 * 区画の中の、海に面した陸のマス (沿岸砲台の建つ所。番号の小さい順)。地形だけで決まるので地図の版で覚えておく
 * (毎刻み 625 マスを見ないで済むように)
 */
const shoreCache = new WeakMap<World, { version: number; cap: number; zones: Map<number, Int32Array> }>();
function shoreOf(world: World, zone: number): Int32Array {
  let c = shoreCache.get(world);
  if (!c || c.version !== world.mapVersion || c.cap !== world.map.capacity) {
    c = { version: world.mapVersion, cap: world.map.capacity, zones: new Map() };
    shoreCache.set(world, c);
  }
  let a = c.zones.get(zone);
  if (!a) {
    const out: number[] = [];
    if (world.map.chunks.has(zone))
      for (let i = 0; i < 625; i++) {
        const h = (zone << 10) + i;
        if (isLandHex(world, h) && isCoastal(world, h)) out.push(h);
      }
    c.zones.set(zone, (a = Int32Array.from(out)));
  }
  return a;
}

function cacheOf(world: World): Cache {
  const c = cache.get(world);
  const s = world.b2;
  if (c && c.tick === world.tick && c.ships === (s?.ships.length ?? 0) && c.wings === (s?.wings.length ?? 0))
    return c;
  const n = build(world);
  cache.set(world, n);
  return n;
}

/**
 * 区画ごとの海の力を作り直す。step の命令のあと (その刻みの中はこれを使う) と、命令を確かめるとき (上陸・輸送船団) に呼ぶ。
 * 画面が刻みのあいだに作った物を刻みの中で使わないため (同じ命令の記録から同じ結果)
 */
export function seaControlTick(world: World): void {
  cache.set(world, build(world));
}

function alliesCached(world: World, cc: Cache, c: number): number[] {
  let a = cc.allies.get(c);
  if (!a) cc.allies.set(c, (a = alliesOf(world, c)));
  return a;
}

/** 区画 zone の、parties の側の力と相手の側の力 (×1000)。parties = 国 1 つか、貿易の線の 2 国 */
function powers(world: World, zone: number, parties: readonly number[]): { mine: number; theirs: number } {
  const cc = cacheOf(world);
  const m = cc.zones.get(zone);
  if (!m) return { mine: 0, theirs: 0 };
  const enemyOf = (c: number) => parties.some((p) => atWar(world, p, c));
  let theirs = 0;
  for (const [c, p] of m) if (enemyOf(c)) theirs += p.full;
  let mine = 0;
  for (const p of parties) mine += m.get(p)?.own ?? 0;
  if (theirs > 0) {
    // 同じ敵と戦争している同盟国 (この区画に力のある国だけ。どの側の国とも戦争していない)
    const seen = new Set(parties);
    for (const p of parties) {
      const mineEnemies = world.countries[p]?.atWarWith ?? [];
      for (const a of alliesCached(world, cc, p)) {
        if (seen.has(a) || !m.has(a) || enemyOf(a)) continue;
        if (!world.countries[a]?.atWarWith.some((e) => mineEnemies.includes(e))) continue;
        seen.add(a);
        mine += m.get(a)!.own;
      }
    }
  }
  return { mine, theirs };
}

const controlOf = (mine: number, theirs: number) =>
  theirs <= 0 ? 1000 : Math.max(0, Math.min(1000, Math.floor((mine * 1000) / theirs) - 1000));

/** 国 country の区画 zone での制海 ‰ (0〜1000。相手の海の力がなければ 1000) */
export function seaControl(world: World, zone: number, country: number): number {
  const { mine, theirs } = powers(world, zone, [country]);
  return controlOf(mine, theirs);
}
/** いくつかの国 (貿易の線の 2 国) を 1 つの側とした制海 ‰ */
export function seaControlOf(world: World, zone: number, parties: readonly number[]): number {
  const { mine, theirs } = powers(world, zone, parties);
  return controlOf(mine, theirs);
}
/** 画面へ: 区画の自分の側の点・相手の側の点 (切り捨て) と制海 ‰ */
export function seaPower(
  world: World,
  zone: number,
  country: number,
): { mine: number; theirs: number; control: number } {
  const { mine, theirs } = powers(world, zone, [country]);
  return {
    mine: Math.floor(mine / 1000),
    theirs: Math.floor(theirs / 1000),
    control: controlOf(mine, theirs),
  };
}

/** 上陸の攻めの倍率 ×1000: 制海 300 で 0.4・500 で 0.5・1000 で 0.75 (その間はまっすぐ。300 未満は 0.4) */
export function landingMul(control: number): number {
  const [lo, mid, hi] = LANDING_MUL;
  const a = SC.landingMin;
  const b = LANDING_MID;
  if (control <= a) return lo;
  if (control <= b) return lo + Math.floor(((mid - lo) * (control - a)) / (b - a));
  return mid + Math.floor(((hi - mid) * (control - b)) / (1000 - b));
}
/** 艦砲射撃の倍率 ×1000: 制海 500 以上で全部、300〜499 で半分、300 未満で 0 */
export function bombardMul(control: number): number {
  return control >= SC.bombardFull ? 1000 : control >= SC.bombardHalf ? 500 : 0;
}
/** 海の道の太さにかける倍率 ×1000 = min(1000, 制海 × laneMul) */
export function laneControlMul(control: number): number {
  return Math.min(1000, control * SC.laneMul);
}
/** 空の輸送船団が制海の足りない区画を進む速さ ×1000 */
export const EMPTY_CONVOY_SLOW = EMPTY_SLOW;

export type SeaZoneView = { zone: number; mine: number; theirs: number; control: number };

/**
 * 画面へ: viewer の制海 (艦のいる区画のうち、viewer の側に力がある・viewer の艦がいる・相手の艦が見えている区画。区画の番号の順)。
 * shipSeen = その艦が見えるか (霧。なければ全部見える)
 */
export function seaZonesView(world: World, viewer: number, shipSeen?: (s: Ship) => boolean): SeaZoneView[] {
  const s = world.b2;
  if (!s || !s.ships.length || !viewer) return [];
  const want = new Set<number>();
  for (const x of s.ships)
    if (x.country === viewer || (atWar(world, viewer, x.country) && (!shipSeen || shipSeen(x))))
      want.add(chunkOf(x.hex));
  for (const z of cacheOf(world).zones.keys()) {
    const p = powers(world, z, [viewer]);
    if (p.mine > 0) want.add(z);
  }
  return [...want].sort((a, b) => a - b).map((zone) => ({ zone, ...seaPower(world, zone, viewer) }));
}
