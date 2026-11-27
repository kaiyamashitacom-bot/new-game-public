// 国の歩み (方針の木、S5-01、STAGE5_NEW_RULES 1 章)。研究とは別の列 1 本で、日数だけで進む (お金・研究点は使わない)。
// - 幹 5 本 (土地・工場・学び・海・まじわり) は 段 1 → 2 → 3 → 葉 (2 つから 1 つ)。政治の幹はその政治の国だけの 3 節
// - 同時に進めるのは 1 つ。やめると進みは捨てる。政治で早い幹は日数 × 0.75 (切り上げ)
// - 葉は政変のあいだだけ選び直せる (ユーザー 11/16: 済んだ葉を取り消して、また 2 つから選ぶ。前の葉の進みは捨てる)
// - 政変すると政治の幹の効き目は止まる (済んだ記録は残り、同じ政治に戻ると効き目も戻る)
// - 効き目は研究の techEffect に足す (research.ts。割合は足してからかける)。数は data の stage5/policy.json
// - 進みは刻みで数える (段 1 = 20 日 = 480 刻み)。運は使わない
import { policyTable, terrains, type PolicyNode } from '@game/data';
import type { Country, World } from './state';
import { TICKS_PER_DAY, addLog } from './world';
import { distance, neighbors } from './hex';

const P = policyTable;
export const POLICY_NODES: readonly PolicyNode[] = P.nodes;
export const POLICY_BY_KEY: ReadonlyMap<string, PolicyNode> = new Map(P.nodes.map((n) => [n.key, n]));
export const POLICY_TRUNKS = P.trunks;
const TRUNK_BY_KEY = new Map(P.trunks.map((t) => [t.key, t]));
const TENSION_ONE = 1000;

/** 国の歩みの状態 (Country.policy)。使った国だけが持つ。保存・指紋に入る */
export type PolicyState = {
  /** 進めている節 (なければ null) */
  doing: string | null;
  /** 進み (刻み) */
  progress: number;
  /** 済んだ節 (済んだ順) */
  done: string[];
  /** 破った誓い (済みのままだが効き目がない。葉を選び直すと消える) */
  broken?: string[];
};

/** 国の歩みの状態 (なければ作る) */
export function policyOf(c: Country): PolicyState {
  if (!c.policy) c.policy = { doing: null, progress: 0, done: [] };
  return c.policy;
}

// ---------------------------------------------------------------- 効き目
const effCache = new WeakMap<PolicyState, { gov: string; n: number; eff: Map<string, number> }>();
function touch(p: PolicyState): void {
  effCache.delete(p);
}
/** その節の効き目がいま効いているか (済み・誓いを破っていない・政治の幹はその政治のあいだだけ) */
export function policyActive(c: Country, n: PolicyNode): boolean {
  const p = c.policy;
  if (!p || !p.done.includes(n.key)) return false;
  if (p.broken?.includes(n.key)) return false;
  return !n.govOnly || n.govOnly === c.gov;
}
/** 済んだ節の効き目の合計 ×1000 (0.05 → 50、数そのものも ×1000)。国の歩みを使っていない国は 0 */
export function policyEffect(c: Country, key: string): number {
  const p = c.policy;
  if (!p || p.done.length === 0) return 0;
  let e = effCache.get(p);
  if (!e || e.gov !== c.gov || e.n !== p.done.length) {
    const eff = new Map<string, number>();
    for (const k of p.done) {
      const n = POLICY_BY_KEY.get(k);
      if (!n || !policyActive(c, n)) continue;
      for (const [ek, v] of Object.entries(n.effect)) eff.set(ek, (eff.get(ek) ?? 0) + v);
    }
    e = { gov: c.gov, n: p.done.length, eff };
    effCache.set(p, e);
  }
  return e.eff.get(key) ?? 0;
}
/** 倍率 ‰ (1000 + 効き目。0 より下がらない) */
export const policyMul = (c: Country | undefined, key: string): number =>
  c ? Math.max(0, 1000 + policyEffect(c, key)) : 1000;
/** 数そのものの効き目 (開拓の上限 +1 など。切り捨て) */
export const policyCount = (c: Country | undefined, key: string): number =>
  c ? Math.trunc(policyEffect(c, key) / 1000) : 0;

/** 相手が先に宣戦した戦争のあいだか (民主制「市民の守り」。反乱軍との戦いは数えない) */
export function inDefensiveWar(world: World, country: number): boolean {
  for (const w of world.wars) if (w.b === country && !world.countries[w.a]?.rebel) return true;
  return false;
}
/** 相手が先に宣戦した戦争のあいだだけ効く効き目 ×1000 (defWarManpower・defWarDefense) */
export function policyDefWar(world: World, c: Country, key: string): number {
  const v = policyEffect(c, key);
  return v !== 0 && inDefensiveWar(world, c.id) ? v : 0;
}

/** 陸の守りに足す効き目 ×1000: 辺境の守備 (首都から 30 マス以上離れた自国のマス) + 市民の守り */
export function policyLandDefense(world: World, c: Country, hex: number): number {
  if (!c.policy || c.policy.done.length === 0) return 0;
  let v = policyDefWar(world, c, 'defWarDefense');
  const far = policyEffect(c, 'farDefense');
  if (far && world.map.hex.owner[hex] === c.id && c.capital >= 0 && distance(world.map, c.capital, hex) >= P.farFromCapital)
    v += far;
  return v;
}
/** 「固い国」: 国境 (自国が支配していない陸のマス) から 3 マス以内の防御物の建設の進みに足す分 ×1000 (なければ 0) */
export function policyBorderFort(world: World, country: number, hex: number): number {
  const c = world.countries[country];
  const v = c ? policyEffect(c, 'borderFortBuild') : 0;
  if (!v) return 0;
  const hx = world.map.hex;
  const nb = new Int32Array(6);
  let ring = [hex];
  const seen = new Set(ring);
  for (let d = 0; d < P.borderWithin; d++) {
    const next: number[] = [];
    for (const h of ring) {
      neighbors(world.map, h, nb);
      for (const n of nb) {
        if (n < 0 || seen.has(n)) continue;
        seen.add(n);
        if (hx.controller[n] !== country && !terrains[hx.terrain[n]]?.water) return v;
        next.push(n);
      }
    }
    ring = next;
  }
  return 0;
}

/** 部隊の種類ごとの生産点の倍率 ‰ (船団の護り・外洋の海軍・沿岸の海軍。当てはまらなければ 1000) */
export function policyProdMul(c: Country | undefined, unitKey: string): number {
  if (!c?.policy || c.policy.done.length === 0) return 1000;
  const ek = PROD_KEY.get(unitKey);
  return ek ? policyMul(c, ek) : 1000;
}
const PROD_KEY = new Map<string, string>();
for (const [ek, units] of Object.entries(P.unitCost)) for (const u of units) PROD_KEY.set(u, ek);

// ---------------------------------------------------------------- 日数・選べるか
/** 政治で早い幹か */
export function policyFast(c: Country, trunk: string): boolean {
  return TRUNK_BY_KEY.get(trunk)?.fastFor.includes(c.gov) ?? false;
}
/** 節の日数 (段 1 = 20・2 = 30・3 = 45・葉 = 60。政治で早い幹は × 0.75 の切り上げ) */
export function policyDays(c: Country, n: PolicyNode): number {
  const base = P.tierDays[n.tier - 1];
  return policyFast(c, n.trunk) ? Math.ceil((base * P.govFastMul) / 1000) : base;
}
/** 同じ幹のもう片方の葉 */
function otherLeaf(n: PolicyNode): PolicyNode | undefined {
  return n.fork ? P.nodes.find((x) => x.trunk === n.trunk && x.fork && x.key !== n.key) : undefined;
}
const changing = (world: World, c: Country): boolean => !!c.govChange && c.govChange.until > world.tick;

/** 節を始められない理由 (始められるなら null)。進めている節があるかは見ない */
export function cannotPolicy(world: World, c: Country, key: string): string | null {
  const n = POLICY_BY_KEY.get(key);
  if (!n) return '方針の節がない';
  const p = c.policy;
  if (p?.done.includes(key)) return 'もう済んでいる';
  if (n.govOnly) {
    if (n.govOnly !== c.gov) return `${P.govNames[n.govOnly] ?? n.govOnly}の国だけが進められる`;
    if (changing(world, c)) return '政変のあいだは政治の幹を進められない';
  }
  for (const r of n.req)
    if (!p?.done.includes(r)) return `先に「${POLICY_BY_KEY.get(r)?.name ?? r}」を済ませる`;
  const o = otherLeaf(n);
  if (o && (p?.done.includes(o.key) || p?.doing === o.key))
    return `もう「${o.name}」を選んでいる (選び直せるのは政変のあいだだけ)`;
  if (n.govNot?.includes(c.gov)) return `${P.govNames[c.gov] ?? c.gov}の国は選べない`;
  if (n.tensionMin && n.tensionMin.govs.includes(c.gov) && world.tension < n.tensionMin.value * TENSION_ONE)
    return `${P.govNames[c.gov] ?? c.gov}の国は、世界の緊張度 ${n.tensionMin.value} 以上で始められる`;
  return null;
}

// ---------------------------------------------------------------- 命令
/** 方針を始める (startPolicy)。進めている節があるときは先にやめる (cancelPolicy) */
export function orderStartPolicy(world: World, country: number, key: string): string | null {
  const c = world.countries[country];
  if (!c || !c.alive || c.rebel) return '国がない';
  if (c.policy?.doing === key) return 'いま進めている';
  if (c.policy?.doing) return 'ほかの方針を進めている (やめてから選ぶ)';
  const why = cannotPolicy(world, c, key);
  if (why) return why;
  const p = policyOf(c);
  p.doing = key;
  p.progress = 0;
  return null;
}
/** 進めている方針をやめる (cancelPolicy)。進みは捨てる */
export function orderCancelPolicy(world: World, country: number): string | null {
  const p = world.countries[country]?.policy;
  if (!p?.doing) return '進めている方針がない';
  p.doing = null;
  p.progress = 0;
  return null;
}
/** いま葉を選び直せるか (政変のあいだだけ) */
export const canRepick = (world: World, c: Country): boolean => changing(world, c);
/**
 * 葉を選び直す (repickPolicy、ユーザー 11/16): 政変のあいだだけ。その幹の済んだ葉 (か進めている葉) を取り消す。
 * 前の葉の進みと効き目は捨てる。そのあと 2 つの葉のどちらかをはじめから進める
 */
export function orderRepickPolicy(world: World, country: number, trunk: string): string | null {
  const c = world.countries[country];
  const p = c?.policy;
  if (!c || !p) return 'この幹の葉はまだ選んでいない';
  if (!canRepick(world, c)) return '葉を選び直せるのは政変のあいだだけ';
  const leaves = P.nodes.filter((n) => n.trunk === trunk && n.fork);
  const had = leaves.find((n) => p.done.includes(n.key));
  const doing = leaves.find((n) => p.doing === n.key);
  if (!had && !doing) return 'この幹の葉はまだ選んでいない';
  if (had) {
    p.done = p.done.filter((k) => k !== had.key);
    if (p.broken) {
      p.broken = p.broken.filter((k) => k !== had.key);
      if (p.broken.length === 0) delete p.broken;
    }
  }
  if (doing) {
    p.doing = null;
    p.progress = 0;
  }
  touch(p);
  const t = TRUNK_BY_KEY.get(trunk);
  addLog(world, 'policy', [country], c.capital, `${c.name}、政変にあわせて国の歩み「${t?.name ?? trunk}」の道を選び直す。`);
  return null;
}

// ---------------------------------------------------------------- 進み
export type PolicyHooks = {
  /** 全部の国との関係を delta (×1000) だけ動かす (使節の派遣。diplomacy.ts) */
  relationAll?: (world: World, country: number, delta: number) => void;
};
/**
 * 1 刻みぶん進める。済んだら節の key を返す (済んだ日に 1 回の効き目もここで)。
 * 政治の幹の節は、政変のあいだは進まない (命令のときに取りやめるので、ふつうは来ない)
 */
export function policyAdvance(world: World, c: Country, hooks: PolicyHooks = {}): string | null {
  const p = c.policy;
  if (!p?.doing) return null;
  const n = POLICY_BY_KEY.get(p.doing);
  if (!n || (n.govOnly && n.govOnly !== c.gov)) {
    p.doing = null;
    p.progress = 0;
    return null;
  }
  if (n.govOnly && changing(world, c)) return null;
  p.progress++;
  if (p.progress < policyDays(c, n) * TICKS_PER_DAY) return null;
  p.done.push(n.key);
  p.doing = null;
  p.progress = 0;
  touch(p);
  if (n.once?.relationAll) hooks.relationAll?.(world, c.id, n.once.relationAll * 1000);
  // 葉はどの国の分も記録 (朝刊に載る)。ほかの節は遊ぶ人の国だけ (研究の完了と同じ。記録を埋めない)
  if (n.fork) addLog(world, 'policyLeaf', [c.id], c.capital, `${c.name}、国の歩みで「${n.name}」の道を選んだ。`);
  else if (c.isPlayer) addLog(world, 'policy', [c.id], c.capital, `${c.name}、国の歩み「${n.name}」を済ませた。`);
  return n.key;
}

/** 政変の命令のとき (politics.ts): 進めている政治の幹の節は取りやめる (進みは捨てる) */
export function policyOnGovChange(c: Country): void {
  const p = c.policy;
  if (!p?.doing) return;
  if (POLICY_BY_KEY.get(p.doing)?.govOnly) {
    p.doing = null;
    p.progress = 0;
  }
}

/**
 * 自分から宣戦したとき (commands.ts の declareWar。同盟の約束での参戦は数えない):
 * 誓いの節 (中立の誓い) の効き目が消え、安定度が下がる
 */
export function policyOnDeclareWar(world: World, country: number): void {
  const c = world.countries[country];
  const p = c?.policy;
  if (!c || !p) return;
  for (const k of p.done) {
    const n = POLICY_BY_KEY.get(k);
    if (!n?.oath || p.broken?.includes(k)) continue;
    p.broken = [...(p.broken ?? []), k];
    c.stability = Math.max(0, Math.min(100, c.stability + n.oath.stability));
    touch(p);
    addLog(world, 'policy', [country], c.capital, `${c.name}、「${n.name}」を破って宣戦。誓いの効き目が消えた。`);
  }
}

// ---------------------------------------------------------------- 画面
export type PolicyNodeView = {
  key: string;
  name: string;
  trunk: string;
  tier: number;
  fork?: string;
  desc: string;
  days: number;
  /** done = 済み (効いている) / stopped = 済みだが止まっている (ほかの政治の幹・破った誓い) / doing = 進み中 / open = 選べる / locked = まだ選べない */
  state: 'done' | 'stopped' | 'doing' | 'open' | 'locked';
  /** 選べない理由 (locked のとき) */
  why?: string;
  govOnly?: string;
};
export type PolicyView = {
  gov: string;
  doing: string | null;
  /** 進み・要る量 (刻み) と残りの日数 (切り上げ) */
  progress: number;
  need: number;
  daysLeft: number;
  /** 葉を選び直せる (政変のあいだ) */
  canRepick: boolean;
  /** 済んだ節の数 / いまの政治で進められる節の数 */
  doneCount: number;
  total: number;
  /** 進められる節が残っているのに何も進めていない */
  idle: boolean;
  trunks: { key: string; name: string; fast: boolean }[];
  nodes: PolicyNodeView[];
};
/** 自分の国の歩み (画面用。状態は変えない)。政治の幹は、いまの政治の節と、前の政治で済ませた節だけ出す */
export function policyView(world: World, country: number): PolicyView {
  const c = world.countries[country];
  const p = c.policy;
  const nodes: PolicyNodeView[] = [];
  let total = 0;
  let open = 0;
  for (const n of P.nodes) {
    const done = !!p?.done.includes(n.key);
    if (n.govOnly && n.govOnly !== c.gov && !done) continue;
    if (!n.govOnly || n.govOnly === c.gov) total++;
    const why = done ? null : cannotPolicy(world, c, n.key);
    const state: PolicyNodeView['state'] = done
      ? policyActive(c, n)
        ? 'done'
        : 'stopped'
      : p?.doing === n.key
        ? 'doing'
        : why
          ? 'locked'
          : 'open';
    if (state === 'open') open++;
    nodes.push({
      key: n.key,
      name: n.name,
      trunk: n.trunk,
      tier: n.tier,
      ...(n.fork ? { fork: n.fork } : {}),
      desc: n.desc,
      days: policyDays(c, n),
      state,
      ...(state === 'locked' && why ? { why } : {}),
      ...(n.govOnly ? { govOnly: n.govOnly } : {}),
    });
  }
  const dn = p?.doing ? POLICY_BY_KEY.get(p.doing) : undefined;
  const need = dn ? policyDays(c, dn) * TICKS_PER_DAY : 0;
  const progress = p?.progress ?? 0;
  return {
    gov: c.gov,
    doing: p?.doing ?? null,
    progress,
    need,
    daysLeft: dn ? Math.ceil((need - progress) / TICKS_PER_DAY) : 0,
    canRepick: canRepick(world, c),
    doneCount: nodes.filter((n) => n.state === 'done').length,
    total,
    idle: !p?.doing && open > 0,
    trunks: P.trunks.map((t) => ({ key: t.key, name: t.name, fast: policyFast(c, t.key) })),
    nodes,
  };
}

/** 画面へ送る形: 進みを 1 日の区切りに丸める (毎刻み送らないように。画面は残りの日数を出す) */
export function policyViewDaily(world: World, country: number): PolicyView {
  const v = policyView(world, country);
  return { ...v, progress: Math.floor(v.progress / TICKS_PER_DAY) * TICKS_PER_DAY };
}
