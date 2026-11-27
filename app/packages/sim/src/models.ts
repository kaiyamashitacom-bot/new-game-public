// 部隊の型 (S2-20・S2-21): 研究の節の型 (variant) と自分だけの設計 ('d' + 番号)。
// 型の数値 (ModelStats) は部隊に写して持ち (Unit.stats)、unitDef(u) がもとの種類に重ねる (world を引かずに戦いで使える)。
import { designTable, unitDefs, unitTypeByKey, type UnitDef } from '@game/data';
import type { Country, World } from './state';
import { b2, type ModelStats } from './state2b';
import { TECH_BY_KEY, hasTech, researchOf, unitNode, unitUnlocked } from './research';

const LAND_KEYS = [
  'soft',
  'hard',
  'defense',
  'breakthrough',
  'armor',
  'piercing',
  'hardness',
  'speed',
  'width',
  'mountainBonus',
] as const;

/** 研究の節の型の数値 (もとの種類からの差を足した値)。variant のない節は null */
const variantCache = new Map<string, ModelStats | null>();
export function variantStats(nodeKey: string): ModelStats | null {
  let v = variantCache.get(nodeKey);
  if (v === undefined) variantCache.set(nodeKey, (v = variantStats0(nodeKey)));
  return v;
}
function variantStats0(nodeKey: string): ModelStats | null {
  const n = TECH_BY_KEY.get(nodeKey);
  if (!n?.variant) return null;
  const base = unitTypeByKey[n.variant.base];
  const s: ModelStats = {};
  const v = n.variant as Record<string, number | string>;
  if (base.domain === 'land') {
    for (const k of LAND_KEYS) {
      const d = v[k];
      if (typeof d === 'number')
        (s as Record<string, number>)[k] = (base[k] as number) + Math.round(d * 1000);
    }
    if (typeof v.antiAir === 'number') s.antiAir = base.antiAir + v.antiAir;
  } else if (base.domain === 'sea') {
    const sea: Record<string, number> = {};
    for (const [k, d] of Object.entries(v))
      if (typeof d === 'number') sea[k] = ((base.sea as unknown as Record<string, number>)[k] ?? 0) + d;
    s.sea = sea;
  } else {
    const air: Record<string, number> = {};
    for (const [k, d] of Object.entries(v))
      if (typeof d === 'number') air[k] = ((base.air as unknown as Record<string, number>)[k] ?? 0) + d;
    s.air = air;
  }
  return s;
}

/** 型の数値 (研究の節の key か 'd' + 設計の番号) */
export function modelStats(world: World, model: string | undefined): ModelStats | null {
  if (!model) return null;
  if (model.startsWith('d')) {
    const d = b2(world).designs.find((x) => x.id === Number(model.slice(1)));
    return d ? d.stats : null;
  }
  return variantStats(model);
}

const merged = new WeakMap<ModelStats, UnitDef>();
/** もとの種類に型の数値を重ねる (同じ数値の物は 1 度だけ作る) */
export function mergeDef(base: UnitDef, s: ModelStats | null | undefined): UnitDef {
  if (!s) return base;
  let d = merged.get(s);
  if (d && d.id === base.id) return d;
  d = {
    ...base,
    ...s,
    sea: base.sea || s.sea ? ({ ...base.sea, ...s.sea } as UnitDef['sea']) : undefined,
    air: base.air || s.air ? ({ ...base.air, ...s.air } as UnitDef['air']) : undefined,
  } as UnitDef;
  merged.set(s, d);
  return d;
}

/** 種類と型から、作る・戦うときの数値 */
export function defOf(world: World, type: number, model?: string): UnitDef {
  return mergeDef(unitDefs[type], modelStats(world, model));
}

/** 型の「系統」(改装の経験の下がり方): 枝 (fork の branch) があれば枝、なければもとの部隊の種類 */
export function modelLine(world: World, type: number, model?: string): { tree: string; line: string } {
  const unit = unitDefs[type].key;
  const node = model
    ? model.startsWith('d')
      ? TECH_BY_KEY.get(b2(world).designs.find((x) => x.id === Number(model.slice(1)))?.node ?? '')
      : TECH_BY_KEY.get(model)
    : unitNode(unit);
  const tree = node?.tree ?? unitNode(unit)?.tree ?? designClassOf(unit) ?? unit;
  return { tree, line: node?.branch ?? unit };
}

/** 設計の分類 (vehicle / infantry / ship / plane) */
export function designClassOf(unitKey: string): string | undefined {
  for (const [k, c] of Object.entries(designTable.classes)) if (c.units.includes(unitKey)) return k;
  return undefined;
}

/** その国が使える型か (研究の節は済み、設計は自分の物で試作が終わったもの)。理由 (null = 使える) */
export function modelLock(world: World, c: Country, unitKey: string, model?: string): string | null {
  if (!model) return null;
  if (model.startsWith('d')) {
    const d = b2(world).designs.find((x) => x.id === Number(model.slice(1)));
    if (!d || d.country !== c.id) return 'その設計はない';
    if (d.unit !== unitKey) return '設計の部隊の種類がちがう';
    if (d.readyTick > world.tick) return '試作中 (30 日)';
    // 買った・借りた図面 (S4-10): 土台の研究がない国は作れない・借りた図面は期限まで
    if (d.origin && !hasTech(c, d.node))
      return `研究「${TECH_BY_KEY.get(d.node)?.name ?? d.node}」が要る (図面の土台)`;
    if (d.leaseUntil !== undefined && world.tick >= d.leaseUntil) return '借りた図面の期限が切れた';
    return null;
  }
  const n = TECH_BY_KEY.get(model);
  if (!n?.variant || n.variant.base !== unitKey) return 'その型はない';
  if (!hasTech(c, model)) return `研究「${n.name}」が要る`;
  return null;
}

/** 国の部隊の数 (陸・海・空) と、そのうち新時代の部隊の数 */
export function forceCounts(world: World, country: number): { all: number; newEra: number } {
  let all = 0;
  let ne = 0;
  const count = (t: number) => {
    all++;
    if (unitDefs[t].newEra) ne++;
  };
  for (const u of world.units.values()) if (u.country === country) count(u.type);
  const s = world.b2;
  if (s) {
    for (const x of s.ships) if (x.country === country) count(x.type);
    for (const x of s.wings) if (x.country === country) count(x.type);
  }
  // 生産の列に入っている新時代の部隊も数える (列に入れた数で 20% を超えないように)
  for (const j of world.prodJobs)
    if (j.country === country && unitDefs[j.unitType].newEra) ne += j.count - j.done;
  return { all, newEra: ne };
}

/** 新時代の部隊をあと 1 つ作れるか (部隊の数の 20% まで、GAME_RULES 8 章) */
export function newEraRoom(world: World, country: number, extra = 1): boolean {
  const f = forceCounts(world, country);
  return (f.newEra + extra) * 5 <= f.all + extra;
}

/** 生産の列に入れられない理由 (研究・型・新時代の上限)。null = 入れられる */
export function productionLock(
  world: World,
  country: number,
  unitKey: string,
  model?: string,
): string | null {
  const c = world.countries[country];
  const def = unitTypeByKey[unitKey];
  if (!unitUnlocked(c, unitKey)) return `研究「${unitNode(unitKey)?.name ?? '?'}」が要る`;
  if (def.key === 'missileAmmo' && !hasTech(c, 'ssm')) return '研究「地対地誘導弾」が要る'; // 誘導弾の在庫 (S2-28)
  if (def.newEra && !researchOf(c).newEra) return 'その部隊の種類はない';
  if (def.newEra && !newEraRoom(world, country)) return '新時代の部隊は部隊の数の 20% まで';
  return modelLock(world, c, unitKey, model);
}

/** 作れる型の一覧 (生産・改装の画面): もとの種類と、研究し終えた型・試作の終わった自分の設計 */
export function producibleModels(
  world: World,
  country: number,
): { unit: string; model?: string; name: string; domain: string }[] {
  const c = world.countries[country];
  const out: { unit: string; model?: string; name: string; domain: string }[] = [];
  for (const d of unitDefs) {
    if (!d.production || productionLockQuiet(world, c, d.key)) continue;
    out.push({ unit: d.key, name: d.name, domain: d.domain });
    for (const k of researchOf(c).done) {
      const n = TECH_BY_KEY.get(k);
      if (n?.variant?.base === d.key) out.push({ unit: d.key, model: k, name: n.name, domain: d.domain });
    }
    for (const x of b2(world).designs)
      if (x.country === country && x.unit === d.key && x.readyTick <= world.tick)
        out.push({ unit: d.key, model: 'd' + x.id, name: x.name, domain: d.domain });
  }
  return out;
}
function productionLockQuiet(world: World, c: Country, key: string): boolean {
  const def = unitTypeByKey[key];
  if (def.key === 'missileAmmo' && !hasTech(c, 'ssm')) return true;
  return !unitUnlocked(c, key) || (!!def.newEra && !researchOf(c).newEra);
}
