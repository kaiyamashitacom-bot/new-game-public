// 海の道 (11/16 ユーザー「港と港を繋げる海の運送も海に線を描いてそこを壊したり切れると貿易が止まったり飛地への補給ができなくなったり」)。
// - 線 = 港から港への海のマスの並び。自国の港どうし (陸でつながらない港のまとまりごとに、いちばん近いつながった港へ 1 本) と、
//   貿易の条項のある相手の港 (陸の国境がない相手だけ。番号の小さい国が持つ。港を建てていない国は海に面した町・都市) へ。国の 1 日に作り直す (Country.seaLanes に端だけ残す)
// - 線のマスの並びは地形だけで決まる (港の番号の組と地図の版で覚えておく。保存しなくても同じ並びになる)
// - 太さ ‰: 線から reach マス以内の、戦争している相手の軍艦 1 隻ごとに threatShare 細る。0 で切れる。
//   自国 (貿易の線は両国) の駆逐艦・輸送船団の護衛 1 つが 1 隻を打ち消す (前の「海ごとの潜水艦」の決まりを線ごとにした)。
//   そのあと、線の通る区画の制海 (S6-01、seacontrol.ts。貿易の線は 2 国を 1 つの側に) のいちばん低い所 m で × min(1000, m × 2) ÷ 1000。m = 0 で切れる
// - 使う所: 運ぶ形の補給の港どうし (logistics.ts)・段階 1 の補給 (supply.ts)・飛び地 (found.ts)・貿易の条項 (diplomacy.ts)
import { blockadeFactor } from './straits';
import { policyCount } from './policy';
import { logisticsTable, milli, TERRAIN, unitDefs } from '@game/data';
import type { SeaLane, World } from './state';
import type { Ship } from './state2b';
import { SITE, chunkOf, distance, neighbors } from './hex';
import { buildingId } from './economy';
import { atWar, chunksControlledBy, isLandHex, isWaterHex } from './world';
import { laneControlMul, seaControlOf } from './seacontrol';

const SL = logisticsTable.seaLane;
const THREAT_SHARE = milli(SL.threatShare);
const nb6 = new Int32Array(6);

/** 艦の種類の番号 → 線を細らせる軍艦か・護衛か */
const THREAT = new Set(SL.threats);
const ESCORT = new Set(SL.escorts);

/** 艦が通れる海 (深い海・浅い海)。naval.ts の sailable と同じ */
function sailable(world: World, h: number): boolean {
  const t = world.map.hex.terrain[h];
  return h >= 0 && (t === TERRAIN.deepSea || t === TERRAIN.shallowSea);
}

/** 線の端になる港: 建物の港。段階 1 の距離の補給の世界 (試験の小さな世界) は海に面した町・都市・首都も */
export function isLanePort(world: World, country: number, h: number): boolean {
  const hx = world.map.hex;
  if (hx.controller[h] !== country || !isLandHex(world, h)) return false;
  const port = hx.building[h] === buildingId('port');
  if (!port && (world.logistics || hx.site[h] === SITE.none)) return false;
  neighbors(world.map, h, nb6);
  for (let d = 0; d < 6; d++) if (nb6[d] >= 0 && sailable(world, nb6[d])) return true;
  return false;
}

/**
 * 貿易の線の端: 建物の港。港を建てていない国は、海に面した町・都市・首都 (船の着く所。isPortHex と同じ考え)
 */
export function tradePorts(world: World, country: number): number[] {
  const own = lanePorts(world, country);
  if (own.length) return own;
  const hx = world.map.hex;
  const out: number[] = [];
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== country || hx.site[h] === SITE.none || !isLandHex(world, h)) continue;
      if (waterOf(world, h).length) out.push(h);
    }
  return out.sort((a, b) => a - b);
}

/** 国の港 (マスの番号の小さい順) */
export function lanePorts(world: World, country: number): number[] {
  const out: number[] = [];
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (isLanePort(world, country, h)) out.push(h);
    }
  return out.sort((a, b) => a - b);
}

// ---------------------------------------------------------------- 線のマスの並び (地形だけで決まる。覚えておく)

type PathCache = {
  version: number;
  cap: number;
  paths: Map<string, number[] | null>;
  near: Map<string, Set<number>>;
  /** 線の通る区画 (番号の小さい順) */
  zones: Map<string, number[]>;
};
const cache = new WeakMap<World, PathCache>();
function cacheOf(world: World): PathCache {
  let c = cache.get(world);
  if (!c || c.version !== world.mapVersion || c.cap !== world.map.capacity) {
    c = {
      version: world.mapVersion,
      cap: world.map.capacity,
      paths: new Map(),
      near: new Map(),
      zones: new Map(),
    };
    cache.set(world, c);
  }
  // 長い遊びで増えすぎたら捨てる (また同じ並びが作れる)
  if (c.paths.size > 4000) {
    c.paths.clear();
    c.near.clear();
    c.zones.clear();
  }
  return c;
}

let prevBuf = new Int32Array(0);
let stampBuf = new Int32Array(0);
let round = 0;

/**
 * 港 from のとなりの海から、港 to のとなりの海までの海のマスの並び (幅優先。となりは番号の小さい順)。
 * 湖の中と外はつながらない。maxLen マスより長い・届かないなら null
 */
function findPath(world: World, from: number, to: number): number[] | null {
  const n = world.map.capacity << 10;
  if (prevBuf.length !== n) {
    prevBuf = new Int32Array(n);
    stampBuf = new Int32Array(n);
    round = 0;
  }
  const r = ++round;
  const starts = waterOf(world, from);
  const goal = new Set(waterOf(world, to));
  if (!starts.length || !goal.size) return null;
  const hx = world.map.hex;
  let q: number[] = [];
  for (const s of starts) {
    stampBuf[s] = r;
    prevBuf[s] = -1;
    q.push(s);
  }
  const ns: number[] = [];
  for (let len = 1; q.length && len <= SL.maxLen; len++) {
    const next: number[] = [];
    for (const h of q) {
      if (goal.has(h)) {
        const path: number[] = [];
        for (let y = h; y !== -1; y = prevBuf[y]) path.push(y);
        return path.reverse();
      }
      neighbors(world.map, h, nb6);
      const lake = hx.flags[h] & 4;
      ns.length = 0;
      for (let d = 0; d < 6; d++) ns.push(nb6[d]);
      ns.sort((a, b) => a - b);
      for (const x of ns) {
        if (x < 0 || stampBuf[x] === r || !sailable(world, x) || (hx.flags[x] & 4) !== lake) continue;
        stampBuf[x] = r;
        prevBuf[x] = h;
        next.push(x);
      }
    }
    q = next;
  }
  return null;
}
/** 港のとなりの、艦が通れる海 (番号の小さい順) */
function waterOf(world: World, h: number): number[] {
  neighbors(world.map, h, nb6);
  return [...nb6].filter((x) => x >= 0 && sailable(world, x)).sort((a, b) => a - b);
}

/** 線のマスの並び (海のマス。港 from のとなりから港 to のとなりまで)。なければ null */
export function lanePath(world: World, from: number, to: number): number[] | null {
  const c = cacheOf(world);
  const k = `${from}>${to}`;
  let p = c.paths.get(k);
  if (p === undefined) {
    p = findPath(world, from, to);
    c.paths.set(k, p);
  }
  return p;
}

/** 線から reach マス以内の海のマス (艦を数える所) */
function laneNear(world: World, lane: SeaLane): Set<number> {
  const c = cacheOf(world);
  const k = `${lane.from}>${lane.to}`;
  let s = c.near.get(k);
  if (s) return s;
  s = new Set(lanePath(world, lane.from, lane.to) ?? []);
  let ring = [...s];
  for (let d = 0; d < SL.reach; d++) {
    const next: number[] = [];
    for (const h of ring) {
      neighbors(world.map, h, nb6);
      for (let j = 0; j < 6; j++) {
        const x = nb6[j];
        if (x >= 0 && !s.has(x) && isWaterHex(world, x)) {
          s.add(x);
          next.push(x);
        }
      }
    }
    ring = next;
  }
  c.near.set(k, s);
  return s;
}

/** 線の通る区画 (番号の小さい順。覚えておく) */
function laneZones(world: World, lane: SeaLane): number[] {
  const c = cacheOf(world);
  const k = `${lane.from}>${lane.to}`;
  let z = c.zones.get(k);
  if (!z) {
    z = [...new Set((lanePath(world, lane.from, lane.to) ?? []).map(chunkOf))].sort((a, b) => a - b);
    c.zones.set(k, z);
  }
  return z;
}

// ---------------------------------------------------------------- 線を作る (国の 1 日)

/** 艦が通れる海のつながりの番号 (湖の中と外は別)。地図の版で覚えておく */
const sailCache = new WeakMap<World, { version: number; cap: number; comp: Int32Array }>();
function sailComponents(world: World): Int32Array {
  const c = sailCache.get(world);
  if (c && c.version === world.mapVersion && c.cap === world.map.capacity) return c.comp;
  const hx = world.map.hex;
  const comp = new Int32Array(world.map.capacity << 10).fill(-1);
  const ids = [...world.map.chunks.keys()].sort((a, b) => a - b);
  const q: number[] = [];
  for (const cid of ids)
    for (let i = 0; i < 625; i++) {
      const s = (cid << 10) + i;
      if (comp[s] >= 0 || !sailable(world, s)) continue;
      comp[s] = s;
      q.length = 0;
      q.push(s);
      const lake = hx.flags[s] & 4;
      for (let k = 0; k < q.length; k++) {
        neighbors(world.map, q[k], nb6);
        for (let d = 0; d < 6; d++) {
          const j = nb6[d];
          if (j >= 0 && comp[j] < 0 && sailable(world, j) && (hx.flags[j] & 4) === lake) {
            comp[j] = s;
            q.push(j);
          }
        }
      }
    }
  sailCache.set(world, { version: world.mapVersion, cap: world.map.capacity, comp });
  return comp;
}

/** 港の面している海の番号 (艦が通れる海のつながり。小さい順) */
function seasOf(world: World, comp: Int32Array, h: number): number[] {
  return [...new Set(waterOf(world, h).map((x) => comp[x]))].sort((a, b) => a - b);
}
const shareSea = (a: number[], b: number[]) => a.some((x) => b.includes(x));

/**
 * 国の線を作る (書き込まない)。自国の港を「自国の陸でつながったまとまり」に分け、
 * 首都のまとまりから順に、まだつながらないまとまりのうち いちばん近い港の組を 1 本ずつ結ぶ (同じ海の中だけ)。
 * 貿易の線は、番号の小さい国の方が作る (陸の国境がある相手は陸で運ぶので作らない)
 */
export function buildSeaLanes(world: World, country: number): SeaLane[] {
  const c = world.countries[country];
  if (!c || !c.alive) return [];
  const comp = sailComponents(world);
  const ports = lanePorts(world, country);
  const out: SeaLane[] = [];
  const seas = new Map<number, number[]>();
  for (const p of ports) seas.set(p, seasOf(world, comp, p));
  if (ports.length > 1) ownLanes(world, country, ports, seas, out);
  tradeLanes(world, country, comp, out);
  return out;
}

function ownLanes(
  world: World,
  country: number,
  ports: number[],
  seas: Map<number, number[]>,
  out: SeaLane[],
): void {
  const hx = world.map.hex;
  // 港のまとまり (自国が支配する陸でつながった港。まとまりの番号 = いちばん小さい港のマス)
  const groupOf = new Map<number, number>();
  const groups: { id: number; ports: number[] }[] = [];
  let capitalGroup = -1;
  const seen = new Set<number>();
  for (const p of ports) {
    if (groupOf.has(p)) continue;
    const g = { id: p, ports: [] as number[] };
    groups.push(g);
    const q = [p];
    seen.add(p);
    for (let k = 0; k < q.length; k++) {
      const h = q[k];
      if (h === world.countries[country].capital) capitalGroup = p;
      if (seas.has(h)) {
        groupOf.set(h, p);
        g.ports.push(h);
      }
      neighbors(world.map, h, nb6);
      for (let d = 0; d < 6; d++) {
        const x = nb6[d];
        if (x >= 0 && !seen.has(x) && hx.controller[x] === country && isLandHex(world, x)) {
          seen.add(x);
          q.push(x);
        }
      }
    }
    g.ports.sort((a, b) => a - b);
  }
  if (groups.length < 2) return;
  const inTree = new Set<number>();
  const treePorts: number[] = [];
  const failed = new Set<string>();
  /** まとまり g から、つながった港へのいちばん近い組 */
  type Best = { d: number; p: number; q: number } | null;
  const best = new Map<number, Best>();
  const better = (b: Best, d: number, p: number, q: number) =>
    !b || d < b.d || (d === b.d && (p < b.p || (p === b.p && q < b.q)));
  const scan = (g: { id: number; ports: number[] }, targets: number[], b: Best): Best => {
    for (const p of g.ports)
      for (const q of targets) {
        if (failed.has(`${p}>${q}`) || !shareSea(seas.get(p)!, seas.get(q)!)) continue;
        const d = distance(world.map, p, q);
        if (better(b, d, p, q)) b = { d, p, q };
      }
    return b;
  };
  const join = (g: { id: number; ports: number[] }) => {
    inTree.add(g.id);
    treePorts.push(...g.ports);
    for (const o of groups) if (!inTree.has(o.id)) best.set(o.id, scan(o, g.ports, best.get(o.id) ?? null));
  };
  join(groups.find((g) => g.id === capitalGroup) ?? groups[0]);
  while (inTree.size < groups.length && out.length < SL.maxOwn) {
    let pick: { id: number; ports: number[] } | undefined;
    for (const g of groups) {
      if (inTree.has(g.id)) continue;
      const b = best.get(g.id);
      if (!b) continue;
      const pb = pick ? best.get(pick.id)! : null;
      if (!pb || b.d < pb.d || (b.d === pb.d && g.id < pick!.id)) pick = g;
    }
    if (!pick) {
      // どこにも海でつながらないまとまり: そこから新しい木を始める
      join(groups.find((g) => !inTree.has(g.id))!);
      continue;
    }
    const b = best.get(pick.id)!;
    if (!lanePath(world, b.p, b.q)) {
      failed.add(`${b.p}>${b.q}`);
      best.set(pick.id, scan(pick, treePorts, null));
      continue;
    }
    out.push({ from: b.p, to: b.q, partner: country });
    join(pick);
  }
}

/** 貿易の条項が生きている相手 (番号の小さい順。自分の方が番号が小さい相手だけ) */
function tradePartners(world: World, country: number): number[] {
  const set = new Set<number>();
  for (const t of world.treaties) {
    if (!t.template || (t.end !== -1 && world.tick >= t.end)) continue;
    for (const cl of t.clauses) {
      if (cl.kind !== 'trade') continue;
      const [a, b] = cl.from < cl.to ? [cl.from, cl.to] : [cl.to, cl.from];
      if (a === country && world.countries[b]?.alive && !atWar(world, a, b)) set.add(b);
    }
  }
  return [...set].sort((a, b) => a - b);
}

/** 国 a と b の陸の国境があるか (支配しているマスどうしが陸でとなり) */
export function landBorder(world: World, a: number, b: number): boolean {
  const hx = world.map.hex;
  for (const cid of chunksControlledBy(world, a))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== a || !isLandHex(world, h)) continue;
      neighbors(world.map, h, nb6);
      for (let d = 0; d < 6; d++) {
        const x = nb6[d];
        if (x >= 0 && hx.controller[x] === b && isLandHex(world, x)) return true;
      }
    }
  return false;
}

function tradeLanes(world: World, country: number, comp: Int32Array, out: SeaLane[]): void {
  const partners = tradePartners(world, country);
  if (!partners.length) return;
  const ports = tradePorts(world, country);
  if (!ports.length) return;
  const seas = new Map(ports.map((p) => [p, seasOf(world, comp, p)]));
  let n = 0;
  for (const partner of partners) {
    if (n >= SL.maxTrade) break;
    if (landBorder(world, country, partner)) continue;
    const theirs = tradePorts(world, partner);
    const pairs: { d: number; p: number; q: number }[] = [];
    for (const q of theirs) {
      const sq = seasOf(world, comp, q);
      for (const p of ports)
        if (shareSea(seas.get(p)!, sq)) pairs.push({ d: distance(world.map, p, q), p, q });
    }
    pairs.sort((x, y) => x.d - y.d || x.p - y.p || x.q - y.q);
    // 近い組から 4 つまで試す (海がつながらない組を飛ばす)
    for (const pr of pairs.slice(0, 4))
      if (lanePath(world, pr.p, pr.q)) {
        out.push({ from: pr.p, to: pr.q, partner });
        n++;
        break;
      }
  }
}

/** 国の 1 日のはじめ: 線を作り直す (countryDay の中、飛び地を決める前) */
export function seaLanesDay(world: World, country: number): void {
  const c = world.countries[country];
  if (!c) return;
  c.seaLanes = buildSeaLanes(world, country);
}

/** 国の線 (自分が持つ物)。まだ作っていない国 (試験・読み直した直後) はその場で作る (書き込まない) */
export function lanesOf(world: World, country: number): SeaLane[] {
  const c = world.countries[country];
  if (!c) return [];
  return c.seaLanes ?? buildSeaLanes(world, country);
}

// ---------------------------------------------------------------- 太さ

export type LaneThreat = {
  strength: number;
  threats: Ship[];
  escorts: Ship[];
  /** 線の通る区画の制海のいちばん低い所 ‰ (S6-01。艦がいなければ 1000) */
  control: number;
};

/**
 * 線の太さ ‰ と、細らせている艦・護衛の艦 (艦の番号の小さい順)。owner = 線を持つ国。
 * 戦争している相手 (貿易の線は 2 国のどちらかと) の軍艦が線から reach マス以内にいると 1 隻ごとに細る。退いている艦は数えない
 */
export function laneThreat(world: World, owner: number, lane: SeaLane): LaneThreat {
  const s = world.b2;
  const threats: Ship[] = [];
  const escorts: Ship[] = [];
  if (s && s.ships.length) {
    const near = laneNear(world, lane);
    const parties = lane.partner === owner ? [owner] : [owner, lane.partner];
    for (const x of [...s.ships].sort((a, b) => a.id - b.id)) {
      if (x.strength <= 0 || x.retreating || !near.has(x.hex)) continue;
      const k = unitDefs[x.type].key;
      if (THREAT.has(k) && parties.some((p) => atWar(world, p, x.country))) threats.push(x);
      else if (ESCORT.has(k) && parties.includes(x.country)) escorts.push(x);
    }
  }
  // 国の歩み (S5-01)「船団の護り」: 潜水艦で細くなる分を 1 隻ぶん打ち消す
  const subs = threats.filter((x) => unitDefs[x.type].key === 'submarine').length;
  const cancel = Math.min(subs, policyCount(world.countries[owner], 'laneSubCancel'));
  const n = Math.max(0, threats.length - escorts.length - cancel);
  // 段階 5 (S5-07): 通れない海峡を通る線は回り道で細る・回り道がなければ止まる (straits.ts。封鎖がなければ ×1)
  const f = blockadeFactor(world, owner, lane);
  let strength = Math.floor((Math.max(0, 1000 - THREAT_SHARE * n) * f) / 1000);
  // 制海 (S6-01): 線の通る区画のいちばん低い制海 m で × min(1000, m × 2) ÷ 1000 (m = 0 で切れる)
  let control = 1000;
  if (s && s.ships.length) {
    const parties = lane.partner === owner ? [owner] : [owner, lane.partner];
    for (const z of laneZones(world, lane)) {
      control = Math.min(control, seaControlOf(world, z, parties));
      if (!control) break;
    }
    strength = Math.floor((strength * laneControlMul(control)) / 1000);
  }
  return { strength, threats, escorts, control };
}

export function laneStrength(world: World, owner: number, lane: SeaLane): number {
  return laneThreat(world, owner, lane).strength;
}

/** 貿易の条項の 2 国のあいだの海の道の太さ ‰ (海の線がなければ 1000 = 陸で運ぶ・まだ線がない) */
export function tradeLaneShare(world: World, a: number, b: number): number {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  const lane = world.countries[lo]?.seaLanes?.find((l) => l.partner === hi);
  return lane ? laneStrength(world, lo, lane) : 1000;
}

/** 自国の港どうしの線 (補給が使う): 港 → 相手の港・太さ ‰・海のマスの数 */
export function ownLaneLinks(
  world: World,
  country: number,
): { a: number; b: number; strength: number; len: number }[] {
  const out: { a: number; b: number; strength: number; len: number }[] = [];
  for (const l of lanesOf(world, country)) {
    if (l.partner !== country) continue;
    const p = lanePath(world, l.from, l.to);
    if (!p) continue;
    out.push({ a: l.from, b: l.to, strength: laneStrength(world, country, l), len: p.length });
  }
  return out;
}

// ---------------------------------------------------------------- 画面へ

export type SeaLaneView = {
  /** 線を持つ国・相手の国 (自国の港どうしは同じ) */
  owner: number;
  partner: number;
  from: number;
  to: number;
  /** 海のマスの並び */
  path: number[];
  /** 太さ ‰ (1000 = ふつう、0 = 切れた) */
  strength: number;
  /** 細らせている艦 (国・種類の key・マス)。viewer が線の 2 国のどちらかのときだけ */
  threats?: { country: number; unitKey: string; hex: number }[];
  escorts?: number;
  /** 線の通る区画の制海のいちばん低い所 ‰ (S6-01)。viewer が線の 2 国のどちらかのときだけ */
  control?: number;
};

/**
 * 画面へ: 線の一覧 (国の番号の順 → 作った順)。viewer の線は全部、ほかの国の線は seen(マス) が真のマスを通る物だけ。
 * 細らせている艦は、viewer が線の国のときだけ出す
 */
export function seaLanesView(world: World, viewer: number, seen?: (h: number) => boolean): SeaLaneView[] {
  const out: SeaLaneView[] = [];
  for (const c of world.countries) {
    if (!c || !c.alive || !c.seaLanes?.length) continue;
    for (const l of c.seaLanes) {
      const path = lanePath(world, l.from, l.to);
      if (!path) continue;
      const mine = c.id === viewer || l.partner === viewer;
      if (!mine && seen && !path.some(seen) && !seen(l.from) && !seen(l.to)) continue;
      const t = laneThreat(world, c.id, l);
      out.push({
        owner: c.id,
        partner: l.partner,
        from: l.from,
        to: l.to,
        path,
        strength: t.strength,
        ...(mine
          ? {
              threats: t.threats.map((x) => ({
                country: x.country,
                unitKey: unitDefs[x.type].key,
                hex: x.hex,
              })),
              escorts: t.escorts.length,
              control: t.control,
            }
          : {}),
      });
    }
  }
  return out;
}
