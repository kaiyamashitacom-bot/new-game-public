// 試験用の小さな世界 (平地だけ。国 1 と国 2)
import { TERRAIN, unitTypeByKey } from '@game/data';
import {
  SITE,
  createLayout,
  emptyLedger,
  emptyStock,
  hexAt,
  neighbor,
  type Country,
  type Unit,
  type World,
} from '../src/index';
import { prepareWorld } from '../src/tick';

export function country(id: number, capital: number): Country {
  return {
    id,
    key: String(id),
    name: `国${id}`,
    color: 0x808080,
    capital,
    capitalName: `首都${id}`,
    isPlayer: true, // コンピューターに動かさせない (試験で命令だけ見る)
    alive: true,
    personality: { aggression: 5, caution: 5 },
    atWarWith: [],
    reinforceDays: 0,
    startCities: 1,
    foundedTick: null,
    protectedUntilTick: 0,
    warStartTick: {},
    reinforceTimers: {},
    capitalHeldSince: -1,
    warLineShift: 0,
    noWarUntil: {},
    colonized: { day: -1, count: 0 },
    stock: emptyStock(),
    ledger: emptyLedger(),
    popGrowth: 0,
    gov: 'constitutional', // 試験の国は経済の得意・不得意がない立憲君主制 (宣戦の線 30)
    ammoShare: {},
    stability: 70,
    warWeariness: 0,
  };
}

/**
 * 横 cols 区画 × 縦 rows 区画、全部平地。列 < split は国 1、それ以上は国 2。
 * 首都は国 1 = (2, 12)、国 2 = (width - 3, 12)。
 */
export function testWorld(opts: { cols?: number; rows?: number; split?: number } = {}): World {
  const cols = opts.cols ?? 4;
  const rows = opts.rows ?? 2;
  const L = createLayout(cols, rows);
  const split = opts.split ?? Math.floor((cols * 25) / 2);
  for (let y = 0; y < L.height; y++)
    for (let x = 0; x < L.width; x++) {
      const h = hexAt(L, x, y);
      L.hex.terrain[h] = TERRAIN.plain;
      const o = x < split ? 1 : 2;
      L.hex.owner[h] = o;
      L.hex.controller[h] = o;
    }
  const c1 = hexAt(L, 2, 12);
  const c2 = hexAt(L, L.width - 3, 12);
  L.hex.site[c1] = SITE.capital;
  L.hex.site[c2] = SITE.capital;
  const w: World = {
    seed: 1,
    tick: 0,
    map: L,
    mapVersion: 0,
    supply: new Uint8Array(L.capacity << 10),
    units: new Map(),
    nextUnitId: 1,
    countries: [undefined as never, country(1, c1), country(2, c2)],
    wars: [],
    battles: [],
    nextBattleId: 1,
    tension: 5000,
    buildJobs: [],
    prodJobs: [],
    depots: [],
    nextJobId: 1,
    bigBuildings: [],
    treaties: [],
    log: [],
    foundingSites: [],
    peaceOffers: [],
  };
  return w;
}

export function addUnit(w: World, c: number, typeKey: string, hex: number, extra: Partial<Unit> = {}): Unit {
  const u: Unit = {
    id: w.nextUnitId++,
    country: c,
    type: unitTypeByKey[typeKey].id,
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
    exp: 300,
    training: false,
    ...extra,
  };
  w.units.set(u.id, u);
  return u;
}

export function setWar(w: World, a: number, b: number): void {
  w.countries[a].atWarWith = [b];
  w.countries[b].atWarWith = [a];
  w.wars.push({ a, b, startTick: 0, checkTick: 0, aHexesAtCheck: 0, bHexesAtCheck: 0 });
}

/** 道路を from から方向 dir に n マス引く */
export function road(w: World, from: number, dir: number, n: number, kind: 1 | 2 = 1): number[] {
  const hx = w.map.hex;
  const arr = kind === 2 ? hx.rails : hx.roads;
  const out = [from];
  let h = from;
  for (let k = 0; k < n; k++) {
    const nx = neighbor(w.map, h, dir);
    arr[h] |= 1 << dir;
    arr[nx] |= 1 << ((dir + 3) % 6);
    hx.infra[h] = Math.max(hx.infra[h], kind);
    hx.infra[nx] = Math.max(hx.infra[nx], kind);
    out.push(nx);
    h = nx;
  }
  return out;
}

export { prepareWorld, hexAt };
