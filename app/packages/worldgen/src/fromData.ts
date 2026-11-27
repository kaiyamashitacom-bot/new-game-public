// 世界づくり部のデータから世界を作る (STAGE1 S1-03・S1-04、W4 = A)。
// 入力: map.bin.gz を解いたバイト列 (10 層 × 1000 × 500、行 × 1000 + 列) と data の nations / sites / zones。
// sim の中の地図は区画の形 (マスの番号 = 区画 × 1024 + 位置) に直す。行 × 1000 + 列 の並びはここでしか使わない。
import {
  found,
  nations as personaDefs,
  plain,
  buildingsTable,
  resourcesTable,
  rules,
  TERRAIN,
  terrains,
  worldMeta,
  worldNations,
  worldProfiles,
  worldSites,
  worldStartBuildings,
  worldZones,
  unitDefs,
} from '@game/data';
import {
  SITE,
  canFoundAt,
  createLayout,
  distance,
  hexAt,
  makeRng,
  neighbors,
  powerOf,
  prepareWorld,
  type Country,
  type MapLayout,
  type World,
  addAirport,
  addBig,
  isCoastal,
  shapeCells,
  hexesWithin,
  labPlaceOk,
  nearSitePlaceOk,
  airportHexes,
  buildingId,
  emptyLedger,
  foodEatenPerDay,
  economyDay,
  unitNeeds,
  manpowerCapOf,
  peopleOf,
  emptyStock,
  depotSpots,
  supplyReach,
} from '@game/sim';
import { infraAndUnits } from './nations';

const LAYER = (name: string) => {
  const i = worldMeta.layers.indexOf(name);
  if (i < 0) throw new Error(`地図の層 ${name} がない`);
  return i;
};

/** 解いたバイト列 → 区画の地図 (地形・川・持ち主・支配・町・候補地) */
export function layoutFromWorldData(bytes: Uint8Array): MapLayout {
  const W = worldMeta.width;
  const H = worldMeta.height;
  const N = worldMeta.layerBytes;
  if (bytes.length < worldMeta.layers.length * N)
    throw new Error(`地図のデータが短い (${bytes.length} バイト)`);
  const layout = createLayout(Math.floor(W / 25), Math.floor(H / 25));
  const hx = layout.hex;
  const T = LAYER('terrain') * N;
  const O = LAYER('owner') * N;
  const R = LAYER('river') * N;
  const S = LAYER('site') * N;
  const Z = LAYER('zone') * N;
  const F = LAYER('flags') * N;
  const D = LAYER('deposit') * N;
  const P = LAYER('population') * N;
  const FD = LAYER('food') * N;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const h = hexAt(layout, x, y);
      hx.terrain[h] = bytes[T + i];
      hx.river[h] = bytes[R + i] & 63;
      hx.owner[h] = bytes[O + i];
      hx.controller[h] = bytes[O + i];
      hx.site[h] = bytes[S + i];
      hx.zone[h] = bytes[Z + i];
      hx.riverSize[h] = (bytes[F + i] >> 3) & 3;
      hx.flags[h] = bytes[F + i];
      hx.deposit[h] = bytes[D + i];
      hx.population[h] = bytes[P + i];
      hx.food[h] = bytes[FD + i];
    }
  return layout;
}

/**
 * 世界づくり部のはじめの道路・鉄道 (`roads.bin.gz` を解いた 2 層 roads・rails、各 幅 × 高さ バイト、行 × 幅 + 列。
 * 下 6 ビット = 向き 0〜5 の辺)。hex.roads・hex.rails・hex.infra (鉄道 2 / 道路 1) を置きかえる (world/HANDOFF_DEV.md 12 章)
 */
export function applyStartRoads(layout: MapLayout, roads: Uint8Array): void {
  const W = worldMeta.width;
  const H = worldMeta.height;
  const N = W * H;
  if (roads.length < 2 * N) throw new Error(`道路のデータが短い (${roads.length} バイト)`);
  const hx = layout.hex;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const h = hexAt(layout, x, y);
      hx.roads[h] = roads[i] & 63;
      hx.rails[h] = roads[N + i] & 63;
      hx.railDamage[h] = 0;
      hx.infra[h] = hx.rails[h] ? 2 : hx.roads[h] ? 1 : 0;
    }
}

/**
 * はじめの部隊は補給の届く所 (末端 20 以内) にだけ置く (DQ30)。届かない所の部隊は、いちばん近い拠点のマス
 * (近さはマスの数、同じなら番号の小さい方。幅 12 に入る所) へ移す。部隊の番号の順
 */
export function pullUnitsIntoReach(world: World): void {
  if (!world.logistics) return;
  const width = new Map<number, number>();
  for (const u of world.units.values()) width.set(u.hex, (width.get(u.hex) ?? 0) + unitDefs[u.type].width);
  for (const c of world.countries) {
    if (!c || !c.alive) continue;
    const ok = supplyReach(world, c.id);
    const spots = depotSpots(world, c.id).map((s) => s.hex);
    for (const u of [...world.units.values()].sort((a, b) => a.id - b.id)) {
      if (u.country !== c.id || u.atSea || ok(u.hex)) continue;
      const w = unitDefs[u.type].width;
      let best = -1;
      let bd = Infinity;
      for (const h of spots) {
        if ((width.get(h) ?? 0) + w > plain.maxWidthPerHex) continue;
        const d = distance(world.map, u.hex, h);
        if (d < bd || (d === bd && h < best)) {
          bd = d;
          best = h;
        }
      }
      if (best < 0) continue;
      width.set(u.hex, (width.get(u.hex) ?? 0) - w);
      width.set(best, (width.get(best) ?? 0) + w);
      u.hex = best;
    }
  }
}

export type PlaceName = { hex: number; name: string; kind: 'capital' | 'city' | 'town'; country: number };

/** 世界づくり部のデータから世界を作る。seed は道・部隊の並びの同点崩しにだけ使う */
export function generateWorldFromData(
  bytes: Uint8Array,
  seed = worldMeta.seed,
  opts: { jitter?: boolean; roads?: Uint8Array } = {},
): World & { places: PlaceName[] } {
  const layout = layoutFromWorldData(bytes);
  const hx = layout.hex;
  // 国ごとのマス・都市・町 (区画の番号の小さい順 → 区画の中の順)
  const owned = new Map<number, number[]>();
  const cities = new Map<number, number[]>();
  const towns = new Map<number, number[]>();
  const ids = [...layout.chunks.keys()].sort((a, b) => a - b);
  for (const cid of ids)
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      const o = hx.owner[h];
      if (!o || terrains[hx.terrain[h]].water || !terrains[hx.terrain[h]].passable) continue;
      (owned.get(o) ?? owned.set(o, []).get(o)!).push(h);
      if (hx.site[h] === SITE.city) (cities.get(o) ?? cities.set(o, []).get(o)!).push(h);
      if (hx.site[h] === SITE.town) (towns.get(o) ?? towns.set(o, []).get(o)!).push(h);
    }
  const countries: Country[] = [];
  const units: World['units'] = new Map();
  let nextUnitId = 1;
  for (const n of worldNations) {
    const persona = personaDefs.find((p) => p.name === n.name)?.persona ?? { aggression: 5, caution: 5 };
    const capital = hexAt(layout, n.capitalHex[0], n.capitalHex[1]);
    hx.site[capital] = SITE.capital;
    const cs = cities.get(n.id) ?? [];
    const c: Country = {
      id: n.id,
      key: n.key,
      name: n.name,
      color: parseInt(n.color.slice(1), 16),
      capital,
      capitalName: n.capital,
      isPlayer: false,
      alive: true,
      personality: { aggression: persona.aggression, caution: persona.caution },
      atWarWith: [],
      reinforceDays: 0,
      startCities: 1 + cs.length,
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
    countries[n.id] = c;
    for (const u of infraAndUnits(
      layout,
      n.id,
      capital,
      cs,
      towns.get(n.id) ?? [],
      owned.get(n.id) ?? [],
      nextUnitId,
      { freeUntil: found.protectionDays * plain.ticksPerDay }, // 小さな国から: 建国と同じ 9 師団、保護のあいだ維持なし
    )) {
      units.set(u.id, u);
      nextUnitId = u.id + 1;
    }
  }
  // 建国の候補地: 候補地ごとに、無主地の陸のうち重心にいちばん近いマス
  const foundingSites: { key: string; hex: number }[] = [];
  for (const z of worldZones) {
    let sx = 0;
    let sy = 0;
    let cnt = 0;
    const W = worldMeta.width;
    const zoneHexes: number[] = [];
    for (let y = 0; y < worldMeta.height; y++)
      for (let x = 0; x < W; x++) {
        const h = hexAt(layout, x, y);
        if (hx.zone[h] !== z.id) continue;
        sx += x;
        sy += y;
        cnt++;
        zoneHexes.push(h);
      }
    if (!cnt) continue;
    const cx = Math.floor(sx / cnt);
    const cy = Math.floor(sy / cnt);
    let best = -1;
    let bd = 1 << 30;
    for (let y = 0; y < worldMeta.height; y++)
      for (let x = 0; x < W; x++) {
        const h = hexAt(layout, x, y);
        if (
          hx.zone[h] !== z.id ||
          hx.owner[h] ||
          terrains[hx.terrain[h]].water ||
          !terrains[hx.terrain[h]].passable
        )
          continue;
        const d = Math.abs(x - cx) + Math.abs(y - cy);
        if (d < bd) {
          bd = d;
          best = h;
        }
      }
    if (best >= 0) foundingSites.push({ key: String(z.id), hex: best });
  }
  const places: PlaceName[] = worldSites
    .filter((s) => s.name)
    .map((s) => ({ hex: hexAt(layout, s.q, s.r), name: s.name!, kind: s.kind, country: s.nation }));
  const world: World & { places: PlaceName[] } = {
    seed: seed | 0,
    tick: 0,
    map: layout,
    mapVersion: 0,
    supply: new Uint8Array(layout.capacity << 10),
    units,
    nextUnitId,
    countries: [undefined as never, ...countries.slice(1)],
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
    places,
    logistics: true, // 運ぶ形の補給 (S2-06)
  };
  // はじめの道路・鉄道 (世界づくり部 roads.bin.gz、DQ29)。渡されたときは道さがしで引いた段階 1 の道を置きかえる
  if (opts.roads) applyStartRoads(world.map, opts.roads);
  pullUnitsIntoReach(world);
  prepareWorld(world);
  // 世界の種で性格・はじめの緊張度・宣戦の線をゆらす (検証部 N1)。性格の試験 (攻めっ気 7 以上の国が 3 つ以上、
  // となりに力 0.7 倍以下の国) が通らない種は、種を 1 ずつ足して通るものを選ぶ (決まった手順)
  // DQ17 (21:10 設計部): 種は足し直さない。攻めっ気 7 以上が 3 国に足りなければ、高い国から (同点は番号の小さい国) 7 に上げる
  const base = world.countries.slice(1).map((c) => ({ ...c.personality }));
  if (opts.jitter !== false) {
    jitterWorld(world, base, seed | 0);
    ensureAggressive(world);
  }
  placeStartEconomy(world);
  // 候補地の代表のマスを「建国できるマス (canFoundAt)」のうち、重心に近い所に置きかえる
  world.foundingSites = world.foundingSites.map((fs) => {
    const zid = Number(fs.key);
    const cand: { h: number; d: number }[] = [];
    for (const cid of ids)
      for (let i = 0; i < 625; i++) {
        const h = (cid << 10) + i;
        if (hx.zone[h] === zid) cand.push({ h, d: distance(layout, h, fs.hex) });
      }
    cand.sort((x, y) => x.d - y.d || x.h - y.h);
    const ok = cand.find(({ h }) => canFoundAt(world, h).ok);
    return ok ? { key: fs.key, hex: ok.h } : fs;
  });
  return world;
}

/** 種で性格 (±2)・宣戦の線 (±3)・はじめの緊張度 (3〜10) をゆらす */
export function jitterWorld(
  world: World,
  base: { aggression: number; caution: number }[],
  seed: number,
): void {
  const J = plain.worldJitter;
  const rng = makeRng(seed);
  const span = (n: number) => (rng() % (2 * n + 1)) - n;
  world.countries.slice(1).forEach((c, i) => {
    c.personality.aggression = Math.max(0, Math.min(10, base[i].aggression + span(J.persona)));
    c.personality.caution = Math.max(0, Math.min(10, base[i].caution + span(J.persona)));
    c.warLineShift = span(J.warLine);
  });
  world.tension = (J.tensionMin + (rng() % (J.tensionMax - J.tensionMin + 1))) * 1000;
}

/** 攻めっ気 7 以上の国が 3 つに足りなければ、攻めっ気の高い国から順に (同点は番号の小さい国) 7 まで上げる (DQ17) */
export function ensureAggressive(world: World): void {
  const J = plain.worldJitter;
  const cs = world.countries.slice(1).filter((c) => c && c.alive);
  let have = cs.filter((c) => c.personality.aggression >= J.aggressiveMin).length;
  const order = cs
    .filter((c) => c.personality.aggression < J.aggressiveMin)
    .sort((a, b) => b.personality.aggression - a.personality.aggression || a.id - b.id);
  for (const c of order) {
    if (have >= J.aggressiveCount) break;
    c.personality.aggression = J.aggressiveMin;
    have++;
  }
}

/** 攻めっ気 7 以上の国が 3 つ以上あり、それぞれ陸のとなりに力 0.7 倍以下の国がある (STAGE1 S1-04、RC-15) */
export function aggressiveOk(world: World): boolean {
  const L = world.map;
  const nb = new Int32Array(6);
  const nbrs = new Map<number, Set<number>>();
  for (const cid of L.chunks.keys())
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      const o = L.hex.owner[h];
      if (!o || terrains[L.hex.terrain[h]].water) continue;
      neighbors(L, h, nb);
      for (const n of nb) {
        const p = n >= 0 ? L.hex.owner[n] : 0;
        if (p && p !== o && !terrains[L.hex.terrain[n]].water)
          (nbrs.get(o) ?? nbrs.set(o, new Set()).get(o)!).add(p);
      }
    }
  const ok = world.countries
    .slice(1)
    .filter((c) => c.personality.aggression >= 7)
    .filter((c) =>
      [...(nbrs.get(c.id) ?? [])].some((o) => powerOf(world, o) * 10 <= powerOf(world, c.id) * 7),
    );
  return ok.length >= 3;
}

/**
 * もとからある国のはじめの建物と在庫 (GAME_RULES 17 章、世界づくり部の start_buildings.json・nation_profiles.json)。
 * 食料は 180 日分の食べる量より少なくしない。道路・鉄道は段階 1 の道のまま (工場などへの道はあとで。DQ23)
 */
export function placeStartEconomy(world: World): void {
  const hx = world.map.hex;
  const airports: { h: number; dir: number }[] = [];
  const shipyards: { h: number; nation: number }[] = [];
  for (const b of worldStartBuildings) {
    const h = hexAt(world.map, b.q, b.r);
    if (hx.owner[h] !== b.nation)
      throw new Error(`はじめの建物が国 ${b.nation} のマスにない (${b.q},${b.r})`);
    if (b.key === 'shipyard') {
      shipyards.push({ h, nation: b.nation });
      continue;
    }
    if (b.key !== 'airport') {
      hx.building[h] = buildingId(b.key);
      continue;
    }
    // 空港 (地図 v4): 世界づくり部が 3 マス (dir・line) か小さな飛行場 (small) を決めてある。まん中のマスと向きで持つ
    if (b.small || !b.line) {
      airports.push({ h, dir: -1 });
      continue;
    }
    const cells = b.line.map(([q, r]) => hexAt(world.map, q, r));
    const mid = cells[1];
    const dir = b.dir ?? 0;
    const want = new Set(cells);
    const got = airportHexes(world, mid, dir);
    if (got.length !== 3 || !got.every((x) => want.has(x) && hx.owner[x] === b.nation))
      throw new Error(`はじめの空港の 3 マスが向き ${dir} と合わない (${b.q},${b.r})`);
    airports.push({ h: mid, dir });
  }
  const AP = buildingId('airport');
  for (const { h, dir } of airports) {
    for (const x of airportHexes(world, h, dir)) hx.building[x] = AP;
    addAirport(world, { hex: h, dir });
  }
  // 造船所 (1 マス) は 2 つ並びに広げる (22:48。向きは番号の小さい順に置ける向き: 2 マスとも自国の空いた平地・丘・砂漠・森で 1 マス以上が海に面する)。
  // どれも無理なら 1 マスの小さな造船所 (+8)
  const SY = buildingId('shipyard');
  const SMALL = buildingId('smallShipyard');
  const syTerrain = new Set<number>([TERRAIN.plain, TERRAIN.hill, TERRAIN.desert, TERRAIN.forest]);
  for (const { h, nation } of shipyards) {
    let rot = -1;
    for (let r = 0; r < 3 && rot < 0; r++) {
      const hs = shapeCells(world.map, h, 'pair', r);
      const ok =
        hs.every((x) => x >= 0 && hx.owner[x] === nation && syTerrain.has(hx.terrain[x])) &&
        !hx.building[hs[1]] &&
        hx.site[hs[1]] === SITE.none &&
        hs.some((x) => isCoastal(world, x));
      if (ok) rot = r;
    }
    if (rot < 0) {
      hx.building[h] = SMALL;
      continue;
    }
    for (const x of shapeCells(world.map, h, 'pair', rot)) hx.building[x] = SY;
    addBig(world, { key: 'shipyard', hex: h, rot });
  }
  // 研究所 (22:45): コンピューターの国は都市 1 つにつき 1 つ (最大 5)。都市から近い順 → 番号の小さいマスの、空いた平地・丘・森
  const LAB = buildingId('lab');
  const WORKSHOP = buildingId('workshop');
  for (const c of world.countries) {
    if (!c) continue;
    const cities: number[] = [];
    for (const cid of [...world.map.chunks.keys()].sort((a, b) => a - b))
      for (let i = 0; i < 625; i++) {
        const h = (cid << 10) + i;
        if (hx.owner[h] === c.id && hx.site[h] === SITE.city) cities.push(h);
      }
    let made = 0;
    for (const city of cities) {
      if (made >= buildingsTable.lab.aiStartMax) break;
      const spot = hexesWithin(world, city, 3).find(
        (h) =>
          hx.owner[h] === c.id && !hx.building[h] && hx.site[h] === SITE.none && labPlaceOk(world, c.id, h),
      );
      if (spot === undefined) continue;
      hx.building[spot] = LAB;
      made++;
    }
    // 作業所 (23:05): 都市 1 つにつき 1 つ (最大 3)。研究所と同じ探し方 (平地・丘・森・砂漠)
    let shops = 0;
    for (const city of cities) {
      if (shops >= buildingsTable.workshop.aiStartMax) break;
      const spot = hexesWithin(world, city, 3).find(
        (h) =>
          hx.owner[h] === c.id &&
          !hx.building[h] &&
          hx.site[h] === SITE.none &&
          nearSitePlaceOk(world, c.id, h, 'workshop'),
      );
      if (spot === undefined) continue;
      hx.building[spot] = WORKSHOP;
      shops++;
    }
  }
  for (const p of worldProfiles) {
    const c = world.countries[p.id];
    if (!c) continue;
    for (const [k, v] of Object.entries(p.startStock)) c.stock[k] = Math.round(v * 1000);
    const people = peopleOf(world, p.id);
    c.stock.manpower = manpowerCapOf(people, c.gov) * 1000; // 兵員ははじめ上限まで
    // 食料 (11/13 総合受付・設計部: 遊ぶ人の建国 found.ts と同じ形): 180 日分の食べる量を下限に、
    // 足りない国はさらに 1 年分の不足を足す。部隊の糧食 (S2-06、7-2) も食べる量に入れる
    let army = 0;
    for (const u of world.units.values()) if (u.country === p.id) army += unitNeeds(u.type)[0];
    const keep = { stock: { ...c.stock }, pop: c.popGrowth };
    const L = economyDay(world, p.id); // 試しに 1 日だけ (帳簿は戻す)
    c.stock = keep.stock;
    c.popGrowth = keep.pop;
    c.ledger = emptyLedger();
    const eat = Math.max(L.out.food ?? 0, foodEatenPerDay(people)) + army;
    const short = Math.max(0, eat - (L.in.food ?? 0));
    c.stock.food = Math.max(c.stock.food ?? 0, eat * resourcesTable.startFoodMinDays) + short * 365;
  }
}
