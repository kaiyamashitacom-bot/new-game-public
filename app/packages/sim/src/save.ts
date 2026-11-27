// セーブ・ロード (STAGE1 S1-14)。世界の写しを「構造化複製できる素の値」にする (IndexedDB にそのまま入る)。
// マスの値は区画ごとに 625 マス分だけ詰めて持つ (配列の空き 1024 − 625 は捨てる)。
import {
  CHUNK_HEXES,
  CHUNK_STRIDE,
  HEX_FIELDS,
  allocArrays,
  createLayout,
  rebuildIndex,
  type Chunk,
  type HexArrays,
  type MapLayout,
  distance,
  neighbors,
} from './hex';
import type { World } from './state';
import { isWaterHex } from './world';
import { load2b, save2b, type Stage2b } from './state2b';
import { RULES_VERSION, upgradeSave } from './upgrade';

/** 2 = 段階 2 (S2-01: マスの層・帳簿・列を足した)。前の版は読まない */
export const SAVE_VERSION = 5; // 3: 大きな建物 (airports → bigBuildings)。4: 段階 2b (研究・b2)。5: 防衛の木 (S2-40) と資源を売る (11/13)

export type SaveData = {
  version: number;
  seed: number;
  tick: number;
  mapVersion: number;
  map: {
    rows: number;
    columnOrder: number[];
    nextChunkId: number;
    /** 区画 (番号の小さい順) */
    chunks: { id: number; cx: number; cy: number }[];
    /** 区画の順に 625 マスずつ詰めた値 */
    hex: Record<keyof HexArrays, Uint8Array | Uint16Array>;
    supply: Uint8Array;
  };
  units: World extends { units: Map<number, infer U> } ? U[] : never;
  nextUnitId: number;
  countries: World['countries'];
  wars: World['wars'];
  battles: World['battles'];
  nextBattleId: number;
  tension: number;
  logistics?: boolean;
  warStarts?: World['warStarts'];
  log: World['log'];
  foundingSites: World['foundingSites'];
  peaceOffers: World['peaceOffers'];
  buildJobs: World['buildJobs'];
  prodJobs: World['prodJobs'];
  depots: World['depots'];
  nextJobId: number;
  bigBuildings: World['bigBuildings'];
  treaties: World['treaties'];
  giftsUsed?: number[];
  armyYearAgo?: number;
  adminLog?: World['adminLog'];
  placeNames?: World['placeNames'];
  s6?: World['s6'];
  /** 段階 2b */
  b2?: Stage2b;
  /** 写しを作った sim のルールの版 (S3-14。作り直しは同じ版の中だけ) */
  rules?: number;
  stage3?: World['stage3'];
  diplo?: World['diplo'];
  freeForts?: World['freeForts'];
  market?: World['market'];
  heritage?: World['heritage'];
  council?: World['council'];
  /** 段階 5 の物資の援助・義勇軍 (aid.ts。使ったときだけ) */
  aid?: World['aid'];
  colonies?: World['colonies'];
  exercises?: World['exercises'];
  /** 段階 5 (使ったときだけ) */
  cycle?: World['cycle'];
  wevents?: World['wevents'];
  straits?: World['straits'];
};

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export function serialize(world: World): SaveData {
  const m = world.map;
  const ids = [...m.chunks.keys()].sort((a, b) => a - b);
  const hex = {} as SaveData['map']['hex'];
  for (const f of HEX_FIELDS) {
    const src = m.hex[f];
    const out = new (src.constructor as Uint8ArrayConstructor)(ids.length * CHUNK_HEXES);
    ids.forEach((id, k) =>
      out.set(src.subarray(id * CHUNK_STRIDE, id * CHUNK_STRIDE + CHUNK_HEXES), k * CHUNK_HEXES),
    );
    hex[f] = out;
  }
  const supply = new Uint8Array(ids.length * CHUNK_HEXES);
  ids.forEach((id, k) =>
    supply.set(world.supply.subarray(id * CHUNK_STRIDE, id * CHUNK_STRIDE + CHUNK_HEXES), k * CHUNK_HEXES),
  );
  return {
    version: SAVE_VERSION,
    rules: RULES_VERSION,
    seed: world.seed,
    tick: world.tick,
    mapVersion: world.mapVersion,
    map: {
      rows: m.rows,
      columnOrder: [...m.columnOrder],
      nextChunkId: m.nextChunkId,
      chunks: ids.map((id) => {
        const c = m.chunks.get(id)!;
        return { id, cx: c.cx, cy: c.cy };
      }),
      hex,
      supply,
    },
    units: clone([...world.units.values()].sort((a, b) => a.id - b.id)),
    nextUnitId: world.nextUnitId,
    countries: clone(world.countries.slice(1)) as World['countries'],
    wars: clone(world.wars),
    battles: clone(world.battles),
    nextBattleId: world.nextBattleId,
    tension: world.tension,
    logistics: world.logistics,
    warStarts: world.warStarts ? { ...world.warStarts } : undefined,
    log: clone(world.log),
    foundingSites: clone(world.foundingSites),
    peaceOffers: clone(world.peaceOffers),
    buildJobs: clone(world.buildJobs),
    prodJobs: clone(world.prodJobs),
    depots: clone(world.depots),
    nextJobId: world.nextJobId,
    bigBuildings: clone(world.bigBuildings),
    treaties: clone(world.treaties),
    giftsUsed: clone(world.giftsUsed ?? []),
    armyYearAgo: world.armyYearAgo,
    adminLog: clone(world.adminLog ?? []),
    ...(world.placeNames ? { placeNames: { ...world.placeNames } } : {}),
    ...(world.s6 ? { s6: clone(world.s6) } : {}),
    b2: save2b(world),
    ...(world.stage3 ? { stage3: clone(world.stage3) } : {}),
    ...(world.diplo ? { diplo: clone(world.diplo) } : {}),
    ...(world.freeForts ? { freeForts: clone(world.freeForts) } : {}),
    ...(world.market ? { market: clone(world.market) } : {}),
    ...(world.heritage ? { heritage: { owner: [...world.heritage.owner] } } : {}),
    ...(world.council ? { council: clone(world.council) } : {}),
    ...(world.aid ? { aid: clone(world.aid) } : {}),
    ...(world.colonies ? { colonies: clone(world.colonies) } : {}),
    ...(world.exercises ? { exercises: clone(world.exercises) } : {}),
    ...(world.cycle ? { cycle: clone(world.cycle) } : {}),
    ...(world.wevents ? { wevents: clone(world.wevents) } : {}),
    ...(world.straits ? { straits: clone(world.straits) } : {}),
  };
}

/** 違う版の保存を読もうとした (画面は「続きから」を押せなくする。検証部 N14、画面 P7) */
export class SaveVersionError extends Error {
  constructor(public readonly version: unknown) {
    super('この保存は前の版です');
    this.name = 'SaveVersionError';
  }
}

export function deserialize(data0: SaveData): World {
  const data = upgradeSave(data0, SAVE_VERSION); // 更新の日: 古い版を読み替える (S3-14)
  if (data.version !== SAVE_VERSION) throw new SaveVersionError(data.version);
  const capacity = Math.max(data.map.nextChunkId, data.map.chunks.length);
  // 形だけ作ってから中身を入れる
  const layout: MapLayout = createLayout(0, data.map.rows);
  const n = capacity * CHUNK_STRIDE;
  const hex: HexArrays = allocArrays(capacity);
  const supply = new Uint8Array(n);
  data.map.chunks.forEach((c, k) => {
    for (const f of HEX_FIELDS)
      (hex[f] as Uint8Array).set(
        (data.map.hex[f] as Uint8Array).subarray(k * CHUNK_HEXES, (k + 1) * CHUNK_HEXES),
        c.id * CHUNK_STRIDE,
      );
    supply.set(data.map.supply.subarray(k * CHUNK_HEXES, (k + 1) * CHUNK_HEXES), c.id * CHUNK_STRIDE);
  });
  layout.hex = hex;
  layout.capacity = capacity;
  layout.nextChunkId = data.map.nextChunkId;
  layout.columnOrder = [...data.map.columnOrder];
  layout.chunks = new Map();
  for (const c of data.map.chunks) {
    const a = c.id * CHUNK_STRIDE;
    const b = a + CHUNK_HEXES;
    const ch: Chunk = { id: c.id, cx: c.cx, cy: c.cy } as Chunk;
    for (const f of HEX_FIELDS) (ch as unknown as Record<string, unknown>)[f] = hex[f].subarray(a, b);
    layout.chunks.set(c.id, ch);
  }
  rebuildIndex(layout);
  const units = clone(data.units);
  const world: World = {
    seed: data.seed,
    tick: data.tick,
    map: layout,
    mapVersion: data.mapVersion,
    supply,
    units: new Map(units.sort((a, b) => a.id - b.id).map((u) => [u.id, u])),
    nextUnitId: data.nextUnitId,
    countries: [undefined as never, ...clone(data.countries)],
    wars: clone(data.wars),
    battles: clone(data.battles),
    nextBattleId: data.nextBattleId,
    tension: data.tension,
    logistics: data.logistics,
    warStarts: data.warStarts ? { ...data.warStarts } : undefined,
    log: clone(data.log),
    foundingSites: clone(data.foundingSites),
    peaceOffers: clone(data.peaceOffers ?? []),
    buildJobs: clone(data.buildJobs),
    prodJobs: clone(data.prodJobs),
    depots: clone(data.depots),
    nextJobId: data.nextJobId,
    bigBuildings: clone(data.bigBuildings),
    treaties: clone(data.treaties ?? []),
    giftsUsed: clone(data.giftsUsed ?? []),
    armyYearAgo: data.armyYearAgo,
    adminLog: clone(data.adminLog ?? []),
    ...(data.placeNames ? { placeNames: { ...data.placeNames } } : {}),
    ...(data.s6 ? { s6: clone(data.s6) } : {}),
    b2: load2b(data.b2),
    ...(data.stage3 ? { stage3: clone(data.stage3) } : {}),
    ...(data.diplo ? { diplo: clone(data.diplo) } : {}),
    ...(data.freeForts ? { freeForts: clone(data.freeForts) } : {}),
    ...(data.market ? { market: clone(data.market) } : {}),
    ...(data.heritage ? { heritage: { owner: [...data.heritage.owner] } } : {}),
    ...(data.council ? { council: clone(data.council) } : {}),
    ...(data.aid ? { aid: clone(data.aid) } : {}),
    ...(data.colonies ? { colonies: clone(data.colonies) } : {}),
    ...(data.exercises ? { exercises: clone(data.exercises) } : {}),
    ...(data.cycle ? { cycle: clone(data.cycle) } : {}),
    ...(data.wevents ? { wevents: clone(data.wevents) } : {}),
    ...(data.straits ? { straits: clone(data.straits) } : {}),
  };
  settleOldSeaOrders(world);
  return world;
}

/**
 * NAV-05: 段階 1 の簡単な輸送 (`sea` の命令で港から自分で海を渡る) は 2b で消した。
 * 古い保存でその途中の部隊は、着く先 (上がる陸のマス) のとなりの海へ移し、次の刻みに上陸させる
 * (上陸の決まり・戦いはふつうの landShip の上陸と同じ)。輸送船団から上陸している途中の部隊 (となりの海から 1 マス) はそのまま。
 */
export function settleOldSeaOrders(world: World): void {
  const nb = new Int32Array(6);
  for (const u of world.units.values()) {
    if (u.order.kind !== 'sea') continue;
    const target = u.order.target;
    if (u.atSea && u.path.length === 1 && u.path[0] === target && distance(world.map, u.hex, target) === 1)
      continue;
    const ok = world.map.chunks.has(target >> 10) && (target & 1023) < 625;
    let sea = -1;
    if (ok) {
      neighbors(world.map, target, nb);
      for (let d = 0; d < 6; d++)
        if (nb[d] >= 0 && isWaterHex(world, nb[d]) && (sea < 0 || nb[d] < sea)) sea = nb[d];
    }
    if (sea >= 0) {
      u.hex = sea;
      u.atSea = true;
      u.path = [target];
    } else {
      // 着く先が海に面していない (ふつうは起きない): 着く先へそのまま置く
      if (ok) u.hex = target;
      u.atSea = false;
      u.order = { kind: 'idle' };
      u.path = [];
    }
    u.moveProgress = 0;
  }
}

/** セーブの大きさ (バイト) の目安 */
export function saveSize(data: SaveData): number {
  let n = data.map.supply.byteLength;
  for (const f of HEX_FIELDS) n += data.map.hex[f].byteLength;
  n += JSON.stringify({ ...data, map: { ...data.map, hex: null, supply: null } }).length;
  return n;
}
