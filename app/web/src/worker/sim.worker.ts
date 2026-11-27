// sim を回す Worker (STAGE1 S1-07)。画面とは protocol.ts の形だけでやりとりする。
// 時計は Worker が持ち、sim には step(world, commands) で「1 刻み進めて」とだけ言う (sim は時計を読まない)。
/// <reference lib="webworker" />
import {
  acceptCommands,
  resistView,
  cannotMoveCapital,
  placeNameOf as simPlaceName,
  foundableMask,
  foundColors,
  moveFraction,
  unitCapOf,
  canFoundAt,
  cannotDeclareWar,
  foundingPlan,
  foundingKit,
  foundStartBuildings,
  takeOverCandidates,
  dateOf,
  deserialize,
  SaveVersionError,
  SAVE_VERSION,
  serialize,
  saveSize,
  stateHash,
  battleNumbers,
  chunkOf,
  b2,
  makeUnit,
  buildingId,
  neighbors,
  colOf,
  rowOf,
  shapeCells,
  shapeOf,
  SHAPE_ROTS,
  canBuildAt,
  walkClaimToday,
  canBuildFort,
  productionQueue,
  productionEstimate,
  buildOptions,
  fortOptions,
  buildQueue,
  ledger as simLedger,
  rankOf,
  cannotTrain,
  supplyOf,
  stepCost,
  isLandHex,
  directionTo,
  neighbor,
  distance,
  hexToPixel,
  pixelToHex,
  planEdges,
  planBuildMany,
  labMulOf,
  rushExtra,
  cancelRefund,
  bigCells,
  canRailWork,
  depotsOf,
  depotSpots,
  unitNeeds,
  armyUpkeepOf,
  workshopMulOf,
  Occupancy,
  insertChunkColumns,
  prepareWorld,
  step,
  TICKS_PER_DAY,
  researchView,
  policyViewDaily,
  restartBlock,
  ownersOf,
  diffOwners,
  applyDiff,
  replayDays,
  headlineAt,
  visibleBattles,
  watchtowerRadius,
  hasTech,
  wmdPublicCount,
  wmdHeavyPublic,
  wmdHeavyView,
  wmdOf,
  wmdMax,
  cannotBuildWmd,
  cannotLaunchWmd,
  wasteShare,
  delegateStatus,
  autoColonizeView,
  buildEditions,
  worldHistory,
  nationHistory,
  visibleHexes,
  unitVisibleTo,
  shipsView,
  seaLanesView,
  seaLanesDay,
  airLanesView,
  airLanesDay,
  seaZonesView,
  laneThreat,
  touchControl,
  lanePath,
  wingsView,
  airControl,
  airFightsView,
  orbitView,
  orbitStockOf,
  researchOf,
  satellitesPublic,
  icbmsInFlight,
  visibleShips,
  TECH_BY_KEY,
  designsOf,
  designPreview,
  producibleModels,
  cannotRefit,
  refitTarget,
  defOf,
  unitsInBattles,
  type CommandEnvelope,
  type LogEntry,
  type MapLayout,
  type Unit,
  type World,
  cycleView,
  eventsView,
  straitsView,
} from '@game/sim';
import { generateStrip, generateWorldFromData, gunzip } from '@game/worldgen';
import mapUrl from '@game/data/world/map.bin.gz?url';
import type { BattleInfo, BattleView, BuildPace, CountryView, FoundSpotLook, FromWorker, LedgerView, MapFields, ToWorker, TraceMode, TracePlan, UiCommand, UnitInfo } from './protocol';
import { CHUNK_STRIDE, SIM_COMMANDS } from './protocol';
import { MS_PER_TICK_AT_X1 } from '../ui/calendar';
import { buildingPlan } from '../ui/buildPlan';
import { getSave, latestMeta, markBad, putSave, type SaveSlot } from './saveStore';
import { wallBitsForChunks } from './walls';
import { armyList } from './armyList';
import { shadeByHex } from './shade';
import { buildMarketView, resetMarketMemory, trackResources } from './market';
import { aidRouteCheck, buildDiploView, diploCheck } from './diplo';
import { wmdTable, designTable, buildingsTable, fortsTable, logisticsTable, plain, resourcesTable, stage2Tables, unitDefs } from '@game/data';

const post = (m: FromWorker, transfer: Transferable[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, transfer);

let world: World | undefined;
/** 遊ぶ人の国 (0 = まだない) */
let player = 0;
/** 画面が見ている区画 (部隊を送る範囲) */
let viewChunks = new Set<number>();
/** 次の刻みに渡す命令 */
let pending: CommandEnvelope[] = [];
let seq = 0;

// 部隊を描く寄り具合 (UnitLayer の MIN_HEX_PX_FOR_UNITS と同じ)
const UNIT_HEX_PX = 5; // 5〜9 px は点で出す (見た目部 13 章)

// ---------------------------------------------------------------- 送る形に直す

function mapFields(l: MapLayout): MapFields {
  // 写しを作って渡す (Worker の中の配列は sim が使い続けるため)
  return {
    terrain: l.hex.terrain.slice(),
    river: l.hex.river.slice(),
    riverSize: l.hex.riverSize.slice(),
    site: l.hex.site.slice(),
    roads: l.hex.roads.slice(),
    rails: l.hex.rails.slice(),
    owner: l.hex.owner.slice(),
    controller: l.hex.controller.slice(),
    shade: shadeFor(l),
  };
}

/** 高さの陰と海の深さ (地図を作った / 読んだときに 1 回だけ作る。見た目だけ) */
let shadeCache: { layout: MapLayout; v: Uint8Array } | undefined;
function shadeFor(l: MapLayout): Uint8Array {
  const n = l.hex.terrain.length;
  if (shadeCache && shadeCache.layout === l && shadeCache.v.length < n) {
    // 地図を広げた (開発用): 元のマスの値はそのまま、足した帯は平ら
    const full = new Uint8Array(n).fill(8);
    full.set(shadeCache.v);
    shadeCache = { layout: l, v: full };
  }
  if (!shadeCache || shadeCache.layout !== l) {
    const v = mapBytes ? shadeByHex(mapBytes, l) : new Uint8Array(n).fill(8);
    const full = new Uint8Array(n).fill(8);
    full.set(v.subarray(0, Math.min(n, v.length)));
    shadeCache = { layout: l, v: full };
  }
  return shadeCache.v.slice();
}

function countryViews(w: World): CountryView[] {
  return w.countries
    .filter((c) => c)
    .map((c) => ({
      id: c.id,
      name: c.name,
      color: c.color,
      capital: c.capital,
      capitalName: c.capitalName,
      isPlayer: c.isPlayer,
      alive: c.alive,
      atWarWith: [...c.atWarWith],
      capitalHeldSince: c.capitalHeldSince,
      protectedUntilTick: c.protectedUntilTick,
      wmd: wmdPublicCount(w, c.id),
      wmdHeavy: wmdHeavyPublic(w, c.id),
      ...(c.flag ? { flag: { shape: c.flag.shape, colors: [...c.flag.colors], emblem: c.flag.emblem } } : {}),
      ...(c.leader ? { leader: { name: c.leader.name, face: [...c.leader.face] } } : {}),
    }));
}

/** 世界づくり部の地図 (gzip を解いたバイト列)。新しい世界のたびに読み直さない */
let mapBytes: Uint8Array | undefined;
async function worldMapBytes(): Promise<Uint8Array> {
  if (mapBytes) return mapBytes;
  const url = new URL(mapUrl, self.location.href);
  let res: Response;
  try {
    res = await fetch(url);
  } catch (e) {
    throw new Error(`地図のデータを読めない (${url.pathname}: ${e instanceof Error ? e.message : String(e)})`, { cause: e });
  }
  if (!res.ok) throw new Error(`地図のデータを読めない (${res.status})`);
  const raw = new Uint8Array(await res.arrayBuffer());
  // 置き場所によっては、ブラウザが gzip を解いた状態で届く (開発用の画面は Content-Encoding: gzip を付ける)。
  // 先頭が gzip の印 (1f 8b) のときだけ解く
  mapBytes = raw[0] === 0x1f && raw[1] === 0x8b ? await gunzip(raw) : raw;
  return mapBytes;
}

/** いまのはやさ (マス/日 ×1000)。sim の moveUnits と同じ考え: 1 歩の日数 = 重さ ÷ 速さ、鉄道・海は決まった数 */
function paceOf(w: World, u: Unit, next: number): UnitInfo['pace'] {
  const speed = unitDefs[u.type]?.speed ?? 1000;
  const M = plain.moveSpeedMul; // 速さの倍率 (11/19 から 6。sim と同じ)
  if (u.atSea) return { min: plain.seaHexesPerDay * 1000 * M, max: plain.seaHexesPerDay * 1000 * M, via: 'sea' };
  const one = (to: number, dir: number): { v: number; via: 'rail' | 'road' | 'none' } | undefined => {
    if (!isLandHex(w, to)) return undefined;
    if (w.map.hex.rails[u.hex] & (1 << dir)) return { v: plain.railHexesPerDay * 1000 * M, via: 'rail' };
    const c = stepCost(w, u.type, u.hex, to, dir);
    if (c <= 0) return undefined;
    return { v: Math.floor((speed * 1000 * M) / c), via: w.map.hex.roads[u.hex] & (1 << dir) ? 'road' : 'none' };
  };
  if (next >= 0) {
    const d = directionTo(w.map, u.hex, next);
    const p = d >= 0 ? one(next, d) : undefined;
    if (p) return { min: p.v, max: p.v, via: p.via };
  }
  let min = Infinity, max = 0;
  let via: 'rail' | 'road' | 'none' = 'none';
  for (let d = 0; d < 6; d++) {
    const n = neighbor(w.map, u.hex, d);
    const p = n >= 0 ? one(n, d) : undefined;
    if (!p) continue;
    min = Math.min(min, p.v);
    if (p.v > max) {
      max = p.v;
      via = p.via;
    }
  }
  return max > 0 ? { min, max, via } : undefined;
}

function unitInfo(w: World, u: Unit): UnitInfo {
  const o = u.order;
  const next = u.path.length ? u.path[0] : -1;
  const progress = next >= 0 ? moveFraction(w, u) / 1000 : 0;
  const mine = u.country === player;
  const need = mine ? unitNeeds(u.type) : undefined;
  const days = (have: number | undefined, per: number) => (per <= 0 ? -1 : Math.floor((have ?? per * 20) / per));
  return {
    parts: mine ? { food: u.supplyFood, fuel: need![1] > 0 ? u.supplyFuel : -1, ammo: u.supplyAmmo } : undefined,
    carryDays: need ? { food: days(u.carry?.food, need[0]), fuel: days(u.carry?.fuel, need[1]), ammo: days(u.carry?.ammo, need[2]) } : undefined,
    halted: mine ? u.halted : undefined,
    delegate: mine && u.delegate ? { ...u.delegate, status: delegateStatus(w, u) } : undefined,
    unreached: mine && isLandHex(w, u.hex) && w.supply[u.hex] < 50 ? true : undefined,
    path: u.country === player && u.path.length ? u.path.slice(0, 400) : undefined,
    pace: paceOf(w, u, next),
    rank: rankOf(u.exp),
    exp: u.country === player ? u.exp : undefined,
    training: u.country === player ? u.training : undefined,
    trainBlock: u.country === player ? cannotTrain(w, u) : undefined,
    supplyMul: supplyOf(w, u) * 10,
    supply: Math.min(u.supplyFood, u.supplyFuel, u.supplyAmmo),
    regrouping: u.regroupUntil > w.tick,
    volunteer: u.volunteer?.owner,
    id: u.id,
    country: u.country,
    type: u.type,
    hex: u.hex,
    strength: u.strength,
    org: u.org,
    order: o.kind,
    target: o.kind === 'idle' || o.kind === 'hold' ? -1 : o.target,
    next,
    progress,
    atSea: u.atSea,
  };
}

function sendMap(reason: 'new' | 'grow' | 'load', ms: number): void {
  if (!world) return;
  lastBigKey = '';
  const layout = world.map;
  const fields = mapFields(layout);
  post(
    {
      type: 'map',
      reason,
      seed: world.seed,
      columnOrder: [...layout.columnOrder],
      rows: layout.rows,
      chunks: [...layout.chunks.values()].map((c) => ({ id: c.id, cx: c.cx, cy: c.cy })),
      fields,
      countries: countryViews(world),
      foundingSites: world.foundingSites.map((f) => ({ ...f })),
      ms,
    },
    Object.values(fields).map((a) => a.buffer),
  );
}

/** 防壁の種類の番号 (fortifications.json の wall) */
const WALL_KIND = stage2Tables.forts.find((f) => f.key === 'wall')?.id ?? -1;
const GATE_KIND = stage2Tables.forts.find((f) => f.key === 'gate')?.id;

/** 建物・防御物・産地を送る区画に、となりの区画を足す (防壁のつながりが区画の境をまたぐため) */
function withNeighborChunks(chunks: Iterable<number>): Set<number> {
  if (!world) return new Set();
  const l = world.map;
  const out = new Set<number>();
  for (const id of chunks) {
    out.add(id);
    const c = l.chunks.get(id);
    if (!c) continue;
    // 区画の 4 すみと 4 辺の真ん中のマスのとなりを見れば、となりの区画が全部出る
    for (const [x, y] of [[0, 0], [12, 0], [24, 0], [0, 12], [24, 12], [0, 24], [12, 24], [24, 24]]) {
      const h = id * CHUNK_STRIDE + y * 25 + x;
      for (let d = 0; d < 6; d++) {
        const n = neighbor(l, h, d);
        if (n >= 0) out.add(chunkOf(n));
      }
    }
  }
  return out;
}

/** 2 つのマスの間の一直線 (マスの真ん中を細かくたどる。となりどうしにつながる並び) */
function hexLine(a: number, b: number): number[] {
  if (!world || a === undefined || b === undefined) return [];
  const L = world.map;
  const pa = hexToPixel(L, a, 1), pb = hexToPixel(L, b, 1);
  // 東西の回り込み: 近い方へ
  const W = L.columnOrder.length * 25 * Math.sqrt(3); // 区画 25 列
  let dx = pb.x - pa.x;
  dx -= Math.round(dx / W) * W;
  const n = Math.max(1, Math.ceil(Math.hypot(dx, pb.y - pa.y) * 4));
  const out: number[] = [];
  for (let k = 0; k <= n; k++) {
    // pixelToHex (hexAt) が東西を回り込む
    const h = pixelToHex(L, pa.x + (dx * k) / n, pa.y + ((pb.y - pa.y) * k) / n, 1);
    if (h >= 0 && out[out.length - 1] !== h) out.push(h);
  }
  return out;
}

/** 並びのとなりどうしでない所を、となりを 1 つずつたどってつなぐ (道路・鉄道は辺なので) */
function joinEdges(hs: number[]): number[] {
  if (!world) return hs;
  const L = world.map;
  const out: number[] = [];
  for (const h of hs) {
    let cur = out[out.length - 1];
    if (cur === h) continue;
    let guard = 0;
    while (cur !== undefined && distance(L, cur, h) > 1 && guard++ < 64) {
      let best = -1, bd = Infinity;
      for (let d = 0; d < 6; d++) {
        const nb = neighbor(L, cur, d);
        if (nb < 0) continue;
        const dd = distance(L, nb, h);
        if (dd < bd) {
          bd = dd;
          best = nb;
        }
      }
      if (best < 0) break;
      out.push(best);
      cur = best;
    }
    out.push(h);
  }
  return out;
}

/** なぞった並びの見積もり (sim の planEdges / planBuildMany をそのまま) */
function tracePlan(mode: TraceMode, raw: number[], pace: BuildPace): TracePlan {
  const w = world!;
  if (typeof mode === 'object' && 'line' in mode) {
    // 留守の指示の線 (60 マスまで、となりどうしにつなぐ。置けるかは sim が命令のときに見る)
    const hexes = joinEdges(raw).slice(0, 60);
    return { mode, hexes, ok: hexes.length > 0, bad: [], cost: {}, days: 0, count: hexes.length };
  }
  if (mode === 'railRaze' || mode === 'railFix') {
    // 鉄道を壊す / 直す (1 辺 1 日・費用なし。sim の canRailWork を辺ごとに。だめな辺は赤、できる辺だけ命令する)
    const hexes = joinEdges(raw);
    const bad: number[] = [];
    const why = new Map<string, number>();
    let ok = 0;
    for (let k = 0; k + 1 < hexes.length; k++) {
      const r = canRailWork(w, player, hexes[k], hexes[k + 1], mode === 'railFix');
      if (r.ok) ok++;
      else {
        bad.push(hexes[k + 1]);
        why.set(r.reason ?? '', (why.get(r.reason ?? '') ?? 0) + 1);
      }
    }
    const top = [...why.entries()].sort((a, b) => b[1] - a[1])[0];
    return { mode, hexes, ok: ok > 0 && !bad.length, reason: top ? `${top[0]} (${top[1]} 辺)` : hexes.length < 2 ? '2 マス以上なぞる' : undefined, bad, cost: {}, days: ok ? 1 : 0, count: ok };
  }
  if (typeof mode === 'string') {
    const hexes = joinEdges(raw);
    if (hexes.length < 2) return { mode, hexes, ok: false, reason: '2 マス以上なぞる', bad: [], cost: {}, days: 0, count: 0 };
    const r = planEdges(w, player, hexes, mode as 'road' | 'rail');
    const bad = r.ok ? [] : hexes.slice((r.badIndex ?? 0) + 1);
    return { mode, hexes, ok: r.ok, reason: r.reason, bad, cost: r.cost, days: r.days, count: r.ok ? hexes.length - 1 : (r.badIndex ?? 0) };
  }
  if ('building' in mode) {
    // 1 マスの建物をまとめて (建築のメニュー): マスごとに sim の canBuildAt を足し合わせる
    const stock = w.countries[player].stock as unknown as Record<string, number>;
    return buildingPlan(mode.building, raw, (h) => canBuildAt(w, player, h, mode.building), pace, stock);
  }
  const uniq = [...new Set(raw)];
  const r = planBuildMany(w, player, mode.fort, uniq, pace);
  // 理由はいちばん多い物と数 (見た目部 15 章)
  const why = new Map<string, number>();
  for (const s of r.skipped) why.set(s.reason, (why.get(s.reason) ?? 0) + 1);
  const top = [...why.entries()].sort((a, b) => b[1] - a[1])[0];
  const reason = r.reason ?? (top ? `${top[0]} (${top[1]} マス)` : undefined);
  return { mode, hexes: uniq, ok: r.ok && r.hexes.length > 0, reason, bad: r.skipped.map((s) => s.hex), cost: r.cost as Record<string, number>, days: r.days, startNow: r.startNow, count: r.hexes.length };
}

let lastBigKey = '';
/** 大きな建物の一覧 (数は少ないので全部。変わったときだけ) */
function sendBigBuildings(): void {
  if (!world) return;
  const w = world;
  const hx = w.map.hex;
  const items = (w.bigBuildings ?? []).map((b) => {
    // rot −1 の空港は小さな飛行場 (1 マス、DQ23)。sim の bigCells がそのまま描くマス
    const cells = bigCells(w, b).filter((h) => h >= 0);
    const c0 = hx.controller[b.hex];
    const taken = cells.map((h) => hx.controller[h] !== c0);
    return { key: b.key, hex: b.hex, rot: b.rot, cells, stopped: taken.some(Boolean), taken, damage: cells.map((h) => hx.buildingDamage[h] ?? 0) };
  });
  const key = JSON.stringify(items);
  if (key === lastBigKey) return;
  lastBigKey = key;
  post({ type: 'bigBuildings', items });
}

/** 建物・防御物・資源の産地と、防壁のつながりを区画ごとに送る (段階 2) */
function sendInfra(chunks: Iterable<number>): void {
  if (!world) return;
  const w = world;
  const ids = [...chunks].filter((id) => w.map.chunks.has(id)).sort((a, b) => a - b);
  if (!ids.length) return;
  const n = ids.length * 625;
  const building = new Uint8Array(n), buildingDamage = new Uint8Array(n), fort = new Uint8Array(n), deposit = new Uint8Array(n);
  const fortHp = new Uint16Array(n);
  const hx = w.map.hex;
  ids.forEach((id, k) => {
    const a = id * CHUNK_STRIDE;
    building.set(hx.building.subarray(a, a + 625), k * 625);
    buildingDamage.set(hx.buildingDamage.subarray(a, a + 625), k * 625);
    fort.set(hx.fort.subarray(a, a + 625), k * 625);
    fortHp.set(hx.fortHp.subarray(a, a + 625), k * 625);
    deposit.set(hx.deposit.subarray(a, a + 625), k * 625);
  });
  sendBigBuildings();
  const wall = wallBitsForChunks({ layout: w.map, fort: hx.fort, controller: hx.controller, wallKind: WALL_KIND, gateKind: GATE_KIND }, ids);
  post({ type: 'infra', chunkIds: ids, building, buildingDamage, fort, fortHp, deposit, wall }, [building.buffer, buildingDamage.buffer, fort.buffer, fortHp.buffer, deposit.buffer, wall.buffer]);
}

// ---------------------------------------------------------------- 霧 (S2-30、sim の visibleHexes・unitVisibleTo)
// 遊ぶ国があり、開発用の「霧を消す」をしていないあいだ、霧の中のほかの国の部隊・艦は画面へ返さない。
// 見えるマスは「建国できる所」と同じ 1 バイトで送る (建国の重ね表示のあいだはそちらを送る)。6 刻みに 1 回まで作り直す
let fogOn = true;
let fogMask: Uint8Array | undefined;
let fogTick = -1;
let fogSent: Uint8Array | undefined;
function fog(): Uint8Array | undefined {
  if (!world || !player || !fogOn || !world.countries[player]?.alive) return undefined;
  if (!fogMask || fogTick < 0 || world.tick - fogTick >= 6 || world.tick < fogTick) {
    fogMask = visibleHexes(world, player);
    fogTick = world.tick;
  }
  return fogMask;
}
const seenBy = (u: Unit, mask: Uint8Array | undefined) => !mask || u.country === player || unitVisibleTo(world!, player, u, mask);
/** 見えるマスを、変わった区画だけ送る (force = 全部) */
function sendFog(force = false): void {
  if (!world || overlay === 'found') return;
  const mask = fog();
  const ids = [...world.map.chunks.keys()].sort((a, b) => a - b);
  const changed: number[] = [];
  for (const id of ids) {
    const o = id * CHUNK_STRIDE;
    let diff = force || !fogSent;
    if (!diff)
      for (let i = 0; i < 625; i++)
        if ((mask ? mask[o + i] : 1) !== (fogSent![o + i] ?? 1)) {
          diff = true;
          break;
        }
    if (diff) changed.push(id);
  }
  fogSent = mask ? mask.slice() : new Uint8Array(world.map.capacity << 10).fill(1);
  if (!changed.length) return;
  const values = new Uint8Array(changed.length * 625);
  changed.forEach((id, k) => values.set(fogSent!.subarray(id * CHUNK_STRIDE, id * CHUNK_STRIDE + 625), k * 625));
  post({ type: 'fogMask', chunkIds: changed, values, on: !!mask }, [values.buffer]);
}

function sendUnits(): void {
  if (!world) return;
  const units: UnitInfo[] = [];
  const mask = fog();
  for (const u of world.units.values()) if (viewChunks.has(chunkOf(u.hex)) && seenBy(u, mask)) units.push(unitInfo(world, u));
  post({ type: 'units', chunkIds: [...viewChunks], units });
}

function sendSummary(): void {
  if (!world) return;
  const byChunk = new Map<number, Map<number, number>>();
  const mask = fog();
  for (const u of world.units.values()) {
    if (!seenBy(u, mask)) continue;
    const c = chunkOf(u.hex);
    let m = byChunk.get(c);
    if (!m) byChunk.set(c, (m = new Map()));
    m.set(u.country, (m.get(u.country) ?? 0) + 1);
  }
  const out = new Int32Array(byChunk.size * 3);
  let i = 0;
  for (const [c, m] of byChunk) {
    let top = 0, topN = -1, total = 0;
    for (const [country, n] of m) {
      total += n;
      if (n > topN || (n === topN && country < top)) {
        top = country;
        topN = n;
      }
    }
    out[i++] = c;
    out[i++] = top;
    out[i++] = total;
  }
  post({ type: 'unitSummary', triples: out }, [out.buffer]);
}

// ---------------------------------------------------------------- 保存 (S1-14)
let saving = false;

async function save(slot: SaveSlot): Promise<void> {
  if (!world) return;
  if (saving) {
    dirty = true; // 書いている途中なら次の回に回す
    return;
  }
  saving = true;
  dirty = false;
  const t0 = performance.now();
  try {
    const data = serialize(world);
    const bytes = saveSize(data);
    await putSave({ slot, data, hash: stateHash(world), tick: world.tick, savedAt: Date.now(), bytes });
    post({ type: 'saved', slot, ok: true, bytes, tick: world.tick, ms: performance.now() - t0 });
  } catch (e) {
    post({ type: 'saved', slot, ok: false, reason: e instanceof Error ? e.message : String(e) });
  } finally {
    saving = false;
  }
}

async function load(): Promise<void> {
  await worldMapBytes(); // 高さの陰を作るのに地図のデータが要る
  const meta = await latestMeta();
  if (!meta) {
    post({ type: 'error', message: '保存した世界がない' });
    return;
  }
  if (meta.bad) {
    post({ type: 'error', message: meta.bad });
    sendSaveInfo();
    return;
  }
  const rec = await getSave(meta.slot);
  if (!rec) return;
  const t0 = performance.now();
  let w: World;
  try {
    w = deserialize(rec.data);
  } catch (e) {
    // 版の番号が違う / 同じ番号でも形が違う (版の番号を入れる前の保存) は、どちらも前の版として扱う
    const reason = e instanceof SaveVersionError ? e.message : 'この保存は前の版です (読み込めない)';
    await markBad(meta.slot, reason);
    post({ type: 'error', message: reason });
    sendSaveInfo();
    return;
  }
  // 読み込んだ写しの指紋を確かめる (S1-14)。合わないのは計算が変わった前の版の保存 (検証部 N14)
  // 古い版から読み替えた保存は、足した欄で指紋が変わるので確かめない (同じ版の保存だけ確かめる)
  if (rec.data.version === SAVE_VERSION && stateHash(w) !== rec.hash) {
    const reason = 'この保存は前の版です (指紋がちがう)';
    await markBad(meta.slot, reason);
    post({ type: 'error', message: reason });
    sendSaveInfo();
    return;
  }
  setSpeed(0);
  owed = 0;
  pending = [];
  world = w;
  player = w.countries.find((c) => c && c.isPlayer && c.alive)?.id ?? 0;
  lastSummaryTick = -1;
  lastMonth = monthOf(w.tick);
  dirty = false;
  lastAutoSave = performance.now();
  sendMap('load', performance.now() - t0);
  sendInfra(w.map.chunks.keys());
  sendSummary();
  sendBattles();
  if (viewChunks.size) sendUnits();
  sendPeaceOffers(true);
  sendLedger(true);
  startHistory();
  fogMask = undefined;
  fogSent = undefined;
  sendFog(true);
  sendNaval(true);
  sendSeaLanes(true);
  sendAirLanes(true);
  sendStage5(true);
  sendAway(true);
  sendPolicy(true); // 国の歩み (S5-01): 新しい世界・読み込みのすぐあとにも
  post({ type: 'tick', tick: w.tick, speed, tension: w.tension });
  post({ type: 'log', entries: w.log.slice(-50).map((e) => ({ tick: e.tick, kind: e.kind, text: e.text, hex: e.hex, countries: [...e.countries] })) });
}

function sendSaveInfo(): void {
  latestMeta()
    .then((m) => post({ type: 'saveInfo', exists: !!m, tick: m?.tick, savedAt: m?.savedAt, unreadable: m?.bad }))
    .catch(() => post({ type: 'saveInfo', exists: false }));
}

/** 自動セーブ: ゲームの 1 か月ごと */
const monthOf = (tick: number) => {
  const d = dateOf(tick);
  return d.year * 12 + d.month;
};
let lastMonth = 0;
function autoSaveIfNewMonth(): void {
  if (!world) return;
  const m = monthOf(world.tick);
  if (m !== lastMonth) {
    lastMonth = m;
    void save('auto');
  }
}

/**
 * 自動セーブの 2 つ目 (検証部 SAV-03): ページを閉じる・読み直すときは、Worker が保存を書き終える前に
 * 消されることがある (閉じる知らせのあとの書き込みは当てにできない)。そこで、遊ぶ国があって世界が変わったら、
 * 実時間 AUTO_SAVE_MS ごとに自動の枠へ書いておく (Mac で 1 回 約 30 ms)。建国・引き継ぎ・止めたとき・開発用の「進める」の終わりはすぐ書く。
 * 遊ぶ国がない世界 (新しい世界の建国前) は書かない (前の世界の「続きから」を消さないため)。
 */
const AUTO_SAVE_MS = 5_000;
let dirty = false;
let lastAutoSave = 0;
/** ほかのタブで遊んでいる間は自動の保存をしない (auto の枠を取り合わない) */
let autoSaveOn = true;
function autoSaveIfDirty(force = false): Promise<void> {
  if (!world || !player || !dirty || !autoSaveOn) return Promise.resolve();
  const now = performance.now();
  if (!force && now - lastAutoSave < AUTO_SAVE_MS) return Promise.resolve();
  lastAutoSave = now;
  dirty = false;
  return save('auto');
}
self.setInterval(() => void autoSaveIfDirty(), 1_000);

let overlay: 'none' | 'supply' | 'found' = 'none';

/** 建国できる所を全部の区画分送る (sim の foundableMask) */
function sendFoundMask(): void {
  if (!world) return;
  const w = world;
  const mask = foundableMask(w);
  const ids = [...w.map.chunks.keys()].sort((a, b) => a - b);
  const values = new Uint8Array(ids.length * 625);
  ids.forEach((id, k) => values.set(mask.subarray(id * CHUNK_STRIDE, id * CHUNK_STRIDE + 625), k * 625));
  post({ type: 'foundMask', chunkIds: ids, values }, [values.buffer]);
}

let lastSupplyDay = -1;

/** 補給の強さを全部の区画分送る (重ねる色を出しているときだけ。1 ゲーム日に 1 回まで) */
let lastDepotKey = '';
/** 自国の補給の拠点 (補給の重ね表示のあいだ、1 日 1 回と命令のあと) */
function sendDepots(force = false): void {
  if (!world || !player || !world.depots) return;
  const w = world;
  const kind = new Map(depotSpots(w, player).map((x) => [x.hex, x.kind]));
  const max = logisticsTable.depotMax as Record<string, number>;
  const items = depotsOf(w, player).map((d) => {
    const k = kind.get(d.hex) ?? 'town';
    return { hex: d.hex, kind: k, food: Math.floor(d.food / 1000), fuel: Math.floor(d.fuel / 1000), ammo: Math.floor(d.ammo / 1000), max: max[k] ?? 4000, priority: !!d.priority };
  });
  const key = JSON.stringify(items);
  if (!force && key === lastDepotKey) return;
  lastDepotKey = key;
  post({ type: 'depots', items });
}

function sendSupply(force = false): void {
  if (!world || overlay !== 'supply') return;
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  if (!force && day === lastSupplyDay) return;
  lastSupplyDay = day;
  sendDepots(force);
  const w = world;
  const ids = [...w.map.chunks.keys()].sort((a, b) => a - b);
  const values = new Uint8Array(ids.length * 625);
  ids.forEach((id, k) => values.set(w.supply.subarray(id * CHUNK_STRIDE, id * CHUNK_STRIDE + 625), k * 625));
  post({ type: 'supply', chunkIds: ids, values }, [values.buffer]);
}

let lastBuildCheck = -1;
/** マスで建てられる物 (S2-12) */
function sendBuildOptions(hex: number): void {
  if (!world || !player) return;
  lastBuildCheck = hex;
  const rots = (key: string) => SHAPE_ROTS[shapeOf(key)] ?? 1;
  const b = buildOptions(world, player, hex).map((o) => ({ key: o.building, ok: o.ok, reason: o.reason, cost: o.cost, days: o.days, rot: 'rot' in o ? (o.rot as number) : undefined, rots: rots(o.building) }));
  const f = fortOptions(world, player, hex).map((o) => ({ key: o.fort, ok: o.ok, reason: o.reason, cost: o.cost, days: o.days, rot: 'rot' in o ? (o.rot as number) : undefined, rots: rots(o.fort) }));
  const arms = stage2Tables.buildings.find((x) => x.key === 'armsFactory')?.id;
  const ammoShare =
    world.map.hex.building[hex] === arms && world.map.hex.controller[hex] === player
      ? (world.countries[player].ammoShare[hex] ?? Math.round(resourcesTable.ammoShareStart * 1000))
      : undefined;
  // 監視塔 (S2-31): 建っていればその見える範囲、建てられるなら建てたときの範囲 (sim の watchtowerRadius は建てる前の輪にも使える)
  const tw = stage2Tables.buildings.find((x) => x.key === 'watchtower')?.id;
  const built = tw !== undefined && world.map.hex.building[hex] === tw;
  const tower = built || b.some((o) => o.key === 'watchtower' && o.ok) ? { radius: watchtowerRadius(world, hex), built } : undefined;
  const site = world.map.hex.site[hex];
  const place = site && world.map.hex.owner[hex] === player
    ? { name: simPlaceName(world, hex), site, isCapital: world.countries[player].capital === hex, moveBlock: cannotMoveCapital(world, player, hex) }
    : undefined;
  post({ type: 'buildOptions', hex, buildings: b, forts: f, ammoShare, tower, place });
}
let lastProdKey = '';
/** 地名 (sim の placeNameOf: 首都は国の首都名 → 遊ぶ人が付けた名前 → sites.json → 「町 列,行」) */
function placeName(h: number): string {
  return simPlaceName(world!, h);
}
/** 部隊を出せる所 (自国の都市・町。戦場は不可 = sim の setSpawn と同じ決まり) */
function spawnSites(): { hex: number; name: string }[] {
  const w = world!, hx = w.map.hex;
  const out: { hex: number; name: string }[] = [];
  for (const cid of w.map.chunks.keys())
    for (let i = 0; i < 625; i++) {
      const h = cid * 1024 + i;
      if (hx.site[h] && hx.owner[h] === player && hx.controller[h] === player && !w.battles.some((b) => b.hex === h)) out.push({ hex: h, name: placeName(h) });
    }
  return out.sort((a, b) => (hx.site[b.hex] - hx.site[a.hex]) || a.name.localeCompare(b.name, 'ja'));
}
/** 型の名前 (研究の節の名前か、自分の設計の名前) */
function modelName(model: string | undefined): string | undefined {
  if (!model || !world) return undefined;
  if (model.startsWith('d')) return world.b2?.designs.find((d) => d.id === Number(model.slice(1)))?.name;
  return TECH_BY_KEY.get(model)?.name;
}
function sendProdQueue(force = false): void {
  if (!world || !player) return;
  const w = world;
  const jobs = productionQueue(w, player).map((j) => {
    const at = w.prodJobs.find((x) => x.id === j.id)?.spawnAt;
    return { id: j.id, unitKey: j.unitKey, model: j.model, modelName: modelName(j.model), count: j.count, done: j.done, permille: j.permille, spawnAt: at, spawnName: at !== undefined ? placeName(at) : undefined };
  });
  const def = w.countries[player].defaultSpawn;
  const key = JSON.stringify([jobs, def]);
  if (!force && key === lastProdKey) return;
  lastProdKey = key;
  const sites = spawnSites();
  post({ type: 'prodQueue', jobs, defaultSpawn: def, sites });
}
let lastAwayKey = '';
/** 自分の国の留守の状態 (段階 3a S3-08、sim の world.stage3) */
function sendAway(force = false): void {
  if (!world || !player) return;
  // まだ指示を出していない国は sim に状態がない。world を書きかえずに空の形を送る
  const st = world.stage3?.nations[player] ?? { away: false, armies: [], nextArmyId: 1, unitOrders: {}, policy: 'defend', autoReply: [], fellBack: [], report: [] };
  const key = JSON.stringify(st);
  if (!force && key === lastAwayKey) return;
  lastAwayKey = key;
  post({ type: 'awayState', nation: player, state: JSON.parse(key) });
}

/** 相場のパネル (S4-11): 開いているあいだ 1 ゲーム日に 1 回と、命令のあと */
let marketOpen = false;
let marketDev = false;
let lastMarketKey = '';
/** 軍隊の欄 (11/13): 開いているあいだ、自国の陸の部隊の全部 (3 刻みに 1 回まで・変わったときだけ) */
let armyOpen = false;
let lastArmyKey = '';
let lastArmyTick = -99;
function sendArmy(force = false): void {
  if (!world || !player || !armyOpen) return;
  if (!force && world.tick - lastArmyTick < 3) return;
  const units = armyList(world, player);
  const key = JSON.stringify(units);
  if (!force && key === lastArmyKey) return;
  lastArmyKey = key;
  lastArmyTick = world.tick;
  post({ type: 'armyList', units });
}

function sendMarket(force = false): void {
  if (!world || !player || !world.countries[player]?.alive) return;
  trackResources(world, TICKS_PER_DAY);
  if (!marketOpen) return;
  const view = buildMarketView(world, player, TICKS_PER_DAY, marketDev);
  const key = JSON.stringify(view);
  if (!force && key === lastMarketKey) return;
  lastMarketKey = key;
  post({ type: 'market', view });
}

/** 外交の画面 (S4-13): 1 ゲーム日に 1 回 (提案・関係は 0 時に動く) と外交の命令のあと。閉じていても届いた提案の札に使う */
let diploOpen = false;
let diploDirty = false;
let lastDiploDay = -1;
let lastDiploKey = '';
const DIPLO_KINDS = new Set(['propose', 'answerProposal', 'withdrawProposal', 'breakTreaty', 'seize', 'answerAllyCall', 'leaveAlliance', 'requestSample', 'submitMotion', 'supportMotion', 'setVote', 'leaveCouncil', 'declareWar', 'answerPeace', 'proposePeace', 'designWeapon', 'joinLeagueWar', 'setColony', 'setColonyRule', 'proposeExercise', 'answerExercise']);
function sendDiplo(force = false): void {
  if (!world || !player || !world.countries[player]?.alive) return;
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  if (!force && !diploDirty && day === lastDiploDay) return;
  lastDiploDay = day;
  diploDirty = false;
  const view = buildDiploView(world, player);
  // 閉じているときは札 (届いた提案・参戦の呼びかけ) と提案の数が変わったときだけ
  const key = diploOpen ? JSON.stringify(view) : JSON.stringify([view.incoming, view.calls, view.outgoing.length]);
  if (!force && key === lastDiploKey) return;
  lastDiploKey = key;
  post({ type: 'diplo', view });
}

let lastPolicyKey = '';
/** 自分の国の歩み (方針の木、S5-01)。小さいので、開いていなくても 1 日 1 回と変わったときに送る (帳簿の 1 行にも使う) */
function sendPolicy(force = false): void {
  if (!world || !player || !world.countries[player]?.alive) return;
  const view = policyViewDaily(world, player);
  const key = JSON.stringify(view);
  if (!force && key === lastPolicyKey) return;
  lastPolicyKey = key;
  post({ type: 'policy', view });
}

let researchOpen = false;
let lastResearchKey = '';
let lastResearchDay = -1;
/** 自分の国の研究・設計・作れる型・改装中 (S2-25。研究の画面か生産のタブが開いているあいだ) */
function sendResearch(force = false): void {
  if (!world || !player || !researchOpen || !world.countries[player]?.alive) return;
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  if (!force && day === lastResearchDay) return;
  lastResearchDay = day;
  const view = researchView(world, player);
  const designs = designsOf(world, player).map((d) => ({
    id: d.id, name: d.name, node: d.node, unit: d.unit, alloc: d.alloc, weight: d.weight,
    ready: d.readyTick <= world!.tick, daysLeft: Math.max(0, Math.ceil((d.readyTick - world!.tick) / TICKS_PER_DAY)),
  }));
  const models = producibleModels(world, player);
  const refits = (world.b2?.refits ?? []).filter((r) => r.country === player).map((r) => ({ unitId: r.unitId, to: r.to, permille: Math.floor((r.progress * 1000) / Math.max(1, r.need)) }));
  const key = JSON.stringify([view, designs, models, refits]);
  if (!force && key === lastResearchKey) return;
  lastResearchKey = key;
  post({ type: 'research', view, designs, models, refits });
}

/** 改装の先 (sim の cannotRefit・refitTarget・defOf。点と材料は新しい型の半分) */
function refitOptions(unitIds: number[]): void {
  if (!world || !player) return;
  const units = unitIds.map((id) => world!.units.get(id)).filter((u): u is Unit => !!u && u.country === player);
  const inBattle = unitsInBattles(world, new Occupancy(world));
  const share = designTable.refit.costShare;
  const options = [];
  for (const m of producibleModels(world, player)) {
    const to = m.model ?? m.unit;
    const t = refitTarget(world, to);
    if (!t) continue;
    // 同じ木 (domain) の部隊だけを出す。数えるのはだめな理由のない部隊
    // 同じ木 (domain) の部隊で、いまと違う型だけ (もとの型からもとの型へは出さない)
    const same = units.filter((u) => unitDefs[u.type]?.domain === m.domain && !(u.type === t.type && (u.model ?? undefined) === t.model));
    if (!same.length) continue;
    const why = same.map((u) => cannotRefit(world!, player, u, to, inBattle.has(u.id)));
    // 違う木の型はそもそも出さない (並びが長くなるだけ)
    if (why.every((r) => r === 'もうその型' || r === '改装中' || (r ?? '').startsWith('違う木'))) continue;
    const def = defOf(world, t.type, t.model);
    options.push({
      to, name: m.name, ok: why.filter((r) => !r).length, reason: why.find((r) => r) ?? undefined,
      points: Math.ceil(def.production * share),
      cost: Object.fromEntries(Object.entries(def.cost).map(([k, v]) => [k, Math.ceil(v * share)])),
      sameLine: same.every((u) => u.type === t.type),
    });
  }
  post({ type: 'refitOptions', unitIds, options });
}

// ---------------------------------------------------------------- 年表の早送り (段階 3a S3-13、sim の ownersOf・diffOwners・applyDiff・replayDays・headlineAt)
// 手元では、このタブで世界を開いた日からの国境の差分を日ごとに持つ (サーバーは日ごとに保存する。PROTOCOL 15 章)
let hist: { baseDay: number; base: Uint16Array; last: Uint16Array<ArrayBufferLike>; lastDay: number; diffs: { day: number; changes: { hex: number; owner: number }[] }[] } | undefined;
let replaying: { stop: boolean; pause: boolean } | undefined;
function startHistory(): void {
  if (!world) return;
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  hist = { baseDay: day, base: ownersOf(world), last: ownersOf(world), lastDay: day, diffs: [] };
}
function recordHistory(): void {
  if (!world || !hist) return;
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  if (day === hist.lastDay) return;
  const d = diffOwners(world, hist.last);
  hist.last = d.prev;
  hist.lastDay = day;
  if (d.changes.length) hist.diffs.push({ day, changes: d.changes });
}
async function replay(): Promise<void> {
  if (!world || !hist || replaying) return;
  recordHistory();
  const was = speed;
  if (speed) setSpeed(0);
  const today = Math.floor(world.tick / TICKS_PER_DAY);
  const days = replayDays(hist.baseDay, today, 20, 15);
  let owners: Uint16Array = hist.base.slice();
  let k = 0;
  const touched = new Set<number>();
  const r = (replaying = { stop: false, pause: false });
  const sendChunks = (ids: Set<number>) => {
    const list = [...ids].filter((id) => world!.map.chunks.has(id)).sort((a, b) => a - b);
    if (!list.length) return;
    const own = new Uint16Array(list.length * 625);
    list.forEach((id, j) => own.set(owners.subarray(id * CHUNK_STRIDE, id * CHUNK_STRIDE + 625), j * 625));
    post({ type: 'ownership', chunkIds: list, owner: own, controller: own.slice() });
  };
  // はじめの日の国境をまず全部の区画に (いまの国境と違う所だけ)
  const first = new Set<number>();
  for (const dd of hist.diffs) for (const c of dd.changes) first.add(Math.floor(c.hex / CHUNK_STRIDE));
  for (const id of first) touched.add(id);
  sendChunks(first);
  for (const day of days) {
    while (r.pause && !r.stop) await new Promise((res) => setTimeout(res, 100));
    if (r.stop) break;
    const changed = new Set<number>();
    while (k < hist.diffs.length && hist.diffs[k].day <= day) {
      owners = applyDiff(owners, hist.diffs[k].changes);
      for (const c of hist.diffs[k].changes) changed.add(Math.floor(c.hex / CHUNK_STRIDE));
      k++;
    }
    sendChunks(changed);
    const h = headlineAt(world, day);
    post({ type: 'replayFrame', day, date: dateText(day * TICKS_PER_DAY), headline: h?.headline, done: false });
    await new Promise((res) => setTimeout(res, 1000 / 15));
  }
  // いまの国境に戻す
  replaying = undefined;
  sendOwnership(touched);
  post({ type: 'replayFrame', day: today, date: dateText(world.tick), done: true });
  if (was) setSpeed(was);
}
function dateText(tick: number): string {
  const d = dateOf(tick);
  return `${d.year} 年 ${d.month} 月 ${d.day} 日`;
}

let lastAdminLen = -1;
/** 管理の記録 (ギフト。変わったときだけ) */
function sendAdminLog(): void {
  const n = world?.adminLog?.length ?? 0;
  if (!world || n === lastAdminLen) return;
  lastAdminLen = n;
  post({ type: 'adminLog', entries: (world.adminLog ?? []).slice(-20) });
}
let lastNavalKey = '';
/** 艦と航空団 (段階 2b S2-26、sim の shipsView・wingsView)。霧が入るまでは全部の国の物。自国の任務の空域の制空も */
function sendNaval(force = false): void {
  if (!world?.b2) return;
  const mask = fog();
  // 潜水艦は軍事衛星の視界だけでは見えない (S2-39、sim の visibleShips)
  const shipSeen = mask ? new Set(visibleShips(world, player, mask)) : undefined;
  const ships = shipsView(world).filter((x) => !shipSeen || x.country === player || shipSeen.has(x.id));
  const wings = wingsView(world).filter((x) => !mask || x.country === player || mask[x.base] > 0);
  const zones = [...new Set(wings.filter((w) => w.country === player && w.mission).map((w) => w.mission!.zone))].map((zone) => ({ zone, control: airControl(world!, zone, player) }));
  // 荒れ地 (灰燼弾・原子力の事故。誰にも見える): 戻った割合 ‰
  const wastes = (world.b2.wastes ?? []).map((x) => ({ hex: x.hex, share: wasteShare(world!, x.hex) })).filter((x) => x.share < 1000);
  // 空中戦 (自国が入っている所と、目標のマスが見えている所) と自国の編隊 (11/13 上空モード)
  const fights = airFightsView(world).filter((f) => !mask || f.sides.some((s) => s.country === player) || mask[f.hex] > 0);
  const formations = (world.b2.formations ?? []).filter((f) => f.country === player).map((f) => ({ id: f.id, name: f.name, wings: [...f.wings] }));
  // 軌道 (S2-39): 自国の在庫・衛星・発射炉、全員の衛星 (公開)、飛んでいる大陸間弾道ミサイル (自国が撃った物・狙われた物)
  const orbit = player ? orbitView(world, player) : undefined;
  const sats = satellitesPublic(world);
  const icbms = player ? icbmsInFlight(world, player) : [];
  // 制海 (S6-01): 艦のいる区画のうち、自国の力がある所と見えている相手の艦の所
  const seen = new Set(ships.map((x) => x.id));
  const seaZones = player ? seaZonesView(world, player, (x) => seen.has(x.id)) : [];
  const key = JSON.stringify([ships, wings, zones, wastes, fights, formations, orbit, sats, icbms, seaZones]);
  if (!force && key === lastNavalKey) return;
  lastNavalKey = key;
  post({ type: 'naval', ships, wings, zones, wastes, fights, formations, orbit, sats, icbms, seaZones });
}

let lastStage5Key = '';
/** 段階 5 (11/16): 景気・世界の出来事・海峡 (sim の cycleView・eventsView・straitsView)。変わったときだけ */
function sendStage5(force = false): void {
  if (!world) return;
  const v = { economy: cycleView(world, player), events: eventsView(world, player), straits: straitsView(world, player) };
  const key = JSON.stringify(v);
  if (!force && key === lastStage5Key) return;
  lastStage5Key = key;
  post({ type: 'stage5', ...(JSON.parse(key) as typeof v) });
}

let lastLaneKey = '';
/** 海の道 (11/16、sim の seaLanesView)。線・太さ・細らせている艦が変わったときだけ送る */
function sendSeaLanes(force = false): void {
  if (!world) return;
  const mask = fog();
  const lanes = seaLanesView(world, player, mask ? (h) => mask[h] > 0 : undefined);
  const key = JSON.stringify(lanes.map((l) => [l.owner, l.partner, l.from, l.to, l.path.length, l.strength, l.threats, l.escorts]));
  if (!force && key === lastLaneKey) return;
  lastLaneKey = key;
  post({ type: 'seaLanes', lanes: lanes.map((l) => ({ ...l, fromName: portName(l.from), toName: portName(l.to) })) });
}
let lastAirLaneKey = '';
/** 空の道 (11/16、sim の airLanesView)。線・太さが変わったときだけ送る */
function sendAirLanes(force = false): void {
  if (!world) return;
  const mask = fog();
  const lanes = airLanesView(world, player, mask ? (h) => mask[h] > 0 : undefined);
  const key = JSON.stringify(lanes);
  if (!force && key === lastAirLaneKey) return;
  lastAirLaneKey = key;
  post({ type: 'airLanes', lanes: lanes.map((l) => ({ ...l, fromName: portName(l.from, '空港', 8), toName: portName(l.to, '空港', 8) })) });
}
/** 港の地名: 町・都市ならその名、港の建物だけのマスは 3 マス以内のいちばん近い町の名 + 「の港」、なければ位置 (空港は label・reach を変えて使う) */
function portName(h: number, label = '港', reach = 3): string {
  const w = world!;
  if (w.map.hex.site[h]) return placeName(h);
  // reach マスまで輪を広げて、いちばん近い町 (同じ近さなら番号の小さい方)
  const seen = new Set([h]);
  let ring = [h];
  let best = -1;
  const nb = new Int32Array(6);
  for (let d = 1; d <= reach && best < 0; d++) {
    const next: number[] = [];
    for (const y of ring) {
      neighbors(w.map, y, nb);
      for (const x of nb) if (x >= 0 && !seen.has(x)) { seen.add(x); next.push(x); }
    }
    for (const x of next) if (w.map.hex.site[x] && (best < 0 || x < best)) best = x;
    ring = next;
  }
  return best >= 0 ? `${placeName(best)}の${label}` : `${label} ${colOf(w.map, h)},${rowOf(w.map, h)}`;
}

let lastQueueKey = '';
function sendBuildQueue(force = false): void {
  if (!world || !player) return;
  const jobs = buildQueue(world, player).map((j) => ({
    id: j.id, what: j.what, key: j.key, hex: j.hex, hexB: j.hexB, daysLeft: j.daysLeft, daysTotal: j.daysTotal, waiting: j.waiting,
    progress: j.progressPermille, pace: j.pace, blocked: j.blocked, batch: j.batch,
    rush: rushExtra(world!, j.id), refund: cancelRefund(world!, j.id),
  }));
  const key = JSON.stringify(jobs);
  if (!force && key === lastQueueKey) return;
  lastQueueKey = key;
  post({ type: 'buildQueue', jobs });
}

let lastLedgerDay = -1;
/** 自分の国の帳簿 (S2-11、sim の ledger)。1 ゲーム日に 1 回と、命令が通ったあと。ほかの国の帳簿は送らない */
function sendLedger(force = false): void {
  if (!world || !player || !world.countries[player]?.alive) return;
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  if (!force && day === lastLedgerDay) return;
  lastLedgerDay = day;
  const lv = simLedger(world, player) as LedgerView;
  const gc = world.countries[player].govChange;
  if (gc && gc.until > world.tick) lv.govChange = { to: gc.to, daysLeft: Math.ceil((gc.until - world.tick) / TICKS_PER_DAY) };
  // 研究所・作業所: いまの数と倍率、次の 1 つの倍率と維持 (sim の labMulOf・workshopMulOf と表の upkeep)
  const DL = world.countries[player].ledger;
  const fac = (n: number, count: number, mul: number, mulOf: (k: number) => number, t: { upkeepMoneyPerN: number; upkeepPowerPerN: number }) => ({
    n, count, mul, nextMul: mulOf(count + 1), nextUpkeep: { money: t.upkeepMoneyPerN * (n + 1), power: t.upkeepPowerPerN * (n + 1) },
  });
  lv.labs = fac(DL.labs, DL.labCount, DL.labMul, labMulOf, buildingsTable.lab);
  lv.workshops = fac(DL.workshops, DL.workshopCount, DL.workshopMul, workshopMulOf, buildingsTable.workshop);
  lv.auto = autoColonizeView(world, player) as LedgerView['auto'];
  // 飛び地と、部隊で取る空き地のきょうの数 (11/13 中身 b3421fe)
  lv.exclave = world.countries[player].exclave ?? [];
  lv.walkClaim = walkClaimToday(world, player);
  // 灰燼弾 (S2-29): 持っている数・作っている 1 発の進み・作れない理由
  {
    const st = wmdOf(world, player);
    const need = wmdTable.cost.production * 1000;
    lv.wmd = { theory: hasTech(world.countries[player], 'wmdTheory'), count: st.count, max: wmdMax(world, player), building: st.building ? Math.min(999, Math.floor((st.building.progress * 1000) / need)) : null, reason: cannotBuildWmd(world, player), lastUse: st.lastUse, heavy: wmdHeavyView(world, player) };
  }
  {
    const me = world.countries[player];
    lv.name = me.name;
    lv.color = me.color;
    lv.capitalName = me.capitalName;
    lv.autoModel = me.autoModel !== false;
  }
  lv.resist = resistView(world, player); // 最後の総動員 (段階 6)
  post({ type: 'ledger', ledger: lv });
  if (lastBuildCheck >= 0) sendBuildOptions(lastBuildCheck);
}

let lastOffersKey = '';
/** 自分あての講和の申し入れ (変わったときだけ送る) */
function sendPeaceOffers(force = false): void {
  if (!world) return;
  const offers = player ? world.peaceOffers.filter((o) => o.to === player).map((o) => ({ from: o.from, tick: o.tick })) : [];
  const key = JSON.stringify(offers);
  if (!force && key === lastOffersKey) return;
  lastOffersKey = key;
  post({ type: 'peaceOffers', offers });
}

/** 霧 (設計部 F2): 画面へ返す戦場は sim の visibleBattles (自国の戦場 = full、見えているだけ = 数を出さない) */
function seenBattles(): Map<number, boolean> {
  const mask = fog();
  if (!world) return new Map();
  if (!mask) return new Map(world.battles.map((b) => [b.id, true]));
  return new Map(visibleBattles(world, player, mask).map((x) => [x.battle.id, x.full]));
}
function battleSeen(b: { id: number }): boolean {
  return seenBattles().has(b.id);
}
function sendBattles(): void {
  if (!world) return;
  const seen = seenBattles();
  const battles: BattleView[] = world.battles.filter((b) => seen.has(b.id)).map((b) => ({ id: b.id, hex: b.hex, attacker: b.attacker, defender: b.defender, amphibious: b.amphibious, startTick: b.startTick }));
  post({ type: 'battles', battles });
}

function battleInfo(id: number): BattleInfo | undefined {
  if (!world) return undefined;
  const b = world.battles.find((x) => x.id === id);
  if (!b || !battleSeen(b)) return undefined;
  const occ = new Occupancy(world);
  const n = battleNumbers(world, occ, b);
  const avgOrg = (us: Unit[]) => (us.length ? Math.round(us.reduce((a, u) => a + u.org, 0) / us.length) : 0);
  return {
    id: b.id,
    hex: b.hex,
    attacker: b.attacker,
    defender: b.defender,
    attackS: n.attackS,
    defendT: n.defendT,
    defRatio: n.defRatio,
    defendS: n.defendS,
    attackT: n.attackT,
    attRatio: n.attRatio,
    directions: n.directions,
    defTicksLeft: n.defTicksLeft,
    attTicksLeft: n.attTicksLeft,
    attUnits: n.attacker.front.length + n.attacker.reserve.length,
    defUnits: n.defender.front.length + n.defender.reserve.length,
    attFront: n.attacker.front.length,
    defFront: n.defender.front.length,
    attOrg: avgOrg(n.attacker.front),
    defOrg: avgOrg(n.defender.front),
    // 見えているだけのほかの国の戦場は、数を出さない (霧を消している開発用のときは全部)
    hidden: seenBattles().get(b.id) === false ? true : undefined,
  };
}

/** 持ち主・支配が変わった区画を、区画まるごと送る (625 マス × 2 つ) */
function sendOwnership(chunks: Set<number>): void {
  if (!world || chunks.size === 0) return;
  const w = world;
  const ids = [...chunks].sort((a, b) => a - b);
  const owner = new Uint16Array(ids.length * 625);
  const controller = new Uint16Array(ids.length * 625);
  // 道路・鉄道も同じ区画の分を送る (建て終わった道を開き直さずに描く。11/13 ユーザー「道路の反映がアプリを落とすことでしかできない」)
  const roads = new Uint8Array(ids.length * 625);
  const rails = new Uint8Array(ids.length * 625);
  ids.forEach((id, k) => {
    const a = id * CHUNK_STRIDE;
    owner.set(w.map.hex.owner.subarray(a, a + 625), k * 625);
    controller.set(w.map.hex.controller.subarray(a, a + 625), k * 625);
    roads.set(w.map.hex.roads.subarray(a, a + 625), k * 625);
    rails.set(w.map.hex.rails.subarray(a, a + 625), k * 625);
  });
  post({ type: 'ownership', chunkIds: ids, owner, controller, roads, rails }, [owner.buffer, controller.buffer, roads.buffer, rails.buffer]);
}

// ---------------------------------------------------------------- 時計 (S1-07)
let speed = 0;
let lastReal = 0;
let owed = 0; // まだ進めていない刻み (小数)
let timer = 0;
/** 1 回の見回りで計算に使ってよい時間 (ms)。これを超えたら残りは次へ (画面からの命令を待たせない) */
const BUDGET_MS = 30;

/** まとめて進めた刻みのあいだに変わった物 */
const batch = {
  ownChunks: new Set<number>(),
  unitsChanged: false,
  log: [] as LogEntry[],
  countries: false,
  rejected: [] as { kind: string; reason: string }[],
  player: false,
  /** 地図の持ち主を全部送り直す (建国で区画がたくさん変わったとき) */
  ownChunksAll: false,
};

function stepOnce(): void {
  if (!world) return;
  const cmds = pending;
  pending = [];
  const t0 = performance.now();
  const r = step(world, cmds);
  dirty = true;
  stepMsMax = Math.max(stepMsMax, performance.now() - t0);
  for (const h of r.changedHexes) batch.ownChunks.add(chunkOf(h));
  if (r.removedUnits.length || r.changedChunks.some((c) => viewChunks.has(c))) batch.unitsChanged = true;
  if (r.log.length) batch.log.push(...r.log);
  if (r.defeated.length || r.log.some((e) => e.kind === 'war' || e.kind === 'peace')) batch.countries = true;
  if (cmds.some((e) => NAME_KINDS.has(e.cmd.kind))) batch.countries = true; // 国名・首都名・地名・遷都 (11/16)
  for (const x of r.rejected) if (x.country === player) batch.rejected.push({ kind: x.kind, reason: x.reason });
  // 建国・引き継ぎで遊ぶ人の国が変わったか
  const p = world.countries.find((c) => c && c.isPlayer && c.alive)?.id ?? 0;
  if (p && p !== player) {
    player = p;
    batch.countries = true;
    batch.player = true;
    batch.ownChunksAll = true;
    foundSaveDue = true;
  }
}

/** 地図の文字・首都の印が変わる命令 (11/16) */
const NAME_KINDS = new Set(['renameCountry', 'renameCapital', 'namePlace', 'moveCapital']);

/** 動いている間に建国・引き継ぎが通った (次の flush のあとすぐ自動セーブ) */
let foundSaveDue = false;

/** 1 回の flush までの刻みでいちばん長かった計算 (ms) */
let stepMsMax = 0;

let lastSummaryTick = -1;
function sendSummaryThrottled(): void {
  if (!world) return;
  // 区画ごとの部隊の数は、早送りでも現実 0.5 秒に 1 回まで
  if (world.tick - lastSummaryTick < Math.max(1, Math.ceil((speed * 500) / MS_PER_TICK_AT_X1))) return;
  lastSummaryTick = world.tick;
  sendSummary();
}

function flush(): void {
  recordHistory();
  if (!world) return;
  post({ type: 'tick', tick: world.tick, speed, stepMs: stepMsMax, tension: world.tension });
  stepMsMax = 0;
  if (batch.ownChunksAll) for (const id of world.map.chunks.keys()) batch.ownChunks.add(id);
  sendOwnership(batch.ownChunks);
  // 建物・防御物・壊れ度が変わったマスも changedHexes に入る (API_STAGE2 2 章)。支配が変わると防壁のつながりも変わる
  if (batch.ownChunks.size) sendInfra(withNeighborChunks(batch.ownChunks));
  if (batch.player) post({ type: 'player', country: player });
  if (batch.player && overlay === 'found') sendFoundMask();
  // 動いている部隊の進み具合も変わるので、見ている区画は毎回送る (数百個まで)
  if (viewChunks.size) sendUnits();
  sendFog();
  sendBattles();
  sendSupply();
  sendLedger(batch.player);
  sendBuildQueue();
  sendProdQueue();
  sendPeaceOffers();
  sendAway();
  sendResearch();
  sendPolicy();
  sendMarket();
  sendArmy();
  sendDiplo();
  sendNaval();
  sendSeaLanes();
  sendAirLanes();
  sendStage5();
  sendAdminLog();
  if (batch.log.length) post({ type: 'log', entries: batch.log.map((e) => ({ tick: e.tick, kind: e.kind, text: e.text, hex: e.hex, countries: [...e.countries] })) });
  // 首都が支配されている国があるあいだは毎回送る (陥落までの残りを出すため。24 か国なので小さい)
  if (batch.countries || world.countries.some((c) => c && c.alive && c.capitalHeldSince >= 0)) post({ type: 'countries', countries: countryViews(world), placeNames: { ...(world.placeNames ?? {}) } });
  for (const x of batch.rejected) post({ type: 'commandResult', kind: x.kind, ok: false, reason: x.reason });
  sendSummaryThrottled();
  batch.ownChunks.clear();
  batch.unitsChanged = false;
  batch.log = [];
  batch.countries = false;
  batch.rejected = [];
  batch.player = false;
  batch.ownChunksAll = false;
  if (foundSaveDue) {
    foundSaveDue = false;
    void autoSaveIfDirty(true);
  }
}

function pump(): void {
  timer = 0;
  try {
    pumpInner();
  } catch (e) {
    // sim の中で止まったら時間を止めて知らせる (同じ刻みを何度もくり返さない)
    speed = 0;
    post({ type: 'error', message: '刻みの計算で止まった: ' + (e instanceof Error ? e.message : String(e)) });
    if (world) post({ type: 'tick', tick: world.tick, speed });
  }
}

function pumpInner(): void {
  if (!world || speed === 0) return;
  const now = performance.now();
  owed += ((now - lastReal) * speed) / MS_PER_TICK_AT_X1;
  lastReal = now;
  let n = 0;
  while (owed >= 1 && performance.now() - now < BUDGET_MS) {
    stepOnce();
    owed -= 1;
    n++;
  }
  if (owed > TICKS_PER_DAY) owed = TICKS_PER_DAY; // 追いつけないときは遅れを捨てる (1 日分まで)
  if (n > 0) {
    flush();
    autoSaveIfNewMonth();
  }
  const wait = Math.max(16, Math.min(1000, ((1 - Math.min(owed, 1)) * MS_PER_TICK_AT_X1) / speed));
  timer = self.setTimeout(pump, wait) as unknown as number;
}

/** ほかの知らせを受けられるよう一息つく (隠れた画面でも setTimeout のように引き延ばされない) */
const yieldNow = () =>
  new Promise<void>((r) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => r();
    ch.port2.postMessage(0);
  });

/** 開発用: n 刻みを全速で進める (0.25 秒ごとに画面へ送って一息つく) */
/**
 * 開発用「空の試し」(上空モードを確かめる): 自国と首都のいちばん近い国の首都のとなりに空港、自国に戦闘機 2・戦術爆撃機 1、
 * 相手に戦闘機 2 を置き、戦争にして、相手の戦闘機に自国の空の制空を出す (距離の確かめはしない。開発用の組み立てだけ)
 */
function devSkyDemo(): void {
  if (!world || !player) return;
  const w = world;
  const me = w.countries[player];
  const other = w.countries
    .filter((c) => c && c.alive && c.id !== player)
    .sort((a, b) => distance(w.map, me.capital, a.capital) - distance(w.map, me.capital, b.capital))[0];
  if (!other) return;
  const hx = w.map.hex;
  const s = b2(w);
  const ap = buildingId('airport');
  const port = (c: number, cap: number): number => {
    const nb = new Int32Array(6);
    neighbors(w.map, cap, nb);
    const h = [...nb].find((x) => x >= 0 && hx.owner[x] === c && hx.controller[x] === c && !hx.site[x] && !hx.building[x]) ?? cap;
    hx.building[h] = ap;
    hx.buildingDamage[h] = 0;
    if (!w.bigBuildings.some((b) => b.key === 'airport' && b.hex === h)) w.bigBuildings.push({ key: 'airport', hex: h, rot: -1 });
    return h;
  };
  const a = port(player, me.capital), b = port(other.id, other.capital);
  me.stock.oil = Math.max(me.stock.oil ?? 0, 5_000_000);
  other.stock.oil = Math.max(other.stock.oil ?? 0, 5_000_000);
  const wing = (c: number, base: number, key: string) => {
    const t = unitDefs.find((u) => u.key === key)!;
    const x = { id: s.nextId++, country: c, type: t.id, base, carrier: -1, strength: 100000, mission: null as null | { kind: 'superiority'; zone: number; hex: number }, resting: false, exp: 100 };
    s.wings.push(x);
    return x;
  };
  wing(player, a, 'fighter');
  wing(player, a, 'fighter');
  wing(player, a, 'tacBomber');
  // 空挺 (11/14) を確かめる: 輸送機 1 団と、空港のマスに空挺 2 部隊
  if (!s.wings.some((x) => x.country === player && unitDefs[x.type].key === 'transportAir')) {
    wing(player, a, 'transportAir');
    const para = unitDefs.find((u) => u.key === 'airborne')!;
    for (let k = 0; k < 2; k++) {
      const u = makeUnit(w, player, para.id, a);
      w.units.set(u.id, u);
    }
  }
  for (const x of [wing(other.id, b, 'fighter'), wing(other.id, b, 'fighter')]) x.mission = { kind: 'superiority', zone: chunkOf(me.capital), hex: me.capital };
  if (!me.atWarWith.includes(other.id)) {
    me.atWarWith.push(other.id);
    other.atWarWith.push(player);
    w.wars.push({ a: player, b: other.id, startTick: w.tick, checkTick: w.tick, aHexesAtCheck: 0, bHexesAtCheck: 0 });
  }
  // 軌道 (S2-39) も確かめられるように: 研究 3 つ・ミサイル発射炉 (首都のそばの平らな 2 マス)・在庫
  const r = researchOf(me);
  for (const k of ['orbit', 'icbm', 'orbitDefense']) if (!r.done.includes(k)) r.done.push(k);
  const ls = buildingId('launchSite');
  if (!w.bigBuildings.some((x) => x.key === 'launchSite' && hx.controller[x.hex] === player)) {
    outer: for (let d0 = 1; d0 <= 6; d0++)
      for (const h of [...w.map.hex.owner.keys()].filter((h) => hx.owner[h] === player && distance(w.map, h, me.capital) === d0))
        for (let rot = 0; rot < 3; rot++) {
          const cells = shapeCells(w.map, h, 'pair', rot);
          if (cells.every((x) => x >= 0 && hx.owner[x] === player && hx.controller[x] === player && !hx.site[x] && !hx.building[x])) {
            for (const x of cells) hx.building[x] = ls;
            w.bigBuildings.push({ key: 'launchSite', hex: h, rot });
            break outer;
          }
        }
  }
  // 艦 (11/14「船のスタックも解消して」を確かめる): 首都にいちばん近い浅い海 (400 マスまで) に 駆逐艦 2 (弱った)・潜水艦 1・輸送船団 1
  if (!s.ships.some((x) => x.country === player)) {
    let seaHex = -1;
    let best = 400;
    for (let h = 0; h < hx.terrain.length; h++) {
      if (hx.terrain[h] !== 1 /* 浅い海 */) continue;
      const d0 = distance(w.map, h, me.capital);
      if (d0 < best) [best, seaHex] = [d0, h];
    }
    if (seaHex >= 0)
      for (const [key, str] of [['destroyer', 60000], ['destroyer', 70000], ['submarine', 100000], ['convoy', 100000]] as const) {
        const t = unitDefs.find((u) => u.key === key)!;
        s.ships.push({ id: s.nextId++, country: player, type: t.id, hex: seaHex, strength: str, order: { kind: 'idle' }, path: [], moveProgress: 0, retreating: false, chasedUntil: -1, cargo: [], exp: 0 });
      }
  }
  devSeaLaneDemo(other.id);
  devSeaControlDemo(other.id);
  devAirLaneDemo(other.id, b);
  const st = orbitStockOf(w, player);
  st.sat = 2;
  st.icbm = 2;
  st.asat = 1;
  sendNaval(true);
  sendSeaLanes(true);
  sendAirLanes(true);
  post({ type: 'countries', countries: countryViews(w), placeNames: { ...(w.placeNames ?? {}) } });
  sendBigBuildings();
}

/**
 * 開発用「空の試し」の続き (11/16 空の道を確かめる): 首都の区画の外の、首都にいちばん近い自国の空きマスに小さな飛行場。
 * そこから 12〜40 マスの自国でない陸に飛び地を 2 つ (まわり 1 マスも自国にする。区画をちがえる) 作り、小さな飛行場を置いて線を作る。
 * 2 つ目の飛び地の空域に相手の戦闘機 3 (制空 0 で線が切れる)
 */
function devAirLaneDemo(enemy: number, enemyBase: number): void {
  const w = world!;
  const hx = w.map.hex;
  const me = w.countries[player];
  if ((me.airLanes ?? []).length >= 2) return;
  const ap = buildingId('airport');
  const nb = new Int32Array(6);
  const capZone = chunkOf(me.capital);
  const free = (h: number) => h >= 0 && isLandHex(w, h) && !hx.site[h] && !hx.building[h];
  const airfield = (h: number) => {
    hx.owner[h] = player;
    hx.controller[h] = player;
    hx.building[h] = ap;
    hx.buildingDamage[h] = 0;
    w.bigBuildings.push({ key: 'airport', hex: h, rot: -1 });
    w.bigBuildings.sort((a, b) => a.hex - b.hex || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  };
  let home = -1;
  let hd = Infinity;
  for (let h = 0; h < hx.terrain.length; h++) {
    if (hx.owner[h] !== player || hx.controller[h] !== player || !free(h) || chunkOf(h) === capZone) continue;
    const d = distance(w.map, h, me.capital);
    if (d < hd) [hd, home] = [d, h];
  }
  if (home < 0) return;
  airfield(home);
  const ring = (h: number): number[] => {
    neighbors(w.map, h, nb);
    return [...nb];
  };
  // まわり 2 マスに自国のマスがない
  const farFromMe = (h: number) =>
    [h, ...ring(h)].every((x) => x >= 0 && ring(x).every((y) => y < 0 || (hx.owner[y] !== player && hx.controller[y] !== player)));
  const cands: [number, number][] = [];
  for (let h = 0; h < hx.terrain.length; h++) {
    if (!free(h) || hx.owner[h] === player || hx.controller[h] === player) continue;
    const d = distance(w.map, h, home);
    if (d >= 12 && d <= 40) cands.push([d, h]);
  }
  cands.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const picks: number[] = [];
  for (const [, h] of cands) {
    if (picks.length >= 2) break;
    const z = chunkOf(h);
    if (z === capZone || z === chunkOf(home) || picks.some((p) => chunkOf(p) === z || distance(w.map, p, h) < 10)) continue;
    if (!ring(h).every(free) || !farFromMe(h)) continue;
    picks.push(h);
  }
  const chunks = new Set<number>([chunkOf(home)]);
  for (const h of picks) {
    for (const x of ring(h)) {
      hx.owner[x] = player;
      hx.controller[x] = player;
      chunks.add(chunkOf(x));
    }
    airfield(h);
    chunks.add(chunkOf(h));
  }
  if (picks[1] !== undefined) {
    const s = b2(w);
    const t = unitDefs.find((u) => u.key === 'fighter')!;
    for (let k = 0; k < 3; k++)
      s.wings.push({ id: s.nextId++, country: enemy, type: t.id, base: enemyBase, carrier: -1, strength: 100000, mission: { kind: 'superiority', zone: chunkOf(picks[1]), hex: picks[1] }, resting: false, exp: 100 });
  }
  touchControl(w);
  airLanesDay(w, player);
  sendOwnership(chunks);
  sendAirLanes(true);
}

/**
 * 開発用「空の試し」の続き (11/16 海の道を確かめる): 首都にいちばん近い自国の海岸に港、
 * 船で行ける近くの無主地の海岸 3 か所を自国の島にして港を置き、線を作る。後ろの 2 本の線に相手の潜水艦を置く (切れた・細い)
 */
function devSeaLaneDemo(enemy: number): void {
  const w = world!;
  const hx = w.map.hex;
  const me = w.countries[player];
  const sail = (h: number) => h >= 0 && (hx.terrain[h] === 0 || hx.terrain[h] === 1);
  const nb = new Int32Array(6);
  const coastal = (h: number) => {
    neighbors(w.map, h, nb);
    return [...nb].filter(sail);
  };
  if ((me.seaLanes ?? []).length >= 3) return;
  // 首都にいちばん近い海岸 (自国か無主地の、建物も町もないマス。無主地なら自国にする)
  let a = -1;
  let ad = Infinity;
  for (let h = 0; h < hx.terrain.length; h++) {
    const free = !hx.owner[h] && !hx.controller[h];
    if ((hx.controller[h] !== player && !free) || !isLandHex(w, h) || hx.site[h] || (hx.building[h] && hx.building[h] !== buildingId('port')) || !coastal(h).length) continue;
    const d = distance(w.map, h, me.capital);
    if (d < ad) [ad, a] = [d, h];
  }
  if (a < 0) return;
  hx.owner[a] = player;
  hx.controller[a] = player;
  hx.building[a] = buildingId('port');
  // 船で行ける海を広げながら、無主地の海岸 (自国の陸にとなりでない) を近い順に 3 つ (おたがい 6 マス以上はなす)
  const seen = new Set<number>(coastal(a));
  let ring = [...seen];
  const picks: number[] = [];
  for (let d = 0; d < 120 && ring.length && picks.length < 3; d++) {
    const next: number[] = [];
    for (const x of ring) {
      neighbors(w.map, x, nb);
      for (const y of [...nb]) {
        if (y < 0 || seen.has(y)) continue;
        seen.add(y);
        if (sail(y)) next.push(y);
        else if (d >= 6 && isLandHex(w, y) && !hx.owner[y] && !hx.controller[y] && !hx.site[y] && !hx.building[y]) {
          neighbors(w.map, y, nb);
          const nearMe = [...nb].some((z) => z >= 0 && hx.controller[z] === player);
          if (!nearMe && picks.every((p) => distance(w.map, p, y) >= 6)) picks.push(y);
        }
      }
    }
    ring = next;
  }
  const chunks = new Set<number>();
  for (const h of picks) {
    hx.owner[h] = player;
    hx.controller[h] = player;
    hx.building[h] = buildingId('port');
    chunks.add(chunkOf(h));
  }
  chunks.add(chunkOf(a));
  touchControl(w);
  seaLanesDay(w, player);
  const s = b2(w);
  const sub = unitDefs.find((u) => u.key === 'submarine')!;
  // 後ろの線から、2 隻 (切れた)・1 隻 (細い) の順に置く
  let n = 2;
  for (const l of [...(me.seaLanes ?? [])].reverse()) {
    const p = lanePath(w, l.from, l.to);
    if (!p || n <= 0) continue;
    const at = p[p.length >> 1];
    // 護衛がいる線は、その数だけ多く置く (打ち消されたあとで n 隻残るように)
    const k = laneThreat(w, player, l).escorts.length + n;
    for (let i = 0; i < k; i++)
      s.ships.push({ id: s.nextId++, country: enemy, type: sub.id, hex: at, strength: 100000, order: { kind: 'idle' }, path: [], moveProgress: 0, retreating: false, chasedUntil: -1, cargo: [], exp: 0 });
    n--;
  }
  sendOwnership(chunks);
  sendSeaLanes(true);
  sendAirLanes(true);
}

/**
 * 開発用「空の試し」の続き (S6-01 制海を確かめる): 首都に近い海の区画を 2 つ選び、自国と相手の軍艦を区画の離れた所に置く
 * (海戦にならないよう 4 マス以上はなす)。1 つ目 = 戦艦 2 対 駆逐艦 2 (制海 1000)、2 つ目 = 戦艦 1 対 駆逐艦 1・軽巡洋艦 1 (制海 428)
 */
function devSeaControlDemo(enemy: number): void {
  const w = world!;
  const hx = w.map.hex;
  const me = w.countries[player];
  const s = b2(w);
  const bb = unitDefs.find((u) => u.key === 'battleship')!;
  if (s.ships.some((x) => x.country === player && x.type === bb.id)) return;
  const used = new Set(s.ships.map((x) => chunkOf(x.hex)));
  const sea: [number, number][] = [];
  for (let h = 0; h < hx.terrain.length; h++)
    if ((hx.terrain[h] === 0 || hx.terrain[h] === 1) && !used.has(chunkOf(h)) && w.map.chunks.has(chunkOf(h))) sea.push([distance(w.map, h, me.capital), h]);
  sea.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const sets: [string[], string[]][] = [
    [['battleship', 'battleship'], ['destroyer', 'destroyer']],
    [['battleship'], ['destroyer', 'lightCruiser']],
  ];
  const put = (c: number, key: string, h: number) => {
    const t = unitDefs.find((u) => u.key === key)!;
    s.ships.push({ id: s.nextId++, country: c, type: t.id, hex: h, strength: 100000, order: { kind: 'idle' }, path: [], moveProgress: 0, retreating: false, chasedUntil: -1, cargo: [], exp: 0 });
  };
  const done = new Set<number>();
  for (const [, a] of sea) {
    if (done.size >= sets.length) break;
    const z = chunkOf(a);
    if (done.has(z)) continue;
    const far = sea.find(([, h]) => chunkOf(h) === z && distance(w.map, a, h) >= 4);
    if (!far) continue;
    const [mine, theirs] = sets[done.size];
    for (const k of mine) put(player, k, a);
    for (const k of theirs) put(enemy, k, far[1]);
    done.add(z);
  }
}

async function devAdvance(total: number): Promise<void> {
  if (!world) return;
  setSpeed(0);
  const t0 = performance.now();
  let done = 0;
  while (done < total && world) {
    const s0 = performance.now();
    while (done < total && performance.now() - s0 < 250) {
      stepOnce();
      done++;
    }
    flush();
    autoSaveIfNewMonth();
    // 終わりは自動の枠に書き終えてから知らせる (知らせを受けてすぐ読み直しても残るように)
    if (done >= total) await autoSaveIfDirty(true);
    post({ type: 'devAdvanced', done, total, ms: performance.now() - t0 });
    await yieldNow();
  }
}

function setSpeed(s: number): void {
  speed = s;
  lastReal = performance.now();
  if (timer) self.clearTimeout(timer);
  timer = 0;
  if (speed > 0) pump();
  if (world) post({ type: 'tick', tick: world.tick, speed });
}

function command(cmd: UiCommand, country?: number, role?: 'admin'): void {
  if (!world) return;
  if (!SIM_COMMANDS.has(cmd.kind)) {
    post({ type: 'commandResult', kind: cmd.kind, ok: false, reason: 'まだ使えない (sim の入り口を待っている)' });
    return;
  }
  const newCountry = cmd.kind === 'foundCountry' || cmd.kind === 'takeOverCountry';
  // 建国・引き継ぎは「国なし (0)」か「負けた国」から出す
  const from = country ?? player;
  if (!from && !newCountry) {
    post({ type: 'commandResult', kind: cmd.kind, ok: false, reason: '遊ぶ国がまだない' });
    return;
  }
  const envs: CommandEnvelope[] = [];
  if (cmd.kind === 'setPlayer') {
    // 段階 1 の開発用: 動かす国を替える。前の国はコンピューターに戻す
    if (cmd.isPlayer && player && player !== from) envs.push({ country: player, seq: seq++, cmd: { kind: 'setPlayer', isPlayer: false } });
    player = cmd.isPlayer ? from : 0;
  }
  envs.push({ country: from, seq: seq++, cmd: cmd as CommandEnvelope['cmd'], ...(role ? { role } : {}) });
  if (DIPLO_KINDS.has(cmd.kind)) diploDirty = true;
  if (speed > 0) {
    // 動いているときは次の刻みで sim が確かめる。断られたら理由を commandResult で返す
    pending.push(...envs);
    post({ type: 'commandResult', kind: cmd.kind, ok: true });
  } else {
    // 止めているときは時間を進めずにすぐ受け付ける (sim の acceptCommands)
    const logStart = world.log.length;
    const rej = acceptCommands(world, envs);
    const added = world.log.slice(logStart);
    if (added.length) post({ type: 'log', entries: added.map((e) => ({ tick: e.tick, kind: e.kind, text: e.text, hex: e.hex, countries: [...e.countries] })) });
    const r = rej.find((x) => x.country === from);
    post({ type: 'commandResult', kind: cmd.kind, ok: !r, reason: r?.reason });
    if (!r) dirty = true;
    afterAccept(newCountry);
  }
  if (cmd.kind === 'setPlayer') {
    // 止めていても画面がすぐ「自分の国」を出せるよう、受け付けた後の見え方を先に送る
    post({ type: 'countries', countries: countryViews(world).map((c) => ({ ...c, isPlayer: c.id === player })), placeNames: { ...(world.placeNames ?? {}) } });
    // 画面が建国の手順や負けの画面にいても、遊ぶ画面へ移れるように
    if (player) post({ type: 'player', country: player });
  }
}

/** 止めたまま命令を受け付けたあと、変わったかもしれない物を送り直す (建国などは changedHexes に出ないので読み直す) */
function afterAccept(newCountry: boolean): void {
  if (!world) return;
  const p = world.countries.find((c) => c && c.isPlayer && c.alive)?.id ?? 0;
  // 建国・引き継ぎが通ったときだけ (断られたときは何も変わっていない)
  if (newCountry && p && p !== player) {
    sendOwnership(new Set(world.map.chunks.keys()));
    player = p;
    post({ type: 'player', country: player });
    if (overlay === 'found') sendFoundMask();
    sendSummary();
    void autoSaveIfDirty(true); // 建国・引き継ぎはすぐ残す (SAV-03)
  }
  post({ type: 'countries', countries: countryViews(world), placeNames: { ...(world.placeNames ?? {}) } });
  sendPeaceOffers();
  sendLedger(true);
  sendBuildQueue();
  sendProdQueue();
  sendAway();
  sendResearch(true);
  sendPolicy(true);
  sendMarket(true);
  sendDiplo(true);
  fogMask = undefined;
  sendFog();
  sendNaval(true);
  sendSeaLanes(true);
  sendAirLanes(true);
  if (overlay === 'supply') sendDepots();
  if (lastBuildCheck >= 0) sendBuildOptions(lastBuildCheck);
  if (viewChunks.size) sendUnits();
  // 止めたままの建設・防御物などは changedHexes に出ないので、見ている区画を送り直す
  if (newCountry) sendInfra(world.map.chunks.keys());
  else if (viewChunks.size) sendInfra(withNeighborChunks(viewChunks));
}

self.onmessage = async (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  try {
    switch (msg.type) {
      case 'newWorld': {
        setSpeed(0);
        resetMarketMemory();
        owed = 0;
        pending = [];
        player = 0;
        const t0 = performance.now();
        const bytes = await worldMapBytes();
        world = generateWorldFromData(bytes, msg.seed);
        prepareWorld(world);
        lastSummaryTick = -1;
        lastMonth = monthOf(world.tick);
        dirty = false;
        sendMap('new', performance.now() - t0);
        startHistory();
        sendInfra(world.map.chunks.keys());
        sendSummary();
        sendBattles();
        if (viewChunks.size) sendUnits();
        post({ type: 'tick', tick: world.tick, speed, tension: world.tension });
        break;
      }
      case 'devGrowMap': {
        if (!world) break;
        const t0 = performance.now();
        const n = world.mapVersion + 1;
        const cols = generateStrip(world.seed, n, world.map.rows);
        // 帯の西の端は古い世界の側。並びの最後 (東の端、つなぎ目の手前) に足す
        insertChunkColumns(world.map, world.map.columnOrder.length, cols);
        world.mapVersion = n;
        sendMap('grow', performance.now() - t0);
        break;
      }
      case 'buildPreview': {
        if (!world || !player) break;
        const shape = shapeOf(msg.key);
        const cells = shapeCells(world.map, msg.hex, shape, msg.rot).filter((h) => h >= 0);
        const r = msg.what === 'fort' ? canBuildFort(world, player, msg.hex, msg.key, msg.rot) : canBuildAt(world, player, msg.hex, msg.key, msg.rot);
        post({ type: 'buildPreview', hex: msg.hex, key: msg.key, rot: msg.rot, cells, ok: r.ok, reason: r.reason });
        break;
      }
      case 'prodCheck':
        if (world && player) {
          // 作れる種類と型 (sim の producibleModels。研究で開いた物・試作の済んだ設計)。日数は型の生産点で見積もる
          const L = world.countries[player].ledger;
          const per = L.production - L.ammoPoints;
          post({
            type: 'prodEstimates',
            items: producibleModels(world, player).map((m) => {
              const t = refitTarget(world!, m.model ?? m.unit);
              const def = t ? defOf(world!, t.type, t.model) : unitDefs.find((d) => d.key === m.unit)!;
              const e = productionEstimate(world!, player, m.unit);
              return { key: m.unit, model: m.model, name: m.name, domain: m.domain, days: per > 0 ? Math.ceil((def.production * 1000) / per) : -1, cost: def.cost as Record<string, number>, manpower: e.manpower as number };
            }),
          });
        }
        sendProdQueue(true);
        break;
      case 'buildCheck':
        sendBuildOptions(msg.hex);
        break;
      case 'devPlace': {
        // 開発用: sim の命令を通さずにマスへ直接置く (描き方を見るだけ。本番では使わない)
        if (!world) break;
        const hx = world.map.hex;
        if (msg.building !== undefined) {
          hx.building[msg.hex] = msg.building;
          hx.buildingDamage[msg.hex] = 0;
        }
        if (msg.fort !== undefined) {
          hx.fort[msg.hex] = msg.fort;
          hx.fortHp[msg.hex] = (stage2Tables.forts.find((f) => f.id === msg.fort)?.hp ?? 0) * fortsTable.hpScale;
        }
        if (msg.big) (world.bigBuildings ??= []).push({ key: msg.big.key, hex: msg.hex, rot: msg.big.rot });
        if (msg.damage !== undefined) hx.buildingDamage[msg.hex] = msg.damage;
        if (msg.controller !== undefined) hx.controller[msg.hex] = msg.controller;
        sendInfra(withNeighborChunks([chunkOf(msg.hex)]));
        sendBigBuildings();
        break;
      }
      case 'devAdvance':
        await devAdvance(Math.max(0, Math.min(24 * 365 * 20, msg.ticks | 0)));
        break;
      case 'devSkyDemo':
        devSkyDemo();
        break;
      case 'command':
        command(msg.cmd, msg.country);
        break;
      case 'autoSave':
        autoSaveOn = msg.on;
        break;
      case 'research':
        researchOpen = msg.open;
        sendResearch(true);
        break;
      case 'market':
        marketOpen = msg.open;
        marketDev = !!msg.dev;
        sendMarket(true);
        break;
      case 'army':
        armyOpen = !!msg.open;
        sendArmy(true);
        break;
      case 'diplo':
        diploOpen = msg.open;
        sendDiplo(true);
        break;
      case 'diploCheck':
        if (world && player) post({ type: 'diploCheck', seq: msg.seq, check: diploCheck(world, player, msg.target, msg.template, msg.clauses, msg.days) });
        break;
      case 'aidRoute':
        if (world && player) post({ type: 'aidRoute', seq: msg.seq, check: aidRouteCheck(world, player, msg.target) });
        break;
      case 'designPreview':
        if (world && player) post({ type: 'designPreview', node: msg.node, alloc: msg.alloc, preview: designPreview(world, player, msg.node, msg.alloc) });
        break;
      case 'refitOptions':
        refitOptions(msg.unitIds);
        break;
      case 'devGift':
        // 開発用のギフトコード (S2-38): 画面は ?debug の組み立てだけ出す。手元の世界では遊ぶ人が管理する人。公開の組み立てでは受けない
        if (world && player && import.meta.env.VITE_PUBLIC !== '1') {
          const code = String(msg.code).trim().toLowerCase();
          command({ kind: 'redeemGift', gift: 'admin', nation: msg.nation ?? player, pack: code } as UiCommand, player, 'admin');
          sendAdminLog();
        }
        break;
      case 'replay':
        if (msg.op === 'start') void replay();
        else if (replaying) {
          if (msg.op === 'stop') replaying.stop = true;
          else replaying.pause = msg.op === 'pause';
        }
        break;
      case 'wmdCheck':
        if (world && player) post({ type: 'wmdCheck', carrier: msg.carrier, target: msg.target, reason: cannotLaunchWmd(world, player, msg.carrier, msg.target, msg.heavy === true) });
        break;
      case 'tracePlan':
        if (world && player) post({ type: 'tracePlan', ...tracePlan(msg.mode, msg.line ? hexLine(msg.hexes[0], msg.hexes[msg.hexes.length - 1]) : msg.hexes, msg.pace) });
        break;
      case 'traceBuild': {
        if (!world || !player) break;
        const m = msg.mode;
        if (typeof m === 'object' && 'line' in m) {
          const line = joinEdges(msg.hexes).slice(0, 60);
          const target = m.army !== undefined ? { army: m.army } : { unit: m.unit };
          command({ kind: 'setAwayOrder', ...target, order: m.line === 'holdLine' ? { kind: 'holdLine', line } : { kind: 'fallback', line } } as UiCommand);
        } else if (m === 'railRaze' || m === 'railFix') {
          const hs = joinEdges(msg.hexes);
          for (let k = 0; k + 1 < hs.length; k++) command({ kind: m === 'railRaze' ? 'destroyEdge' : 'repairEdge', hexA: hs[k], hexB: hs[k + 1] });
        } else if (typeof m === 'string') {
          const hs = joinEdges(msg.hexes);
          for (let k = 0; k + 1 < hs.length; k++) command({ kind: 'buildEdge', hexA: hs[k], hexB: hs[k + 1], edge: m, pace: msg.pace });
        } else if ('fort' in m) command({ kind: 'buildMany', fort: m.fort, hexes: msg.hexes, pace: msg.pace });
        else if ('building' in m) for (const h of [...new Set(msg.hexes)]) if (canBuildAt(world, player, h, m.building).ok) command({ kind: 'build', hex: h, building: m.building, pace: msg.pace });
        break;
      }
      case 'overlay':
        overlay = msg.kind;
        if (overlay === 'supply') sendSupply(true);
        if (overlay === 'found') sendFoundMask();
        else sendFog(true);
        break;
      case 'newspaper': {
        // 朝刊 (S3-11): 手元では閉じているあいだ時が進まないので、from を渡されなければ この 1 か月 (現実 1 時間) の号
        if (!world || !player) break;
        const mask = fog();
        const from = Math.max(0, msg.from ?? world.tick - 30 * TICKS_PER_DAY);
        post({ type: 'editions', editions: buildEditions(world, player, from, world.tick, mask ? { visible: (h) => mask[h] > 0 } : {}) });
        break;
      }
      case 'history':
        // 年表 (S3-13): 世界と自国
        if (world) post({ type: 'history', world: worldHistory(world), nation: player ? nationHistory(world, player) : [] });
        break;
      case 'fog':
        fogOn = msg.on;
        fogMask = undefined;
        sendFog(true);
        if (viewChunks.size) sendUnits();
        sendSummary();
        sendNaval(true);
  sendSeaLanes(true);
  sendAirLanes(true);
        sendBattles();
        break;
      case 'foundCheck': {
        if (!world) break;
        const r = canFoundAt(world, msg.hex);
        const plan = r.ok ? foundingPlan(world, msg.hex) : { territory: [], towns: [] };
        let look: FoundSpotLook | undefined;
        if (r.ok) {
          const kit = foundingKit(world, msg.hex);
          const deposits: Record<number, number> = {};
          for (const h of plan.territory) {
            const d = world.map.hex.deposit[h];
            if (d & 7 && !(d & 0x20)) deposits[d & 7] = (deposits[d & 7] ?? 0) + 1;
          }
          look = {
            danger: { level: kit.danger.level, name: kit.danger.name },
            divisions: kit.divisions,
            trenches: kit.trenches.length,
            buildings: foundStartBuildings(world, msg.hex),
            deposits,
          };
        }
        post({ type: 'foundCheck', hex: msg.hex, ok: r.ok, reason: r.ok ? undefined : r.reason, territory: plan.territory, towns: plan.towns, look });
        break;
      }
      case 'foundColors':
        if (world) post({ type: 'foundColors', choices: foundColors(world, player) });
        break;
      case 'takeOverCandidates':
        if (world) post({ type: 'takeOverCandidates', countries: takeOverCandidates(world), restart: player ? restartBlock(world, player) : null });
        break;
      case 'countryStats': {
        if (!world) break;
        // 領土・部隊の数 (sim の unitCapOf)・部隊の維持 (お金/日、sim の armyUpkeepOf。上限は 11/12 PRD-06 でなくなった)
        const st = unitCapOf(world, msg.country);
        post({ type: 'countryStats', country: msg.country, territory: st.territory, units: st.units, cap: st.cap, upkeep: Math.round(armyUpkeepOf(world, msg.country) / 1000) });
        break;
      }
      case 'warCheck':
        if (world) post({ type: 'warCheck', target: msg.target, reason: player ? cannotDeclareWar(world, player, msg.target) : '遊ぶ国がない' });
        break;
      case 'save':
        void save(msg.slot);
        break;
      case 'load':
        resetMarketMemory();
        load().catch((e) => post({ type: 'error', message: '読み込めない: ' + (e instanceof Error ? e.message : String(e)) }));
        break;
      case 'saveInfo':
        sendSaveInfo();
        break;
      case 'battleInfo':
        post({ type: 'battleInfo', info: battleInfo(msg.id) });
        break;
      case 'setSpeed':
        setSpeed(msg.speed);
        if (msg.speed === 0) void autoSaveIfDirty(true); // 止めたら残す (SAV-03)
        break;
      case 'view':
        // TECH 2 章 C 層: 見ている区画 + まわり 1 区画だけ。引いているときは送らない
        viewChunks = msg.hexPx >= UNIT_HEX_PX ? new Set(msg.chunkIds) : new Set();
        sendUnits();
        break;
    }
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};
