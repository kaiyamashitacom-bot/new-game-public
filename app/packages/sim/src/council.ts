// 協約連盟 (もと協約会議。GAME_RULES 19 章 ③、STAGE4 S4-09、STAGE6 S6-02 で広げた: 11/16 ユーザー「協約連盟に」)。運なし・整数。
// - STAGE6 で足した物: 脱退は予告から 180 日・加盟の申請は総会の票・除名 (2/3)・制裁 3 段・侵略の認定 (臨時の総会)・
//   分担金と基金・参戦 (league.ts)。年 1 回の会期は「総会」
// - 会期はゲーム 12 か月ごと (8,640 刻み)。議題は出された議案の支持の多い順に 3 つ (届け出た条約を破った国への制裁は自動で議題に)
// - 票の重さ = 人口 100 万人ごとに 1 + 工場 10 ごとに 1、1 国 15% まで、コンピューターの国 0.5 倍、条約を破って 1 年の国 0.5 倍
// - 通るのは票の 50% 超 (会議を抜けた国への制裁は 40%)。人の国は前もって setVote、なければ留守の指示 (kind 'council')、なければ棄権
// - 効き目: 制裁 1 年 (株が買えない・目標 ×0.8・資源の取り決めが止まる)、軍縮 (2 国に軍の上限の条約)、停戦の呼びかけ (講和の提案)、
//   新しい国の承認 (保護 +12 か月・関係 +10)、灰燼弾を減らす約束 (記録だけ。DQ37)
import { policyMul } from './policy';
import { councilTable as K, plain } from '@game/data';
import type { Country, World } from './state';
import { addLog, atWar, chunksControlledBy, countryName } from './world';
import { buildingId } from './economy';
import {
  addRelation,
  alliesOf,
  diploOf,
  relationOf,
  signTreaty,
  victoryPoints,
  voteHalved,
} from './diplomacy';
import { wmdCount } from './wmd';
import { joinLeagueWar, leagueDay } from './league';
import { blockading, liftBlockade } from './straits';

const ONE = 1000;
const DAY = plain.ticksPerDay;
const FACTORY = new Set(K.factoryKeys.map((k) => buildingId(k)));

export type MotionKind =
  | 'sanction'
  | 'disarm'
  | 'ceasefire'
  | 'recognize'
  | 'wmdReduce'
  // STAGE6 協約連盟 (S6-02)
  | 'sanction2'
  | 'sanction3'
  | 'expel'
  | 'join'
  | 'aggression'
  // 段階 5 (S5-07): 海峡の封鎖の解除
  | 'unblock';
const SANCTION_LEVEL: Partial<Record<MotionKind, number>> = {
  sanction: 1,
  sanction2: 2,
  sanction3: 3,
  aggression: 3,
};
export type MotionInput = {
  kind: MotionKind;
  target?: number;
  pair?: [number, number];
  what?: string;
  max?: number;
  /** 奇襲の戦争の侵略の認定 (票 40% で可決。S6-08 がつなぐ) */
  surprise?: boolean;
};
export type Motion = MotionInput & {
  id: number;
  /** 出した国 (0 = 届け出た条約を破った国への自動の議案) */
  by: number;
  /** 支持した国 (人の国の supportMotion。コンピューターの国は会期に点数で数える) */
  support: number[];
  tick: number;
};
export type Resolution = MotionInput & {
  id: number;
  tick: number;
  until: number;
  yes: number;
  total: number;
  /** 侵略の認定: 加盟国が被害国の側で参戦できる期限の刻み */
  joinUntil?: number;
};
export type Council = {
  /** 次の会期の刻み */
  next: number;
  motions: Motion[];
  nextId: number;
  /** 人の国の票 ("議案,国" → yes / no / abstain) */
  votes: Record<string, 'yes' | 'no' | 'abstain'>;
  /** 効いている決議 */
  resolutions: Resolution[];
  /** 会議を抜けた国 / 次の会期から戻る国 */
  left: number[];
  rejoin: number[];
  /** 自動の制裁の議案にした「届け出た条約を破った記録」の数 */
  breachesSeen: number;
  // ---- STAGE6 協約連盟 (使ったときだけ。今までの保存の指紋を変えない)
  /** 脱退の予告 (国 → 抜ける刻み) */
  leaving?: Record<number, number>;
  /** 除名 (国 → 申請できるようになる刻み) */
  banned?: Record<number, number>;
  /** 連盟の基金 (お金 ×1000) */
  fund?: number;
  /** 侵略を見た戦争の始まりの刻み (これより後に始まった戦争を見る) */
  warScan?: number;
  /** 臨時の総会 (侵略の認定の票を取る刻み) */
  emergency?: { aggressor: number; victim: number; at: number; surprise?: boolean }[];
  /** 総会の記録 (新しい順に 30 まで) */
  record: {
    tick: number;
    kind: MotionKind;
    target?: number;
    pair?: [number, number];
    yes: number;
    no: number;
    total: number;
    passed: boolean;
  }[];
};

export function councilOf(world: World): Council {
  if (!world.council)
    world.council = {
      next: K.sessionTicks,
      motions: [],
      nextId: 1,
      votes: {},
      resolutions: [],
      left: [],
      rejoin: [],
      breachesSeen: 0,
      record: [],
    };
  return world.council;
}

const alive = (world: World, c: number | undefined) =>
  c !== undefined && !!world.countries[c]?.alive && !world.countries[c].rebel;

/** 連盟に加わっている国か */
export function isMember(world: World, c: number): boolean {
  return alive(world, c) && !(world.council?.left ?? []).includes(c);
}

/** 制裁の段 (0 = なし、1 軽い・2 経済・3 全面。侵略の認定は全面) */
export function sanctionLevel(world: World, c: number): number {
  let n = 0;
  for (const r of world.council?.resolutions ?? [])
    if (r.target === c && r.until > world.tick) n = Math.max(n, SANCTION_LEVEL[r.kind] ?? 0);
  return n;
}

/** 制裁中か (株・資源の取り決めが見る。どの段でも) */
export function sanctionedBy(world: World, c: number): boolean {
  return sanctionLevel(world, c) > 0;
}

/** 全面の制裁で、a と b のあいだの技術・図面の渡し合いが止まるか (片方が全面の制裁中で、もう片方が加盟国) */
export function fullSanctionBetween(world: World, a: number, b: number): boolean {
  if (!world.council?.resolutions.length) return false;
  return (
    (sanctionLevel(world, a) >= 3 && isMember(world, b)) ||
    (sanctionLevel(world, b) >= 3 && isMember(world, a))
  );
}

/** 資源の取り決めが制裁で止まるか (片方が制裁中で、もう片方が加盟国) */
export function sanctionStopsTrade(world: World, a: number, b: number): boolean {
  if (!world.council?.resolutions.length) return false;
  return (sanctionedBy(world, a) && isMember(world, b)) || (sanctionedBy(world, b) && isMember(world, a));
}

// ------------------------------------------------------------------ 票の重さ

function factories(world: World, c: number): number {
  const hx = world.map.hex;
  let n = 0;
  for (const cid of chunksControlledBy(world, c))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] === c && FACTORY.has(hx.building[h])) n++;
    }
  return n;
}

/** 加盟国ごとの票の重さ × 1000 (番号の順) */
export function voteWeights(world: World): Map<number, number> {
  const raw = new Map<number, number>();
  for (const c of world.countries) {
    if (!c || !isMember(world, c.id)) continue;
    let w =
      Math.floor(c.ledger.people / K.peoplePerVote) * ONE +
      Math.floor(factories(world, c.id) / K.factoriesPerVote) * ONE;
    w = Math.max(ONE, w); // どの国も 1 票はある
    if (!c.isPlayer) w = Math.floor(w * K.aiMul);
    w = Math.floor((w * policyMul(c, 'councilVote')) / 1000); // 国の歩み (S5-01)「協約の重視」: 票の重さ +10%
    if (voteHalved(world, c.id)) w = Math.floor(w / 2);
    raw.set(c.id, w);
  }
  let total = 0;
  for (const w of raw.values()) total += w;
  const cap = Math.floor(total * K.capShare);
  const out = new Map<number, number>();
  for (const [c, w] of [...raw].sort((a, b) => a[0] - b[0])) out.set(c, Math.min(w, Math.max(ONE, cap)));
  return out;
}

// ------------------------------------------------------------------ 議案 (命令)

function motionKey(m: MotionInput): string {
  return JSON.stringify([m.kind, m.target ?? -1, m.pair ?? [], m.what ?? '', m.max ?? -1]);
}

function checkMotion(world: World, m: MotionInput, auto = false): string | null {
  if (!K.kinds[m.kind as keyof typeof K.kinds]) return 'ない議題';
  switch (m.kind) {
    case 'join':
    case 'aggression':
      // 加盟の申請と侵略の認定は自動で議題になる (出せない)
      if (!auto) return 'この議題は自動で出る (加盟の申請・宣戦)';
      return alive(world, m.target) ? null : '相手の国がない';
    case 'expel':
      if (!alive(world, m.target) || !isMember(world, m.target!)) return '加盟国を選ぶ';
      if (!(world.council?.resolutions ?? []).some((r) => r.kind === 'aggression' && r.target === m.target))
        return '除名できるのは、加盟国への侵略を認定された国だけ';
      return null;
    case 'sanction2':
    case 'sanction3':
    case 'sanction':
    case 'recognize':
      if (!alive(world, m.target)) return '相手の国がない';
      if (m.kind === 'recognize' && world.countries[m.target!].foundedTick === null)
        return '承認できるのは建国した国だけ';
      return null;
    case 'disarm':
    case 'ceasefire': {
      const p = m.pair;
      if (!Array.isArray(p) || p.length !== 2 || p[0] === p[1] || !alive(world, p[0]) || !alive(world, p[1]))
        return '2 つの国を選ぶ';
      if (m.kind === 'ceasefire' && !atWar(world, p[0], p[1])) return '戦争していない 2 国';
      if (m.kind === 'disarm') {
        if (!['land', 'sea', 'air'].includes(m.what ?? '')) return '上限は land / sea / air';
        if (!(Number.isInteger(m.max) && m.max! >= 0 && m.max! <= 9999)) return '上限は 0〜9999';
      }
      return null;
    }
    case 'wmdReduce':
      return null;
    case 'unblock':
      // 段階 5 (S5-07): 平和な国を閉じた海峡の封鎖の解除 (target = 閉じた国、what = 海峡の番号)
      return blockading(world, m.target ?? 0, Number(m.what)) ? null : 'その国はその海峡を閉じていない';
  }
  return 'ない議題';
}

export function submitMotion(world: World, country: number, m: MotionInput): string | null {
  if (!isMember(world, country)) return '協約連盟に加わっていない';
  const why = checkMotion(world, m);
  if (why) return why;
  const k = councilOf(world);
  if (k.motions.filter((x) => x.by === country).length >= K.maxMotionsPerCountry)
    return `出せる議案は 1 会期に ${K.maxMotionsPerCountry} つまで`;
  const key = motionKey(m);
  if (k.motions.some((x) => motionKey(x) === key)) return '同じ議案がもう出ている';
  const motion: Motion = {
    kind: m.kind,
    ...(m.target !== undefined ? { target: m.target } : {}),
    ...(m.pair ? { pair: [m.pair[0], m.pair[1]] as [number, number] } : {}),
    ...(m.what !== undefined ? { what: m.what } : {}),
    ...(m.max !== undefined ? { max: m.max } : {}),
    id: k.nextId++,
    by: country,
    support: [country],
    tick: world.tick,
  };
  k.motions.push(motion);
  return null;
}

export function supportMotion(world: World, country: number, id: number, on: boolean): string | null {
  if (!isMember(world, country)) return '協約連盟に加わっていない';
  const m = world.council?.motions.find((x) => x.id === id);
  if (!m) return 'その議案はない';
  m.support = on
    ? [...new Set([...m.support, country])].sort((a, b) => a - b)
    : m.support.filter((c) => c !== country);
  return null;
}

export function setVote(
  world: World,
  country: number,
  id: number,
  vote: 'yes' | 'no' | 'abstain',
): string | null {
  if (!isMember(world, country)) return '協約連盟に加わっていない';
  if (!['yes', 'no', 'abstain'].includes(vote)) return '票は yes / no / abstain';
  const k = councilOf(world);
  if (!k.motions.some((x) => x.id === id)) return 'その議案はない';
  k.votes[`${id},${country}`] = vote;
  return null;
}

/**
 * 脱退の予告 (leave = true、180 日後に抜ける) / 予告の取り消し・加盟の申請 (leave = false)。
 * 申請は次の総会の議題に自動で入り、票の 50% 超で戻る (除名された国は 2 年申請できない)
 */
export function leaveCouncil(world: World, country: number, leave: boolean): string | null {
  const k = councilOf(world);
  const at = k.leaving?.[country];
  if (leave) {
    if (k.left.includes(country)) return 'もう抜けている';
    if (at !== undefined) return 'もう脱退を予告した';
    k.leaving = { ...(k.leaving ?? {}), [country]: world.tick + K.leaveNoticeDays * DAY };
    addLog(
      world,
      'council',
      [country],
      -1,
      `${countryName(world, country)}、協約連盟からの脱退を予告 (${K.leaveNoticeDays} 日後)。`,
    );
    return null;
  }
  if (at !== undefined) {
    const rest = { ...k.leaving };
    delete rest[country];
    k.leaving = rest;
    addLog(world, 'council', [country], -1, `${countryName(world, country)}、脱退の予告を取り消す。`);
    return null;
  }
  if (!k.left.includes(country)) return '抜けていない';
  const ban = k.banned?.[country] ?? -1;
  if (ban > world.tick)
    return `除名から ${Math.ceil(K.expelBanDays / 365)} 年は加盟を申請できない (あと ${Math.ceil((ban - world.tick) / DAY)} 日)`;
  if (k.rejoin.includes(country)) return 'もう申請した';
  k.rejoin = [...k.rejoin, country].sort((a, b) => a - b);
  return null;
}

// ------------------------------------------------------------------ コンピューターの国の票

/** コンピューターの国 me の賛成の点 (運なし) */
function aiScore(
  world: World,
  me: Country,
  m: MotionInput,
  persona: (c: Country) => { caution: number },
): number {
  const rel = (o: number) => Math.trunc(relationOf(world, me.id, o) / ONE);
  switch (m.kind) {
    case 'sanction': {
      const t = m.target!;
      if (t === me.id) return -100;
      let s = -rel(t);
      if (atWar(world, me.id, t)) s += 50;
      if (alliesOf(world, me.id).includes(t)) s -= 50;
      if ((world.diplo?.filedBreaches ?? []).some((b) => b.country === t)) s += 20;
      return s;
    }
    case 'sanction2':
    case 'sanction3': {
      // 重い段ほど慎重 (段 2 は −5、段 3 は −10)
      const t = m.target!;
      if (t === me.id) return -100;
      let s = -rel(t) - (m.kind === 'sanction3' ? 10 : 5);
      if (atWar(world, me.id, t)) s += 50;
      if (alliesOf(world, me.id).includes(t)) s -= 50;
      return s;
    }
    case 'expel':
      return m.target === me.id ? -100 : -rel(m.target!) + (atWar(world, me.id, m.target!) ? 40 : 0) - 10;
    case 'join':
      return m.target === me.id ? 100 : rel(m.target!) + 15;
    case 'aggression': {
      // 被害国との関係 − 侵略した国との関係 + 慎重さ × 2
      const [a, b] = m.pair!;
      if (me.id === a) return -100;
      if (me.id === b) return 100;
      return rel(b) - rel(a) + persona(me).caution * 2;
    }
    case 'disarm':
      return m.pair!.includes(me.id) ? -30 : 15 + 5 * (5 - me.personality.aggression);
    case 'ceasefire': {
      const [a, b] = m.pair!;
      if (me.id === a || me.id === b) return victoryPoints(world, me.id, me.id === a ? b : a) < 0 ? 20 : -20;
      return persona(me).caution >= 5 ? 15 : 0;
    }
    case 'recognize':
      return m.target === me.id ? 100 : rel(m.target!) + 15;
    case 'wmdReduce':
      return wmdCount(world, me.id) > 0 ? -30 : 15;
    case 'unblock':
      return m.target === me.id ? -100 : atWar(world, me.id, m.target!) ? -20 : 20;
  }
  return 0;
}

// ------------------------------------------------------------------ 会期

/** 世界の 0 時: 決議の期限、会期 */
export function councilDay(world: World, persona: (c: Country) => { caution: number }): void {
  // 協約連盟 (STAGE6): 脱退の予告・分担金・侵略の見張りは毎日動くので、はじめの日から作る
  const c = councilOf(world);
  c.resolutions = c.resolutions.filter((r) => r.until > world.tick);
  c.left = c.left.filter((x) => alive(world, x));
  leagueDay(world, c, persona); // STAGE6 協約連盟: 脱退・分担金・侵略の見張りと臨時の総会・援助・参戦 (league.ts)
  if (world.tick < c.next) return;
  c.next = world.tick + K.sessionTicks;
  // 届け出た条約を破った国への自動の制裁の議案
  const br = world.diplo?.filedBreaches ?? [];
  const auto: Motion[] = [];
  for (const b of br.slice(c.breachesSeen))
    if (alive(world, b.country) && !auto.some((m) => m.target === b.country))
      auto.push({
        kind: 'sanction',
        target: b.country,
        id: c.nextId++,
        by: 0,
        support: [],
        tick: world.tick,
      });
  c.breachesSeen = br.length;
  // 加盟の申請 (STAGE6: 次の総会の票で戻る)
  for (const x of c.rejoin)
    if (alive(world, x) && c.left.includes(x))
      auto.push({ kind: 'join', target: x, id: c.nextId++, by: 0, support: [], tick: world.tick });
  c.rejoin = [];
  // 消えた国の議案を外す
  const valid = c.motions.filter((m) => checkMotion(world, m) === null);
  // 支持の数 (人の国の支持 + 点数で賛成のコンピューターの国)
  const supportOf = (m: Motion) => {
    let n = m.support.filter((x) => isMember(world, x)).length;
    for (const x of world.countries)
      if (
        x &&
        !x.isPlayer &&
        isMember(world, x.id) &&
        !m.support.includes(x.id) &&
        aiScore(world, x, m, persona) > K.aiYes
      )
        n++;
    return n;
  };
  const ranked = valid
    .map((m) => ({ m, n: supportOf(m) }))
    .sort((a, b) => b.n - a.n || a.m.id - b.m.id)
    .slice(0, K.agenda)
    .map((x) => x.m);
  const agenda = [...auto, ...ranked.filter((m) => !auto.some((a) => motionKey(a) === motionKey(m)))];
  for (const m of agenda) decide(world, c, m, persona, '総会');
  c.record = c.record.slice(0, 30);
  c.motions = [];
  c.votes = {};
}

/** 票を数える (除く国は投票しない: 侵略の認定の 2 国) */
export function tally(
  world: World,
  m: Motion,
  persona: (c: Country) => { caution: number },
  exclude: number[] = [],
): { yes: number; no: number; total: number } {
  const weights = voteWeights(world);
  let yes = 0;
  let no = 0;
  let total = 0;
  for (const [id, w] of weights) {
    if (exclude.includes(id)) continue;
    total += w;
    const v = voteOf(world, id, m, persona);
    if (v === 'yes') yes += w;
    else if (v === 'no') no += w;
  }
  return { yes, no, total };
}

/** 可決に要る票の割合 ×1000 */
function passNeed(world: World, m: MotionInput): number {
  const R = (x: number) => Math.round(x * ONE);
  switch (m.kind) {
    case 'sanction':
    case 'sanction2':
    case 'sanction3':
      if (!isMember(world, m.target!)) return R(K.passOutsider);
      return R(m.kind === 'sanction3' ? K.sanction3Pass : K.pass);
    case 'expel':
      return R(K.expelPass);
    case 'join':
      return R(K.joinPass);
    case 'aggression':
      return R(m.surprise ? K.surprisePass : K.aggressionPass);
  }
  return R(K.pass);
}

/** 1 つの議案を票で決める (総会・臨時の総会) */
export function decide(
  world: World,
  c: Council,
  m: Motion,
  persona: (c: Country) => { caution: number },
  where: string,
): boolean {
  const exclude = m.kind === 'aggression' ? (m.pair ?? []) : [];
  const { yes, no, total } = tally(world, m, persona, exclude);
  const passed = total > 0 && yes * ONE > total * passNeed(world, m);
  c.record.unshift({
    tick: world.tick,
    kind: m.kind,
    ...(m.target !== undefined ? { target: m.target } : {}),
    ...(m.pair ? { pair: m.pair } : {}),
    yes,
    no,
    total,
    passed,
  });
  const pct = total > 0 ? Math.floor((yes * 100) / total) : 0;
  addLog(
    world,
    'council',
    m.target !== undefined ? [m.target, ...(m.pair ?? []).filter((x) => x !== m.target)] : (m.pair ?? []),
    -1,
    `協約連盟の${where}、${motionText(world, m)}を${passed ? '可決' : '否決'} (賛成 ${pct}%)。`,
  );
  if (passed) applyResolution(world, c, m, yes, total);
  return passed;
}

function motionText(world: World, m: MotionInput): string {
  const n = (x: number) => countryName(world, x);
  switch (m.kind) {
    case 'sanction':
      return `${n(m.target!)}への軽い制裁`;
    case 'sanction2':
      return `${n(m.target!)}への経済の制裁`;
    case 'sanction3':
      return `${n(m.target!)}への全面の制裁`;
    case 'expel':
      return `${n(m.target!)}の除名`;
    case 'join':
      return `${n(m.target!)}の加盟`;
    case 'aggression':
      return `${n(m.pair![0])}の${n(m.pair![1])}への侵略の認定`;
    case 'recognize':
      return `${n(m.target!)}の承認`;
    case 'disarm':
      return `${n(m.pair![0])}と${n(m.pair![1])}の軍縮の取り決め`;
    case 'ceasefire':
      return `${n(m.pair![0])}と${n(m.pair![1])}への停戦の呼びかけ`;
    case 'wmdReduce':
      return '灰燼弾を減らす約束';
    case 'unblock':
      return `${n(m.target!)}による海峡の封鎖の解除`;
  }
  return '';
}

function voteOf(
  world: World,
  id: number,
  m: Motion,
  persona: (c: Country) => { caution: number },
): 'yes' | 'no' | 'abstain' {
  const c = world.countries[id];
  if (!c.isPlayer) {
    const s = aiScore(world, c, m, persona);
    return s > K.aiYes ? 'yes' : s < K.aiNo ? 'no' : 'abstain';
  }
  const v = world.council!.votes[`${m.id},${id}`];
  if (v) return v;
  // 留守の指示の外交 (kind 'council': accept = 賛成・reject = 反対・hold = 棄権)
  const r = world.stage3?.nations[id]?.autoReply?.find((x) => x.kind === 'council' || x.kind === '*');
  return r?.answer === 'accept' ? 'yes' : r?.answer === 'reject' ? 'no' : 'abstain';
}

function applyResolution(world: World, c: Council, m: Motion, yes: number, total: number): void {
  const days = K.kinds[m.kind].days;
  if (m.kind === 'join') {
    c.left = c.left.filter((x) => x !== m.target);
    return;
  }
  if (m.kind === 'expel') {
    const t = m.target!;
    c.left = [...new Set([...c.left, t])].sort((a, b) => a - b);
    c.banned = { ...(c.banned ?? {}), [t]: world.tick + K.expelBanDays * DAY };
    if (c.leaving?.[t] !== undefined) {
      const rest = { ...c.leaving };
      delete rest[t];
      c.leaving = rest;
    }
    return;
  }
  c.resolutions.push({
    kind: m.kind,
    ...(m.target !== undefined ? { target: m.target } : {}),
    ...(m.pair ? { pair: m.pair } : {}),
    ...(m.what !== undefined ? { what: m.what } : {}),
    ...(m.max !== undefined ? { max: m.max } : {}),
    id: m.id,
    tick: world.tick,
    until: world.tick + Math.max(1, days) * DAY,
    yes,
    total,
    ...(m.kind === 'aggression' ? { joinUntil: world.tick + K.joinWarDays * DAY } : {}),
  });
  switch (m.kind) {
    case 'disarm': {
      // 決議と同じ条項 (軍の上限) を 2 国の条約として当てる (S4-03 の形)
      const [a, b] = m.pair!;
      if (atWar(world, a, b)) break;
      signTreaty(
        world,
        a,
        b,
        'council',
        [
          { kind: 'armyCap', country: a, what: m.what!, max: m.max! },
          { kind: 'armyCap', country: b, what: m.what!, max: m.max! },
        ],
        days,
        null,
        null,
      );
      break;
    }
    case 'ceasefire': {
      // 2 国に講和 (いまの支配のまま) の提案が自動で出る。断ると緊張度 + と、断った国の関係 −
      const [a, b] = m.pair!;
      const d = diploOf(world);
      d.proposals.push({
        id: d.nextProposal++,
        from: a,
        to: b,
        template: 'peace',
        clauses: [{ kind: 'statusQuo' }],
        days: -1,
        tick: world.tick,
        expires: world.tick + 60 * DAY,
        council: true,
      });
      break;
    }
    case 'recognize': {
      const t = world.countries[m.target!];
      t.protectedUntilTick = Math.max(t.protectedUntilTick, world.tick) + K.recognizeProtectTicks;
      for (const o of world.countries)
        if (o && o.id !== t.id && isMember(world, o.id)) addRelation(world, o.id, t.id, K.recognizeRelation);
      break;
    }
    case 'unblock':
      liftBlockade(world, m.target!, Number(m.what));
      break;
  }
}

/** 停戦の呼びかけの提案を断った (diplomacy.ts の settle から) */
export function councilProposalRefused(world: World, refuser: number): void {
  world.tension = Math.min(100_000, world.tension + K.ceasefireRefuseTension);
  for (const o of world.countries)
    if (o && o.alive && !o.rebel && o.id !== refuser)
      addRelation(world, refuser, o.id, K.ceasefireRefuseRelation);
}

// ------------------------------------------------------------------ 命令・画面

export type CouncilCommand =
  | { kind: 'submitMotion'; motion: MotionInput }
  | { kind: 'supportMotion'; id: number; on: boolean }
  | { kind: 'setVote'; id: number; vote: 'yes' | 'no' | 'abstain' }
  | { kind: 'leaveCouncil'; leave: boolean }
  | { kind: 'joinLeagueWar'; aggressor: number };

export const COUNCIL_COMMANDS = new Set<string>([
  'submitMotion',
  'supportMotion',
  'setVote',
  'leaveCouncil',
  'joinLeagueWar',
]);

export function applyCouncil(world: World, country: number, cmd: CouncilCommand): string | null {
  switch (cmd.kind) {
    case 'submitMotion':
      return cmd.motion && typeof cmd.motion === 'object'
        ? submitMotion(world, country, cmd.motion)
        : '議案がない';
    case 'supportMotion':
      return supportMotion(world, country, Math.floor(Number(cmd.id)), !!cmd.on);
    case 'setVote':
      return setVote(world, country, Math.floor(Number(cmd.id)), cmd.vote);
    case 'leaveCouncil':
      return leaveCouncil(world, country, !!cmd.leave);
    case 'joinLeagueWar':
      return joinLeagueWar(world, country, Math.floor(Number(cmd.aggressor)));
  }
  return 'ない命令';
}

/** 会議の 1 枚 (country から見た) */
export function councilView(world: World, country: number) {
  const k = councilOf(world);
  const weights = voteWeights(world);
  let total = 0;
  for (const w of weights.values()) total += w;
  return {
    next: k.next,
    member: isMember(world, country),
    rejoining: k.rejoin.includes(country),
    myWeight: weights.get(country) ?? 0,
    totalWeight: total,
    motions: k.motions.map((m) => ({
      ...m,
      name: K.kinds[m.kind].name,
      text: motionText(world, m),
      myVote: k.votes[`${m.id},${country}`] ?? null,
    })),
    resolutions: k.resolutions.map((r) => ({ ...r, name: K.kinds[r.kind].name, text: motionText(world, r) })),
    record: k.record,
    // STAGE6 協約連盟
    leavingAt: k.leaving?.[country] ?? null,
    left: k.left.includes(country),
    bannedUntil: k.banned?.[country] ?? null,
    fund: k.fund ?? 0,
    sanctionLevel: sanctionLevel(world, country),
    emergency: (k.emergency ?? []).map((e) => ({
      ...e,
      text: `${countryName(world, e.aggressor)}の${countryName(world, e.victim)}への侵略の認定`,
    })),
    /** いま参戦できる侵略の認定 (被害国の側で) */
    joinable: k.resolutions
      .filter(
        (r) =>
          r.kind === 'aggression' &&
          (r.joinUntil ?? -1) > world.tick &&
          r.pair &&
          !r.pair.includes(country) &&
          isMember(world, country) &&
          atWar(world, r.pair[0], r.pair[1]) &&
          !atWar(world, country, r.pair[0]),
      )
      .map((r) => ({ aggressor: r.pair![0], victim: r.pair![1], until: r.joinUntil! })),
  };
}
