// 段階 2 の表 (json/stage2/*.json) を読み、形を確かめる (STAGE2 3 章「表を読み込むときに形を確かめる」)。
// 下ごしらえ: sim はまだ使っていない。小数は 1000 倍の整数に (index.ts と同じ milli)。
import buildingsJson from './json/stage2/buildings.json';
import fortsJson from './json/stage2/fortifications.json';
import resourcesJson from './json/stage2/resources.json';
import veterancyJson from './json/stage2/veterancy.json';
import politicsJson from './json/stage2/politics.json';
import logisticsJson from './json/stage2/logistics.json';
import visionJson from './json/stage2/vision.json';

const PLACES = [
  'land',
  'coast',
  'hydro',
  'deposit',
  'town',
  'landNoMountainMarsh',
  'airport',
  'nearSite',
  'coastBig',
  /** ミサイル発射炉 (S2-39): 2 マスとも平地・砂漠・凍土の本土 (飛び地でない)、都市・町・首都でない */
  'launchSite',
] as const;
export type BuildingPlace = (typeof PLACES)[number];

/** 大きな建物の形 (22:48、GAME_RULES 4 章「大きな建物」)。向きの数は SHAPE_ROTS */
export const SHAPES = ['single', 'pair', 'tri', 'line3', 'diamond4'] as const;
export type Shape = (typeof SHAPES)[number];
/** 形ごとの向きの数 */
export const SHAPE_ROTS: Record<Shape, number> = { single: 1, pair: 3, tri: 2, line3: 3, diamond4: 3 };

export type BuildingDef = {
  id: number; // 1 から (マスの層 building の値。0 = なし)
  key: string;
  name: string;
  slot: 'building' | 'edge';
  cost: Record<string, number>;
  days: number;
  place: BuildingPlace;
  shape: Shape;
  /** false = 命令では建てられない (worldgen だけ。小さな造船所) */
  buildable: boolean;
};
export type FortDef = {
  id: number;
  key: string;
  name: string;
  hp: number;
  days: number;
  cost: Record<string, number>;
  shape: Shape;
};

function need(ok: boolean, what: string): void {
  if (!ok) throw new Error(`段階 2 の表の形がちがう: ${what}`);
}
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isCost = (c: unknown): c is Record<string, number> =>
  !!c && typeof c === 'object' && Object.values(c).every((v) => isNum(v) && v >= 0);

/** 表の形を確かめて、番号をつけた一覧を返す。足りない項目・型の違いで止まる */
export function loadStage2Tables(raw = { buildingsJson, fortsJson, resourcesJson }): {
  buildings: BuildingDef[];
  forts: FortDef[];
  resourceKeys: string[];
} {
  const keys = new Set<string>();
  const buildings = raw.buildingsJson.buildings.map((b, i) => {
    need(typeof b.key === 'string' && !keys.has(b.key), `建物 ${i} の key`);
    keys.add(b.key);
    need(b.slot === 'building' || b.slot === 'edge', `建物 ${b.key} の slot`);
    need(isCost(b.cost) && isNum(b.days) && b.days > 0, `建物 ${b.key} の費用・日数`);
    need((PLACES as readonly string[]).includes(b.place), `建物 ${b.key} の place`);
    need(isCost(b.upkeep), `建物 ${b.key} の維持`);
    const shape = (b as { shape?: string }).shape ?? 'single';
    need((SHAPES as readonly string[]).includes(shape), `建物 ${b.key} の shape`);
    return {
      id: i + 1,
      key: b.key,
      name: b.name,
      slot: b.slot,
      cost: b.cost,
      days: b.days,
      place: b.place,
      shape,
      buildable: (b as { buildable?: boolean }).buildable !== false,
    } as BuildingDef;
  });
  need(buildings.length < 255, '建物は 254 種まで (Uint8Array)');
  const fkeys = new Set<string>();
  const forts = raw.fortsJson.forts.map((f, i) => {
    need(typeof f.key === 'string' && !fkeys.has(f.key), `防御物 ${i} の key`);
    fkeys.add(f.key);
    need(isNum(f.hp) && f.hp > 0 && f.hp < 65536, `防御物 ${f.key} の耐久 (Uint16Array)`);
    need(isCost(f.cost) && isNum(f.days) && f.days > 0, `防御物 ${f.key} の費用・日数`);
    const shape = (f as { shape?: string }).shape ?? 'single';
    need((SHAPES as readonly string[]).includes(shape), `防御物 ${f.key} の shape`);
    return {
      id: i + 1,
      key: f.key,
      name: f.name,
      hp: f.hp,
      days: f.days,
      cost: f.cost as Record<string, number>,
      shape: shape as Shape,
    };
  });
  need(raw.fortsJson.perHex === 1, '防御物は 1 マス 1 つ (Q2)');
  const resourceKeys = raw.resourcesJson.resources.map((r) => r.key);
  need(new Set(resourceKeys).size === 12, '資源 10 種 + 弾薬 + 光鉱 (2b)');
  for (const b of buildings)
    for (const k of Object.keys(b.cost)) need(resourceKeys.includes(k), `建物 ${b.key} の費用の資源 ${k}`);
  for (const f of forts)
    for (const k of Object.keys(f.cost)) need(resourceKeys.includes(k), `防御物 ${f.key} の費用の資源 ${k}`);
  return { buildings, forts, resourceKeys };
}

export const stage2Tables = loadStage2Tables();
export const buildingsTable = buildingsJson;
export const fortsTable = fortsJson;
export const resourcesTable = resourcesJson;
/** 部隊のレベル (GAME_RULES 16 章) */
export const veterancyTable = veterancyJson;
/** 政治の仕組み (GAME_RULES 11 章) */
export const politicsTable = politicsJson;

// ---------------------------------------------------------------- 段階 2b: 研究 (S2-20、GAME_RULES 8 章)
import techJson from './json/stage2/tech.json';
import unitsJson2b from './json/units.json';

/** 研究の節 (tech.json)。days = 表の日数 (段の月 × 30、months があればそれ)。variant は部隊の型 (もとの種類からの差) */
export type TechNode = {
  key: string;
  name: string;
  tree: string;
  tier: number;
  req: string[];
  start: boolean;
  hidden: boolean;
  /** 近未来の木 (11/19): 新時代の木の節を全部済ませた国だけ見える */
  future: boolean;
  fork?: string;
  branch?: string;
  unit?: string;
  variant?: Record<string, number | string> & { base: string };
  buildings: string[];
  effect?: Record<string, number>;
  wmd?: 'theory' | 'weapon' | 'heavy';
  days: number;
  /** 11/16 に足した節 (隠しの時代を開ける条件に入れない。済ませなくても新時代へ進める) */
  extra: boolean;
};
type RawNode = {
  key: string;
  name: string;
  tree: string;
  tier: number;
  req?: string[];
  start?: boolean;
  hidden?: boolean;
  future?: boolean;
  fork?: string;
  branch?: string;
  unit?: string;
  variant?: Record<string, number | string>;
  building?: string | string[];
  effect?: Record<string, number>;
  wmd?: string;
  months?: number;
  extra?: boolean;
};
/** tech.json の形を確かめ、日数を足して返す。効き目は × 1000 の整数 (slots・buildPower・stability なども × 1000) */
export function loadTechTable(raw = techJson as unknown as typeof techJson & { nodes: RawNode[] }) {
  const trees = raw.trees as Record<string, keyof typeof raw.tierMonths>;
  const keys = new Set<string>();
  const unitKeys = new Set(unitsJson2b.units.map((u) => u.key));
  const buildingKeys = new Set(buildingsJson.buildings.map((b) => b.key));
  const nodes: TechNode[] = (raw.nodes as RawNode[]).map((n) => {
    need(typeof n.key === 'string' && !keys.has(n.key), `研究 ${n.key} の key`);
    keys.add(n.key);
    const kind = trees[n.tree];
    need(!!kind, `研究 ${n.key} の木 ${n.tree}`);
    const months = n.months ?? raw.tierMonths[kind][n.tier - 1];
    need(isNum(months) && months > 0, `研究 ${n.key} の段 ${n.tier}`);
    need(!n.unit || unitKeys.has(n.unit), `研究 ${n.key} の部隊 ${n.unit}`);
    need(!n.variant || unitKeys.has(String(n.variant.base)), `研究 ${n.key} の型の土台`);
    const buildings = n.building ? (Array.isArray(n.building) ? n.building : [n.building]) : [];
    for (const b of buildings) need(buildingKeys.has(b), `研究 ${n.key} の建物 ${b}`);
    need(!n.fork === !n.branch, `研究 ${n.key} の分かれ道と枝`);
    const effect = n.effect
      ? Object.fromEntries(Object.entries(n.effect).map(([k, v]) => [k, Math.round(v * 1000)]))
      : undefined;
    return {
      key: n.key,
      name: n.name,
      tree: n.tree,
      tier: n.tier,
      req: n.req ?? [],
      start: !!n.start,
      hidden: !!n.hidden || !!n.future,
      future: !!n.future,
      fork: n.fork,
      branch: n.branch,
      unit: n.unit,
      variant: n.variant as TechNode['variant'],
      buildings,
      effect,
      wmd: n.wmd as TechNode['wmd'],
      days: Math.round(months * raw.monthDays),
      extra: !!n.extra,
    };
  });
  for (const n of nodes) for (const q of n.req) need(keys.has(q), `研究 ${n.key} の前の研究 ${q}`);
  return {
    refPoints: raw.refPoints,
    refLabMul: raw.refLabMul,
    forkPenalty: raw.forkPenalty,
    slots: raw.slots,
    budget: raw.budget,
    newEraCatchUp: Math.round(raw.newEraCatchUp * 1000),
    pointsSoftCap: (raw as { pointsSoftCap?: number }).pointsSoftCap ?? 1e9,
    pointsFloor: (raw as { pointsFloor?: number }).pointsFloor ?? 0,
    newEraFromDay: (raw as { newEraFromDay?: number }).newEraFromDay ?? 0,
    nodes,
  };
}
export const techTable = loadTechTable();

// ---------------------------------------------------------------- 段階 2b: 設計 (S2-21)
import designJson from './json/stage2/design.json';
export type DesignItem = {
  weight: number;
  heavy?: boolean;
  engine?: boolean;
  per: Record<string, number>;
  only?: string[];
};
export type DesignClass = { units: string[]; items: Record<string, DesignItem> };
/** 設計の表 (design.json)。形を確かめる */
export function loadDesignTable(raw = designJson) {
  const unitKeys = new Set(unitsJson2b.units.map((u) => u.key));
  const classes = raw.classes as unknown as Record<string, DesignClass>;
  const seen = new Set<string>();
  for (const [ck, c] of Object.entries(classes)) {
    for (const u of c.units) {
      need(unitKeys.has(u) && !seen.has(u), `設計の分類 ${ck} の部隊 ${u}`);
      seen.add(u);
    }
    for (const [ik, it] of Object.entries(c.items))
      need(isNum(it.weight) && !!it.per, `設計の項目 ${ck}.${ik}`);
  }
  need(raw.pointsByTier.length === 3 && raw.weightLimitByTier.length === 3, '設計点・重さの上限は段 3 つ');
  return { ...raw, classes, branchCaps: raw.branchCaps as Record<string, Record<string, number>> };
}
export const designTable = loadDesignTable();
/** 運ぶ形の補給 (S2-06、GAME_RULES 7-2) */
export const logisticsTable = logisticsJson;
/** 霧と監視塔 (S2-30、GAME_RULES 10 章) */
export const visionTable = visionJson;

// ---------------------------------------------------------------- 段階 2b: 灰燼弾・誘導弾 (S2-28・S2-29)
import wmdJson from './json/stage2/wmd.json';
export const wmdTable = wmdJson;

// ---------------------------------------------------------------- 段階 3a: 朝刊・年表 (S3-11・S3-13)
import newspaperJson from './json/stage3/newspaper.json';
export type NewsKind = {
  score: number;
  audience: 'all' | 'own' | 'seen';
  headline: string;
  match?: string;
  homeLose?: number;
  homeGain?: number;
};
export const newspaperTable = newspaperJson as unknown as Omit<typeof newspaperJson, 'kinds'> & {
  kinds: Record<string, NewsKind>;
};

// ---------------------------------------------------------------- 段階 4: 外交 (S4-01〜S4-03)
import diplomacyJson from './json/stage4/diplomacy.json';
export type DiploTemplate = { name: string; days: number; war: boolean; clauses: { kind: string }[] };
export const diplomacyTable = diplomacyJson as unknown as Omit<
  typeof diplomacyJson,
  'templates' | 'prices'
> & {
  templates: Record<string, DiploTemplate>;
  prices: Record<string, number>;
};
import marketJson from './json/stage4/market.json';
/** 株の市場・資源の相場 (S4-11)。小数はそのまま (sim が 1000 倍にして使う) */
export const marketTable = marketJson;
import councilJson from './json/stage4/council.json';
/** 協約会議 (S4-09) */
export const councilTable = councilJson;

// ---------------------------------------------------------------- 段階 5: 物資の援助・義勇軍 (S5-02・S5-03)
import aidJson from './json/stage5/aid.json';
/** 物資の援助 (レンドリース) と義勇軍。小数はそのまま (sim が 1000 倍にして使う) */
export const aidTable = aidJson;
import colonyJson from './json/stage6/colony.json';
/** 植民地 (STAGE6 S6-05) */
export const colonyTable = colonyJson;
import exerciseJson from './json/stage6/exercise.json';
/** 共同軍事演習 (STAGE6 S6-04) */
export const exerciseTable = exerciseJson;
import policyJson from './json/stage5/policy.json';
/** 国の歩み (方針の木、S5-01) の節。effect は × 1000 の整数 (割合 0.05 → 50、数そのもの 5 → 5000) */
export type PolicyNode = {
  key: string;
  name: string;
  trunk: string;
  /** 段 1〜3、4 = 葉 (政治の幹は 2〜4) */
  tier: number;
  req: string[];
  desc: string;
  effect: Record<string, number>;
  /** 葉の 2 つから 1 つ (A / B) */
  fork?: string;
  /** その政治の国だけ (政治の幹) */
  govOnly?: string;
  /** その政治の国は選べない */
  govNot?: string[];
  /** govs の政治の国は、世界の緊張度が value 以上のときだけ始められる */
  tensionMin?: { govs: string[]; value: number };
  /** 済んだ日に 1 回だけ起きること (relationAll = 全部の国と関係 +n) */
  once?: { relationAll?: number };
  /** 誓い: 自分から宣戦すると効き目が消え、安定度が stability だけ動く */
  oath?: { stability: number };
};
export function loadPolicyTable(raw = policyJson) {
  const nodes: PolicyNode[] = (raw.nodes as unknown as PolicyNode[]).map((n) => ({
    ...n,
    effect: Object.fromEntries(Object.entries(n.effect).map(([k, v]) => [k, Math.round(v * 1000)])),
  }));
  const keys = new Set(nodes.map((n) => n.key));
  if (keys.size !== nodes.length) throw new Error('policy.json: 節の key が重なっている');
  for (const n of nodes) {
    for (const r of n.req) if (!keys.has(r)) throw new Error(`policy.json: ${n.key} の前の節 ${r} がない`);
    if (!raw.trunks.some((t) => t.key === n.trunk)) throw new Error(`policy.json: ${n.key} の幹 ${n.trunk} がない`);
    if (!(n.tier >= 1 && n.tier <= raw.tierDays.length)) throw new Error(`policy.json: ${n.key} の段`);
  }
  return {
    tierDays: raw.tierDays as number[],
    /** 政治で早い幹の日数の倍率 ‰ */
    govFastMul: Math.round(raw.govFastMul * 1000),
    farFromCapital: raw.farFromCapital as number,
    borderWithin: raw.borderWithin as number,
    /** 生産点が少なくて済む効き目の key → 部隊の種類 */
    unitCost: raw.unitCost as Record<string, string[]>,
    govNames: raw.govNames as Record<string, string>,
    trunks: raw.trunks as { key: string; name: string; fastFor: string[] }[],
    nodes,
  };
}
export const policyTable = loadPolicyTable();
