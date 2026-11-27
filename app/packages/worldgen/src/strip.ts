// 段階 3a S3-12: 世界づくり部の帯 (world/data/strips/、world/HANDOFF_DEV.md 11・13 章) を区画の列に直し、帯の国を作る。サーバー部。
// 帯 1 本 = 横 100 列 × 縦 500 行、層の並びは帯の meta の layers (本土の map_meta.json と同じ)。行 × 100 + 列。
// 帯 k を足す手順 (サーバーの更新の日):
//   1. stripNationIds: 首都が帯 k の国に、世界の次の番号を付ける (世界づくり部の番号 25・26 は人の建国した国と重なりうる)
//   2. stripFromData(…, { owners, roads }): 区画の列 (持ち主は付け替えた番号、町・道も)
//   3. sim の growMap(world, cols, { keep: true, nations })
//   4. settleStrip: 国・はじめの部隊 (本土と同じ infraAndUnits)・帯 k のはじめの建物・道・在庫
import { found, plain, resourcesTable } from '@game/data';
import {
  SITE,
  addAirport,
  addLog,
  airportHexes,
  buildingId,
  emptyLedger,
  emptyStock,
  foodEatenPerDay,
  hexAt,
  manpowerCapOf,
  peopleOf,
  prepareWorld,
  unitNeeds,
  type Country,
  type NewColumn,
  type World,
} from '@game/sim';
import { infraAndUnits } from './nations';

const CHUNK = 25;
/** 区画に写す層 (帯の側の名前 → マスの層の名前) */
const COPY: Record<string, string> = {
  terrain: 'terrain',
  river: 'river',
  zone: 'zone',
  flags: 'flags',
  deposit: 'deposit',
  population: 'population',
  food: 'food',
};

export type StripNation = {
  id: number;
  key: string;
  name: string;
  capital: string;
  capitalHex: [number, number];
  gov: string;
  color: string;
  capitalStrip: number;
};
export type StripBuilding = {
  nation: number;
  key: string;
  q: number;
  r: number;
  strip: number;
  dir?: number;
  small?: boolean;
  line?: [number, number, number][];
};
export type StripProfile = {
  id: number;
  persona: { aggression: number; caution: number };
  startStock: Record<string, number>;
};
/** 世界づくり部の帯の国のファイル (dawn_nations・dawn_start_buildings の buildings・dawn_profiles の profiles) */
export type StripNations = { nations: StripNation[]; buildings: StripBuilding[]; profiles: StripProfile[] };

/** 帯 k で首都の来る国に、世界の次の番号を付ける (もう付けた物 have はそのまま)。戻り値: 世界づくり部の番号 → 世界の番号 */
export function stripNationIds(
  world: World,
  set: StripNations,
  k: number,
  have: Record<string, number> = {},
): Record<string, number> {
  const out = { ...have };
  let next = world.countries.length;
  for (const n of [...set.nations].sort((a, b) => a.id - b.id))
    if (n.capitalStrip === k && out[n.id] === undefined) out[n.id] = next++;
  return out;
}

/**
 * 帯のバイト列 → 区画の列。opts.owners があれば持ち主 (付け替えた番号。ない国は無主地)・町も、opts.roads (dawn_k_roads を解いた
 * 2 層 roads・rails) があれば道も入れる。どちらもなければ地形などだけ (無主地の帯)
 */
export function stripFromData(
  bytes: Uint8Array,
  layers: readonly string[],
  width = 100,
  height = 500,
  opts: { owners?: Record<string, number>; roads?: Uint8Array } = {},
): NewColumn[] {
  const N = width * height;
  if (bytes.length < layers.length * N) throw new Error(`帯のデータが短い (${bytes.length} バイト)`);
  if (width % CHUNK || height % CHUNK) throw new Error('帯の大きさは 25 の倍数');
  if (opts.roads && opts.roads.length < 2 * N)
    throw new Error(`帯の道のデータが短い (${opts.roads.length} バイト)`);
  const OW = layers.indexOf('owner');
  const SI = layers.indexOf('site');
  const cols: NewColumn[] = [];
  for (let c = 0; c < width / CHUNK; c++) {
    const chunks: NewColumn['chunks'] = [];
    for (let cy = 0; cy < height / CHUNK; cy++) {
      const out: Record<string, Uint8Array | Uint16Array> = {};
      const at = (ly: number, lx: number) => (cy * CHUNK + ly) * width + c * CHUNK + lx;
      for (const [from, to] of Object.entries(COPY)) {
        const li = layers.indexOf(from);
        if (li < 0) continue;
        const t = new Uint8Array(CHUNK * CHUNK);
        for (let ly = 0; ly < CHUNK; ly++)
          for (let lx = 0; lx < CHUNK; lx++) {
            const v = bytes[li * N + at(ly, lx)];
            t[ly * CHUNK + lx] = from === 'river' ? v & 63 : v;
          }
        out[to] = t;
      }
      // 川の太さは flags の bit3-4 (本土の layoutFromWorldData と同じ)
      if (out.flags) out.riverSize = (out.flags as Uint8Array).map((f) => (f >> 3) & 3);
      if (opts.owners && OW >= 0) {
        const own = new Uint16Array(CHUNK * CHUNK);
        const site = new Uint8Array(CHUNK * CHUNK);
        for (let ly = 0; ly < CHUNK; ly++)
          for (let lx = 0; lx < CHUNK; lx++) {
            const i = at(ly, lx);
            const o = opts.owners[bytes[OW * N + i]] ?? 0;
            own[ly * CHUNK + lx] = o;
            if (o && SI >= 0) site[ly * CHUNK + lx] = bytes[SI * N + i];
          }
        out.owner = own;
        out.controller = own.slice();
        out.site = site;
      }
      if (opts.roads) {
        const rd = new Uint8Array(CHUNK * CHUNK);
        const rl = new Uint8Array(CHUNK * CHUNK);
        const inf = new Uint8Array(CHUNK * CHUNK);
        for (let ly = 0; ly < CHUNK; ly++)
          for (let lx = 0; lx < CHUNK; lx++) {
            const k = ly * CHUNK + lx;
            rd[k] = opts.roads[at(ly, lx)] & 63;
            rl[k] = opts.roads[N + at(ly, lx)] & 63;
            inf[k] = rl[k] ? 2 : rd[k] ? 1 : 0;
          }
        out.roads = rd;
        out.rails = rl;
        out.infra = inf;
      }
      chunks.push(out as NewColumn['chunks'][number]);
    }
    cols.push({ chunks });
  }
  return cols;
}

/**
 * growMap のあと: 帯 k の国・はじめの部隊・建物・道・在庫を置く。newCx = growMap の戻り (新しい区画の列)。
 * roads = 帯 k の道 (infraAndUnits が引いた段階 1 の道を、世界づくり部の道で置きかえる)。戻り値: 作った国の番号
 */
export function settleStrip(
  world: World,
  k: number,
  set: StripNations,
  ids: Record<string, number>,
  newCx: number[],
  roads?: Uint8Array,
  width = 100,
  height = 500,
): number[] {
  const m = world.map;
  const hx = m.hex;
  const firstCol = m.columnOrder.indexOf(newCx[0]) * CHUNK;
  const at = (q: number, r: number) => hexAt(m, firstCol + q, r);
  const stripChunks = new Set<number>();
  for (const cid of m.chunks.keys()) if (newCx.includes(m.chunks.get(cid)!.cx)) stripChunks.add(cid);
  const made: number[] = [];
  for (const n of [...set.nations].sort((a, b) => a.id - b.id)) {
    if (n.capitalStrip !== k) continue;
    const id = ids[n.id];
    const capital = at(n.capitalHex[0], n.capitalHex[1]);
    const p = set.profiles.find((x) => x.id === n.id);
    const owned: number[] = [];
    const cities: number[] = [];
    const towns: number[] = [];
    for (const cid of [...stripChunks].sort((a, b) => a - b))
      for (let i = 0; i < CHUNK * CHUNK; i++) {
        const h = (cid << 10) + i;
        if (hx.owner[h] !== id) continue;
        owned.push(h);
        if (hx.site[h] === SITE.city) cities.push(h);
        if (hx.site[h] === SITE.town) towns.push(h);
      }
    hx.site[capital] = SITE.capital;
    const c: Country = {
      id,
      key: n.key,
      name: n.name,
      color: parseInt(n.color.slice(1), 16),
      capital,
      capitalName: n.capital,
      isPlayer: false,
      alive: true,
      personality: { aggression: p?.persona.aggression ?? 5, caution: p?.persona.caution ?? 5 },
      atWarWith: [],
      reinforceDays: 0,
      startCities: 1 + cities.length,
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
      gov: n.gov,
      ammoShare: {},
      stability: 70,
      warWeariness: 0,
    };
    while (world.countries.length < id) world.countries.push(undefined as never);
    world.countries[id] = c;
    for (const u of infraAndUnits(m, id, capital, cities, towns, owned, world.nextUnitId, {
      freeUntil: world.tick + found.protectionDays * plain.ticksPerDay,
    })) {
      world.units.set(u.id, u);
      world.nextUnitId = u.id + 1;
    }
    made.push(id);
  }
  // 道: 世界づくり部の道で置きかえる (帯の中だけ)
  if (roads) {
    const N = width * height;
    for (let r = 0; r < height; r++)
      for (let q = 0; q < width; q++) {
        const h = at(q, r);
        hx.roads[h] = roads[r * width + q] & 63;
        hx.rails[h] = roads[N + r * width + q] & 63;
        hx.railDamage[h] = 0;
        hx.infra[h] = hx.rails[h] ? 2 : hx.roads[h] ? 1 : 0;
      }
  }
  // はじめの建物 (帯 k の物。前の帯の国の帯 k の土地の物も)
  const AP = buildingId('airport');
  for (const b of set.buildings) {
    if (b.strip !== k) continue;
    const id = ids[b.nation];
    const h = at(b.q, b.r);
    if (!id || hx.owner[h] !== id) continue;
    if (b.key === 'airport') {
      const mid = b.line && !b.small ? at(b.line[1][0], b.line[1][1]) : h;
      const dir = b.line && !b.small ? (b.dir ?? 0) : -1;
      for (const x of airportHexes(world, mid, dir)) hx.building[x] = AP;
      addAirport(world, { hex: mid, dir });
      continue;
    }
    hx.building[h] = buildingId(b.key);
  }
  // はじめの在庫 (国まるごとの分)・兵員・食料 (本土の placeStartEconomy と同じ)
  for (const id of made) {
    const n = set.nations.find((x) => ids[x.id] === id)!;
    const p = set.profiles.find((x) => x.id === n.id);
    const c = world.countries[id];
    for (const [key, v] of Object.entries(p?.startStock ?? {})) c.stock[key] = Math.round(v * 1000);
    const people = peopleOf(world, id);
    c.stock.manpower = manpowerCapOf(people, c.gov) * 1000;
    let army = 0;
    for (const u of world.units.values()) if (u.country === id) army += unitNeeds(u.type)[0];
    const minFood = (foodEatenPerDay(people) + army) * resourcesTable.startFoodMinDays;
    if ((c.stock.food ?? 0) < minFood) c.stock.food = minFood;
    addLog(
      world,
      'founded',
      [id],
      c.capital,
      `暁の大陸に${c.name}の存在が確認された。都は${c.capitalName}。`,
    );
  }
  prepareWorld(world); // 補給を測り直す
  return made;
}
