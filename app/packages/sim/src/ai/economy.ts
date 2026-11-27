// コンピューターの国の経済 (S2-10、GAME_RULES 14 章「点数の付け方」の建設・「作業所と工期」)。国ごとに 1 週に 1 回 (弾薬と鉄道の修理は毎日)。
// - 借金をしない: お金が 費用 + 30 日分の支出 を超えるときだけ、1 回に 1 つ新しく建てる。建設の列が建設力を超えていれば建てない
// - 建てる順 (点数の高い順に 1 つ): 電力不足 → 発電所 / 鉄・石炭・石油・ゴム・アルミが 30 日分を切って減っている → その産地の鉱山 /
//   食料が減っている → 町 / 作業所 < 都市・町 ÷ 3 で維持の合計が収入の 15% まで → 作業所 / 研究所の維持の合計が収入の 25% まで → 研究所
// - 場所: 首都に近い順 (同じなら番号の小さい方)。戦場とそのとなりのマスには新しい工事を始めない。工期は平和なら「ゆっくり」
// - 戦争中: 戦争の相手と接する国境の 2 マス後ろに、首都に近い所から塹壕を 1 回 20 マスまで「急ぎ」で
// - 占領した鉄道 (壊れた辺) を 1 日 3 辺まで直す。弾薬の在庫が 30 日分 (前の列の部隊が戦う量) を切ったら軍需工場の弾薬の割合を 50% に、足りたら 30% に戻す
import { TERRAIN, buildingsTable, resourcesTable } from '@game/data';
import { SITE, distance, neighbors } from '../hex';
import { buildingId } from '../economy';
import {
  buildPower,
  canBuildAt,
  canBuildEdge,
  orderBuild,
  orderBuildEdge,
  orderBuildMany,
  orderDemolish,
  orderRailWork,
  canRailWork,
} from '../build';
import { setAmmoShare } from '../production';
import { unitNeeds } from '../logistics';
import { colonizeCandidates } from '../autocolonize';
import { hexesWithin } from '../found';
import { isCoastal } from '../move';
import type { World } from '../state';
import { chunksControlledBy, TICKS_PER_DAY } from '../world';

const RESERVE_DAYS = 30;
const AMMO_LOW = 500;
const AMMO_NORMAL = Math.round(resourcesTable.ammoShareStart * 1000);
const FORT_BATCH = 20;
const RAIL_FIX_PER_DAY = 3;
const MINE_RES = ['iron', 'coal', 'oil', 'rubber', 'aluminium'];
const DEPOSIT_OF: Record<string, number> = { iron: 1, coal: 2, oil: 3, rubber: 4, aluminium: 5 };

/** コンピューターの国の 1 日の経済 (countryDay のあと) */
export function aiEconomyDay(world: World, country: number): void {
  const c = world.countries[country];
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  aiAmmoShare(world, country);
  aiFixRails(world, country);
  if (day % 7 !== country % 7) return; // 建設の判断は 1 週に 1 回
  const L = c.ledger;
  if (!L) return;
  // 赤字で お金が 30 日もたないときは、維持のかかる建物を 1 週に 1 つ壊す (研究所 → 作業所 → 訓練場 → 空港 → 小さな造船所 → 造船所。AIE-02)
  const deficit = (L.out.money ?? 0) - (L.in.money ?? 0);
  if (deficit > 0 && (c.stock.money ?? 0) < deficit * 30 && demolishOne(world, country)) return;
  if (L.overDebt) return;
  // 開拓は建設力を使わないので数えない (11/13、開拓の枠 10)
  const mine = world.buildJobs.filter((j) => j.country === country && j.what !== 'colonize');
  if (mine.length >= Math.max(1, buildPower(world, country))) return;
  const income = L.in.money ?? 0;
  const spend = L.out.money ?? 0;
  const reserve = spend * RESERVE_DAYS;
  const war = c.atWarWith.length > 0;
  const hexes = ownHexesByCapital(world, country);
  // 開拓の範囲の端に来たら町を建てる・町を都市に上げる (11/13 小さな国から、14 章。平和な週だけ)
  if (!war && aiExpandTown(world, country, hexes, mine, spend)) return;
  const blocked = nearBattles(world);
  const pace = war ? 'normal' : 'slow';

  if (war) {
    const line = fortLine(world, country, hexes, blocked);
    if (line.length) orderBuildMany(world, country, 'trench', line, 'rush');
    extendRail(world, country, hexes, blocked, reserve);
  }
  const net = (k: string) => (L.in[k] ?? 0) - (L.out[k] ?? 0);
  const want: string[] = [];
  if (L.powerRatio < 1000) want.push('power');
  // 収支の余りが収入の 15% を切るときは、お金を生む民需工場から (電力の余りが足りなければ先に発電所。AIE-05)
  if (income - spend < Math.floor((income * 15) / 100)) {
    if (L.powerMade - L.powerUsed >= 6000) want.push('civFactory');
    else if (!want.includes('power')) want.push('power');
  }
  for (const k of MINE_RES)
    if (net(k) < 0 && (c.stock[k] ?? 0) < (L.out[k] ?? 0) * RESERVE_DAYS) want.push('mine:' + k);
  if (net('food') < 0) want.push('town');
  // 列に入れた研究所・作業所も数える。建てたあとも 1 日の収支に収入の 10% の余りが残るときだけ (借金をしない)
  const queued = (k: string) => mine.filter((j) => j.what === 'building' && j.key === k).length;
  const labsN = L.labs + queued('lab');
  const shopsN = L.workshops + queued('workshop');
  const margin = income - spend - Math.floor(income / 10);
  let sites = 0;
  for (const h of hexes) if (world.map.hex.site[h] !== SITE.none) sites++;
  const shopUp = (n: number) => buildingsTable.workshop.upkeepMoneyPerN * n * (n + 1) * 500; // × 1000 ÷ 2
  const labUp = (n: number) => buildingsTable.lab.upkeepMoneyPerN * n * (n + 1) * 500;
  if (
    shopsN < Math.floor(sites / 3) &&
    shopUp(shopsN + 1) <= Math.floor((income * 15) / 100) &&
    shopUp(shopsN + 1) - shopUp(shopsN) <= margin
  )
    want.push('workshop');
  if (labUp(labsN + 1) <= Math.floor((income * 25) / 100) && labUp(labsN + 1) - labUp(labsN) <= margin)
    want.push('lab');
  // 平和なあいだ、国境 15 マスごとに監視塔 1 つ (S2-30、4 章)。ほかの監視塔から 7 マス以上はなれた国境のマスに
  // 海に面した自国の町・首都に港がなければ 1 つ (11/13 設計部 6ba18fa の 8。予備のお金は 30 日分)
  const PORT = buildingId('port');
  const siteHexes = hexes.filter((h) => world.map.hex.site[h] !== SITE.none);
  const portPool =
    !war && !siteHexes.some((h) => world.map.hex.building[h] === PORT)
      ? siteHexes.filter((h) => isCoastal(world, h))
      : [];
  if (portPool.length) want.push('port');
  const towerPool = !war ? towerSpots(world, country, hexes) : [];
  if (towerPool.length) want.push('watchtower');
  for (const w of want) {
    const key = w === 'power' ? 'power' : w.startsWith('mine:') ? 'extractor' : w;
    const res = w.startsWith('mine:') ? w.slice(5) : '';
    const keys = key === 'power' ? ['powerHydro', 'powerThermal'] : [key];
    // 調べるのは首都に近い 400 マスまで (鉱山は その産地のマス全部)。重さを抑えるため
    const pool =
      w === 'watchtower'
        ? towerPool
        : w === 'port'
          ? portPool
          : res
            ? hexes.filter((h) => (world.map.hex.deposit[h] & 7) === DEPOSIT_OF[res])
            : hexes.slice(0, 400);
    for (const k of keys)
      for (const h of pool) {
        if (blocked.has(h)) continue;
        const r = canBuildAt(world, country, h, k);
        if (!r.ok) continue;
        const money = (r.cost.money ?? 0) * 1000;
        // 借金をしない (発電所・民需工場は お金の維持がかからないので 収支の余りは見ない)
        // 予備のお金は 30 日分 (お金を生む・電力の建物は 10 日分で建てる)
        const earn = k === 'civFactory' || k.startsWith('power');
        if (
          (c.stock.money ?? 0) - money < (earn ? Math.floor(reserve / 3) : reserve) ||
          (margin < 0 && !earn)
        )
          return;
        if (orderBuild(world, country, h, k, 0, pace) === null) return; // 1 週に 1 つ
      }
  }
}

const T_EDGE = 12; // 都市・町からこれより遠い開拓の候補が 8 割以上 → 範囲の端
const T_APART = 8; // 新しい町はほかの都市・町から 8 マス以上
const TOWN_POP = resourcesTable.map;

/** 町・都市のマス (どの国のも) が h から r マス以内にあるか */
function siteWithin(world: World, h: number, r: number): boolean {
  for (const x of hexesWithin(world, h, r)) if (world.map.hex.site[x] !== SITE.none) return true;
  return false;
}

/** 町の人口の目安: 町のマスとまわり 2 マスの人口の値 × 500 + 町の分 (経済の数え方と同じ。DQ39) */
function townPeople(world: World, h: number): number {
  let v = 0;
  for (const x of hexesWithin(world, h, 2)) v += world.map.hex.population[x];
  return v * TOWN_POP.peoplePerPopValue + TOWN_POP.sitePeople.town;
}

/**
 * 町を建てる (11/13 00:3x 設計部、14 章): (1) 開拓できるマスの 8 割以上が都市・町から 12 マスより遠い (候補がなくても)
 * (2) お金 > 町の費用 + 30 日分の支出 (3) 建てている町・都市がない → 自国のマスで ほかの都市・町から 8 マス以上・点の高いマスに町。
 * 町の人口が上限の 8 割 + お金 > 都市の費用 + 30 日分 → 都市に上げる (同時に 1 つ)。建てたら true
 */
function aiExpandTown(
  world: World,
  country: number,
  hexes: number[],
  mine: { key: string }[],
  spend: number,
): boolean {
  if (mine.some((j) => j.key === 'town' || j.key === 'city')) return false;
  const c = world.countries[country];
  const hx = world.map.hex;
  const money = c.stock.money ?? 0;
  const sites = hexes.filter((h) => hx.site[h] !== SITE.none);
  // 都市に上げる
  const city = buildingsTable.buildings.find((b) => b.key === 'city')!;
  const town = buildingsTable.buildings.find((b) => b.key === 'town')!;
  const townCap = (town as { population?: { cap: number } }).population?.cap ?? 200_000;
  if (money > city.cost.money * 1000 + spend * RESERVE_DAYS) {
    const up = sites
      .filter((h) => hx.site[h] === SITE.town && townPeople(world, h) * 10 >= townCap * 8)
      .sort((a, b) => a - b)[0];
    if (up !== undefined && orderBuild(world, country, up, 'city', 0, 'normal') === null) return true;
  }
  if (money <= town.cost.money * 1000 + spend * RESERVE_DAYS) return false;
  // となりに無主地の陸がまったくなければ広がる先がないので建てない
  const nb6 = new Int32Array(6);
  const freeNext = hexes.some((h) => {
    neighbors(world.map, h, nb6);
    for (const x of nb6)
      if (x >= 0 && hx.owner[x] === 0 && hx.controller[x] === 0 && hx.terrain[x] > TERRAIN.shallowSea)
        return true;
    return false;
  });
  if (!freeNext) return false;
  const cands = colonizeCandidates(world, country, 'round');
  if (cands.length) {
    let far = 0;
    for (const x of cands) if (!sites.some((s) => distance(world.map, s, x.hex) <= T_EDGE)) far++;
    if (far * 10 < cands.length * 8) return false;
  }
  // 点の高い順に並べてから、ほかの都市・町から 8 マス以上かを 1 つずつ確かめる (重さを抑える。150 か所まで)
  const spot = hexes
    .filter(
      (h) =>
        hx.site[h] === SITE.none &&
        !hx.building[h] &&
        hx.terrain[h] !== TERRAIN.mountain &&
        hx.terrain[h] !== TERRAIN.marsh,
    )
    .map((h) => ({
      h,
      s: (hx.terrain[h] === TERRAIN.plain ? 4 : 0) + (hx.river[h] ? 2 : 0) + (isCoastal(world, h) ? 1 : 0),
    }))
    .sort((a, b) => b.s - a.s || a.h - b.h);
  let tries = 0;
  for (const { h } of spot) {
    if (siteWithin(world, h, T_APART - 1)) continue;
    if (orderBuild(world, country, h, 'town', 0, 'normal') === null) return true;
    if (++tries >= 150) break;
  }
  return false;
}

/** 自国のマス (持ち主かつ支配・陸) を首都に近い順 (同じなら番号の小さい方) */
function ownHexesByCapital(world: World, country: number): number[] {
  const hx = world.map.hex;
  const cap = world.countries[country].capital;
  const out: { h: number; d: number }[] = [];
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== country || hx.owner[h] !== country) continue;
      if (hx.terrain[h] <= TERRAIN.shallowSea || hx.terrain[h] === TERRAIN.highMountain) continue;
      out.push({ h, d: cap >= 0 ? distance(world.map, cap, h) : 0 });
    }
  return out.sort((a, b) => a.d - b.d || a.h - b.h).map((x) => x.h);
}

/** 監視塔を建てたい国境のマス (国境の長さ ÷ 15 に届いていなければ、ほかの監視塔 (建設中も) から 7 マス以上はなれた所。首都に近い順) */
function towerSpots(world: World, country: number, hexes: number[]): number[] {
  const hx = world.map.hex;
  const tower = buildingId('watchtower');
  const nb = new Int32Array(6);
  const border: number[] = [];
  const towers: number[] = [];
  for (const h of hexes) {
    if (hx.building[h] === tower) towers.push(h);
    neighbors(world.map, h, nb);
    if ([...nb].some((j) => j >= 0 && hx.controller[j] !== country && hx.terrain[j] > TERRAIN.shallowSea))
      border.push(h);
  }
  for (const j of world.buildJobs) if (j.country === country && j.key === 'watchtower') towers.push(j.hex);
  if (towers.length >= Math.floor(border.length / 15)) return [];
  return border.filter((h) => towers.every((t) => distance(world.map, t, h) >= 7));
}

/**
 * 前線の後ろに鉄道を延ばす (S2-10・7-2): 戦争の相手と接する前線のうち 補給の届かない (50% 未満) マスで首都にいちばん近い所へ、
 * いちばん近い自国の鉄道のマスから自国のマスを通る道すじを探し、鉄道の側から 5 辺まで「急ぎ」で引く (1 週に 1 回)
 */
function extendRail(
  world: World,
  country: number,
  hexes: number[],
  blocked: Set<number>,
  reserve: number,
): void {
  const hx = world.map.hex;
  const c = world.countries[country];
  const enemy = new Set(c.atWarWith);
  const nb = new Int32Array(6);
  const own = new Set(hexes);
  const target = hexes.find((h) => {
    if (world.supply[h] >= 50) return false;
    neighbors(world.map, h, nb);
    return [...nb].some((j) => j >= 0 && enemy.has(hx.controller[j]));
  });
  if (target === undefined) return;
  // 前線のマスから広げて、いちばん近い鉄道のマスを探す (マスの番号の順に広げる)
  const from = new Map<number, number>([[target, -1]]);
  const q = [target];
  let rail = -1;
  for (let k = 0; k < q.length && rail < 0 && k < 4000; k++) {
    const h = q[k];
    neighbors(world.map, h, nb);
    for (const j of [...nb].sort((a, b) => a - b)) {
      if (j < 0 || from.has(j) || !own.has(j) || blocked.has(j)) continue;
      from.set(j, h);
      if (hx.rails[j]) {
        rail = j;
        break;
      }
      q.push(j);
    }
  }
  if (rail < 0) return;
  // 鉄道の側から前線へ 5 辺まで
  let h = rail;
  for (let n = 0; n < 5; n++) {
    const next = from.get(h);
    if (next === undefined || next < 0) break;
    const r = canBuildEdge(world, country, h, next, 'rail');
    if (r.ok) {
      if ((c.stock.money ?? 0) - (r.cost.money ?? 0) * 1000 < reserve) return;
      orderBuildEdge(world, country, h, next, 'rail', 'rush');
    }
    h = next;
  }
}

const DEMOLISH_ORDER = ['lab', 'workshop', 'trainingGround', 'airport', 'smallShipyard', 'shipyard'];
/** 維持のかかる建物を 1 つ壊す (決まった順の種類の、首都からいちばん遠いマス。同じなら番号の大きい方)。壊したら true */
function demolishOne(world: World, country: number): boolean {
  const hx = world.map.hex;
  const cap = world.countries[country].capital;
  for (const key of DEMOLISH_ORDER) {
    const id = buildingId(key);
    let best = -1;
    let bd = -1;
    for (const cid of chunksControlledBy(world, country))
      for (let i = 0; i < 625; i++) {
        const h = (cid << 10) + i;
        if (hx.building[h] !== id || hx.controller[h] !== country || hx.owner[h] !== country) continue;
        const d = cap >= 0 ? distance(world.map, cap, h) : 0;
        if (d > bd || (d === bd && h > best)) {
          bd = d;
          best = h;
        }
      }
    if (best >= 0 && orderDemolish(world, country, best, 'building') === null) return true;
  }
  return false;
}

/** 戦場とそのとなりのマス (新しい工事を始めない) */
function nearBattles(world: World): Set<number> {
  const s = new Set<number>();
  const nb = new Int32Array(6);
  for (const b of world.battles) {
    s.add(b.hex);
    neighbors(world.map, b.hex, nb);
    for (const j of nb) if (j >= 0) s.add(j);
  }
  return s;
}

/** 戦争の相手と接する国境から 2 マス後ろの自国のマス (防御物の枠が空き)、首都に近い順に 20 まで */
function fortLine(world: World, country: number, hexes: number[], blocked: Set<number>): number[] {
  const hx = world.map.hex;
  const c = world.countries[country];
  const enemy = new Set(c.atWarWith);
  const nb = new Int32Array(6);
  const front = new Set<number>();
  for (const h of hexes) {
    neighbors(world.map, h, nb);
    for (const j of nb) if (j >= 0 && enemy.has(hx.controller[j])) front.add(h);
  }
  if (!front.size) return [];
  const ring1 = new Set<number>();
  for (const h of front) {
    neighbors(world.map, h, nb);
    for (const j of nb) if (j >= 0 && hx.controller[j] === country && !front.has(j)) ring1.add(j);
  }
  const out: number[] = [];
  const own = new Set(hexes);
  for (const h of hexes) {
    if (out.length >= FORT_BATCH) break;
    if (front.has(h) || ring1.has(h) || blocked.has(h) || hx.fort[h] || !own.has(h)) continue;
    neighbors(world.map, h, nb);
    if (![...nb].some((j) => ring1.has(j))) continue;
    if (world.buildJobs.some((j) => j.country === country && j.what === 'fort' && j.hex === h)) continue;
    out.push(h);
  }
  return out;
}

/** 弾薬の割合: 在庫が 30 日分 (前の列で戦う量) を切ったら 50%、足りれば 30% */
function aiAmmoShare(world: World, country: number): void {
  const c = world.countries[country];
  let use = 0;
  for (const u of world.units.values()) if (u.country === country) use += unitNeeds(u.type)[2];
  const target = (c.stock.ammo ?? 0) < use * RESERVE_DAYS ? AMMO_LOW : AMMO_NORMAL;
  const hx = world.map.hex;
  const arms = buildingId('armsFactory');
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.building[h] !== arms || hx.controller[h] !== country) continue;
      if ((c.ammoShare[h] ?? AMMO_NORMAL) !== target) setAmmoShare(world, country, h, target);
    }
}

/** 占領した鉄道 (壊れた辺) を 1 日 3 辺まで直す (自国が支配する 2 マスの辺、番号の小さい順) */
function aiFixRails(world: World, country: number): void {
  const hx = world.map.hex;
  const nb = new Int32Array(6);
  let n = 0;
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625 && n < RAIL_FIX_PER_DAY; i++) {
      const h = (cid << 10) + i;
      if (!hx.railDamage[h] || hx.controller[h] !== country) continue;
      neighbors(world.map, h, nb);
      for (let d = 0; d < 6 && n < RAIL_FIX_PER_DAY; d++) {
        const j = nb[d];
        if (j < h || !(hx.railDamage[h] & (1 << d))) continue;
        if (!canRailWork(world, country, h, j, true).ok) continue;
        if (orderRailWork(world, country, h, j, true) === null) n++;
      }
    }
}
