// 研究 (S2-20、GAME_RULES 8 章)。兵器の木 6 本・産業の木・国の技術 3 分野・隠しの時代の木 (S2-28)。
// - 研究点/日 = 人口 100 万人ごとに 1 + 都市 1 + 町 0.5 + 研究予算 (お金 50 で 1 点、基本の 2 倍まで) × 政治
// - 研究の進み/日 = floor(研究点 × 研究所の倍率 M ÷ 1000)。枠 (はじめ 3) の節がそれぞれこの量だけ進む
// - 節の費用 = 日数 × 45 × 2487 ÷ 1000 (研究点)。日数は段ごと (表 tierMonths × 30 日)。選ばなかった枝 × 2
// - 量はすべて × 1000 の整数。国の 1 日 (economyDay のあと) に 1 回
import { resistResearchMul } from './stage6mul';
import { techTable, unitTypeByKey, type TechNode } from '@game/data';
import type { Country, World } from './state';
import { SITE } from './hex';
import { TICKS_PER_DAY, addLog, chunksControlledBy } from './world';
import { govMul } from './politics';
import { buildingId } from './economy';
import { boosted } from './boost';
import { fortHpMulsOf, rescaleFortHp, touchesFortHp } from './defense';
import { autoSwitchModels } from './automodel';
import { policyEffect } from './policy';

const T = techTable;
export const TECH_NODES: readonly TechNode[] = T.nodes;
export const TECH_BY_KEY: ReadonlyMap<string, TechNode> = new Map(T.nodes.map((n) => [n.key, n]));
/**
 * 隠しの時代を開ける条件の節: 隠しでない節すべて。ただし防衛の木 (S2-40) の分かれ道の節は「自分の道」の分だけ
 * (本線・海岸の線は全部。選ばなかった枝は入れない。道がまだない国は どれか 1 本の道の節の全部)
 */
// 11/16 に足した節 (extra) は入れない (足したぶん新時代が遠のかないように)
const UNLOCK_NODES = T.nodes.filter((n) => !n.hidden && !n.extra && !(n.tree === 'defense' && n.fork)).map((n) => n.key);
const DEFENSE_PATHS = new Map<string, string[]>();
for (const n of T.nodes)
  if (n.tree === 'defense' && n.fork && n.branch && !n.hidden)
    DEFENSE_PATHS.set(n.branch, [...(DEFENSE_PATHS.get(n.branch) ?? []), n.key]);
function unlockReady(r: ResearchState): boolean {
  if (!UNLOCK_NODES.every((k) => r.done.includes(k))) return false;
  const mine = r.branch.defense;
  if (mine && DEFENSE_PATHS.has(mine)) return DEFENSE_PATHS.get(mine)!.every((k) => r.done.includes(k));
  return [...DEFENSE_PATHS.values()].some((ks) => ks.every((k) => r.done.includes(k)));
}
/** 新時代の木の節 (全部済ませると近未来の木が見える。11/19) */
const NEW_ERA_TREE = T.nodes.filter((n) => n.tree === 'newEra').map((n) => n.key);
/** 近未来の木が開いているか: 隠しの時代を開けたうえで、新時代の木の節を全部済ませた */
export function nearFutureOpen(r: ResearchState): boolean {
  return r.newEra && NEW_ERA_TREE.every((k) => r.done.includes(k));
}
/** その国に見える節か (隠しの節は隠しの時代を開けてから、近未来の節は nearFutureOpen のあと) */
function nodeOpen(r: ResearchState, n: { hidden: boolean; future: boolean }): boolean {
  if (n.future) return nearFutureOpen(r);
  return !n.hidden || r.newEra;
}
/** 部隊の種類 → それを作れるようにする節 (★ の節は初めから済み) */
const UNIT_NODE = new Map<string, string>();
/** 建物 → それを建てられるようにする節 */
const BUILDING_NODE = new Map<string, string>();
for (const n of T.nodes) {
  if (n.unit) UNIT_NODE.set(n.unit, n.key);
  for (const b of n.buildings) BUILDING_NODE.set(b, n.key);
}

/** 国の研究の状態 (Country.research)。保存・指紋に入る */
export type ResearchState = {
  /** 済んだ節 (済んだ順。★ の節ははじめから) */
  done: string[];
  /** 節ごとの進み (研究点 × 1000)。取り消しても残る */
  progress: Record<string, number>;
  /** 研究の列 (前から枠の数だけが進む) */
  queue: string[];
  /** 分かれ道ごとに選んだ枝 (最初に進みが入った枝。変えられない) */
  branch: Record<string, string>;
  /** 研究予算 (お金/日、整数) */
  budget: number;
  /** 隠しの時代を開けたか */
  newEra: boolean;
  /** 前の日の研究点 ×1000 と進み ×1000 (画面・試験) */
  points: number;
  speed: number;
  /** 配る用のギフト「研究の後押し」(× 1.5) の終わりの刻み (S2-38) */
  boostUntil?: number;
};

export function newResearch(): ResearchState {
  return {
    done: T.nodes.filter((n) => n.start).map((n) => n.key),
    progress: {},
    queue: [],
    branch: {},
    budget: 0,
    newEra: false,
    points: 0,
    speed: 0,
  };
}

/** 国の研究の状態 (なければ作る。はじめから使える節だけ済み) */
export function researchOf(c: Country): ResearchState {
  if (!c.research) c.research = newResearch();
  return c.research;
}

export function hasTech(c: Country, key: string): boolean {
  return researchOf(c).done.includes(key);
}

// ---------------------------------------------------------------- 国の倍率 (節の effect の合計)
const effCache = new WeakMap<ResearchState, { n: number; eff: Map<string, number> }>();
/** 節の効き目の合計 ×1000 (0.1 → 100)。数そのもの (slots・buildPower など) も ×1000 */
export function techEffect(c: Country, key: string): number {
  const r = researchOf(c);
  let e = effCache.get(r);
  if (!e || e.n !== r.done.length) {
    const eff = new Map<string, number>();
    for (const k of r.done) {
      const n = TECH_BY_KEY.get(k);
      if (!n?.effect) continue;
      for (const [ek, v] of Object.entries(n.effect)) eff.set(ek, (eff.get(ek) ?? 0) + v);
    }
    e = { n: r.done.length, eff };
    effCache.set(r, e);
  }
  return (e.eff.get(key) ?? 0) + policyEffect(c, key); // 国の歩み (S5-01) の効き目を足す (割合は足してからかける)
}

// ---------------------------------------------------------------- 研究点・枠・日数
/** 1 日の研究点の基本 ×1000 (人口・都市・町。予算と政治の前) */
export function basePoints(world: World, country: number): number {
  const c = world.countries[country];
  const hx = world.map.hex;
  let cities = 0;
  let towns = 0;
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== country || hx.owner[h] !== country) continue;
      const s = hx.site[h];
      if (s === SITE.town) towns++;
      else if (s === SITE.city || s === SITE.capital) cities++;
    }
  // 下限 15 (B2、11/12 22:23): 建国したての国も研究できる
  return Math.max(T.pointsFloor * 1000, Math.floor(c.ledger.people / 1000) + cities * 1000 + towns * 500);
}

/** 研究の枠の数 (はじめ 3、電子の拡張で +1 ずつ・最大 5。4 枠目は研究所 5 つ以上、5 枠目は 10 以上) */
export function researchSlots(c: Country): number {
  const want = Math.min(T.slots.max, T.slots.base + Math.floor(techEffect(c, 'slots') / 1000));
  let n = T.slots.base;
  while (n < want && c.ledger.labs >= (T.slots.labsForSlot[n] ?? Infinity)) n++;
  return n;
}

/** 誰かが隠しの時代を開けたか (開けていない国の日数 −20%) */
function someoneInNewEra(world: World): boolean {
  return world.countries.some((c) => c && c.research?.newEra);
}

/** 同盟国のどれかがその節を済ませているか (条約の同盟の条項。diplomacy.ts を読むと輪になるのでここで見る) */
function allyHasTech(world: World, country: number, key: string): boolean {
  for (const t of world.treaties) {
    if (!t.parties.includes(country) || !t.clauses.some((x) => x.kind === 'alliance')) continue;
    if (t.end !== -1 && world.tick >= t.end) continue;
    for (const o of t.parties)
      if (o !== country && world.countries[o]?.alive && world.countries[o].research?.done.includes(key)) return true;
  }
  return false;
}
/** 節の日数 (整数、切り上げ)。選ばなかった枝 × 2、隠しの時代の追いつき −20%、原子力を持つ国の「原理」−25% */
export function nodeDays(world: World, c: Country, key: string): number {
  const n = TECH_BY_KEY.get(key);
  if (!n) return 0;
  const r = researchOf(c);
  let d = n.days * 1000;
  if (n.fork && r.branch[n.fork] && r.branch[n.fork] !== n.branch) d *= T.forkPenalty;
  if (!r.newEra && !n.hidden && someoneInNewEra(world)) d = Math.floor((d * (1000 - T.newEraCatchUp)) / 1000);
  if (key === 'wmdTheory' && ownsBuilding(world, c.id, 'powerNuclear')) d = Math.floor((d * 750) / 1000);
  // 国の歩み (S5-01)「技術の交換」: 同盟国が済ませた節は日数 −10%
  const allyCut = policyEffect(c, 'allyResearchDays');
  if (allyCut && allyHasTech(world, c.id, key)) d = Math.floor((d * (1000 + allyCut)) / 1000);
  if (key === 'orbitDefense' && r.branch.defense === 'air') d = Math.floor((d * 9) / 12); // 空の守りの道は 9 か月 (S2-39)
  return Math.ceil(d / 1000);
}

/** 節の費用 (研究点 × 1000) = 日数 × 45 × 2487 (研究所 5 つの国の目安) */
export function nodeCost(world: World, c: Country, key: string): number {
  const n = TECH_BY_KEY.get(key)!;
  let d = n.days * 1000;
  const r = researchOf(c);
  if (n.fork && r.branch[n.fork] && r.branch[n.fork] !== n.branch) d *= T.forkPenalty;
  if (!r.newEra && !n.hidden && someoneInNewEra(world)) d = Math.floor((d * (1000 - T.newEraCatchUp)) / 1000);
  if (key === 'wmdTheory' && ownsBuilding(world, c.id, 'powerNuclear')) d = Math.floor((d * 750) / 1000);
  if (key === 'orbitDefense' && r.branch.defense === 'air') d = Math.floor((d * 9) / 12);
  return Math.floor((d * T.refPoints * T.refLabMul) / 1000);
}

function ownsBuilding(world: World, country: number, key: string): boolean {
  const id = buildingId(key);
  const hx = world.map.hex;
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.building[h] === id && hx.owner[h] === country && hx.controller[h] === country) return true;
    }
  return false;
}

/** 始められない理由 (null = 始められる)。前の節・隠しの時代 */
export function cannotResearch(c: Country, key: string): string | null {
  const n = TECH_BY_KEY.get(key);
  const r = researchOf(c);
  if (!n || !nodeOpen(r, n)) return 'その研究はない';
  if (r.done.includes(key)) return 'もう研究した';
  for (const q of n.req) if (!r.done.includes(q)) return `前の研究 (${TECH_BY_KEY.get(q)?.name ?? q}) が要る`;
  return null;
}

// ---------------------------------------------------------------- 命令
/** 研究の列に足す・外す・並べ替え (研究の画面 S2-25) */
export function orderResearch(
  world: World,
  country: number,
  key: string,
  op: 'add' | 'remove' | 'up' | 'down' | 'front',
): string | null {
  const c = world.countries[country];
  const r = researchOf(c);
  const k = r.queue.indexOf(key);
  if (op === 'add') {
    if (k >= 0) return 'もう列にある';
    const n = TECH_BY_KEY.get(key);
    if (!n || !nodeOpen(r, n)) return 'その研究はない';
    if (r.done.includes(key)) return 'もう研究した';
    // 前の節が列にあれば並べてよい (前の節が済むまでは進まない)
    for (const q of n.req)
      if (!r.done.includes(q) && !r.queue.includes(q))
        return `前の研究 (${TECH_BY_KEY.get(q)?.name ?? q}) が要る`;
    if (r.queue.length >= 30) return '研究の列は 30 まで';
    r.queue.push(key);
    return null;
  }
  if (k < 0) return 'その研究は列にない';
  if (op === 'remove') {
    r.queue.splice(k, 1);
    // あとの節で、前の節が済んでも列にもない物は外す
    r.queue = r.queue.filter((q) =>
      TECH_BY_KEY.get(q)!.req.every((x) => r.done.includes(x) || r.queue.includes(x)),
    );
    return null;
  }
  const to = op === 'front' ? 0 : op === 'up' ? k - 1 : k + 1;
  if (to < 0 || to >= r.queue.length) return op === 'down' ? 'もう最後' : 'もう先頭';
  r.queue.splice(k, 1);
  r.queue.splice(to, 0, key);
  return null;
}

/** 研究予算 (お金/日)。0〜100,000 */
export function setResearchBudget(world: World, country: number, money: number): string | null {
  const v = Math.floor(money);
  if (!(v >= 0 && v <= 100_000)) return '予算は 0〜100,000';
  researchOf(world.countries[country]).budget = v;
  return null;
}

// ---------------------------------------------------------------- 1 日
/** 進んでいる節 (列の前から、始められる物を枠の数まで) */
export function activeResearch(c: Country): string[] {
  const r = researchOf(c);
  const slots = researchSlots(c);
  const out: string[] = [];
  for (const k of r.queue) {
    if (out.length >= slots) break;
    if (!cannotResearch(c, k)) out.push(k);
  }
  return out;
}

/** 国の 1 日の研究 (economyDay のあと。帳簿の研究所の倍率と人口を使う) */
export function researchDay(world: World, country: number): void {
  const c = world.countries[country];
  const r = researchOf(c);
  const base = basePoints(world, country);
  // 予算: お金 50 で 1 点、基本の 2 倍まで。借金の上限を超えている間は止まる
  let budgetPts = 0;
  if (r.budget > 0 && !c.ledger.overDebt) {
    const eff = 1000 + techEffect(c, 'budget');
    const maxPts = base * T.budget.maxShareOfBase;
    let money = r.budget * 1000;
    budgetPts = Math.floor((Math.floor(money / T.budget.moneyPerPoint) * eff) / 1000);
    if (budgetPts > maxPts) {
      budgetPts = maxPts;
      money = Math.ceil((Math.ceil((maxPts * 1000) / eff) * T.budget.moneyPerPoint) / 1000) * 1000;
    }
    c.stock.money -= money;
    c.ledger.out.money = (c.ledger.out.money ?? 0) + money;
  }
  let pts = Math.floor(((base + budgetPts) * govMul(c, 'research')) / 1000);
  const cap = T.pointsSoftCap * 1000;
  if (pts > cap) pts = cap + Math.floor((pts - cap) / 2); // DQB4: 60 を超えた分は半分
  let speed = Math.floor((pts * c.ledger.labMul) / 1000);
  if (c.s6?.mob) speed = Math.floor((speed * resistResearchMul(c)) / 1000); // 最後の総動員 −50% (段階 6)
  if ((r.boostUntil ?? 0) > world.tick) speed = Math.floor((speed * 1500) / 1000); // ギフトの後押し (S2-38)
  r.points = pts;
  r.speed = speed;
  newEraCheck(world, c); // 待っていた国は暦が来たら開く
  if (speed <= 0) return;
  for (const k of activeResearch(c)) {
    const n = TECH_BY_KEY.get(k)!;
    if (n.fork && !r.branch[n.fork]) r.branch[n.fork] = n.branch!; // 最初に進みが入った枝が国の道
    // 最強のコードの研究 ×1 億 (残りを超えない・桁があふれない形。build.ts の boosted)
    r.progress[k] =
      (r.progress[k] ?? 0) + boosted(speed, nodeCost(world, c, k) - (r.progress[k] ?? 0), c.boost?.research);
    if (r.progress[k] >= nodeCost(world, c, k)) finishNode(world, c, k);
  }
}

function finishNode(world: World, c: Country, key: string): void {
  const r = researchOf(c);
  const n = TECH_BY_KEY.get(key)!;
  const futureBefore = nearFutureOpen(r);
  // 防衛の木 (S2-40): 耐久が上がる研究は、今ある防御物の耐久も同じ割合で上げる
  const hpBefore = touchesFortHp(n.effect) ? fortHpMulsOf(c) : null;
  r.queue.splice(r.queue.indexOf(key), 1);
  delete r.progress[key];
  r.done.push(key);
  if (hpBefore) rescaleFortHp(world, c, hpBefore);
  autoSwitchModels(world, c.id, key); // 生産の列の古い型を新しい型に (11/16、国ごとの切り替え)
  if (c.isPlayer || n.wmd) addLog(world, 'research', [c.id], c.capital, `${c.name}、${n.name}の研究を完了。`);
  if (n.wmd === 'theory')
    addLog(world, 'research', [c.id], c.capital, `${c.name}、灰燼弾の原理に到達。列国に緊張走る。`);
  if (n.wmd === 'heavy')
    addLog(world, 'research', [c.id], c.capital, `${c.name}、天焼弾の研究に到達。列国に戦慄走る。`);
  newEraCheck(world, c);
  if (!futureBefore && nearFutureOpen(r))
    addLog(world, 'newEra', [c.id], c.capital, `${c.name}、近未来の技術の開発に到達。列国に衝撃。`);
}

/** 全部を研究し終えた国は隠しの時代を開ける。ただし 2,880 日目より前は待つ (DQB4) */
export function newEraCheck(world: World, c: Country): void {
  const r = researchOf(c);
  if (r.newEra || world.tick < T.newEraFromDay * TICKS_PER_DAY) return;
  if (!unlockReady(r)) return;
  r.newEra = true;
  addLog(world, 'newEra', [c.id], c.capital, `${c.name}、新時代の兵器の開発に到達。列国に衝撃。`);
}
/** 全部を終えて、隠しの時代の暦を待っているか (画面の「時代を待つ」) */
export function newEraWaiting(c: Country): boolean {
  const r = researchOf(c);
  return !r.newEra && unlockReady(r);
}

/** 開発用の切り替え: 全部の研究を済ませる (隠しの時代も開く。S2-28 の済んだ形 (5)) */
export function devCompleteResearch(world: World, country: number, withNewEra = true): void {
  const c = world.countries[country];
  const r = researchOf(c);
  for (const n of T.nodes) {
    if (n.hidden || r.done.includes(n.key)) continue;
    if (n.fork && !r.branch[n.fork]) r.branch[n.fork] = n.branch!;
    r.done.push(n.key);
  }
  r.queue = r.queue.filter((k) => !r.done.includes(k));
  if (!r.newEra) finishCheck(world, c);
  if (withNewEra) for (const n of T.nodes) if (n.hidden && !r.done.includes(n.key)) r.done.push(n.key);
}
function finishCheck(world: World, c: Country): void {
  const r = researchOf(c);
  if (unlockReady(r)) {
    r.newEra = true;
    addLog(world, 'newEra', [c.id], c.capital, `${c.name}、新時代の兵器の開発に到達。列国に衝撃。`);
  }
}

// ---------------------------------------------------------------- 作れる物
/** その部隊の種類を作れるか (研究の節が要る物は済んでいること) */
export function unitUnlocked(c: Country, unitKey: string): boolean {
  const node = UNIT_NODE.get(unitKey);
  return !node || hasTech(c, node);
}
/** その建物を建てられるか (研究で開く建物は節が済んでいること) */
export function buildingUnlocked(c: Country, key: string): boolean {
  const node = BUILDING_NODE.get(key);
  return !node || hasTech(c, node);
}
export function buildingNode(key: string): TechNode | undefined {
  const k = BUILDING_NODE.get(key);
  return k ? TECH_BY_KEY.get(k) : undefined;
}
export function unitNode(key: string): TechNode | undefined {
  const k = UNIT_NODE.get(key);
  return k ? TECH_BY_KEY.get(k) : undefined;
}

// ---------------------------------------------------------------- 画面へ (研究の画面 S2-25。自分の国だけ送る)
export type ResearchNodeView = {
  key: string;
  name: string;
  tree: string;
  tier: number;
  req: string[];
  fork?: string;
  branch?: string;
  /** done / active (進んでいる) / queued / available (始められる) / locked (前の節が要る) */
  state: 'done' | 'active' | 'queued' | 'available' | 'locked';
  /** 選ばなかった枝 (日数 × 2) */
  penalty: boolean;
  days: number;
  /** 進み ‰ */
  permille: number;
  /** 残り日数 (いまの速さで。止まっていれば -1) */
  daysLeft: number;
  unit?: string;
  variant?: string;
  buildings: string[];
};
export type ResearchView = {
  points: number;
  speed: number;
  labMul: number;
  slots: number;
  budget: number;
  queue: string[];
  branch: Record<string, string>;
  /** 隠しの時代を開けたか (開けるまで新時代の木の節は nodes に入らない) */
  newEra: boolean;
  /** 全部を終えて、隠しの時代の暦 (2,880 日目) を待っている (DQB4。画面は「時代を待つ」) */
  waiting: boolean;
  /** 近未来の木が見えるか (11/19。新時代の木を全部済ませた) */
  nearFuture: boolean;
  nodes: ResearchNodeView[];
};

export function researchView(world: World, country: number): ResearchView {
  const c = world.countries[country];
  const r = researchOf(c);
  const active = new Set(activeResearch(c));
  const nodes: ResearchNodeView[] = [];
  for (const n of T.nodes) {
    if (!nodeOpen(r, n)) continue;
    const done = r.done.includes(n.key);
    const cost = nodeCost(world, c, n.key);
    const prog = r.progress[n.key] ?? 0;
    nodes.push({
      key: n.key,
      name: n.name,
      tree: n.tree,
      tier: n.tier,
      req: n.req,
      fork: n.fork,
      branch: n.branch,
      state: done
        ? 'done'
        : active.has(n.key)
          ? 'active'
          : r.queue.includes(n.key)
            ? 'queued'
            : cannotResearch(c, n.key)
              ? 'locked'
              : 'available',
      penalty: !!(n.fork && r.branch[n.fork] && r.branch[n.fork] !== n.branch),
      days: nodeDays(world, c, n.key),
      permille: done ? 1000 : Math.min(999, Math.floor((prog * 1000) / Math.max(1, cost))),
      daysLeft: done ? 0 : r.speed > 0 ? Math.ceil((cost - prog) / r.speed) : -1,
      unit: n.unit,
      variant: n.variant ? n.key : undefined,
      buildings: n.buildings,
    });
  }
  return {
    points: Math.floor(r.points / 1000),
    speed: Math.floor(r.speed / 1000),
    labMul: c.ledger.labMul,
    slots: researchSlots(c),
    budget: r.budget,
    queue: [...r.queue],
    branch: { ...r.branch },
    newEra: r.newEra,
    waiting: newEraWaiting(c),
    nearFuture: nearFutureOpen(r),
    nodes,
  };
}

/** 作れる部隊の種類の一覧 (生産の画面) */
export function unlockedUnits(c: Country): string[] {
  return Object.keys(unitTypeByKey).filter((k) => unitTypeByKey[k].production > 0 && unitUnlocked(c, k));
}
