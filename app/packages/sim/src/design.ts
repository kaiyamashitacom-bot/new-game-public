// 自分だけの兵器の設計 (S2-21、GAME_RULES 8 章「自分だけの兵器を設計する」)。数は design.json。
// - 土台 = 研究し終えた兵器の木の節 (部隊の種類か型)。設計点は節の段で 30 / 40 / 50 (1 段 = 1 点)
// - 項目は分類ごと (車両・歩兵装備・艦・飛行機)。どの項目も 1 段以上、合計は設計点の 25% 以上、枝ごとに上限
// - 重さ = Σ 段 × 項目の重さ (装甲 3・火力 2・ほか 1)。上限を超えると作れない。上限の半分を超えると速さが下がる
// - 生産点 = 土台 × (1 + 0.06 × 段の合計)。鉄は火力・装甲の段、ゴム・石油はエンジンの段で増える
// - 試作 30 日のあと生産できる。種類ごとに 5 つまで
import { policyMul } from './policy';
import { designTable, unitTypeByKey, type UnitDef } from '@game/data';
import type { World } from './state';
import { b2, type Design, type ModelStats } from './state2b';
import { TECH_BY_KEY, hasTech } from './research';
import { designClassOf, mergeDef, variantStats } from './models';
import { TICKS_PER_DAY, addLog } from './world';

const D = designTable;
const LAND_FIELDS = new Set([
  'soft',
  'hard',
  'defense',
  'breakthrough',
  'armor',
  'piercing',
  'speed',
  'mountainBonus',
]);

export type DesignPreview = {
  ok: boolean;
  reason: string | null;
  unit: string;
  points: number;
  used: number;
  weight: number;
  weightLimit: number;
  /** 項目ごとの段の上限 */
  caps: Record<string, number>;
  /** 設計した型の数値 (units.json と同じ形、陸は × 1000) */
  def: UnitDef | null;
  stats: ModelStats | null;
};

/** 節から設計の土台 (部隊の種類と、型の数値) */
function baseOf(nodeKey: string): { unit: string; stats: ModelStats | null } | null {
  const n = TECH_BY_KEY.get(nodeKey);
  if (!n) return null;
  if (n.unit) return { unit: n.unit, stats: null };
  if (n.variant) return { unit: n.variant.base, stats: variantStats(nodeKey) };
  return null;
}

/** 設計を確かめて数値を出す (設計局の画面がつまみを動かすたびに呼ぶ。命令の前の下見と同じ式) */
export function designPreview(
  world: World,
  country: number,
  nodeKey: string,
  alloc: Record<string, number>,
): DesignPreview {
  const n = TECH_BY_KEY.get(nodeKey);
  const base = baseOf(nodeKey);
  const fail = (reason: string, extra: Partial<DesignPreview> = {}): DesignPreview => ({
    ok: false,
    reason,
    unit: base?.unit ?? '',
    points: 0,
    used: 0,
    weight: 0,
    weightLimit: 0,
    caps: {},
    def: null,
    stats: null,
    ...extra,
  });
  if (!n || !base) return fail('設計の土台にならない研究');
  if (
    n.tree === 'industry' ||
    n.tree === 'electronics' ||
    n.tree === 'defense' ||
    n.tree === 'doctrine'
  )
    return fail('兵器の木の節だけが土台になる');
  const cls = designClassOf(base.unit);
  if (!cls) return fail('この部隊は設計できない');
  const items = Object.entries(D.classes[cls].items).filter(
    ([, it]) => !it.only || it.only.includes(base.unit),
  );
  const tier = Math.min(3, Math.max(1, n.tier));
  const points = D.pointsByTier[tier - 1];
  const weightLimit = D.weightLimitByTier[tier - 1];
  const caps: Record<string, number> = {};
  const bc = n.branch ? D.branchCaps[n.branch] : undefined;
  for (const [k] of items) caps[k] = Math.min(D.maxStep, bc?.[k] ?? D.defaultCap);
  let used = 0;
  let weight = 0;
  let heavy = 0;
  let engine = 0;
  for (const [k, it] of items) {
    const v = alloc[k] ?? 0;
    if (!Number.isInteger(v) || v < 1) return fail(`${k} は 1 段以上`, { points, weightLimit, caps });
    if (v > caps[k]) return fail(`${k} は ${caps[k]} 段まで (この枝)`, { points, weightLimit, caps });
    used += v;
    weight += v * it.weight;
    if (it.heavy) heavy += v;
    if (it.engine) engine += v;
  }
  for (const k of Object.keys(alloc))
    if (!items.some(([x]) => x === k)) return fail(`項目 ${k} はない`, { points, weightLimit, caps });
  const info = { points, used, weight, weightLimit, caps };
  if (used > points) return fail(`設計点 ${points} を超えている`, info);
  if (used * 1000 < points * Math.round(D.minShareOfPoints * 1000))
    return fail(`割り振りは設計点の 25% (${Math.ceil(points * D.minShareOfPoints)}) 以上`, info);
  if (weight > weightLimit) return fail(`重さ ${weight} が上限 ${weightLimit} を超えている`, info);
  // 数値: 土台 (型) に段ごとの差を足す
  const u = mergeDef(unitTypeByKey[base.unit], base.stats);
  const land: Record<string, number> = {};
  const sea: Record<string, number> = { ...(u.sea as unknown as Record<string, number>) };
  const air: Record<string, number> = { ...(u.air as unknown as Record<string, number>) };
  let oil = u.oilPerDay * 1000;
  for (const [k, it] of items) {
    const v = alloc[k];
    for (const [f, per] of Object.entries(it.per)) {
      if (f === 'oilPerDay') {
        oil += Math.round(per * 1000) * v;
        continue;
      }
      if (u.domain === 'land' && LAND_FIELDS.has(f))
        land[f] = (land[f] ?? (u as unknown as Record<string, number>)[f]) + Math.round(per * 1000) * v;
      else if (u.domain === 'sea' && f in sea) sea[f] = sea[f] + Math.floor(per * v);
      else if (u.domain === 'air' && f in air && typeof air[f] === 'number')
        air[f] = air[f] + Math.floor(per * v);
    }
  }
  // 重さが上限の半分を超えると速さが下がる (上限で −30%)
  const over = Math.max(0, Math.floor((weight * 1000) / weightLimit) - 500);
  const slow = 1000 - Math.floor((over * Math.round(D.speedLossAtLimit * 1000)) / 500);
  if (u.domain === 'land') land.speed = Math.floor(((land.speed ?? u.speed) * slow) / 1000);
  if (u.domain === 'sea') sea.speed = Math.floor((sea.speed * slow) / 1000);
  const cost: Record<string, number> = {};
  for (const [k, v] of Object.entries(u.cost)) {
    let x = v;
    if (k === 'iron') x = Math.ceil((v * (1000 + Math.round(D.ironPerHeavyStep * 1000) * heavy)) / 1000);
    if (k === 'rubber')
      x = Math.ceil((v * (1000 + Math.round(D.rubberPerEngineStep * 1000) * engine)) / 1000);
    cost[k] = x;
  }
  const stats: ModelStats = {
    ...(base.stats ?? {}),
    ...land,
    production: Math.ceil((u.production * (1000 + Math.round(D.productionPerStep * 1000) * used)) / 1000),
    oilPerDay: Math.max(
      0,
      Math.floor(oil / 1000) + (u.oilPerDay > 0 ? Math.floor(engine / D.oilPerEngineSteps) : 0),
    ),
    cost,
  };
  if (u.domain === 'sea') stats.sea = sea as unknown as ModelStats['sea'];
  if (u.domain === 'air') stats.air = air as unknown as ModelStats['air'];
  return {
    ok: true,
    reason: null,
    unit: base.unit,
    ...info,
    def: mergeDef(unitTypeByKey[base.unit], stats),
    stats,
  };
}

/** 設計の命令 (designWeapon { node, name, alloc })。研究し終えた節の上でだけ、種類ごとに 5 つまで */
export function orderDesign(
  world: World,
  country: number,
  nodeKey: string,
  name: string,
  alloc: Record<string, number>,
): string | null {
  const c = world.countries[country];
  if (!hasTech(c, nodeKey)) return '研究し終えた節の上でだけ設計できる';
  const p = designPreview(world, country, nodeKey, alloc);
  if (!p.ok) return p.reason;
  const s = b2(world);
  if (s.designs.filter((d) => d.country === country && d.unit === p.unit).length >= D.maxPerType)
    return `1 つの種類の設計は ${D.maxPerType} つまで`;
  const nm = String(name ?? '').slice(0, 24) || `${unitTypeByKey[p.unit].name}の設計`;
  const d: Design = {
    id: s.nextId++,
    country,
    name: nm,
    node: nodeKey,
    unit: p.unit,
    alloc: { ...alloc },
    // 国の歩み (S5-01)「実用の学び」: 設計の型ができるまでの日数 −25% (切り上げ)
    readyTick:
      world.tick +
      Math.ceil((D.prototypeDays * policyMul(world.countries[country], 'designDays')) / 1000) * TICKS_PER_DAY,
    stats: p.stats!,
    weight: p.weight,
  };
  s.designs.push(d);
  if (c.isPlayer) addLog(world, 'research', [country], c.capital, `${c.name}、新型「${nm}」の試作に着手。`);
  return null;
}

/** 設計を消す (その型で作っている列・改装は残る。数値は部隊に写してある) */
export function orderDeleteDesign(world: World, country: number, id: number): string | null {
  const s = b2(world);
  const k = s.designs.findIndex((d) => d.id === id && d.country === country);
  if (k < 0) return 'その設計はない';
  if (world.prodJobs.some((j) => s.jobModels[j.id] === 'd' + id)) return 'その設計で生産中';
  s.designs.splice(k, 1);
  return null;
}

/** 自国の設計の一覧 (画面へ。ほかの国の設計は「見た目の分類」だけ: designClassView) */
export function designsOf(world: World, country: number): Design[] {
  return b2(world).designs.filter((d) => d.country === country);
}
export function designClassView(world: World, id: number): { unit: string; name: string } | null {
  const d = b2(world).designs.find((x) => x.id === id);
  return d ? { unit: d.unit, name: unitTypeByKey[d.unit].name } : null;
}
