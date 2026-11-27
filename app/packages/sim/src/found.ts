// 簡単な建国 (STAGE1 1.5 章・S1-16)。建国できる場所、建国、引き継ぎ、歩いて開拓。
import { TERRAIN, found as F, fortsTable, stage2Tables, terrains, unitDefs, unitTypeByKey } from '@game/data';
import { SITE, colOf, distance, hexAt, neighbors, riverEdgeSize, rowOf } from './hex';
import { findPath } from './path';
import { unitNeeds } from './logistics';
import type { Changes } from './occupy';
import type { Country, World } from './state';
import { computeSupply } from './supply';
import { govField, govStabilityBase } from './politics';
import { addRelation } from './diplomacy';
import { bigCells, bigWork } from './shape';
import { colonySetOf, landmassOf } from './colony';
import { lanesOf, laneStrength } from './sealanes';
import { buildingId, economyDay, emptyLedger, emptyStock, manpowerCapOf, peopleOf } from './economy';
import {
  Occupancy,
  TICKS_PER_DAY,
  addLog,
  chunksControlledBy,
  isLandHex,
  isWaterHex,
  makeUnit,
  touchControl,
} from './world';

export type FoundCheck = { ok: true } | { ok: false; reason: string };

const nb = new Int32Array(6);

/** h から半径 r 以内のマス (自分を含む。近い順 → 番号の小さい順) */
export function hexesWithin(world: World, h: number, r: number): number[] {
  const seen = new Set<number>([h]);
  let ring = [h];
  const out = [h];
  for (let k = 0; k < r; k++) {
    const next: number[] = [];
    for (const x of ring) {
      neighbors(world.map, x, nb);
      for (let d = 0; d < 6; d++) {
        const n = nb[d];
        if (n >= 0 && !seen.has(n)) {
          seen.add(n);
          next.push(n);
        }
      }
    }
    next.sort((a, b) => a - b);
    out.push(...next);
    ring = next;
  }
  return out;
}

// ---- 段階 2 の建国 (S2-07、GAME_RULES 12 章、設計部 21:30・21:38) ----
const TERR_KEY: Record<string, number> = TERRAIN as unknown as Record<string, number>;
const CAPITAL_OK = new Set<number>(F.capitalTerrain.map((k) => TERR_KEY[k]));
const T = F.territory;

/** 付く領土: 首都から移動の重さの近い順に無主地の陸を 60 マス (同じ重さは番号の小さいマス)。
 * 海・湖・氷原・ほかの国のマス・大河 (太さ 3) の辺は越えない。首都から 8 マスまで。首都を含む */
export function foundTerritory(world: World, hex: number): number[] {
  const hx = world.map.hex;
  const free = (h: number) => isLandHex(world, h) && hx.owner[h] === 0 && hx.controller[h] === 0;
  if (!free(hex)) return [];
  // 小さな二分ヒープ (重さ → 番号の小さい順)。古くなった項目は取り出すときに飛ばす
  const heap: number[][] = [[0, hex]];
  const less = (a: number[], b: number[]) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  const push = (x: number[]) => {
    heap.push(x);
    for (let k = heap.length - 1; k > 0;) {
      const p = (k - 1) >> 1;
      if (!less(heap[k], heap[p])) break;
      [heap[k], heap[p]] = [heap[p], heap[k]];
      k = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let k = 0; ;) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        if (l < heap.length && less(heap[l], heap[m])) m = l;
        if (r < heap.length && less(heap[r], heap[m])) m = r;
        if (m === k) break;
        [heap[k], heap[m]] = [heap[m], heap[k]];
        k = m;
      }
    }
    return top;
  };
  const best = new Map<number, number>([[hex, 0]]);
  const done = new Set<number>();
  const out: number[] = [];
  const nb6 = new Int32Array(6);
  while (out.length < T.size && heap.length) {
    const [pc, pick] = pop();
    if (done.has(pick) || pc !== best.get(pick)) continue;
    done.add(pick);
    out.push(pick);
    neighbors(world.map, pick, nb6);
    for (let d = 0; d < 6; d++) {
      const n = nb6[d];
      if (n < 0 || done.has(n) || !free(n)) continue;
      if (distance(world.map, hex, n) > T.maxDistance) continue;
      if (riverEdgeSize(world.map, pick, d) === 3) continue;
      const c = pc + terrains[hx.terrain[n]].moveCost;
      if (c < (best.get(n) ?? Infinity)) {
        best.set(n, c);
        push([c, n]);
      }
    }
  }
  return out;
}

/** 建国できるか (12 章の条件)。画面の「明るい場所」もこの関数を使う */
export function canFoundAt(world: World, hex: number): FoundCheck {
  const hx = world.map.hex;
  if (!world.map.chunks.has(hex >> 10) || (hex & 1023) >= 625) return { ok: false, reason: '地図の外' };
  if (!isLandHex(world, hex)) return { ok: false, reason: '陸ではない' };
  if (hx.owner[hex] !== 0 || hx.controller[hex] !== 0) return { ok: false, reason: '無主地ではない' };
  if (!CAPITAL_OK.has(hx.terrain[hex]))
    return { ok: false, reason: '首都は平地・丘・森・密林・砂漠・凍土にしか置けない' };
  for (const c of world.countries) {
    if (!c || !c.alive || c.capital < 0) continue;
    if (distance(world.map, hex, c.capital) < F.capitalDistance)
      return { ok: false, reason: '他国の首都に近すぎる (30 マス以上離す)' };
  }
  for (const h of hexesWithin(world, hex, F.borderDistance - 1))
    if (hx.owner[h] !== 0 || hx.controller[h] !== 0)
      return { ok: false, reason: '他国の国境に近すぎる (5 マス以上離す)' };
  const n = foundTerritory(world, hex).length;
  if (n < T.min) return { ok: false, reason: `付けられる領土が ${n} マス (${T.min} マス以上要る)` };
  return { ok: true };
}

const coastalHex = (world: World, h: number) => {
  neighbors(world.map, h, nb);
  for (let d = 0; d < 6; d++) if (nb[d] >= 0 && isWaterHex(world, nb[d])) return true;
  return false;
};

/** 建国したときの領土と町の場所 (画面で薄く見せる用。建国そのものもこれを使う) */
export function foundingPlan(world: World, hex: number): { territory: number[]; towns: number[] } {
  const hx = world.map.hex;
  const territory = foundTerritory(world, hex);
  // 首都から 3 マス以上、平地 → 川沿い → 海沿いの順に点の高い所 (同点は番号の小さいマス)
  const cand = territory
    .filter((h) => {
      const d = distance(world.map, hex, h);
      return d >= T.townMinDistance && hx.terrain[h] !== TERRAIN.mountain && hx.terrain[h] !== TERRAIN.marsh;
    })
    .map((h) => ({
      h,
      s: (hx.terrain[h] === TERRAIN.plain ? 4 : 0) + (hx.river[h] ? 2 : 0) + (coastalHex(world, h) ? 1 : 0),
    }))
    .sort((a, b) => b.s - a.s || a.h - b.h);
  const towns: number[] = [];
  for (const { h } of cand) {
    if (towns.length >= 2) break;
    if (towns.some((t) => distance(world.map, t, h) < 3)) continue;
    towns.push(h);
  }
  // 港: 領土が海に面していれば、海沿いの町を 1 つ (なければ 2 つ目を海沿いの点の高い所に替える)
  if (territory.some((h) => coastalHex(world, h)) && !towns.some((h) => coastalHex(world, h))) {
    const port = cand.find(({ h }) => coastalHex(world, h) && !towns.includes(h));
    if (port) towns[Math.min(1, towns.length)] = port.h;
  }
  return { territory, towns };
}

/** 総合の力 (部隊の軽攻 + 重攻 × 兵力。ai の powerOf と同じ式) */
function powerOfUnits(world: World, country: number): number {
  let p = 0;
  for (const u of world.units.values()) {
    if (u.country !== country) continue;
    const d = unitDefs[u.type];
    p += Math.floor(((d.soft + d.hard) * u.strength) / 100000);
  }
  return p;
}
const KIT_POWER = F.kit.base.reduce(
  (a, k) => a + Math.floor((unitTypeByKey[k].soft + unitTypeByKey[k].hard) / 1),
  0,
);

/** 危なさ (21:30): 首都から陸の道 40 マス以内に領土がある国の総合の力の合計 ÷ はじめの 9 師団の力。
 * level 0 安全 (1 倍未満) / 1 普通 (3 倍まで) / 2 危ない (6 倍まで) / 3 とても危ない */
export function foundingDanger(world: World, hex: number): { level: number; name: string; ratio: number } {
  const hx = world.map.hex;
  const seen = new Set<number>([hex]);
  let ring = [hex];
  const near = new Set<number>();
  const nb6 = new Int32Array(6);
  for (let k = 0; k < F.danger.range && ring.length; k++) {
    const next: number[] = [];
    for (const x of ring) {
      neighbors(world.map, x, nb6);
      for (const n of nb6) {
        if (n < 0 || seen.has(n) || !isLandHex(world, n)) continue;
        seen.add(n);
        next.push(n);
        const o = hx.owner[n];
        if (o) near.add(o);
      }
    }
    ring = next;
  }
  let sum = 0;
  for (const o of [...near].sort((a, b) => a - b))
    if (world.countries[o]?.alive) sum += powerOfUnits(world, o);
  const ratio = KIT_POWER > 0 ? Math.floor((sum * 1000) / KIT_POWER) : 0;
  const lv = F.danger.levels;
  const level = ratio < lv[0] * 1000 ? 0 : ratio <= lv[1] * 1000 ? 1 : ratio <= lv[2] * 1000 ? 2 : 3;
  return { level, name: F.danger.names[level], ratio };
}

/** もらえる部隊と塹壕 (危なさで増える。画面の下見と建国で同じ) */
export function foundingKit(
  world: World,
  hex: number,
): { danger: ReturnType<typeof foundingDanger>; divisions: string[]; trenches: number[] } {
  const danger = foundingDanger(world, hex);
  const divisions = [...F.kit.base];
  if (danger.ratio > F.danger.levels[1] * 1000) divisions.push(...F.kit.over3);
  let trenches: number[] = [];
  if (danger.ratio > F.danger.levels[2] * 1000) {
    divisions.push(...F.kit.over6);
    if (F.kit.over6Trenches) trenches = [hex, ...foundingPlan(world, hex).towns];
  }
  return { danger, divisions, trenches };
}

const LAB_OK = new Set<number>([TERRAIN.plain, TERRAIN.hill, TERRAIN.forest]);
const WORKSHOP_OK = new Set<number>([TERRAIN.plain, TERRAIN.hill, TERRAIN.forest, TERRAIN.desert]);
const DEP_ORDER = [0, 1, 2, 3, 4, 5]; // 鉄 → 石炭 → 石油 → ゴム → アルミ
const HYDRO = 1 << 1;
/** 建国で自動で建つ物 (21:38): 軍需 1・民需 1・発電所 1・鉱山など最大 3・港 (海沿いの町)。決まった順 */
export function foundStartBuildings(world: World, hex: number): { hex: number; key: string }[] {
  const hx = world.map.hex;
  const { territory, towns } = foundingPlan(world, hex);
  const used = new Set<number>([hex, ...towns]);
  const inT = new Set(territory);
  const out: { hex: number; key: string }[] = [];
  const nb6 = new Int32Array(6);
  neighbors(world.map, hex, nb6);
  const score = (h: number) =>
    hx.terrain[h] === TERRAIN.plain
      ? 3
      : hx.terrain[h] === TERRAIN.hill
        ? 2
        : hx.terrain[h] === TERRAIN.forest
          ? 1
          : 0;
  // 首都のとなり (平地 → 丘 → 森、同点は番号の小さい方)。足りなければ首都に近い領土のマス
  const around = [...nb6].filter((h) => h >= 0 && inT.has(h)).sort((a, b) => score(b) - score(a) || a - b);
  const rest = territory.filter((h) => !around.includes(h));
  const nextFree = () => {
    for (const h of [...around, ...rest]) if (!used.has(h)) return h;
    return -1;
  };
  const take = (key: string, h: number) => {
    if (h < 0) return;
    used.add(h);
    out.push({ hex: h, key });
  };
  take('armsFactory', nextFree());
  take('civFactory', nextFree());
  // 研究所 1 (22:46): 首都のとなりの、民需工場の次に点の高いマス (平地・丘・森)
  {
    const lab = [...around, ...rest].find((h) => !used.has(h) && LAB_OK.has(hx.terrain[h]));
    if (lab !== undefined) take('lab', lab);
  }
  // 作業所 1 (23:05、GAME_RULES 12 章): 研究所の次に点の高いマス (平地・丘・森・砂漠)
  {
    const ws = [...around, ...rest].find((h) => !used.has(h) && WORKSHOP_OK.has(hx.terrain[h]));
    if (ws !== undefined) take('workshop', ws);
  }
  const hydro = territory.find((h) => !used.has(h) && hx.flags[h] & HYDRO);
  if (hydro !== undefined) take('powerHydro', hydro);
  else take('powerThermal', nextFree());
  const deps = territory
    .filter((h) => !used.has(h) && hx.deposit[h] & 7 && !(hx.deposit[h] & (1 << 5)))
    .sort(
      (a, b) =>
        ((hx.deposit[b] >> 3) & 3) - ((hx.deposit[a] >> 3) & 3) ||
        DEP_ORDER[hx.deposit[a] & 7] - DEP_ORDER[hx.deposit[b] & 7] ||
        a - b,
    )
    .slice(0, F.startMines);
  for (const h of deps) take('extractor', h);
  const portTown = towns.find((t) => coastalHex(world, t));
  if (portTown !== undefined) out.push({ hex: portTown, key: 'port' });
  return out;
}

/** 首都から to まで、自国 id のマスを通る道路の辺を引く */
function roadTo(world: World, id: number, from: number, to: number): void {
  const hx = world.map.hex;
  const p = findPath(world.map, from, to, (_f, t) => (hx.owner[t] === id ? 1000 : -1), 1000, 5000);
  if (!p) return;
  let prev = from;
  for (const h of p) {
    neighbors(world.map, prev, nb);
    for (let d = 0; d < 6; d++)
      if (nb[d] === h) {
        hx.roads[prev] |= 1 << d;
        hx.roads[h] |= 1 << ((d + 3) % 6);
      }
    if (hx.infra[prev] < 1) hx.infra[prev] = 1;
    if (hx.infra[h] < 1) hx.infra[h] = 1;
    prev = h;
  }
}

export type FoundLook = {
  gov?: string;
  flag?: { shape: number; colors: number[]; emblem: number };
  leader?: { name: string; face: number[] };
};

/** 旗・指導者・政治の形を確かめる (理由。null = よい) */
export function checkFoundLook(look: FoundLook): string | null {
  if (look.gov !== undefined && !F.govs.includes(look.gov)) return '政治の仕組みがない';
  const f = look.flag;
  if (f) {
    const int = (x: unknown, n: number) => Number.isInteger(x) && (x as number) >= 0 && (x as number) < n;
    if (!int(f.shape, F.flag.shapes) || !int(f.emblem, F.flag.emblems)) return '旗の形・紋章がない';
    if (
      !Array.isArray(f.colors) ||
      f.colors.length !== F.flag.colors ||
      !f.colors.every((c) => int(c, F.flag.colorChoices))
    )
      return '旗の色は 3 つ (32 色から)';
  }
  const l = look.leader;
  if (l) {
    const n = [...String(l.name).trim()].length;
    if (n < F.leader.nameMin || n > F.leader.nameMax)
      return `指導者の名前は ${F.leader.nameMin}〜${F.leader.nameMax} 字`;
    if (
      !Array.isArray(l.face) ||
      l.face.length !== F.leader.faceParts ||
      !l.face.every((x) => Number.isInteger(x) && x >= 0 && x < F.leader.faceChoices)
    )
      return '顔の部品の番号がちがう';
  }
  return null;
}

/** 建国 (命令 foundCountry の中身)。条件は呼ぶ前に canFoundAt で確かめる */
export function foundCountry(
  world: World,
  occ: Occupancy,
  hex: number,
  name: string,
  color: number,
  capitalName: string,
  ch: Changes,
  look: FoundLook = {},
): Country {
  const hx = world.map.hex;
  const id = world.countries.length;
  const { territory, towns } = foundingPlan(world, hex);
  const kit = foundingKit(world, hex);
  const buildings = foundStartBuildings(world, hex);
  for (const h of territory) {
    hx.owner[h] = id;
    hx.controller[h] = id;
    ch.hexes.add(h);
  }
  touchControl(world);
  hx.site[hex] = SITE.capital;
  for (const t of towns) hx.site[t] = SITE.town;
  // 自動で建つ物 (建て終わった形) と道路
  for (const b of buildings) hx.building[b.hex] = buildingId(b.key);
  for (const t of [...towns, ...buildings.map((b) => b.hex)]) if (t !== hex) roadTo(world, id, hex, t);
  for (const t of kit.trenches) {
    const f = stage2Tables.forts.find((x) => x.key === 'trench')!;
    hx.fort[t] = f.id;
    hx.fortHp[t] = f.hp * fortsTable.hpScale;
  }
  const c: Country = {
    id,
    key: '',
    name,
    color,
    capital: hex,
    capitalName,
    isPlayer: true,
    alive: true,
    personality: { aggression: 5, caution: 5 },
    atWarWith: [],
    reinforceDays: 0,
    startCities: 1,
    foundedTick: world.tick,
    protectedUntilTick: world.tick + F.protectionDays * TICKS_PER_DAY,
    warStartTick: {},
    reinforceTimers: {},
    capitalHeldSince: -1,
    warLineShift: 0,
    noWarUntil: {},
    colonized: { day: -1, count: 0 },
    stock: emptyStock(),
    ledger: emptyLedger(),
    popGrowth: 0,
    gov: look.gov ?? 'democracy',
    ammoShare: {},
    stability: govStabilityBase({ gov: look.gov ?? 'democracy' } as Country), // 70 + 政治の差 (立憲 80・軍政 60。S5-06)
    warWeariness: 0,
    ...(look.flag
      ? { flag: { shape: look.flag.shape, colors: [...look.flag.colors], emblem: look.flag.emblem } }
      : {}),
    ...(look.leader
      ? { leader: { name: String(look.leader.name).trim(), face: [...look.leader.face] } }
      : {}),
  };
  world.countries.push(c);
  // 建国のときのほかの国との関係 (S5-06: 立憲君主制 +10・独裁制 −20・軍政 −10。0 なら何もしない)
  const rel0 = Math.round(govField(c, 'startRelation') * 1000);
  if (rel0)
    for (const o of world.countries)
      if (o && o.id !== id && o.alive && !o.rebel) addRelation(world, id, o.id, rel0);
  // はじめの持ち物 (RC-29)。火力だけで石炭の産地がなければ石炭 +1,000、産地がなければ鉄 +500
  for (const [k, v] of Object.entries(F.startStock)) c.stock[k] = v * 1000;
  // 石炭の鉱山が建ったか (産地があっても、量の多い順の 3 つに入らなければ掘らない)
  const hasCoal = buildings.some((b) => b.key === 'extractor' && (hx.deposit[b.hex] & 7) === 2);
  const hasDep = territory.some((h) => hx.deposit[h] & 7 && !(hx.deposit[h] & (1 << 5)));
  if (buildings.some((b) => b.key === 'powerThermal') && !hasCoal)
    c.stock.coal += F.startStockExtra.coalIfThermalNoCoal * 1000;
  if (!hasDep) c.stock.iron += F.startStockExtra.ironIfNoDeposit * 1000;
  c.stock.manpower = manpowerCapOf(peopleOf(world, id), c.gov) * 1000;
  // 食料 (DQ24、17 章のもとからある国と同じ形): 180 日分の食べる量を下限に、足りない所はさらに 1 年分の不足を足す
  {
    const keep = { stock: { ...c.stock }, pop: c.popGrowth };
    const L = economyDay(world, id); // 試しに 1 日だけ計算して、取れ高と食べる量を見る (帳簿は戻す)
    c.stock = keep.stock;
    c.popGrowth = keep.pop;
    c.ledger = emptyLedger();
    // 付いてくる部隊の糧食 (S2-06、7-2) も食べる量に入れる
    const army = world.logistics
      ? kit.divisions.reduce((a, k) => a + unitNeeds(unitTypeByKey[k].id)[0], 0)
      : 0;
    const eat = (L.out.food ?? 0) + army;
    const short = Math.max(0, eat - (L.in.food ?? 0));
    c.stock.food = Math.max(c.stock.food, eat * F.startFoodMinDays) + short * 365;
  }
  // 部隊: 首都に歩兵・砲兵・対戦車、町に山岳・自動車化・中戦車 (町がなければ首都)
  const place = (key: string, h: number) => {
    const u = makeUnit(world, id, unitTypeByKey[key].id, h);
    u.upkeepFreeUntil = c.protectedUntilTick; // はじめの部隊は保護のあいだ維持なし (DQ27 のおすすめ。PRD-06)
    world.units.set(u.id, u);
    occ.add(h, u.id);
    ch.chunks.add(h >> 10);
  };
  const toTown = new Set(['mountain', 'motorized', 'mediumTank']);
  let k = 0;
  for (const key of kit.divisions)
    place(key, toTown.has(key) && towns.length ? towns[k++ % towns.length] : hex);
  computeSupply(world, id);
  addLog(world, 'founded', [id], hex, `${name}、${capitalName}を首都として建国を宣言。`);
  return c;
}

/** 引き継げる国 (コンピューターの国のうち、マス数が下から半分) */
export function takeOverCandidates(world: World): number[] {
  const sizes: { id: number; n: number }[] = [];
  for (const c of world.countries) {
    if (!c || !c.alive || c.isPlayer) continue;
    let n = 0;
    const hx = world.map.hex;
    for (const cid of chunksControlledBy(world, c.id))
      for (let i = 0; i < 625; i++) {
        const h = (cid << 10) + i;
        if (hx.controller[h] === c.id && hx.terrain[h] !== TERRAIN.highMountain) n++; // 高山は数えない
      }
    sizes.push({ id: c.id, n });
  }
  sizes.sort((a, b) => a.n - b.n || a.id - b.id);
  return sizes.slice(0, Math.ceil(sizes.length / 2)).map((s) => s.id);
}

/**
 * 歩いて開拓: 自国の部隊が無主地のマスに 24 刻みとどまると、そのマスは自国になる (自国のマスとつながっている所だけ)。
 * 1 国が 1 日に開拓できるのは 6 マス (コンピューターは 2 マス) まで。国の順 → マスの番号の小さい順。毎刻み呼ぶ。
 */
/**
 * 部隊で取る (11/13 01:1x・01:2x 設計部、GAME_RULES 12 章「部隊で取る」)。毎刻み、移動のあと:
 * - 無主地の都市・町 (の跡) でない陸のマスに、戦っていない陸の部隊がいれば、その刻みに自国 (となりの無主地も同じ条件で)
 * - 取らない: ほかの国のマスのとなり、まだ建国されていない候補地のまわり 15 マス。自国とつながっていなくてよい (飛び地)
 * - 1 日の上限 = floor(40 × 500 ÷ max(500, 領土のマス数))、最低 2 (飛び地は半分で数える)。部隊の番号 → 入ったマス → となりの順
 * - 無主地の都市・町のマスは前のまま 24 刻みとどまると取る。お金の開拓とは別に数える。費用なし
 */
/**
 * 建国の候補地の決まり (まわり 15 マスは部隊で取らない) を外した島か (11/17 ユーザー「この島だけ外す」、found.json walkClaimFreeIslands)。
 * 挙げたマスと同じ陸のまとまりなら true
 */
export function siteGapFree(world: World, h: number): boolean {
  const list = F.walkClaimFreeIslands as number[][];
  if (!list.length) return false;
  const land = landmassOf(world);
  const id = land[h];
  if (id < 0) return false;
  for (const [c, r] of list) {
    const x = hexAt(world.map, c, r);
    if (x >= 0 && land[x] === id) return true;
  }
  return false;
}

export function colonize(world: World, ch: Changes, inBattle?: Set<number>): void {
  const hx = world.map.hex;
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  const sites = world.foundingSites
    .filter((s) => hx.owner[s.hex] === 0 && hx.controller[s.hex] === 0)
    .map((s) => s.hex);
  const free = (h: number) => h >= 0 && hx.owner[h] === 0 && hx.controller[h] === 0 && isLandHex(world, h);
  const banned = (country: number, h: number) => {
    neighbors(world.map, h, nb);
    for (let d = 0; d < 6; d++) {
      const x = nb[d];
      if (x < 0) continue;
      const o = hx.owner[x] || hx.controller[x];
      if (o && o !== country) return true;
    }
    return !siteGapFree(world, h) && sites.some((s) => distance(world.map, s, h) <= F.walkClaimSiteGap);
  };
  const units = [...world.units.values()].sort((a, b) => a.id - b.id);
  for (const u of units) {
    if (u.atSea || unitDefs[u.type].domain !== 'land' || inBattle?.has(u.id)) continue;
    const h = u.hex;
    if (!free(h)) continue;
    const c = world.countries[u.country];
    if (!c || !c.alive || c.rebel) continue;
    if (hx.site[h] !== SITE.none) {
      // 無主地の町・都市の跡は 24 刻みとどまる (前のまま)
      if (u.stillTicks < TICKS_PER_DAY || banned(u.country, h)) continue;
      if (!claimOk(world, c, day)) continue;
      take(world, c, h, ch);
      continue;
    }
    if (banned(u.country, h) || !claimOk(world, c, day)) continue;
    take(world, c, h, ch);
    if (!F.walkClaimNeighbors) continue;
    neighbors(world.map, h, nb);
    const around = [...nb].filter((x) => free(x) && hx.site[x] === SITE.none).sort((a, b) => a - b);
    for (const x of around) {
      if (banned(u.country, x)) continue;
      if (!claimOk(world, c, day)) break;
      take(world, c, x, ch);
    }
  }
}

/** 部隊で取れる無主地か (都市・町の跡でない陸、ほかの国のとなりでない、まだ建国されていない候補地から 15 マスより遠い) */
export function claimable(world: World, country: number, h: number): boolean {
  const hx = world.map.hex;
  if (
    h < 0 ||
    hx.owner[h] !== 0 ||
    hx.controller[h] !== 0 ||
    !isLandHex(world, h) ||
    hx.site[h] !== SITE.none
  )
    return false;
  neighbors(world.map, h, nb);
  for (let d = 0; d < 6; d++) {
    const x = nb[d];
    if (x < 0) continue;
    const o = hx.owner[x] || hx.controller[x];
    if (o && o !== country) return false;
  }
  if (siteGapFree(world, h)) return true; // 決まりを外した島 (11/17)
  for (const s of world.foundingSites)
    if (
      hx.owner[s.hex] === 0 &&
      hx.controller[s.hex] === 0 &&
      distance(world.map, s.hex, h) <= F.walkClaimSiteGap
    )
      return false;
  return true;
}

/** きょうの部隊で取る数と上限 (帳簿・任務の様子) */
export function walkClaimToday(world: World, country: number): { count: number; cap: number } {
  const c = world.countries[country];
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  if (c.walked && c.walked.day === day) return { count: c.walked.count, cap: c.walked.cap };
  return { count: 0, cap: walkClaimCap(world, country) };
}

function take(world: World, c: Country, h: number, ch: Changes): void {
  const hx = world.map.hex;
  hx.owner[h] = c.id;
  hx.controller[h] = c.id;
  ch.hexes.add(h);
  touchControl(world);
  c.walked!.count++;
}

/** きょう、まだ部隊で取れるか (上限は国の 1 日のはじめの領土で決める) */
function claimOk(world: World, c: Country, day: number): boolean {
  if (!c.walked || c.walked.day !== day) c.walked = { day, count: 0, cap: walkClaimCap(world, c.id) };
  return c.walked.count < c.walked.cap;
}

/** 部隊で取る 1 日の上限 (領土のマス数。飛び地は半分。人の国は walkClaimPlayerMul 倍) */
export function walkClaimCap(world: World, country: number): number {
  const hx = world.map.hex;
  let n = 0;
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) if (hx.owner[(cid << 10) + i] === country) n++;
  const ex = world.countries[country].exclave?.length ?? 0;
  n -= Math.ceil(ex / 2);
  // 人の国は 10 倍 (11/17 ユーザー「開拓の手伝い大幅強化」。found.json walkClaimPlayerMul)
  const mul = world.countries[country].isPlayer ? F.walkClaimPlayerMul : 1;
  return Math.max(
    F.walkClaimMin * mul,
    Math.floor((F.walkClaimPerDay * mul * F.walkClaimRef) / Math.max(F.walkClaimRef, n)),
  );
}

/**
 * 飛び地を決める (国の 1 日の区切り。11/13 01:2x): 首都から自国の陸のマスを陸の辺でたどった所が本土。
 * つながらないまとまりは飛び地。ただし 切れていない自国の海の道 (11/16、sealanes.ts) で本土とつながるまとまりは本土扱い
 * (線が敵の艦で切れると飛び地にもどる)。空港も (11/14: まとまりにも本土にも使える自国の空港があれば本土扱い。部隊の補給は陸と海の道のまま)
 */
export function exclaveDay(world: World, country: number): void {
  const c = world.countries[country];
  const hx = world.map.hex;
  const own: number[] = [];
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.owner[h] === country && hx.controller[h] === country && isLandHex(world, h)) own.push(h);
    }
  const set = new Set(own);
  const seen = new Set<number>();
  const comp = (start: number): number[] => {
    const out = [start];
    seen.add(start);
    for (let k = 0; k < out.length; k++) {
      neighbors(world.map, out[k], nb);
      for (const x of nb)
        if (x >= 0 && set.has(x) && !seen.has(x)) {
          seen.add(x);
          out.push(x);
        }
    }
    return out;
  };
  // 使える自国の空港 (11/14 ユーザー「飛行場とかいける？」→「置いて」): 3 マスとも自国が持ち・支配し、全部は壊れていない物の起点
  const air = new Set<number>();
  for (const b of world.bigBuildings) {
    if (b.key !== 'airport') continue;
    const hs = bigCells(world, b);
    if (hs.every((h) => h >= 0 && set.has(h)) && bigWork(world, b, country) > 0) air.add(b.hex);
  }
  const main = set.has(c.capital) ? comp(c.capital) : [];
  const mainAir = main.some((h) => air.has(h));
  // まとまりごとに番号 (本土 = 0)。海の道 (11/16): 切れていない自国の線でつながったまとまりは本土扱い
  const parts: number[][] = [main];
  const partOf = new Map<number, number>();
  for (const h of main) partOf.set(h, 0);
  for (const h of own) {
    if (seen.has(h)) continue;
    const part = comp(h);
    for (const x of part) partOf.set(x, parts.length);
    parts.push(part);
  }
  const linked = new Uint8Array(parts.length);
  if (main.length) linked[0] = 1;
  // 空港 (11/14): 本土と飛び地の両方に使える空港があれば本土扱い
  if (mainAir) for (let k = 1; k < parts.length; k++) if (parts[k].some((x) => air.has(x))) linked[k] = 1;
  const edges: [number, number][] = [];
  for (const l of lanesOf(world, country)) {
    if (l.partner !== country) continue;
    const a = partOf.get(l.from);
    const b = partOf.get(l.to);
    if (a === undefined || b === undefined || a === b || laneStrength(world, country, l) <= 0) continue;
    edges.push([a, b]);
  }
  for (let changed = true; changed;) {
    changed = false;
    for (const [a, b] of edges)
      if (linked[a] !== linked[b]) {
        linked[a] = linked[b] = 1;
        changed = true;
      }
  }
  const ex: number[] = [];
  // 植民地 (STAGE6 S6-05) のマスは飛び地にしない (植民地の決まりで数える)
  const col = world.colonies?.list.length ? colonySetOf(world, country) : null;
  for (let k = 1; k < parts.length; k++)
    if (!linked[k]) for (const x of parts[k]) if (!col?.has(x)) ex.push(x);
  if (ex.length) c.exclave = ex.sort((a, b) => a - b);
  else delete c.exclave;
}

/** 建国できるマスの印 (マスの番号で引く。1 = できる)。地図に重ねる用。全マスを 1 回で */
export function foundableMask(world: World): Uint8Array {
  const n = world.map.capacity << 10;
  const out = new Uint8Array(n);
  const hx = world.map.hex;
  const ids = [...world.map.chunks.keys()].sort((a, b) => a - b);
  // canFoundAt と同じ条件を、国境からの距離だけ先にまとめて測って速くする (多始点の幅優先、4 マスまで)
  const near = new Uint8Array(n).fill(255);
  let ring: number[] = [];
  for (const cid of ids)
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.owner[h] !== 0 || hx.controller[h] !== 0) {
        near[h] = 0;
        ring.push(h);
      }
    }
  const nb6 = new Int32Array(6);
  for (let d = 1; d < F.borderDistance && ring.length; d++) {
    const next: number[] = [];
    for (const x of ring) {
      neighbors(world.map, x, nb6);
      for (const y of nb6)
        if (y >= 0 && near[y] === 255) {
          near[y] = d;
          next.push(y);
        }
    }
    ring = next;
  }
  // 首都から 30 マスも多始点の幅優先 1 回 (11/13 設計部 6ba18fa の 7。重さを 1 秒以内に)
  const capNear = new Uint8Array(n);
  ring = world.countries.filter((c) => c && c.alive && c.capital >= 0).map((c) => c.capital);
  for (const h of ring) capNear[h] = 1;
  for (let d = 1; d < F.capitalDistance && ring.length; d++) {
    const next: number[] = [];
    for (const x of ring) {
      neighbors(world.map, x, nb6);
      for (const y of nb6)
        if (y >= 0 && !capNear[y]) {
          capNear[y] = 1;
          next.push(y);
        }
    }
    ring = next;
  }
  // 40 マスの確かめは 3 マスおきの格子の点だけ (画面の印もその点。押したマスは canFoundAt がそのつど正しく確かめる)
  for (const cid of ids)
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (colOf(world.map, h) % 3 || rowOf(world.map, h) % 3) continue;
      if (near[h] !== 255 || capNear[h] || !CAPITAL_OK.has(hx.terrain[h]) || !isLandHex(world, h)) continue;
      if (foundTerritory(world, h).length >= T.min) out[h] = 1;
    }
  return out;
}

/**
 * 建国できる場所の数 (11/13 設計部 6ba18fa の 7): 建国できるマスを番号の小さい順に選び、選んだマスから 30 マス以内を除いてくり返した数。
 * limit まで数えたら止める (地図の広がりの条件は 8 より少ないか)
 */
export function foundableSites(world: World, limit = 1000, mask = foundableMask(world)): number {
  const chosen: number[] = [];
  for (let h = 0; h < mask.length && chosen.length < limit; h++) {
    if (!mask[h]) continue;
    if (chosen.some((c) => distance(world.map, c, h) < F.capitalDistance)) continue;
    chosen.push(h);
  }
  return chosen.length;
}

/** 建国の色 32 色と、使えるか (ほかの国と同じ・似すぎた色は使えない) */
export function foundColors(world: World, except = 0): { color: number; ok: boolean }[] {
  return F.colors.map((s) => {
    const color = parseInt(s.slice(1), 16);
    let ok = true;
    for (const c of world.countries) {
      if (!c || !c.alive || c.id === except) continue;
      const d =
        Math.abs(((c.color >> 16) & 255) - ((color >> 16) & 255)) +
        Math.abs(((c.color >> 8) & 255) - ((color >> 8) & 255)) +
        Math.abs((c.color & 255) - (color & 255));
      if (d < F.colorMinDiff) ok = false;
    }
    return { color, ok };
  });
}
