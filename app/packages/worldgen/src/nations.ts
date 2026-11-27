// 国を置く (STAGE1 S1-04、world/MAPGEN.md 3 章 7〜8)。
// 国の形は下書きの文字 (大文字 = 本土、小文字 = 植民地) から。首都・都市・町・道路・鉄道・部隊を置く。
import { found, nations as nationDefs, plain, terrains, unitTypeByKey, TERRAIN, riverRule } from '@game/data';
import {
  SITE,
  riverEdgeSize,
  distance,
  findPath,
  hash32,
  hexAt,
  neighbors,
  type Country,
  type MapLayout,
  type Unit,
  emptyLedger,
  emptyStock,
} from '@game/sim';
import type { Dense, Sketch } from './map';
import { dNeighbor } from './map';

export type NationsResult = {
  countries: Country[];
  units: Unit[];
  foundingSites: { key: string; hex: number }[];
};

/** 部隊の種類の並び (歩兵 6 割・山岳 1 割・自動車化 1 割・戦車 1 割・砲 1 割・対戦車 少し) */
const PATTERN = [
  'infantry',
  'infantry',
  'infantry',
  'mountain',
  'infantry',
  'motorized',
  'infantry',
  'mediumTank',
  'infantry',
  'artillery',
  'infantry',
  'infantry',
  'antiTank',
  'infantry',
  'mountain',
  'infantry',
  'motorized',
  'mediumTank',
  'infantry',
  'artillery',
];

const isLandTerrain = (t: number) => !terrains[t].water && terrains[t].passable;

/** 国の番号を下書きの文字から決め、マスに書く */
export function assignOwners(
  d: Dense,
  layout: MapLayout,
  sk: Sketch,
): { homeland: Uint8Array; idOf: Int32Array } {
  const { W, H } = d;
  const N = W * H;
  const letterToId = new Map<number, number>();
  nationDefs.forEach((n) => letterToId.set(n.letter.charCodeAt(0), n.id));
  for (const [lower, upper] of Object.entries(sk.legend.colonies)) {
    const id = letterToId.get(upper.charCodeAt(0));
    if (id) letterToId.set(lower.charCodeAt(0), id);
  }
  const own = new Uint16Array(N);
  const homeland = new Uint8Array(N);
  // 文字のない陸 (下書きでは海だった所) は、近くの陸の文字を広げてうめる
  const mark = d.mark.slice();
  const q = new Int32Array(N);
  let qh = 0;
  let qt = 0;
  for (let i = 0; i < N; i++) if (mark[i]) q[qt++] = i;
  while (qh < qt) {
    const i = q[qh++];
    for (let k = 0; k < 6; k++) {
      const j = dNeighbor(W, H, i, k);
      if (j >= 0 && !mark[j] && isLandTerrain(d.terrain[j])) {
        mark[j] = mark[i];
        q[qt++] = j;
      }
    }
  }
  for (let i = 0; i < N; i++) {
    if (!isLandTerrain(d.terrain[i]) || !mark[i]) continue;
    const id = letterToId.get(mark[i]);
    if (!id) continue;
    own[i] = id;
    const ch = String.fromCharCode(mark[i]);
    if (ch >= 'A' && ch <= 'Z') homeland[i] = 1;
  }
  // 小さなかけら (15 マス未満) は無主地に
  const seen = new Uint8Array(N);
  for (let s = 0; s < N; s++) {
    if (seen[s] || !own[s]) continue;
    qh = 0;
    qt = 0;
    q[qt++] = s;
    seen[s] = 1;
    while (qh < qt) {
      const i = q[qh++];
      for (let k = 0; k < 6; k++) {
        const j = dNeighbor(W, H, i, k);
        if (j >= 0 && !seen[j] && own[j] === own[s]) {
          seen[j] = 1;
          q[qt++] = j;
        }
      }
    }
    if (qt < 15) for (let k = 0; k < qt; k++) own[q[k]] = 0;
  }
  const idOf = new Int32Array(N);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const h = hexAt(layout, x, y);
      idOf[i] = h;
      layout.hex.owner[h] = own[i];
      layout.hex.controller[h] = own[i];
    }
  return { homeland, idOf };
}

function parseColor(s: string): number {
  return parseInt(s.slice(1), 16);
}

/** 道・鉄道を引くときの 1 歩の重さ (自国の陸だけ通る。既にある道は安い) */
function roadCost(layout: MapLayout, country: number) {
  const hx = layout.hex;
  return (from: number, to: number, dir: number): number => {
    if (hx.owner[to] !== country) return -1;
    const t = terrains[hx.terrain[to]];
    if (t.water || !t.passable) return -1;
    let c = t.moveCost;
    if (hx.infra[to] === 2) c = 300;
    else if (hx.infra[to] === 1) c = 450;
    const rs = riverEdgeSize(layout, from, dir);
    if (rs) c += riverRule.crossMoveCost[rs];
    return c;
  };
}

function layPath(layout: MapLayout, from: number, path: number[], kind: 1 | 2): void {
  const hx = layout.hex;
  const arr = kind === 2 ? hx.rails : hx.roads;
  let prev = from;
  const nb = new Int32Array(6);
  for (const h of path) {
    neighbors(layout, prev, nb);
    for (let d = 0; d < 6; d++)
      if (nb[d] === h) {
        arr[prev] |= 1 << d;
        arr[h] |= 1 << ((d + 3) % 6);
      }
    if (hx.infra[prev] < kind) hx.infra[prev] = kind;
    if (hx.infra[h] < kind) hx.infra[h] = kind;
    prev = h;
  }
}

export function placeNations(d: Dense, layout: MapLayout, sk: Sketch, seed: number): NationsResult {
  const { homeland, idOf } = assignOwners(d, layout, sk);
  const hx = layout.hex;
  const { W } = d;
  const N = d.W * d.H;

  // 国ごとのマスの一覧 (決まった順: 一枚の配列の添字の順)
  const owned = new Map<number, number[]>();
  for (let i = 0; i < N; i++) {
    const o = hx.owner[idOf[i]];
    if (!o) continue;
    let a = owned.get(o);
    if (!a) owned.set(o, (a = []));
    a.push(i);
  }

  const nbs = new Int32Array(6);
  const isCoast = (h: number) => {
    neighbors(layout, h, nbs);
    for (let k = 0; k < 6; k++) if (nbs[k] >= 0 && terrains[hx.terrain[nbs[k]]].water) return true;
    return false;
  };

  const countries: Country[] = [];
  const units: Unit[] = [];
  let nextUnitId = 1;

  for (const def of nationDefs) {
    const cells = owned.get(def.id) ?? [];
    const size = cells.length;
    const ids = cells.map((i) => idOf[i]);
    // 首都: 本土のマスの重心に近く、平地・川沿いを好む
    const home = cells.filter((i) => homeland[i]);
    const base = home.length > 0 ? home : cells;
    let sx = 0;
    let sy = 0;
    for (const i of base) {
      sx += i % W;
      sy += (i / W) | 0;
    }
    const cxm = base.length ? Math.floor(sx / base.length) : 0;
    const cym = base.length ? Math.floor(sy / base.length) : 0;
    let capital = -1;
    let best = 1 << 30;
    for (const i of base) {
      const h = idOf[i];
      const t = hx.terrain[h];
      if (t === TERRAIN.mountain || t === TERRAIN.marsh) continue;
      const dx = (i % W) - cxm;
      const dy = ((i / W) | 0) - cym;
      let score = dx * dx + dy * dy;
      if (t === TERRAIN.plain) score -= 40;
      if (hx.river[h]) score -= 60;
      if (score < best || (score === best && h < capital)) {
        best = score;
        capital = h;
      }
    }
    if (capital < 0 && ids.length) capital = ids[0];

    const country: Country = {
      id: def.id,
      key: def.letter,
      name: def.name,
      color: parseColor(def.color),
      capital,
      capitalName: def.capital,
      isPlayer: false,
      alive: size > 0,
      personality: { aggression: def.persona.aggression, caution: def.persona.caution },
      atWarWith: [],
      reinforceDays: 0,
      startCities: 0,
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
      gov: def.gov ?? 'democracy',
      ammoShare: {},
      stability: 70,
      warWeariness: 0,
    };
    countries.push(country);
    if (capital < 0) continue;
    hx.site[capital] = SITE.capital;

    // 都市と町: 点数の高い順に、ほかの場所から離して置く
    const cityCount = Math.max(3, Math.min(8, Math.round(size / 1200)));
    const townCount = Math.max(6, Math.min(15, Math.round(size / 500)));
    const scored = ids
      .filter((h) => {
        const t = hx.terrain[h];
        return t !== TERRAIN.mountain && t !== TERRAIN.marsh && h !== capital;
      })
      .map((h) => {
        const t = hx.terrain[h];
        let s = t === TERRAIN.plain ? 30 : 10;
        if (hx.river[h]) s += 25;
        if (isCoast(h)) s += 20;
        return { h, s: s * 16 + (hash32(h, seed, 77) & 15) };
      })
      .sort((a, b) => b.s - a.s || a.h - b.h);
    const sites: number[] = [capital];
    const cities: number[] = [];
    const towns: number[] = [];
    const tryPlace = (want: number, spacing: number, out: number[], kind: number) => {
      for (const { h } of scored) {
        if (out.length >= want) break;
        if (hx.site[h]) continue;
        let ok = true;
        for (const s of sites)
          if (distance(layout, s, h) < spacing) {
            ok = false;
            break;
          }
        if (!ok) continue;
        hx.site[h] = kind;
        sites.push(h);
        out.push(h);
      }
    };
    tryPlace(cityCount, 9, cities, SITE.city);
    tryPlace(townCount, 5, towns, SITE.town);
    country.startCities = 1 + cities.length;

    const made = infraAndUnits(layout, def.id, capital, cities, towns, ids, nextUnitId);
    nextUnitId += made.length;
    units.push(...made);
  }

  // 建国の候補地 (下書きの数字): 数字のマスの重心にいちばん近い陸
  const foundingSites: { key: string; hex: number }[] = [];
  for (const digit of sk.legend.candidates) {
    const code = digit.charCodeAt(0);
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (let i = 0; i < N; i++)
      if (d.mark[i] === code) {
        sx += i % W;
        sy += (i / W) | 0;
        n++;
      }
    if (!n) continue;
    const cx = Math.floor(sx / n);
    const cy = Math.floor(sy / n);
    let best = -1;
    let bd = 1 << 30;
    for (let i = 0; i < N; i++) {
      if (d.mark[i] !== code || hx.owner[idOf[i]]) continue;
      const t = d.terrain[i];
      if (!isLandTerrain(t)) continue;
      const dd = Math.abs((i % W) - cx) + Math.abs(((i / W) | 0) - cy);
      if (dd < bd) {
        bd = dd;
        best = idOf[i];
      }
    }
    if (best >= 0) foundingSites.push({ key: digit, hex: best });
  }

  return { countries, units, foundingSites };
}

/**
 * 鉄道 (首都 → 都市)・道路 (町 → いちばん近い都市か首都) を引き、部隊 (国の大きさで 14〜40 師団) を置く。
 * ids = その国のマス (決まった順)。戻り値: 置いた部隊 (番号は firstId から)
 */
export function infraAndUnits(
  layout: MapLayout,
  country: number,
  capital: number,
  cities: number[],
  towns: number[],
  ids: number[],
  firstId: number,
  /** 11/13 小さな国から (設計部 6ba18fa の 1・6): 建国と同じ 9 師団・同じ置き方。freeUntil = はじめの部隊の維持なしの終わり */
  kit?: { freeUntil: number },
): Unit[] {
  const hx = layout.hex;
  const nbs = new Int32Array(6);
  const size = ids.length;
  const units: Unit[] = [];
  let nextId = firstId;
  // 鉄道: 首都 → 都市。道路: 町 → いちばん近い都市か首都
  const cost = roadCost(layout, country);
  for (const c of cities) {
    const p = findPath(layout, capital, c, cost, 300, 60000);
    if (p) layPath(layout, capital, p, 2);
  }
  for (const t of towns) {
    let near = capital;
    let nd = distance(layout, t, capital);
    for (const c of cities) {
      const dd = distance(layout, t, c);
      if (dd < nd) {
        nd = dd;
        near = c;
      }
    }
    const p = findPath(layout, near, t, cost, 300, 30000);
    if (p) layPath(layout, near, p, 1);
  }

  if (kit) return kitUnits(layout, country, capital, towns, ids, firstId, kit.freeUntil);
  // 部隊: 国の大きさで 12〜40 師団
  const count = Math.max(14, Math.min(40, Math.round(12 + size / 260)));
  const widthAt = new Map<number, number>();
  const slots: number[] = [capital, capital, ...cities];
  // 国境 (ほかの国と接するマス) を等間隔に
  const border = ids.filter((h) => {
    neighbors(layout, h, nbs);
    for (let k = 0; k < 6; k++) {
      const n = nbs[k];
      if (n >= 0 && hx.owner[n] && hx.owner[n] !== country && !terrains[hx.terrain[n]].water) return true;
    }
    return false;
  });
  const rest = count - slots.length;
  if (rest > 0 && border.length > 0) {
    const step = Math.max(1, Math.floor(border.length / rest));
    for (let k = 0; k < border.length && slots.length < count; k += step) slots.push(border[k]);
  }
  for (let k = 0; slots.length < count && k < towns.length; k++) slots.push(towns[k]);
  for (let k = 0; slots.length < count && k < ids.length; k += 37) slots.push(ids[k]);

  for (let k = 0; k < count && k < slots.length; k++) {
    const typeKey = k < 2 ? 'infantry' : PATTERN[k % PATTERN.length];
    const ut = unitTypeByKey[typeKey];
    let h = slots[k];
    const used = widthAt.get(h) ?? 0;
    if (used + ut.width > plain.maxWidthPerHex) h = capital;
    widthAt.set(h, (widthAt.get(h) ?? 0) + ut.width);
    units.push({
      id: nextId++,
      country,
      type: ut.id,
      hex: h,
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
      exp: 300, // はじめは正規 (GAME_RULES 16 章)
      training: false,
    });
  }
  return units;
}

/**
 * 建国と同じ 9 師団 (found.json kit.base) を、建国と同じ置き方で: 首都に歩兵・砲兵・対戦車、町に山岳・自動車化・中戦車
 * (町がなければ首都)。マスの幅 12 を超えるときは、となりの自国のマス (番号の小さい順、なければもう 1 つ外) へ
 */
function kitUnits(
  layout: MapLayout,
  country: number,
  capital: number,
  towns: number[],
  ids: number[],
  firstId: number,
  freeUntil: number,
): Unit[] {
  const hx = layout.hex;
  const own = new Set(ids);
  const used = new Map<number, number>();
  const units: Unit[] = [];
  const toTown = new Set(['mountain', 'motorized', 'mediumTank']);
  const nb = new Int32Array(6);
  const room = (h: number, w: number) => (used.get(h) ?? 0) + w <= plain.maxWidthPerHex;
  const spot = (h: number, w: number): number => {
    if (room(h, w)) return h;
    let ring = [h];
    const seen = new Set(ring);
    for (let d = 0; d < 4; d++) {
      const next: number[] = [];
      for (const x of ring) {
        neighbors(layout, x, nb);
        for (const y of nb)
          if (y >= 0 && !seen.has(y)) {
            seen.add(y);
            next.push(y);
          }
      }
      next.sort((a, b) => a - b);
      for (const y of next)
        if ((own.has(y) || hx.owner[y] === country) && !terrains[hx.terrain[y]].water && room(y, w)) return y;
      ring = next;
    }
    return h;
  };
  let k = 0;
  for (const key of found.kit.base) {
    const ut = unitTypeByKey[key];
    const want = toTown.has(key) && towns.length ? towns[k++ % towns.length] : capital;
    const h = spot(want, ut.width);
    used.set(h, (used.get(h) ?? 0) + ut.width);
    units.push({
      id: firstId + units.length,
      country,
      type: ut.id,
      hex: h,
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
      upkeepFreeUntil: freeUntil,
    });
  }
  return units;
}
