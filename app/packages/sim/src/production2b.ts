// 生産の 2b の部分 (S2-20〜S2-23): 型で作る・船と飛行機を出す・改装 (refit)。production.ts から呼ぶ。
import { policyMul, policyProdMul } from './policy';
import { designTable, unitDefs, type UnitDef } from '@game/data';
import type { ProdJob, Unit, World } from './state';
import { b2, type Ship, type Wing } from './state2b';
import { defOf, modelLine, modelLock, modelStats } from './models';
import { SITE, chunkOf, distance, neighbors } from './hex';
import { bigCells, bigWork } from './shape';
import { buildingId } from './economy';
import { addLog, chunksControlledBy, isWaterHex } from './world';
import { TECH_NODES } from './research';
import { wmdProductionDay } from './wmd';
import type { Changes } from './occupy';
import { ORBIT_SLOT, orbitStockOf } from './orbit_stock';

/** 生産の列の型 (ProdJob の id → 型) */
export function setJobModel(world: World, jobId: number, model: string): void {
  b2(world).jobModels[jobId] = model;
}
export function endJobModel(world: World, job: ProdJob): void {
  if (world.b2) delete world.b2.jobModels[job.id];
}
/** 列の 1 つの数値 (型があれば型の生産点・材料) */
export function jobDef(world: World, job: ProdJob): UnitDef {
  const def = defOf(world, job.unitType, world.b2?.jobModels[job.id]);
  // 国の歩み (S5-01): 船団の護り・外洋の海軍・沿岸の海軍 = その艦の生産点が少なくて済む
  const pm = policyProdMul(world.countries[job.country], def.key);
  return pm === 1000 ? def : { ...def, production: Math.max(1, Math.floor((def.production * pm) / 1000)) };
}
/** できた陸の部隊に型を写す */
export function setUnitModel(world: World, u: Unit, job: ProdJob): void {
  const m = world.b2?.jobModels[job.id];
  if (!m) return;
  u.model = m;
  u.stats = modelStats(world, m) ?? undefined;
}

// ---------------------------------------------------------------- 港・空港
const nb6 = new Int32Array(6);
/** country の造船所のマス (大きな造船所の全部のマスと小さな造船所。働きのある物) */
export function shipyardHexes(world: World, country: number): number[] {
  const out: number[] = [];
  for (const b of world.bigBuildings)
    if (b.key === 'shipyard' && bigWork(world, b, country) > 0) out.push(...bigCells(world, b));
  const small = buildingId('smallShipyard');
  const hx = world.map.hex;
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.building[h] === small && hx.controller[h] === country) out.push(h);
    }
  return [...new Set(out)].sort((a, b) => a - b);
}
/** 港 (港の建物・造船所・海に面した自国の町・都市・首都) のマスか */
export function isPortHex(world: World, country: number, h: number): boolean {
  const hx = world.map.hex;
  if (h < 0 || hx.controller[h] !== country) return false;
  const b = hx.building[h];
  if (b && (b === buildingId('port') || b === buildingId('smallShipyard') || b === buildingId('shipyard')))
    return true;
  return hx.site[h] !== SITE.none && touchesWater(world, h);
}
function touchesWater(world: World, h: number): boolean {
  neighbors(world.map, h, nb6);
  for (let d = 0; d < 6; d++) if (nb6[d] >= 0 && isWaterHex(world, nb6[d])) return true;
  return false;
}
/** 陸のマス h のとなりの海のマス (番号の小さい順) */
export function waterNextTo(world: World, h: number): number[] {
  neighbors(world.map, h, nb6);
  return [...nb6].filter((x) => x >= 0 && isWaterHex(world, x)).sort((a, b) => a - b);
}
/** 空港 (働きのある物): まん中のマスと、置ける航空団の数 (3 マス 6・小さな飛行場 2) */
export function airportsOf(world: World, country: number): { hex: number; cap: number }[] {
  const out: { hex: number; cap: number }[] = [];
  for (const b of world.bigBuildings)
    if (b.key === 'airport' && bigWork(world, b, country) > 0)
      out.push({ hex: b.hex, cap: b.rot < 0 ? 2 : 6 });
  return out;
}
export function wingsAt(world: World, base: number): number {
  return b2(world).wings.filter((w) => w.base === base && w.carrier < 0).length;
}

/** 船・飛行機を出す (造船所 / 空港。選んだ場所 → 首都にいちばん近い所)。出せなければ false (列の先頭で待つ) */
export function spawn2b(world: World, country: number, def: UnitDef, job: ProdJob, ch: Changes): boolean {
  const s = b2(world);
  const c = world.countries[country];
  const want = job.spawnAt;
  const model = s.jobModels[job.id];
  if (def.domain === 'stock') {
    // 国の在庫に 1 つ: 誘導弾 (S2-28)・軍事衛星・大陸間弾道ミサイル・衛星落とし (S2-39)
    const slot = ORBIT_SLOT[def.key];
    if (slot) orbitStockOf(world, country)[slot] += 1;
    else s.missiles[country] = (s.missiles[country] ?? 0) + 1;
    return true;
  }
  const near = (a: number, b: number) =>
    distance(world.map, c.capital, a) - distance(world.map, c.capital, b) || a - b;
  if (def.domain === 'sea') {
    const yards = shipyardHexes(world, country);
    const order =
      want !== undefined && yards.includes(want)
        ? [want, ...yards.filter((h) => h !== want)]
        : yards.sort(near);
    for (const y of order) {
      const water = waterNextTo(world, y);
      if (!water.length) continue;
      const ship: Ship = {
        id: s.nextId++,
        country,
        type: def.id,
        model,
        hex: water[0],
        strength: 100000,
        order: { kind: 'idle' },
        path: [],
        moveProgress: 0,
        retreating: false,
        chasedUntil: -1,
        cargo: [],
        exp: 100,
      };
      s.ships.push(ship);
      ch.chunks.add(chunkOf(ship.hex));
      if (c.isPlayer) addLog(world, 'produced', [country], y, `${def.name}、造船所にて竣工。`);
      return true;
    }
    return false;
  }
  const ports = airportsOf(world, country).filter((a) => wingsAt(world, a.hex) < a.cap);
  if (!ports.length) return false;
  const hexes = ports.map((a) => a.hex);
  const base = want !== undefined && hexes.includes(want) ? want : hexes.sort(near)[0];
  const w: Wing = {
    id: s.nextId++,
    country,
    type: def.id,
    model,
    base,
    carrier: -1,
    strength: 100000,
    mission: null,
    resting: false,
    exp: 100,
  };
  s.wings.push(w);
  if (c.isPlayer) addLog(world, 'produced', [country], base, `${def.name}、空港にて編成完了。`);
  return true;
}

// ---------------------------------------------------------------- 改装 (S2-21、GAME_RULES 16 章の 3)
const RF = designTable.refit;
/** 改装できない理由 (null = できる)。同じ木の中だけ、自国の都市・町・首都で、戦っていない陸の部隊 */
export function cannotRefit(
  world: World,
  country: number,
  u: Unit,
  to: string,
  inBattle: boolean,
): string | null {
  if (u.country !== country) return '自国の部隊ではない';
  if (u.model === to) return 'もうその型';
  if (b2(world).refits.some((r) => r.unitId === u.id)) return '改装中';
  if (inBattle) return '戦っている部隊は改装できない';
  const hx = world.map.hex;
  if (hx.site[u.hex] === SITE.none || hx.owner[u.hex] !== country || hx.controller[u.hex] !== country)
    return '自国の都市・町にいる部隊だけ';
  const target = refitTarget(world, to);
  if (!target) return 'その型はない';
  const lock = modelLock(world, world.countries[country], unitDefs[target.type].key, target.model);
  if (lock) return lock;
  const a = modelLine(world, u.type, u.model);
  const b = modelLine(world, target.type, target.model);
  if (a.tree !== b.tree) return '違う木の型には改装できない (新しく作る)';
  return null;
}
/** 改装の先 → 部隊の種類と型 (節の key は variant の土台か unit、'd' + 番号は設計) */
export function refitTarget(world: World, to: string): { type: number; model?: string } | null {
  if (to.startsWith('d')) {
    const d = b2(world).designs.find((x) => x.id === Number(to.slice(1)));
    return d ? { type: unitDefs.findIndex((x) => x.key === d.unit), model: to } : null;
  }
  const def = unitDefs.find((x) => x.key === to);
  if (def) return { type: def.id };
  const base = unitDefs.find((x) => x.key === TECH_VARIANT_BASE.get(to));
  return base ? { type: base.id, model: to } : null;
}
const TECH_VARIANT_BASE = new Map(TECH_NODES.filter((n) => n.variant).map((n) => [n.key, n.variant!.base]));

/** 改装の命令 (refit { unitIds, to })。to は部隊の種類の key・研究の節の key・'d' + 設計の番号 */
export function orderRefit(
  world: World,
  country: number,
  unitIds: number[],
  to: string,
  inBattle: Set<number>,
): { id: number; reason: string }[] {
  const out: { id: number; reason: string }[] = [];
  const s = b2(world);
  for (const id of unitIds) {
    const u = world.units.get(id);
    if (!u) {
      out.push({ id, reason: 'その部隊はない' });
      continue;
    }
    const why = cannotRefit(world, country, u, to, inBattle.has(id));
    if (why) {
      out.push({ id, reason: why });
      continue;
    }
    const t = refitTarget(world, to)!;
    const def = defOf(world, t.type, t.model);
    s.refits.push({
      id: s.nextId++,
      country,
      unitId: id,
      to,
      // 国の歩み (S5-01)「実用の学び」: 改装の費用 −25%
      need: Math.floor(
        (Math.floor((def.production * 1000 * Math.round(RF.costShare * 1000)) / 1000) *
          policyMul(world.countries[country], 'refitCost')) /
          1000,
      ),
      progress: 0,
    });
    u.order = { kind: 'hold' };
    u.path = [];
  }
  return out;
}

/**
 * 国の 1 日の改装: 軍需工場の生産点 pts の前から使い、余りを返す (生産の列はそのあと)。
 * 材料は新しい型の半分を、使う点の割合で。部隊が拠点を離れたら取りやめ
 */
export function refitDay(world: World, country: number, pts0: number): number {
  let pts = wmdProductionDay(world, country, pts0); // 灰燼弾が先 (S2-29)
  const s = world.b2;
  if (!s || !s.refits.length) return pts;
  const stock = world.countries[country].stock;
  for (const r of s.refits.filter((x) => x.country === country)) {
    const u = world.units.get(r.unitId);
    const hx = world.map.hex;
    if (!u || u.country !== country || hx.site[u.hex] === SITE.none || hx.controller[u.hex] !== country) {
      s.refits.splice(s.refits.indexOf(r), 1);
      continue;
    }
    if (pts <= 0) continue;
    const t = refitTarget(world, r.to)!;
    const def = defOf(world, t.type, t.model);
    let use = Math.min(pts, r.need - r.progress);
    const share = Math.round(RF.costShare * 1000);
    const matAt = (v: number, p: number) => Math.floor((v * share * p) / r.need);
    for (const [k, v] of Object.entries(def.cost)) {
      const have = stock[k] ?? 0;
      while (use > 0 && matAt(v, r.progress + use) - matAt(v, r.progress) > have) use = Math.floor(use / 2);
    }
    if (use <= 0) continue;
    for (const [k, v] of Object.entries(def.cost))
      stock[k] -= matAt(v, r.progress + use) - matAt(v, r.progress);
    r.progress += use;
    pts -= use;
    if (r.progress >= r.need) finishRefit(world, u, r.to);
  }
  s.refits = s.refits.filter((r) => r.progress < r.need && world.units.has(r.unitId));
  return pts;
}

/** 改装ができた: 数値が新しい型に、経験は 同じ系統 −10%・同じ木の別の枝 −25% (100 より上の分) */
export function finishRefit(world: World, u: Unit, to: string): void {
  const t = refitTarget(world, to)!;
  const a = modelLine(world, u.type, u.model);
  const b = modelLine(world, t.type, t.model);
  const k = a.line === b.line ? RF.sameLine : RF.otherLine;
  if (u.exp > RF.floorExp) u.exp -= Math.floor(((u.exp - RF.floorExp) * Math.round(k * 1000)) / 1000);
  u.type = t.type;
  u.model = t.model;
  u.stats = t.model ? (modelStats(world, t.model) ?? undefined) : undefined;
  const c = world.countries[u.country];
  if (c.isPlayer) addLog(world, 'produced', [u.country], u.hex, `${unitDefs[u.type].name}、改装を完了。`);
}
