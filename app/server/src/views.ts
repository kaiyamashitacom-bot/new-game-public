// 送る形に直す (Worker の sim.worker.ts と同じ形。違うのは霧を通すこと)。
import { plain, unitDefs } from '@game/data';
import {
  CHUNK_STRIDE,
  cannotTrain,
  chunkOf,
  delegateStatus,
  directionTo,
  fortController,
  isLandHex,
  moveFraction,
  neighbor,
  rankOf,
  stepCost,
  supplyOf,
  unitNeeds,
  wmdPublicCount,
  wmdHeavyPublic,
  type MapLayout,
  type Unit,
  type World,
} from '@game/sim';
import type { Fog } from './fog';
import { wallBits } from './plan';
import type { BattleView, CountryView, ServerMsg, UnitInfo } from './protocol';

/** 部隊を描く寄り具合 (Worker と同じ。これより小さいと部隊は送らない) */
export const UNIT_HEX_PX = 5;

export function countryViews(w: World, players: Set<number>): CountryView[] {
  return w.countries
    .filter((c) => c)
    .map((c) => ({
      id: c.id,
      name: c.name,
      color: c.color,
      capital: c.capital,
      capitalName: c.capitalName,
      isPlayer: players.has(c.id),
      alive: c.alive,
      atWarWith: [...c.atWarWith],
      capitalHeldSince: c.capitalHeldSince,
      protectedUntilTick: c.protectedUntilTick,
      wmdHeavy: wmdHeavyPublic(w, c.id), // 天焼弾 (11/20)
      wmd: wmdPublicCount(w, c.id), // 持っている灰燼弾の数 (どの国のも見える。Worker と同じ)。上限を超えた分は出さない (11/19)
      ...(c.flag ? { flag: { shape: c.flag.shape, colors: [...c.flag.colors], emblem: c.flag.emblem } } : {}),
      ...(c.leader ? { leader: { name: c.leader.name, face: [...c.leader.face] } } : {}),
    }));
}

/** 部隊 1 つ。自国はすべて、ほかの国は見えてよい物だけ (GAME_RULES 10 章「見え方」) */
export function unitInfo(w: World, u: Unit, me: number, fog: Fog | undefined): UnitInfo {
  const o = u.order;
  const own = u.country === me;
  const foeInBattle = !own && !!fog?.battleFoes.has(u.id);
  const next = u.path.length ? u.path[0] : -1;
  const info: UnitInfo = {
    id: u.id,
    country: u.country,
    type: u.type,
    hex: u.hex,
    order: own ? o.kind : 'idle',
    target: own && o.kind !== 'idle' && o.kind !== 'hold' ? o.target : -1,
    next: own ? next : -1,
    progress: own && next >= 0 ? moveFraction(w, u) / 1000 : 0,
    atSea: u.atSea,
    regrouping: u.regroupUntil > w.tick,
    rank: rankOf(u.exp),
    ...(u.volunteer ? { volunteer: u.volunteer.owner } : {}),
  };
  if (own || foeInBattle) {
    info.strength = u.strength;
    info.org = u.org;
  }
  if (own) {
    info.supply = Math.min(u.supplyFood, u.supplyFuel, u.supplyAmmo);
    info.supplyMul = supplyOf(w, u) * 10;
    if (u.path.length) info.path = u.path.slice(0, 400);
    info.exp = u.exp;
    info.training = u.training;
    // Worker と同じ自国の部隊の欄 (検証部 H4: 任せた印と様子の 1 行など)
    const need = unitNeeds(u.type);
    const days = (have: number | undefined, per: number) =>
      per <= 0 ? -1 : Math.floor((have ?? per * 20) / per);
    info.parts = { food: u.supplyFood, fuel: need[1] > 0 ? u.supplyFuel : -1, ammo: u.supplyAmmo };
    info.carryDays = {
      food: days(u.carry?.food, need[0]),
      fuel: days(u.carry?.fuel, need[1]),
      ammo: days(u.carry?.ammo, need[2]),
    };
    info.halted = u.halted;
    if (u.delegate)
      info.delegate = { ...(JSON.parse(JSON.stringify(u.delegate)) as object), status: delegateStatus(w, u) };
    if (isLandHex(w, u.hex) && w.supply[u.hex] < 50) info.unreached = true;
    info.trainBlock = cannotTrain(w, u);
    info.pace = paceOf(w, u, next);
  }
  return info;
}

/** 1 日に進むマス ×1000 (Worker の paceOf と同じ) */
function paceOf(w: World, u: Unit, next: number): UnitInfo['pace'] {
  const speed = unitDefs[u.type]?.speed ?? 1000;
  if (u.atSea) return { min: plain.seaHexesPerDay * 1000, max: plain.seaHexesPerDay * 1000, via: 'sea' };
  const one = (to: number, dir: number): { v: number; via: 'rail' | 'road' | 'none' } | undefined => {
    if (!isLandHex(w, to)) return undefined;
    if (w.map.hex.rails[u.hex] & (1 << dir)) return { v: plain.railHexesPerDay * 1000, via: 'rail' };
    const c = stepCost(w, u.type, u.hex, to, dir);
    if (c <= 0) return undefined;
    return { v: Math.floor((speed * 1000) / c), via: w.map.hex.roads[u.hex] & (1 << dir) ? 'road' : 'none' };
  };
  if (next >= 0) {
    const d = directionTo(w.map, u.hex, next);
    const p = d >= 0 ? one(next, d) : undefined;
    if (p) return { min: p.v, max: p.v, via: p.via };
  }
  let min = Infinity;
  let max = 0;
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

export function unitsMsg(w: World, view: Set<number>, me: number, fog: Fog | undefined): ServerMsg {
  const units: UnitInfo[] = [];
  for (const u of w.units.values()) {
    if (!view.has(chunkOf(u.hex))) continue;
    if (fog && !fog.seesUnit(u)) continue;
    units.push(unitInfo(w, u, me, fog));
  }
  return { type: 'units', chunkIds: [...view].sort((a, b) => a - b), units };
}

/** 引いたとき: 区画ごと [区画, いちばん多い国, 数] (見える部隊だけ数える) */
export function unitSummaryMsg(w: World, fog: Fog | undefined): ServerMsg {
  const byChunk = new Map<number, Map<number, number>>();
  for (const u of w.units.values()) {
    if (fog && !fog.seesUnit(u)) continue;
    const c = chunkOf(u.hex);
    let m = byChunk.get(c);
    if (!m) byChunk.set(c, (m = new Map()));
    m.set(u.country, (m.get(u.country) ?? 0) + 1);
  }
  const ids = [...byChunk.keys()].sort((a, b) => a - b);
  const out = new Int32Array(ids.length * 3);
  ids.forEach((c, i) => {
    let top = 0;
    let topN = -1;
    let total = 0;
    for (const [country, n] of [...byChunk.get(c)!].sort((a, b) => a[0] - b[0])) {
      total += n;
      if (n > topN) {
        top = country;
        topN = n;
      }
    }
    out[i * 3] = c;
    out[i * 3 + 1] = top;
    out[i * 3 + 2] = total;
  });
  return { type: 'unitSummary', triples: out };
}

export function mapMsg(w: World, reason: 'new' | 'grow' | 'load', players: Set<number>): ServerMsg {
  const l: MapLayout = w.map;
  return {
    type: 'map',
    reason,
    seed: w.seed,
    columnOrder: [...l.columnOrder],
    rows: l.rows,
    chunks: [...l.chunks.values()].map((c) => ({ id: c.id, cx: c.cx, cy: c.cy })),
    fields: {
      terrain: l.hex.terrain.slice(),
      river: l.hex.river.slice(),
      riverSize: l.hex.riverSize.slice(),
      site: l.hex.site.slice(),
      roads: l.hex.roads.slice(),
      rails: l.hex.rails.slice(),
      owner: l.hex.owner.slice(),
      controller: l.hex.controller.slice(),
    },
    countries: countryViews(w, players),
    foundingSites: w.foundingSites.map((f) => ({ ...f })),
    ms: 0,
  };
}

/** 持ち主・支配 (国境は霧に関係なく全員に見える) */
export function ownershipMsg(w: World, chunks: Iterable<number>): ServerMsg | undefined {
  const ids = [...chunks].filter((id) => w.map.chunks.has(id)).sort((a, b) => a - b);
  if (!ids.length) return undefined;
  const owner = new Uint16Array(ids.length * 625);
  const controller = new Uint16Array(ids.length * 625);
  // 道路・鉄道も同じ区画の分を送る (霧に関係なく見える。地図の丸ごとの知らせと同じ。11/13 ユーザー「道路の反映がアプリを落とすことでしかできない」)
  const roads = new Uint8Array(ids.length * 625);
  const rails = new Uint8Array(ids.length * 625);
  ids.forEach((id, k) => {
    const a = id * CHUNK_STRIDE;
    owner.set(w.map.hex.owner.subarray(a, a + 625), k * 625);
    controller.set(w.map.hex.controller.subarray(a, a + 625), k * 625);
    roads.set(w.map.hex.roads.subarray(a, a + 625), k * 625);
    rails.set(w.map.hex.rails.subarray(a, a + 625), k * 625);
  });
  return { type: 'ownership', chunkIds: ids, owner, controller, roads, rails };
}

/**
 * 建物・防御物・産地。建物 (町・港・空港など) は全員に見える。
 * 防御物は、自国のマス・自分が無主地に建てた物・見えるマスだけ (霧の中の敵の陣地は 0 にして送る。server: の決め事、TO_DEV_SIM)
 */
export function infraMsg(
  w: World,
  chunks: Iterable<number>,
  me: number,
  fog: Fog | undefined,
): ServerMsg | undefined {
  const ids = [...chunks].filter((id) => w.map.chunks.has(id)).sort((a, b) => a - b);
  if (!ids.length) return undefined;
  const n = ids.length * 625;
  const building = new Uint8Array(n);
  const buildingDamage = new Uint8Array(n);
  const fort = new Uint8Array(n);
  const deposit = new Uint8Array(n);
  const fortHp = new Uint16Array(n);
  const hx = w.map.hex;
  ids.forEach((id, k) => {
    const a = id * CHUNK_STRIDE;
    building.set(hx.building.subarray(a, a + 625), k * 625);
    buildingDamage.set(hx.buildingDamage.subarray(a, a + 625), k * 625);
    deposit.set(hx.deposit.subarray(a, a + 625), k * 625);
    for (let i = 0; i < 625; i++) {
      const h = a + i;
      if (!hx.fort[h]) continue;
      // 自分の物 (無主地に建てた防壁も。fortController) は霧の中でも送る (11/13 ユーザー「壁が建築が終わったら消える」)
      if (fog && fortController(w, h) !== me && !fog.isVisible(h)) continue;
      fort[k * 625 + i] = hx.fort[h];
      fortHp[k * 625 + i] = hx.fortHp[h];
    }
  });
  const wall = wallBits(w, ids, fort);
  return { type: 'infra', chunkIds: ids, building, buildingDamage, fort, fortHp, deposit, wall };
}

/** 戦場: 自分の戦場と、見えるマスの戦場だけ */
export function battlesMsg(w: World, me: number, fog: Fog | undefined): ServerMsg {
  const battles: BattleView[] = w.battles
    .filter((b) => !fog || b.attacker === me || b.defender === me || fog.isVisible(b.hex))
    .map((b) => ({
      id: b.id,
      hex: b.hex,
      attacker: b.attacker,
      defender: b.defender,
      amphibious: b.amphibious,
      startTick: b.startTick,
    }));
  return { type: 'battles', battles };
}

/** 世界の記録のうち、この国に見せてよい物 (関わる国か、マスなし、見えるマス) */
export function visibleLog(entries: World['log'], me: number, fog: Fog | undefined): ServerMsg | undefined {
  const out = entries
    .filter(
      (e) =>
        !fog || e.hex < 0 || e.countries.includes(me) || fog.isVisible(e.hex) || PUBLIC_KINDS.has(e.kind),
    )
    .map((e) => ({ tick: e.tick, kind: e.kind, text: e.text, hex: e.hex, countries: [...e.countries] }));
  return out.length ? { type: 'log', entries: out } : undefined;
}

/** 霧に関係なく全員に知らせる出来事 (宣戦・講和・首都の陥落・滅亡・建国・地図の広がり) */
const PUBLIC_KINDS = new Set<string>([
  'start',
  'war',
  'peace',
  'capitalFallen',
  'countryDefeated',
  'founded',
  'takeOver',
  'mapGrown',
  'worldSpeed',
  'updateNotice',
  'updateDay',
  'worldEvent',
  'economyWorld',
  'strait',
]);
