// 自動の開拓 (S2-34、GAME_RULES 12 章「開拓できるマス」「自動の開拓」・13 章・14 章)。
// - 国に autoColonize { on, policy, mark, reserve, slots } (保存・指紋)。命令 setAutoColonize
// - 毎日の終わりの刻み ((tick + 1) % 24 === 0、命令の受け付けのあと) に、国の番号順で、点数の高いマスから orderColonize
//   (残りの数 = 1 日 2 − その日の開拓数、開拓の工事の数 < 枠、払ったあとのお金 ≥ 予備、1 日の収支 ≥ 0、借金なし、枠待ちの工事なし)
// - 点数 colonizeScore (整数): 産地 R・地形 T・まとまり C・近さ D・海 S・目印 M を方針で合わせる (同点はマスの番号の小さい方)
// - 取らないマス (自動とコンピューターだけ。手なら取れる): 戦争中・猶予中の相手の支配から 5 マス以内、ほかの国の支配から 2 マス以内、
//   戦場とそのとなり、敵の部隊とそのとなり、まだ誰も建国していない候補地とまわり 15 マス
// - コンピューターの国 (aiAutoColonize): 部隊を歩かせず、同じ候補・点数で 1 日 2 マス (11/13、小さな国から) (経済好き 7 以上 resource、ほか round、予備 30 日、枠 1、戦争していない日だけ)
import { policyCount } from './policy';
import { TERRAIN, found, resourcesTable as RT } from '@game/data';
import type { Country, World } from './state';
import { SITE, distance, neighbors } from './hex';
import { addLog, atWar, chunksControlledBy, TICKS_PER_DAY } from './world';
import { buildPower, canColonize, colonizePlace, orderColonize } from './build';
import { hexesWithin, siteGapFree } from './found';
import { inGrace, isAI } from './ai/index';
import { personaOf } from './ai2b';
import { govField } from './politics';

export type AutoPolicy = 'round' | 'resource' | 'toward';
export type AutoColonize = {
  on: boolean;
  policy: AutoPolicy;
  /** 方向を指定のときの目印のマス (-1 = なし) */
  mark: number;
  reserve: { kind: 'days30' | 'days60' | 'fixed'; money?: number };
  /** 開拓に回す枠 (手で出した開拓も数える) */
  slots: number;
  /** 止まっている理由 (画面へ。前の日の終わりの答え) */
  status?: AutoStatus;
};
/** 止まっている理由 (G1・G2、11/12 21:05): reserve 予備のお金を残す / deficit 赤字でお金が 180 日もたない / debt 借金 */
export type AutoStatus = 'reserve' | 'deficit' | 'debt' | 'slots' | 'queue' | 'none' | 'daily' | 'off' | null;
/** 赤字のとき、お金が何日もてば開拓してよいか (G2) */
export const DEFICIT_DAYS = 180;

const TERRAIN_SCORE: Record<number, number> = {
  [TERRAIN.plain]: 30,
  [TERRAIN.hill]: 20,
  [TERRAIN.forest]: 15,
  [TERRAIN.desert]: 10,
  [TERRAIN.tundra]: 0,
  [TERRAIN.jungle]: 0,
  [TERRAIN.marsh]: -10,
  [TERRAIN.mountain]: -30,
};
const HIDDEN = 1 << 5;
const nb6 = new Int32Array(6);

/** 国の自動の開拓の設定 (なければ はじめの形: 切・丸く・30 日分・枠 = 建設力 ÷ 2、最低 1) */
export function autoColonizeOf(world: World, country: number): AutoColonize {
  const c = world.countries[country];
  c.autoColonize ??= {
    on: false,
    policy: 'round',
    mark: -1,
    reserve: { kind: 'days30' },
    slots: found.colonizeSlots, // 枠 10 のうち自動に使う数 (はじめ 10。11/13)
  };
  return c.autoColonize;
}

/** 命令 setAutoColonize { on, policy, mark?, reserve, slots } */
export function orderSetAutoColonize(
  world: World,
  country: number,
  cmd: Partial<AutoColonize>,
): string | null {
  const a = autoColonizeOf(world, country);
  if (cmd.policy !== undefined && !['round', 'resource', 'toward'].includes(cmd.policy)) return '方針がない';
  if (cmd.reserve !== undefined) {
    if (!['days30', 'days60', 'fixed'].includes(cmd.reserve.kind)) return '予備のお金の決め方がない';
    if (cmd.reserve.kind === 'fixed' && !(Number(cmd.reserve.money) >= 0)) return '予備のお金は 0 以上';
  }
  const power = found.colonizeSlots;
  if (cmd.slots !== undefined && !(Number.isInteger(cmd.slots) && cmd.slots >= 1 && cmd.slots <= power))
    return `枠は 1〜${power}`;
  if (cmd.mark !== undefined && cmd.mark !== -1 && !world.map.chunks.has(cmd.mark >> 10))
    return 'そのマスはない';
  if (cmd.on !== undefined) a.on = !!cmd.on;
  if (cmd.policy !== undefined) a.policy = cmd.policy;
  if (cmd.mark !== undefined) a.mark = cmd.mark;
  if (cmd.reserve !== undefined)
    a.reserve =
      cmd.reserve.kind === 'fixed'
        ? { kind: 'fixed', money: Math.floor(cmd.reserve.money!) }
        : { kind: cmd.reserve.kind };
  if (cmd.slots !== undefined) a.slots = cmd.slots;
  if (a.policy === 'toward' && a.mark < 0) return '方向を指定するときは目印のマスが要る';
  return null;
}

/** 点数 (12 章の表。整数・切り捨て) */
export function colonizeScore(
  world: World,
  country: number,
  hex: number,
  policy: AutoPolicy,
  mark = -1,
): number {
  const hx = world.map.hex;
  const c = world.countries[country];
  const dep = (h: number) => (hx.deposit[h] & 7) > 0 && !(hx.deposit[h] & HIDDEN);
  let R = dep(hex) ? 100 : 0;
  let near = 0;
  for (const h of hexesWithin(world, hex, 2)) if (h !== hex && dep(h) && hx.owner[h] !== country) near += 20;
  R += Math.min(60, near);
  const T = TERRAIN_SCORE[hx.terrain[hex]] ?? 0;
  neighbors(world.map, hex, nb6);
  let mine = 0;
  let shallow = false;
  for (const n of nb6) {
    if (n < 0) continue;
    if (hx.owner[n] === country) mine++;
    if (hx.terrain[n] === TERRAIN.shallowSea) shallow = true;
  }
  const C = 25 * (mine - 1);
  const D = -3 * distance(world.map, c.capital, hex);
  const S = shallow ? 10 : 0;
  // 食料 (11/13 設計部 6ba18fa の 2): +20 × マスの取れ高 (0/10/20/40)、国の食料の 1 日の収支が負なら ×3
  const fy = RT.map.foodYieldByValue[hx.food[hex]] ?? 0;
  const foodShort = (c.ledger.in.food ?? 0) - (c.ledger.out.food ?? 0) < 0;
  const F = Math.round(20 * fy) * (foodShort ? 3 : 1);
  const M = mark >= 0 ? -10 * distance(world.map, mark, hex) : 0;
  if (policy === 'resource') return T + Math.floor(C / 2) + D + 2 * R + S + F;
  if (policy === 'toward') return T + C + Math.floor(R / 2) + S + M + F;
  return T + 2 * C + 2 * D + Math.floor(R / 2) + S + F;
}

// ---------------------------------------------------------------- 取らないマス
let zoneCache: { world: World; n: number; z: Uint8Array } | null = null;
/** まだ誰も建国していない候補地 (首都のない zone) とまわり 15 マス */
function freeZoneBuffer(world: World): Uint8Array {
  const n = world.countries.length;
  if (zoneCache && zoneCache.world === world && zoneCache.n === n) return zoneCache.z;
  const hx = world.map.hex;
  const taken = new Set<number>();
  const ids = [...world.map.chunks.keys()].sort((a, b) => a - b);
  for (const cid of ids)
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.zone[h] && hx.site[h] === SITE.capital) taken.add(hx.zone[h]);
    }
  const z = new Uint8Array(world.map.capacity << 10);
  const dist = new Int16Array(world.map.capacity << 10).fill(-1);
  const q: number[] = [];
  for (const cid of ids)
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.zone[h] && !taken.has(hx.zone[h])) {
        dist[h] = 0;
        q.push(h);
      }
    }
  for (let k = 0; k < q.length; k++) {
    const h = q[k];
    z[h] = 1;
    if (dist[h] >= found.zoneBuffer) continue;
    neighbors(world.map, h, nb6);
    for (const m of nb6)
      if (m >= 0 && dist[m] < 0) {
        dist[m] = dist[h] + 1;
        q.push(m);
      }
  }
  zoneCache = { world, n, z };
  return z;
}

/** 取らないマスを調べるための表 (国ごとに 1 回作る): 戦場・敵の部隊とそのとなり */
export type AvoidCtx = { near: Set<number> };
/** avoidHex の下ごしらえ (戦場と敵の部隊のまわり)。同じ刻みの中で部隊が動かない間は使い回せる */
export function avoidCtx(world: World, country: number): AvoidCtx {
  const near = new Set<number>();
  const add = (h: number) => {
    near.add(h);
    neighbors(world.map, h, nb6);
    for (const x of nb6) if (x >= 0) near.add(x);
  };
  for (const b of world.battles) add(b.hex);
  for (const u of world.units.values())
    if (u.country !== country && atWar(world, country, u.country)) add(u.hex);
  return { near };
}

/** 自動・コンピューターが取らないマスか (手なら取れる) */
export function avoidHex(
  world: World,
  country: number,
  hex: number,
  ctx: AvoidCtx = avoidCtx(world, country),
): boolean {
  if (freeZoneBuffer(world)[hex] && !siteGapFree(world, hex)) return true; // 決まりを外した島は候補地の区域でも行く (11/17)
  if (ctx.near.has(hex)) return true;
  const hx = world.map.hex;
  for (const h of hexesWithin(world, hex, 5)) {
    const o = hx.controller[h];
    if (!o || o === country) continue;
    if (distance(world.map, hex, h) <= 2) return true;
    if (atWar(world, country, o) || inGrace(world, country, o) || inGrace(world, o, country)) return true;
  }
  return false;
}

/** 候補 (国境のとなりで開拓できて、取らないマスでない) を点数の高い順 (同点は番号の小さい方) */
export function colonizeCandidates(
  world: World,
  country: number,
  policy: AutoPolicy,
  mark = -1,
): { hex: number; score: number }[] {
  const hx = world.map.hex;
  const seen = new Set<number>();
  const busy = new Set(world.buildJobs.filter((j) => j.what === 'colonize').map((j) => j.hex));
  const ctx = avoidCtx(world, country);
  const nb = new Int32Array(6);
  const buf = new Int32Array(6);
  const out: { hex: number; score: number }[] = [];
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.owner[h] !== country || hx.controller[h] !== country) continue;
      neighbors(world.map, h, nb);
      for (const n of nb) {
        if (n < 0 || seen.has(n) || hx.owner[n] !== 0 || hx.controller[n] !== 0) continue;
        seen.add(n);
        if (busy.has(n) || colonizePlace(world, country, n, buf) || avoidHex(world, country, n, ctx))
          continue;
        out.push({ hex: n, score: colonizeScore(world, country, n, policy, mark) });
      }
    }
  return out.sort((a, b) => b.score - a.score || a.hex - b.hex);
}

/** 画面の「次に取るマス」(5 つまで) */
export function nextColonizeHexes(world: World, country: number, n = 5): number[] {
  const a = autoColonizeOf(world, country);
  return colonizeCandidates(world, country, a.policy, a.mark)
    .slice(0, n)
    .map((x) => x.hex);
}

// ---------------------------------------------------------------- 毎日の終わり
function reserveOf(c: Country, a: AutoColonize): number {
  if (a.reserve.kind === 'fixed') return (a.reserve.money ?? 0) * 1000;
  return (c.ledger.out.money ?? 0) * (a.reserve.kind === 'days60' ? 60 : 30);
}

/** 1 つの国の自動の開拓 (1 日の終わり)。出したマスの数 */
function runAuto(world: World, country: number, a: AutoColonize, perDay: number): number {
  const c = world.countries[country];
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  const doneToday = c.colonized.day === day ? c.colonized.count : 0;
  let left = perDay - doneToday;
  if (left <= 0) return ((a.status = 'daily'), 0);
  const active = () => world.buildJobs.filter((j) => j.country === country && j.what === 'colonize').length;
  if (active() >= a.slots) return ((a.status = 'slots'), 0);
  const balance = (c.ledger.in.money ?? 0) - (c.ledger.out.money ?? 0);
  if (c.stock.money < 0 || c.ledger.overDebt) return ((a.status = 'debt'), 0);
  const cands = colonizeCandidates(world, country, a.policy, a.mark);
  if (!cands.length) return ((a.status = 'none'), 0);
  let n = 0;
  a.status = null;
  for (const x of cands) {
    if (left <= 0) break;
    if (active() >= a.slots) {
      a.status = n ? null : 'slots';
      break;
    }
    const chk = canColonize(world, country, x.hex);
    if (!chk.ok) continue;
    const after = c.stock.money - (chk.cost.money ?? 0) * 1000;
    // G2: 収支がマイナスなだけでは止めない。赤字で、払ったあとのお金が 180 日もたないときに止める
    if (balance < 0 && after < -balance * DEFICIT_DAYS) {
      if (!n) a.status = 'deficit';
      break;
    }
    if (after < reserveOf(c, a)) {
      if (!n) a.status = 'reserve';
      break;
    }
    if (orderColonize(world, country, x.hex) === null) {
      n++;
      left--;
    }
  }
  return n;
}

/** 毎日の終わりの刻みに、国の番号順に (tick2b から) */
export function autoColonizeDay(world: World): void {
  if ((world.tick + 1) % TICKS_PER_DAY !== 0) return;
  for (const c of world.countries) {
    if (!c || !c.alive) continue;
    if (isAI(world, c.id)) {
      aiAutoColonize(world, c.id);
      continue;
    }
    const a = c.autoColonize;
    if (!a) continue;
    if (!a.on) {
      a.status = 'off';
      continue;
    }
    const n = runAuto(world, c.id, a, found.colonizePerDay + govField(c, 'colonizePerDay') + policyCount(c, 'colonizePerDay')); // 連邦制 +1 (S5-06)
    if (n) addLog(world, 'autoColonize', [c.id], -1, `自動開拓: ${n}マス着工。`);
  }
}

/**
 * コンピューターの開拓 (部隊を歩かせない。1 日 2 マス・予備 30 日分・枠 10・戦争していない日だけ)。
 * 方針: 攻めっ気 7 以上は「方向を指定」(目印 = いちばん近いほかの国の首都。11/13 設計部 6ba18fa の 5、経済好きより先)、
 * 経済好き 7 以上は資源優先、ほかは丸く
 */
export function aiAutoColonize(world: World, country: number): void {
  const c = world.countries[country];
  if (c.atWarWith.length) return;
  const p = personaOf(c);
  let policy: AutoPolicy = p.economy >= 7 ? 'resource' : 'round';
  let mark = -1;
  if (p.aggression >= 7) {
    let best = Infinity;
    for (const o of world.countries) {
      if (!o || !o.alive || o.rebel || o.id === country || o.capital < 0) continue;
      const d = distance(world.map, c.capital, o.capital);
      if (d < best) {
        best = d;
        mark = o.capital;
      }
    }
    if (mark >= 0) policy = 'toward';
  }
  runAuto(
    world,
    country,
    { on: true, policy, mark, reserve: { kind: 'days30' }, slots: found.aiColonizeSlots },
    found.aiColonizePerDay + policyCount(world.countries[country], 'colonizePerDay'),
  );
}

function deficitDays(c: Country): number {
  const bal = (c.ledger.in.money ?? 0) - (c.ledger.out.money ?? 0);
  return bal < 0 ? Math.max(0, Math.floor(c.stock.money / -bal)) : -1;
}

/** 画面の帳簿の「開拓」の欄 */
export function autoColonizeView(world: World, country: number) {
  const a = autoColonizeOf(world, country);
  const c = world.countries[country];
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  return {
    ...a,
    status: a.on ? (a.status ?? null) : 'off',
    /** 赤字のとき、いまのお金があと何日もつか (赤字でなければ -1。画面の「あと ○ 日でお金が尽きる」) */
    moneyDays: deficitDays(c),
    today: c.colonized.day === day ? c.colonized.count : 0,
    perDay: found.colonizePerDay + govField(c, 'colonizePerDay') + policyCount(world.countries[country], 'colonizePerDay'),
    active: world.buildJobs.filter((j) => j.country === country && j.what === 'colonize').length,
    buildPower: buildPower(world, country),
    next: nextColonizeHexes(world, country),
  };
}

/** 国の都市・町 (首都を含む) から 15 マス以内か (12 章「開拓できるマス」の (b)。部隊がいなくても取れる) */
let siteCache: { world: World; tick: number; map: Map<number, number[]> } | null = null;
function sitesOf(world: World, country: number): number[] {
  if (!siteCache || siteCache.world !== world || siteCache.tick !== world.tick)
    siteCache = { world, tick: world.tick, map: new Map() };
  let s = siteCache.map.get(country);
  if (s) return s;
  const hx = world.map.hex;
  s = [];
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.site[h] !== SITE.none && hx.owner[h] === country && hx.controller[h] === country) s.push(h);
    }
  siteCache.map.set(country, s);
  return s;
}
export function nearOwnSite(world: World, country: number, hex: number): boolean {
  return sitesOf(world, country).some((h) => distance(world.map, h, hex) <= found.aiColonizeRange);
}
