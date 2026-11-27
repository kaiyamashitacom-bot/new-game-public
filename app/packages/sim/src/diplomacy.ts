// 段階 4 の外交 (GAME_RULES 9 章、STAGE4 S4-01〜S4-03)。運なし・整数。
// - S4-01 関係の値 (−100〜+100 を × 1000) と毎日の動き (資源の取り決め・国境の兵・同盟)
// - S4-03 条約は条項の並び (state.ts TreatyClause)。断る条項は treatyBlock 1 か所で理由 (第 n 条約のどの条項か) を返す
// - S4-02 提案 (名前つきのひな形 + 条項の足し引き・期限 60 日・留守の指示の自動の答え・同じ相手に 3 つまで・断られた中身は 30 日)
// 世界の 1 日 (0 時) に diploDay。命令は STAGE4_COMMANDS (サーバーの受け口もこの一覧から受ける)
import { policyCount, policyEffect } from './policy';
import { diplomacyTable as D, plain, unitDefs, unitTypeByKey } from '@game/data';
import type { ClauseInput, Country, Diplomacy, Proposal, Treaty, TreatyClause, Unit, World } from './state';
import { b2 } from './state2b';
import { SITE, chunkOf, neighbors } from './hex';
import {
  addLog,
  atWar,
  chunksControlledBy,
  countryName,
  isLandHex,
  touchControl,
  type Occupancy,
} from './world';
import type { Changes } from './occupy';
import { TECH_BY_KEY, researchOf } from './research';
import { emptyNationAway } from './away/state';
import { seizeValue } from './market';
import { councilProposalRefused, fullSanctionBetween, sanctionStopsTrade } from './council';
import { tradeLaneShare } from './sealanes';
import { govFieldMul } from './politics';
import { checkPuppetClause, makeVassal, puppetWeight } from './vassal';

const R = D.relation;
const P = D.proposal;
const CL = D.clauses;
const A = D.aiAnswer;
const DAY = plain.ticksPerDay; // 読み込みの順で world.ts がまだのときもあるので data から

// ------------------------------------------------------------------ 状態

export function diploOf(world: World): Diplomacy {
  if (!world.diplo) world.diplo = { rel: {}, proposals: [], nextProposal: 1, refused: {} };
  return world.diplo;
}

const pairKey = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);

/** 関係の値 × 1000 (−100000〜100000) */
export function relationOf(world: World, a: number, b: number): number {
  if (a === b) return R.max;
  return world.diplo?.rel[pairKey(a, b)] ?? 0;
}

/** 関係の値を足す (上下で止める。cap を渡すと、上げるときは cap で止める) */
export function addRelation(world: World, a: number, b: number, delta: number, cap = R.max): void {
  if (a === b || !delta) return;
  const d = diploOf(world);
  const k = pairKey(a, b);
  const now = d.rel[k] ?? 0;
  let v = now + delta;
  if (delta > 0) v = Math.min(v, Math.max(now, cap));
  v = Math.max(R.min, Math.min(R.max, v));
  if (v === 0) delete d.rel[k];
  else d.rel[k] = v;
}

/** 国どうしの状態 (9 章): 戦争 / 同盟 / 不可侵 / 平和 */
export type RelationState = 'war' | 'alliance' | 'nonAggression' | 'peace';
export function relationState(world: World, a: number, b: number): RelationState {
  if (atWar(world, a, b)) return 'war';
  if (activeClauses(world, a, b).some((x) => x.c.kind === 'alliance')) return 'alliance';
  if (nonAggressionBetween(world, a, b)) return 'nonAggression';
  return 'peace';
}

/** a と b のあいだの今効いている条項 (条約の順 → 条項の順) */
function activeClauses(world: World, a: number, b: number): { t: Treaty; c: TreatyClause }[] {
  const out: { t: Treaty; c: TreatyClause }[] = [];
  for (const t of world.treaties) {
    if (!t.parties.includes(a) || !t.parties.includes(b)) continue;
    for (const c of t.clauses) if (clauseLive(world, t, c)) out.push({ t, c });
  }
  return out;
}

function clauseLive(world: World, t: Treaty, c: TreatyClause): boolean {
  if (t.end !== -1 && world.tick >= t.end) return false;
  if ('until' in c && c.until !== -1 && world.tick >= c.until) return false;
  return true;
}

/** a・b のあいだの不可侵 (段階 2 の講和の 1 年・不可侵条約)。あれば条約 */
export function nonAggressionBetween(world: World, a: number, b: number): Treaty | undefined {
  return activeClauses(world, a, b).find((x) => x.c.kind === 'nonAggression')?.t;
}

// ------------------------------------------------------------------ 断る条項 (S4-03。命令の確かめ 1 か所)

export type TreatyBlock = { reason: string; treaty: number; clause: TreatyClause['kind'] };

const block = (t: Treaty, clause: TreatyClause['kind'], what: string): TreatyBlock => ({
  reason: `${D.clauseNames[clause]} (第 ${t.id} 条約) のため、${what}`,
  treaty: t.id,
  clause,
});

/** 非武装の帯の索引 (国 → マス → 条約)。条約が変わるたびに作り直す (保存しない) */
let dmzVer = 0;
const dmzCache = new WeakMap<
  World,
  { ver: number; n: number; tick: number; m: Map<number, Map<number, Treaty>> }
>();
function dmzIndex(world: World): Map<number, Map<number, Treaty>> {
  const got = dmzCache.get(world);
  const tick = Math.floor(world.tick / DAY);
  if (got && got.ver === dmzVer && got.n === world.treaties.length && got.tick === tick) return got.m;
  const m = new Map<number, Map<number, Treaty>>();
  for (const t of world.treaties)
    for (const c of t.clauses) {
      if (c.kind !== 'demilitarized' || !clauseLive(world, t, c)) continue;
      let z = m.get(c.country);
      if (!z) m.set(c.country, (z = new Map()));
      for (const h of c.hexes) if (!z.has(h)) z.set(h, t);
    }
  dmzCache.set(world, { ver: dmzVer, n: world.treaties.length, tick, m });
  return m;
}

/** country の部隊がマス h に入れない非武装の帯の条約 (道さがしも使う) */
export function dmzAt(world: World, country: number, h: number): Treaty | undefined {
  if (!world.treaties.length) return undefined;
  return dmzIndex(world).get(country)?.get(h);
}

type CheckCmd =
  | { kind: 'declareWar'; target: number }
  | { kind: 'move' | 'attack'; target: number }
  | { kind: 'build' | 'buildFort' | 'repair' | 'colonize' | 'convertGate'; hex: number }
  | { kind: 'buildMany'; hexes: number[] }
  | { kind: 'buildEdge'; hexA: number; hexB: number }
  | { kind: 'queueProduction'; unitType: string; count: number };

/** 条約の断る条項に当たれば理由 (どの条約のどの条項か)。遊ぶ人の命令もコンピューターも ここを通す */
export function treatyBlock(world: World, country: number, cmd: { kind: string }): TreatyBlock | null {
  if (!world.treaties.length) return null;
  const x = cmd as CheckCmd;
  switch (x.kind) {
    case 'declareWar': {
      const t = nonAggressionBetween(world, country, x.target);
      if (!t) return null;
      // 段階 2 の講和の 1 年 (DQ12) は前の文のまま
      if (!t.template)
        return {
          reason: `講和から 1 年たっていない (第 ${t.id} 条約の不可侵の期間)`,
          treaty: t.id,
          clause: 'nonAggression',
        };
      return block(t, 'nonAggression', '宣戦できません');
    }
    case 'move':
    case 'attack': {
      const t = dmzAt(world, country, x.target);
      return t ? block(t, 'demilitarized', 'このマスに入れません') : null;
    }
    case 'build':
    case 'buildFort':
    case 'repair':
    case 'colonize':
    case 'convertGate': {
      const t = dmzAt(world, country, x.hex);
      return t ? block(t, 'demilitarized', 'このマスに建てられません') : null;
    }
    case 'buildMany': {
      for (const h of Array.isArray(x.hexes) ? x.hexes : []) {
        const t = dmzAt(world, country, h);
        if (t) return block(t, 'demilitarized', 'このマスに建てられません');
      }
      return null;
    }
    case 'buildEdge': {
      const t = dmzAt(world, country, x.hexA) ?? dmzAt(world, country, x.hexB);
      return t ? block(t, 'demilitarized', 'このマスに建てられません') : null;
    }
    case 'queueProduction':
      return armyCapBlock(world, country, x.unitType, Math.max(0, Math.floor(x.count)));
  }
  return null;
}

/** 部隊の種類の key が上限の what に入るか */
function capMatches(what: string, key: string): boolean {
  const def = unitTypeByKey[key];
  if (!def) return false;
  if (what === key) return true;
  return what === def.domain;
}

/** what に入る今の数 (作っている途中の列も数える) */
function capCount(world: World, country: number, what: string): number {
  let n = 0;
  for (const u of world.units.values())
    if (u.country === country && capMatches(what, unitDefs[u.type].key)) n++;
  const s = b2(world);
  for (const x of s.ships) if (x.country === country && capMatches(what, unitDefs[x.type].key)) n++;
  for (const x of s.wings) if (x.country === country && capMatches(what, unitDefs[x.type].key)) n++;
  for (const j of world.prodJobs)
    if (j.country === country && capMatches(what, unitDefs[j.unitType].key)) n += j.count - j.done;
  return n;
}

function armyCapBlock(world: World, country: number, key: string, count: number): TreatyBlock | null {
  for (const t of world.treaties)
    for (const c of t.clauses) {
      if (c.kind !== 'armyCap' || c.country !== country || !clauseLive(world, t, c)) continue;
      if (!capMatches(c.what, key)) continue;
      if (capCount(world, country, c.what) + count > c.max)
        return block(t, 'armyCap', `${c.max} より多くは作れません`);
    }
  return null;
}

// ------------------------------------------------------------------ 条項の確かめと結ぶ (S4-03)

const MONEY_KEYS = new Set(Object.keys(D.prices).filter((k) => !k.startsWith('_')));

function hexOk(world: World, h: number): boolean {
  return Number.isInteger(h) && world.map.chunks.has(h >> 10) && (h & 1023) < 625;
}

/** 条項の入力を確かめる (from・to = 提案の 2 国)。だめなら理由 */
export function checkClauses(
  world: World,
  from: number,
  to: number,
  template: string,
  clauses: ClauseInput[],
): string | null {
  const T = D.templates[template];
  if (!T || template.startsWith('_')) return 'ない提案のひな形';
  if (!Array.isArray(clauses)) return '条項の並びがない';
  if (clauses.length > P.maxClauses) return `条項は ${P.maxClauses} つまで`;
  const two = (c: number) => c === from || c === to;
  let hexes = 0;
  const hx = world.map.hex;
  for (const c of clauses) {
    // 協約連盟の全面の制裁 (STAGE6 S6-02): 加盟国とのあいだで技術・図面は渡せない
    if ((c?.kind === 'tech' || c?.kind === 'blueprint') && fullSanctionBetween(world, from, to))
      return '全面の制裁のあいだは、加盟国と技術・図面を渡し合えない (協約連盟)';
    switch (c?.kind) {
      case 'statusQuo':
        if (!T.war) return '「いまの支配のまま」は講和だけ';
        break;
      case 'nonAggression':
      case 'alliance':
        if (T.war) return '講和には入れられない条項';
        break;
      case 'passage':
        if (c.grantor !== undefined && !two(c.grantor)) return '通行の許可を出すのは 2 国のどちらか';
        break;
      case 'trade':
        if (!two(c.from)) return '資源を渡すのは 2 国のどちらか';
        if (!MONEY_KEYS.has(c.give) || !MONEY_KEYS.has(c.get)) return 'ない資源';
        if (!(Number.isInteger(c.giveAmt) && c.giveAmt > 0) || !(Number.isInteger(c.getAmt) && c.getAmt >= 0))
          return '量は 1 以上の整数 (× 1000)';
        break;
      case 'reparation':
        if (!two(c.payer)) return '払うのは 2 国のどちらか';
        if (!MONEY_KEYS.has(c.res)) return 'ない資源';
        if (!(Number.isInteger(c.perDay) && c.perDay > 0)) return '量は 1 以上の整数 (× 1000)';
        if (!(Number.isInteger(c.days) && c.days >= 1 && c.days <= 3650)) return '日数は 1〜3650';
        break;
      case 'territory': {
        if (!two(c.from)) return '渡すのは 2 国のどちらか';
        if (!Array.isArray(c.hexes) || !c.hexes.length) return '渡すマスがない';
        hexes += c.hexes.length;
        for (const h of c.hexes) {
          if (!hexOk(world, h) || !isLandHex(world, h)) return '渡せないマス (地図の外・海)';
          if (hx.owner[h] !== c.from) return '自分の持っていないマスは渡せない';
          if (hx.site[h] === SITE.capital) return '首都は渡せない';
        }
        break;
      }
      case 'demilitarized':
        if (!two(c.country)) return '帯を守るのは 2 国のどちらか';
        if (!Array.isArray(c.hexes) || !c.hexes.length) return '帯のマスがない';
        hexes += c.hexes.length;
        for (const h of c.hexes) if (!hexOk(world, h)) return '地図の外のマス';
        break;
      case 'armyCap':
        if (!two(c.country)) return '上限を守るのは 2 国のどちらか';
        if (!['land', 'sea', 'air'].includes(c.what) && !unitTypeByKey[c.what]) return 'ない部隊の種類';
        if (!(Number.isInteger(c.max) && c.max >= 0 && c.max <= 9999)) return '上限は 0〜9999';
        break;
      case 'tech': {
        if (!two(c.from)) return '渡すのは 2 国のどちらか';
        const other = c.from === from ? to : from;
        if (!TECH_BY_KEY.has(c.node)) return 'ない研究';
        if (!researchOf(world.countries[c.from]).done.includes(c.node)) return '済んでいない研究は渡せない';
        if (researchOf(world.countries[other]).done.includes(c.node)) return '相手はもう持っている研究';
        break;
      }
      case 'blueprint': {
        if (!two(c.from)) return '図面を渡すのは 2 国のどちらか';
        const ds = b2(world).designs.find((x) => x.id === c.design);
        if (!ds || ds.country !== c.from) return 'その設計はない';
        if (ds.origin) return '買った・借りた図面は、売ったり貸したりできない';
        if (ds.readyTick > world.tick) return '試作中の設計は渡せない';
        if (c.lease !== undefined) {
          if (!(Number.isInteger(c.lease) && c.lease >= 30 && c.lease <= 3650)) return '貸す日数は 30〜3650';
          const other = c.from === from ? to : from;
          if (!alliesOf(world, c.from).includes(other)) return '図面を貸せるのは同盟国だけ';
        }
        break;
      }
      case 'payment':
        if (!two(c.payer)) return '払うのは 2 国のどちらか';
        if (!MONEY_KEYS.has(c.res)) return 'ない資源';
        if (!(Number.isInteger(c.amount) && c.amount > 0)) return '量は 1 以上の整数 (× 1000)';
        break;
      case 'royalty':
        if (!two(c.payer)) return '払うのは 2 国のどちらか';
        if (!MONEY_KEYS.has(c.res)) return 'ない資源';
        if (!(Number.isInteger(c.perDay) && c.perDay > 0)) return '量は 1 以上の整数 (× 1000)';
        if (!(Number.isInteger(c.days) && c.days >= 1 && c.days <= 3650)) return '日数は 1〜3650';
        break;
      case 'puppet': {
        if (!T.war) return '傀儡にするのは講和だけ';
        const pb = checkPuppetClause(world, from, to, c);
        if (pb) return pb;
        break;
      }
      default:
        return 'ない条項';
    }
  }
  if (hexes > P.maxHexes) return `地図のマスは合わせて ${P.maxHexes} まで`;
  if (!clauses.length && !T.war) return '条項がない';
  return null;
}

/** 条項の入力 → 条約の条項 (until を刻みに) */
function resolveClauses(
  world: World,
  from: number,
  to: number,
  list: ClauseInput[],
  end: number,
): TreatyClause[] {
  const out: TreatyClause[] = [];
  const other = (c: number) => (c === from ? to : from);
  for (const c of list)
    switch (c.kind) {
      case 'statusQuo':
        break; // makePeace が入れる
      case 'nonAggression':
        out.push({ kind: 'nonAggression', until: end });
        break;
      case 'alliance':
        out.push({ kind: 'alliance' });
        break;
      case 'passage':
        if (c.grantor === undefined) {
          out.push({ kind: 'passage', grantor: from, grantee: to });
          out.push({ kind: 'passage', grantor: to, grantee: from });
        } else out.push({ kind: 'passage', grantor: c.grantor, grantee: other(c.grantor) });
        break;
      case 'trade':
        out.push({
          kind: 'trade',
          from: c.from,
          to: other(c.from),
          give: c.give,
          giveAmt: c.giveAmt,
          get: c.get,
          getAmt: c.getAmt,
        });
        break;
      case 'reparation':
        out.push({
          kind: 'reparation',
          payer: c.payer,
          payee: other(c.payer),
          res: c.res,
          perDay: c.perDay,
          until: world.tick + c.days * DAY,
          owed: 0,
          unpaidDays: 0,
        });
        break;
      case 'territory':
        out.push({
          kind: 'territory',
          from: c.from,
          to: other(c.from),
          hexes: [...new Set(c.hexes)].sort((a, b) => a - b),
        });
        break;
      case 'demilitarized':
        out.push({
          kind: 'demilitarized',
          country: c.country,
          hexes: [...new Set(c.hexes)].sort((a, b) => a - b),
          clearBy: world.tick + CL.demilitarizedClearDays * DAY,
        });
        break;
      case 'armyCap': {
        const excess = Math.max(0, capCount(world, c.country, c.what) - c.max);
        out.push({
          kind: 'armyCap',
          country: c.country,
          what: c.what,
          max: c.max,
          reduceBy: Math.ceil(excess / CL.armyCapMonths),
        });
        break;
      }
      case 'blueprint':
        out.push({
          kind: 'blueprint',
          from: c.from,
          to: other(c.from),
          design: c.design,
          copy: -1,
          until: c.lease === undefined ? -1 : world.tick + c.lease * DAY,
        });
        break;
      case 'payment':
        out.push({ kind: 'payment', payer: c.payer, payee: other(c.payer), res: c.res, amount: c.amount });
        break;
      case 'royalty':
        out.push({
          kind: 'reparation',
          payer: c.payer,
          payee: other(c.payer),
          res: c.res,
          perDay: c.perDay,
          until: world.tick + c.days * DAY,
          owed: 0,
          unpaidDays: 0,
          royalty: true,
        });
        break;
      case 'tech':
        out.push({ kind: 'tech', from: c.from, to: other(c.from), node: c.node });
        break;
      case 'puppet':
        out.push({ kind: 'puppet', country: c.country, overlord: other(c.country) });
        break;
    }
  return out;
}

/**
 * 条約を結ぶ (提案が受けられたとき)。講和は makePeace (いまの支配のまま + 1 年の不可侵) の条約に条項を足す。
 * 結んだ日に当てる条項 (領土・非武装の帯の防御物・技術) をここで当てる
 */
export function signTreaty(
  world: World,
  from: number,
  to: number,
  template: string,
  list: ClauseInput[],
  days: number,
  occ: Occupancy | null,
  ch: Changes | null,
  makePeace?: (world: World, a: number, b: number) => void,
): Treaty {
  const end = days < 0 ? -1 : world.tick + days * DAY;
  const clauses = resolveClauses(world, from, to, list, end);
  let t: Treaty;
  if (D.templates[template].war && makePeace) {
    makePeace(world, from, to);
    t = world.treaties[world.treaties.length - 1];
    t.clauses.push(...clauses);
    t.template = template;
  } else {
    t = {
      id: world.nextJobId++,
      parties: [Math.min(from, to), Math.max(from, to)],
      clauses,
      start: world.tick,
      end,
      template,
    };
    world.treaties.push(t);
  }
  dmzVer++;
  for (const c of t.clauses) {
    const pay = c.kind === 'payment' && c.res === 'money' && t.clauses.some((b) => b.kind === 'blueprint' && b.from === c.payee);
    const before = pay && c.kind === 'payment' ? (world.countries[c.payee].stock.money ?? 0) : 0;
    applyOnSign(world, c, occ, ch);
    // 国の歩み (S5-01)「技術の交換」: 図面を売って入るお金 +20%
    if (pay && c.kind === 'payment') blueprintBonus(world, c.payee, (world.countries[c.payee].stock.money ?? 0) - before);
  }
  // 結んで済む条項だけ (技術) の条約は、その日で終わり
  if (days === 0) t.end = world.tick + 1;
  addLog(
    world,
    'treaty',
    [from, to],
    -1,
    `${countryName(world, from)}と${countryName(world, to)}、${D.templates[template].name}を締結 (第 ${t.id} 条約)。`,
  );
  return t;
}

function applyOnSign(world: World, c: TreatyClause, occ: Occupancy | null, ch: Changes | null): void {
  const hx = world.map.hex;
  switch (c.kind) {
    case 'territory': {
      const set = new Set(c.hexes);
      for (const h of c.hexes) {
        if (hx.owner[h] !== c.from) continue;
        hx.owner[h] = c.to;
        hx.controller[h] = c.to;
        ch?.hexes.add(h);
        ch?.chunks.add(chunkOf(h));
      }
      touchControl(world);
      // 渡したマスの部隊は近い自国のマスへ (9 章「部隊は 1 日のうちに外へ」)
      for (const u of unitsIn(world, c.from, set)) moveOut(world, u, set, occ, ch);
      break;
    }
    case 'demilitarized': {
      // 帯の中の、守る国が支配するマスの防御物は壊れる
      for (const h of c.hexes)
        if (hx.controller[h] === c.country && hx.fort[h]) {
          hx.fort[h] = 0;
          hx.fortHp[h] = 0;
          ch?.chunks.add(chunkOf(h));
        }
      break;
    }
    case 'blueprint': {
      // 図面の写しを相手の設計にする (試作なし。型の名前に設計した国が残る)
      const s = b2(world);
      const src = s.designs.find((x) => x.id === c.design);
      if (!src) break;
      const id = Math.max(0, ...s.designs.map((x) => x.id)) + 1;
      s.designs.push({
        ...src,
        id,
        country: c.to,
        name: `${src.name} — 設計 ${countryName(world, c.from)}`,
        alloc: { ...src.alloc },
        stats: { ...src.stats },
        readyTick: world.tick,
        origin: { country: c.from, design: src.id },
        ...(c.until !== -1 ? { leaseUntil: c.until } : {}),
      });
      c.copy = id;
      const users = new Set(s.designs.filter((x) => x.origin?.design === src.id).map((x) => x.country));
      addLog(
        world,
        'treaty',
        [c.to, c.from],
        -1,
        `${countryName(world, c.to)}、${countryName(world, c.from)}の設計「${src.name}」を${c.until !== -1 ? '借りる' : '採用'} (採用国 ${users.size})。`,
      );
      break;
    }
    case 'payment':
      swap(world, c.payer, c.payee, c.res, c.amount);
      break;
    case 'puppet':
      if (!world.countries[c.country]?.s6?.overlord) makeVassal(world, c.country, c.overlord, 'puppet');
      break;
    case 'tech': {
      const r = researchOf(world.countries[c.to]);
      if (!r.done.includes(c.node)) r.done.push(c.node);
      r.queue = r.queue.filter((k) => k !== c.node);
      break;
    }
  }
}

function unitsIn(world: World, country: number, set: Set<number>): Unit[] {
  return [...world.units.values()]
    .filter((u) => u.country === country && !u.atSea && set.has(u.hex))
    .sort((a, b) => a.id - b.id);
}

const nb = new Int32Array(6);
/** set の外のいちばん近い自国の陸のマス (近い順 → 番号の小さい順)。なければ -1 */
function nearestOutside(world: World, country: number, from: number, set: Set<number>): number {
  const seen = new Set<number>([from]);
  let ring = [from];
  for (let d = 0; d < 60 && ring.length; d++) {
    const next: number[] = [];
    let best = -1;
    for (const h of ring) {
      if (!set.has(h) && world.map.hex.controller[h] === country && isLandHex(world, h)) {
        if (best < 0 || h < best) best = h;
      }
      neighbors(world.map, h, nb);
      for (const x of nb)
        if (x >= 0 && !seen.has(x) && isLandHex(world, x)) {
          seen.add(x);
          next.push(x);
        }
    }
    if (best >= 0) return best;
    ring = next.sort((a, b) => a - b);
  }
  return -1;
}

function moveOut(world: World, u: Unit, set: Set<number>, occ: Occupancy | null, ch: Changes | null): void {
  const to = nearestOutside(world, u.country, u.hex, set);
  if (to < 0) return;
  ch?.chunks.add(chunkOf(u.hex));
  ch?.chunks.add(chunkOf(to));
  occ?.move(u.id, u.hex, to);
  u.hex = to;
  u.order = { kind: 'idle' };
  u.path = [];
  u.moveProgress = 0;
  u.stillTicks = 0;
  u.entrench = 0;
  delete u.wallEntry;
}

// ------------------------------------------------------------------ 提案 (S4-02)

/** 提案の中身の印 (断られた同じ中身を 30 日出し直せない) */
function sig(p: { template: string; clauses: ClauseInput[]; days: number }): string {
  return JSON.stringify([p.template, p.days, p.clauses]);
}

export type ProposeCommand = {
  kind: 'propose';
  target: number;
  template: string;
  /** なければひな形の条項 */
  clauses?: ClauseInput[];
  /** 条約の長さ (日)。なければひな形の長さ */
  days?: number;
  /** 結んだら協約会議に届け出る (S4-09) */
  filed?: boolean;
};

/** 提案を出す。だめなら理由 */
export function propose(world: World, from: number, cmd: ProposeCommand): string | null {
  const to = Math.floor(Number(cmd.target));
  const T = D.templates[cmd.template];
  if (!T || String(cmd.template).startsWith('_') || cmd.template === 'council') return 'ない提案のひな形';
  const t = world.countries[to];
  if (!t || !t.alive || t.rebel || to === from) return '提案できない相手';
  if (world.countries[from].rebel) return '反乱軍は提案できない';
  const war = atWar(world, from, to);
  if (T.war && !war) return '戦争していない相手には講和を出せない';
  if (!T.war && war) return '戦争中の相手には講和だけ';
  const clauses = (cmd.clauses ?? (T.clauses as ClauseInput[])).map((c) => ({ ...c })) as ClauseInput[];
  const days = cmd.days === undefined ? T.days : Math.floor(cmd.days);
  if (T.days === 0 ? days !== 0 : !(days === -1 || (days >= 30 && days <= 3650)))
    return '条約の長さは 30〜3650 日か期限なし';
  const why = checkClauses(world, from, to, cmd.template, clauses);
  if (why) return why;
  const nt = noNewTreaty(world, from, to);
  if (nt) return nt;
  if (T.war) {
    // 講和: 重さの合計が自分の戦勝の点を超える講和は出せない (S4-05)
    const w = peaceWeight(world, to, clauses, days);
    const vp = Math.max(0, victoryPoints(world, from, to));
    if (w > vp)
      return `戦勝の点が足りない (使う重さ ${Math.ceil(w / 1000)} / 戦勝の点 ${Math.floor(vp / 1000)})`;
  }
  const d = diploOf(world);
  if (d.proposals.filter((p) => p.from === from && p.to === to).length >= P.maxOpenPerPair)
    return `同じ相手に出せる提案は同時に ${P.maxOpenPerPair} つまで`;
  const key = `${from},${to},${sig({ template: cmd.template, clauses, days })}`;
  if ((d.refused[key] ?? -1) > world.tick) return '断られた同じ中身は 30 日出し直せない';
  const p: Proposal = {
    id: d.nextProposal++,
    from,
    to,
    template: cmd.template,
    clauses,
    days,
    tick: world.tick,
    expires: world.tick + P.days * DAY,
    ...(cmd.filed ? { filed: true } : {}),
  };
  d.proposals.push(p);
  addLog(
    world,
    'proposal',
    [from, to],
    -1,
    `${countryName(world, from)}、${countryName(world, to)}に${T.name}を提案。`,
  );
  return null;
}

/** 提案に答える (答えるのは受けた国だけ)。受けると結ぶ */
export function answerProposal(
  world: World,
  country: number,
  id: number,
  accept: boolean,
  occ: Occupancy | null,
  ch: Changes | null,
  makePeace?: (world: World, a: number, b: number) => void,
): string | null {
  const d = diploOf(world);
  const p = d.proposals.find((x) => x.id === id);
  if (!p || p.to !== country) return 'その提案はない';
  return settle(world, p, accept, occ, ch, makePeace);
}

/** 自分の出した提案を取り下げる */
export function withdrawProposal(world: World, country: number, id: number): string | null {
  const d = diploOf(world);
  const i = d.proposals.findIndex((x) => x.id === id && x.from === country);
  if (i < 0) return 'その提案はない';
  d.proposals.splice(i, 1);
  return null;
}

function settle(
  world: World,
  p: Proposal,
  accept: boolean,
  occ: Occupancy | null,
  ch: Changes | null,
  makePeace?: (world: World, a: number, b: number) => void,
): string | null {
  const d = diploOf(world);
  d.proposals.splice(d.proposals.indexOf(p), 1);
  const T = D.templates[p.template];
  if (!accept) {
    d.refused[`${p.from},${p.to},${sig(p)}`] = world.tick + P.refuseCooldownDays * DAY;
    if (p.council) councilProposalRefused(world, p.to); // 協約会議の停戦の呼びかけを断った (S4-09)
    addLog(
      world,
      'proposalRefused',
      [p.to, p.from],
      -1,
      `${countryName(world, p.to)}、${countryName(world, p.from)}の${T.name}の提案を断る。`,
    );
    return null;
  }
  // 出したあとに状態が変わっていれば結べない (戦争になった・マスを失ったなど)
  const war = atWar(world, p.from, p.to);
  const why =
    noNewTreaty(world, p.from, p.to) ??
    (T.war !== war
      ? T.war
        ? '戦争が終わっている'
        : '戦争が始まっている'
      : checkClauses(world, p.from, p.to, p.template, p.clauses));
  if (why) {
    addLog(world, 'proposalRefused', [p.to, p.from], -1, `${T.name}の提案は結べなかった (${why})。`);
    return why;
  }
  const t = signTreaty(world, p.from, p.to, p.template, p.clauses, p.days, occ, ch, makePeace);
  if (p.filed) t.filed = true;
  return null;
}

// ------------------------------------------------------------------ コンピューターの答え (S4-12 で広げるまでの仮)

function hexWeight(world: World, h: number): number {
  const s = world.map.hex.site[h];
  return s === SITE.capital ? A.capital : s >= SITE.city ? A.city : A.hex;
}

function valueOf(res: string, amt: number): number {
  return Math.floor((amt * (D.prices[res] ?? 1)) / 1000);
}

function powerOf(world: World, country: number): number {
  let p = 0;
  for (const u of world.units.values()) {
    if (u.country !== country) continue;
    const d = unitDefs[u.type];
    p += Math.floor(((d.soft + d.hard) * u.strength) / 100000);
  }
  return p;
}

/** コンピューターの国 me が提案 p を受けるかの点 (関係 + 得 − 損)。0 より大きければ受ける */
export function aiProposalScore(
  world: World,
  me: number,
  p: Proposal,
  peaceAllowed?: (world: World, a: number, b: number) => boolean,
  persona?: (c: Country) => {
    caution: number;
    alliance: number;
    grudge: number;
    economy: number;
    lacks: string[];
  },
): number {
  const them = p.from === me ? p.to : p.from;
  let s = Math.trunc(relationOf(world, me, them) / 1000);
  if (p.from !== me) s += policyCount(world.countries[p.from], 'aiProposal'); // 国の歩み (S5-01)「王の外交」: 答える点 +5
  if (p.template === 'peace') {
    // 講和 (S4-05): 点 = 関係 + (講和の条件 ±30) + (相手の戦勝の点 − 条項の重さ)。恨み深さ 8 以上は重さを 1.2 倍に見る
    s += peaceAllowed?.(world, me, them) ? A.peaceAllowed : A.peaceNotAllowed;
    let w = peaceWeight(world, me, p.clauses, p.days);
    const grudge = persona?.(world.countries[me]).grudge ?? 5;
    if (grudge >= PW.grudgeMin) w = Math.floor(w * PW.grudgeMul);
    s += Math.trunc((Math.max(0, victoryPoints(world, them, me)) - w) / 1000);
    return s;
  }
  const pr = persona?.(world.countries[me]) ?? { caution: 5, alliance: 5, grudge: 5, economy: 5, lacks: [] };
  for (const c of p.clauses)
    switch (c.kind) {
      case 'statusQuo':
        s += peaceAllowed?.(world, me, them) ? A.peaceAllowed : A.peaceNotAllowed;
        break;
      case 'nonAggression': {
        s += A.nonAggression;
        if (powerOf(world, them) * 2 >= powerOf(world, me) * 3) s += A.nonAggressionStrongerBonus;
        break;
      }
      case 'alliance': {
        s += A.alliance + (pr.alliance - 5) * A.alliancePerPersona;
        const mine = world.countries[me].atWarWith;
        if (world.countries[them].atWarWith.some((x) => mine.includes(x))) s += A.allianceCommonEnemy;
        break;
      }
      case 'passage':
        if (c.grantor === undefined) s += A.passageGive + A.passageGet;
        else s += c.grantor === me ? A.passageGive : A.passageGet;
        break;
      case 'trade': {
        const giveV = valueOf(c.give, c.giveAmt);
        const getV = valueOf(c.get, c.getAmt);
        const gain = c.from === me ? getV - giveV : giveV - getV;
        s += Math.trunc((gain * A.tradeRange) / Math.max(1, giveV, getV));
        break;
      }
      case 'reparation': {
        const total = Math.floor((valueOf(c.res, c.perDay) * c.days * 1000) / A.moneyPerPoint);
        s += c.payer === me ? -total : total;
        break;
      }
      case 'territory': {
        let w = 0;
        for (const h of c.hexes) w += hexWeight(world, h);
        s += c.from === me ? -w : w;
        break;
      }
      case 'demilitarized': {
        const w = Math.floor((c.hexes.length * A.demilitarizedPerHex) / 1000);
        s += c.country === me ? -w : w;
        break;
      }
      case 'armyCap':
        s += c.country === me ? -A.armyCap : A.armyCap;
        break;
      case 'tech':
        s += c.from === me ? -A.tech : A.tech;
        break;
      case 'blueprint':
        // 売る側: 同盟国にだけ (経済好き 7 以上) / 買う側: 欲しい
        if (c.from === me) s += alliesOf(world, me).includes(them) && pr.economy >= 7 ? 0 : -A.tech * 3;
        else s += A.tech;
        break;
      case 'payment': {
        const v = Math.floor(toMoney(c.res, c.amount) / A.moneyPerPoint);
        s += c.payer === me ? -v : v;
        break;
      }
      case 'royalty': {
        const v = Math.floor((toMoney(c.res, c.perDay) * c.days) / A.moneyPerPoint);
        s += c.payer === me ? -v : v;
        break;
      }
    }
  return s;
}

// ------------------------------------------------------------------ 世界の 1 日

export type DiploHooks = {
  makePeace: (world: World, a: number, b: number) => void;
  peaceAllowed: (world: World, a: number, b: number) => boolean;
  persona: (c: Country) => {
    caution: number;
    alliance: number;
    grudge: number;
    economy: number;
    lacks: string[];
  };
  disband: (world: World, occ: Occupancy, u: Unit, ch: Changes, text: string) => void;
  /** 宣戦 (commands.ts の declareWar。参戦で使う) */
  declare: (world: World, a: number, b: number) => void;
  /** 部隊を歩かせる (commands.ts の orderUnit。循環を避けるため tick が渡す) */
  orderMove: (world: World, u: Unit, target: number) => void;
};

/** 世界の 1 日 (0 時): 条約の期限・賠償・資源の取り決め・非武装の帯・軍の上限・関係・提案の期限とコンピューターの答え */
export function diploDay(world: World, occ: Occupancy, ch: Changes, hooks: DiploHooks): void {
  const alive = (c: number) => !!world.countries[c]?.alive;
  // 1. 期限の来た条項・条約、滅んだ国の条約
  let changed = false;
  for (let i = world.treaties.length - 1; i >= 0; i--) {
    const t = world.treaties[i];
    if (!t.template) {
      // 段階 2 の講和 (いまの支配のまま + 1 年の不可侵): 不可侵が切れたら終わった条約として消す (11/19 ユーザー
      // 「終了した条約などは自然と削除するように」。前は記録として残していて、世界に 1,000 近くたまっていた)。
      // 「いまの支配のまま」は結んだときだけの条項で、あとの効き目はない
      const live = t.clauses.some(
        (c) => c.kind !== 'statusQuo' && (!('until' in c) || c.until === -1 || world.tick < c.until),
      );
      if (!live || !t.parties.every(alive)) {
        world.treaties.splice(i, 1);
        changed = true;
      }
      continue;
    }
    const before = t.clauses.length;
    t.clauses = t.clauses.filter((c) => !('until' in c) || c.until === -1 || world.tick < c.until);
    if (t.clauses.length !== before) changed = true;
    const over = (t.end !== -1 && world.tick >= t.end) || !t.parties.every(alive) || !t.clauses.length;
    if (over) {
      for (const c of t.clauses) passageEnded(world, c);
      world.treaties.splice(i, 1);
      changed = true;
      if (t.parties.every(alive) && t.end !== t.start + 1)
        addLog(
          world,
          'treatyEnded',
          t.parties,
          -1,
          `${countryName(world, t.parties[0])}と${countryName(world, t.parties[1])}の第 ${t.id} 条約 (${D.templates[t.template]?.name ?? ''}) が期限を迎える。`,
        );
    }
  }
  if (changed) dmzVer++;
  const day = Math.floor(world.tick / DAY);
  // 2. 毎日の条項
  const breached: { t: Treaty; by: number }[] = [];
  for (const t of world.treaties) {
    if (!t.template) continue;
    for (const c of t.clauses) {
      if (!clauseLive(world, t, c)) continue;
      if (c.kind === 'reparation') {
        payReparation(world, c);
        // 未払いが 90 日分たまると破った扱い (破棄と同じ罰、S4-04)
        if (c.owed >= c.perDay * BR.breachDays && !breached.some((x) => x.t === t))
          breached.push({ t, by: c.payer });
      } else if (
        c.kind === 'trade' &&
        !atWar(world, c.from, c.to) &&
        !sanctionStopsTrade(world, c.from, c.to)
      ) {
        // 海の道 (11/16): 海でだけつながる相手とは線の太さだけ届く。切れていれば止まる
        const share = tradeLaneShare(world, c.from, c.to);
        if (share > 0) {
          deliver(world, c.from, c.to, c.give, Math.floor((c.giveAmt * share) / 1000));
          deliver(world, c.to, c.from, c.get, Math.floor((c.getAmt * share) / 1000));
        }
      } else if (c.kind === 'demilitarized') clearZone(world, c, occ, ch, hooks);
      else if (
        c.kind === 'armyCap' &&
        (day - Math.floor(t.start / DAY)) % CL.monthDays === 0 &&
        day * DAY > t.start
      )
        reduceArmy(world, c, occ, ch, hooks);
    }
  }
  for (const b of breached) breakTreatyNow(world, b.by, b.t, 'unpaid');
  callsDay(world, hooks.declare); // 同盟の参戦の呼びかけ (S4-06)
  // コンピューターの国が自分から出す提案 (1 週に 1 回、国ごとに曜日をずらす。S4-12)
  for (const c of world.countries)
    if (c && c.alive && !c.isPlayer && !c.rebel && day % 7 === c.id % 7) aiProposeWeek(world, c.id, hooks);
  exitsDay(world, occ, ch, hooks); // 通行の許可が切れたら 7 日で外へ (S4-07)
  // 3. 関係の毎日の動き
  relationsDay(world);
  // 破棄のあとの「猶予なしで宣戦できる」の期限切れと、終わった戦争の印を消す
  const d0 = diploOf(world);
  if (d0.freeWar)
    for (const k of Object.keys(d0.freeWar)) if (d0.freeWar[k] <= world.tick) delete d0.freeWar[k];
  if (d0.vp)
    for (const k of Object.keys(d0.vp)) {
      const [a, b, st] = k.split(':')[0].split(',').map(Number);
      if (!world.wars.some((w) => w.a === a && w.b === b && w.startTick === st)) delete d0.vp[k];
    }
  if (d0.defensive?.length)
    d0.defensive = d0.defensive.filter((k) => {
      const [a, b, st] = k.split(',').map(Number);
      return world.wars.some((w) => w.a === a && w.b === b && w.startTick === st);
    });
  if (d0.noGrace?.length)
    d0.noGrace = d0.noGrace.filter((k) => {
      const [a, b, s] = k.split(',').map(Number);
      return world.wars.some((w) => w.a === a && w.b === b && w.startTick === s);
    });
  // 4. 提案: 滅んだ国の提案を消す・コンピューターの答え・期限
  const d = diploOf(world);
  for (const p of [...d.proposals].sort((a, b) => a.id - b.id)) {
    if (!d.proposals.includes(p)) continue;
    if (!alive(p.from) || !alive(p.to)) {
      d.proposals.splice(d.proposals.indexOf(p), 1);
      continue;
    }
    const to = world.countries[p.to];
    if (!to.isPlayer) {
      const s = aiProposalScore(world, p.to, p, hooks.peaceAllowed, hooks.persona);
      settle(world, p, s > 0, occ, ch, hooks.makePeace);
    } else if (world.tick >= p.expires) settle(world, p, autoAnswer(world, p), occ, ch, hooks.makePeace);
  }
}

/** 期限が来た提案: 留守の指示の外交の自動の答え (13 章)。なければ断る */
function autoAnswer(world: World, p: Proposal): boolean {
  const rules = world.stage3?.nations[p.to]?.autoReply ?? emptyNationAway().autoReply;
  const rel = Math.trunc(relationOf(world, p.to, p.from) / 1000);
  const fromAI = !world.countries[p.from].isPlayer;
  for (const r of rules) {
    if (r.kind !== p.template && r.kind !== '*') continue;
    const ok =
      !r.when?.length ||
      r.when.some(
        (w) =>
          (w.minRelation === undefined || rel >= w.minRelation) &&
          (w.fromAI === undefined || w.fromAI === fromAI),
      );
    if (!ok) continue;
    if (r.answer === 'hold') continue;
    return r.answer === 'accept';
  }
  return false;
}

function swap(world: World, a: number, b: number, res: string, amt: number): number {
  if (amt <= 0) return 0;
  const A0 = world.countries[a].stock;
  const have = res === 'money' ? Math.max(0, A0.money ?? 0) : (A0[res] ?? 0);
  const n = Math.min(have, amt);
  if (n <= 0) return 0;
  A0[res] = (A0[res] ?? 0) - n;
  const B0 = world.countries[b].stock;
  B0[res] = (B0[res] ?? 0) + n;
  return n;
}

/**
 * 資源の取り決めで from → to に渡す。to が from に差し押さえをしているときは渡さず、その値打ちを未払いから引く (S4-04)
 */
function deliver(world: World, from: number, to: number, res: string, amt: number): void {
  const rep = seizingClause(world, to, from);
  if (rep && rep.owed > 0) {
    const v = toMoney(res, amt);
    rep.owed = Math.max(0, rep.owed - fromMoney(rep.res, v));
    return;
  }
  swap(world, from, to, res, amt);
}

/** payer が payee に払う賠償で、差し押さえ中の条項 */
function seizingClause(world: World, payer: number, payee: number) {
  for (const t of world.treaties)
    for (const c of t.clauses)
      if (
        c.kind === 'reparation' &&
        c.seizing &&
        c.payer === payer &&
        c.payee === payee &&
        clauseLive(world, t, c)
      )
        return c;
  return undefined;
}

/** 資源の量 → お金 (どちらも × 1000。目安の値打ち prices) */
const toMoney = (res: string, amt: number) =>
  Math.floor((amt * Math.round((D.prices[res] ?? 1) * 1000)) / 1000);
const fromMoney = (res: string, v: number) =>
  Math.floor((v * 1000) / Math.round((D.prices[res] ?? 1) * 1000));

/** 国の歩み「技術の交換」: 図面で入ったお金 got (×1000) に上乗せ */
function blueprintBonus(world: World, payee: number, got: number): void {
  const c = world.countries[payee];
  const e = c ? policyEffect(c, 'blueprintIncome') : 0;
  if (e > 0 && got > 0) c.stock.money = (c.stock.money ?? 0) + Math.floor((got * e) / 1000);
}
function payReparation(world: World, c: Extract<TreatyClause, { kind: 'reparation' }>): void {
  const want = c.perDay + c.owed;
  const paid = swap(world, c.payer, c.payee, c.res, want);
  c.owed = want - paid;
  // 国の歩み (S5-01)「技術の交換」: 図面の使用料で入るお金 +20%
  if (c.royalty && c.res === 'money') blueprintBonus(world, c.payee, paid);
  // 足りない日の続き (きょうの分を払えなかった日)。払い終えたら 0
  if (c.owed > 0) c.unpaidDays++;
  else c.unpaidDays = 0;
}

function clearZone(
  world: World,
  c: Extract<TreatyClause, { kind: 'demilitarized' }>,
  occ: Occupancy,
  ch: Changes,
  hooks: DiploHooks,
): void {
  const set = new Set(c.hexes);
  const late = world.tick >= c.clearBy;
  for (const u of unitsIn(world, c.country, set)) {
    if (late) moveOut(world, u, set, occ, ch);
    else if (u.order.kind === 'idle' || u.order.kind === 'hold') {
      // 歩いて出る (道さがしは帯を避ける。道がなければ期限の日に移す)
      const to = nearestOutside(world, u.country, u.hex, set);
      if (to >= 0) hooks.orderMove(world, u, to);
    }
  }
}

function reduceArmy(
  world: World,
  c: Extract<TreatyClause, { kind: 'armyCap' }>,
  occ: Occupancy,
  ch: Changes,
  hooks: DiploHooks,
): void {
  let over = capCount(world, c.country, c.what) - c.max;
  if (over <= 0) return;
  let n = Math.min(over, Math.max(1, c.reduceBy));
  // 陸: 兵力の低い順 → 番号の小さい順に解散 (作っている途中の列から先に減らす)
  for (let i = world.prodJobs.length - 1; i >= 0 && n > 0; i--) {
    const j = world.prodJobs[i];
    if (j.country !== c.country || !capMatches(c.what, unitDefs[j.unitType].key)) continue;
    const k = Math.min(n, j.count - j.done);
    j.count -= k;
    n -= k;
    over -= k;
    if (j.count <= j.done) world.prodJobs.splice(i, 1);
  }
  const land = [...world.units.values()]
    .filter((u) => u.country === c.country && capMatches(c.what, unitDefs[u.type].key))
    .sort((a, b) => a.strength - b.strength || a.id - b.id);
  for (const u of land) {
    if (n <= 0) break;
    hooks.disband(world, occ, u, ch, `${countryName(world, c.country)}、軍の数の上限の条約で部隊を解散。`);
    n--;
  }
  const s = b2(world);
  for (const arr of [s.ships, s.wings] as {
    country: number;
    type: number;
    id: number;
    strength: number;
  }[][]) {
    const mine = arr
      .filter((x) => x.country === c.country && capMatches(c.what, unitDefs[x.type].key))
      .sort((a, b) => a.strength - b.strength || a.id - b.id);
    for (const x of mine) {
      if (n <= 0) break;
      arr.splice(arr.indexOf(x), 1);
      n--;
    }
  }
}

/** 関係の毎日の動き (S4-01) */
function relationsDay(world: World): void {
  const live = world.countries.filter((c): c is Country => !!c && c.alive && !c.rebel);
  if (live.length < 2) return;
  // 資源の取り決め・同盟
  const trade = new Set<string>();
  const ally = new Set<string>();
  for (const t of world.treaties) {
    if (!t.template) continue;
    for (const c of t.clauses) {
      if (!clauseLive(world, t, c)) continue;
      const k = pairKey(t.parties[0], t.parties[1]);
      if (c.kind === 'trade') trade.add(k);
      if (c.kind === 'alliance') ally.add(k);
    }
  }
  // 国境から 3 マス以内の打撃 (戦争していない 2 国だけ)。side[k] = [小さい国の打撃, 大きい国の打撃]
  const side = new Map<string, [number, number]>();
  const hx = world.map.hex;
  const range = R.borderRange;
  const seen = new Map<number, number>();
  let stamp = 0;
  for (const u of [...world.units.values()].sort((a, b) => a.id - b.id)) {
    if (u.atSea) continue;
    const me = world.countries[u.country];
    if (!me || !me.alive || me.rebel) continue;
    const d = unitDefs[u.type];
    const hit = Math.floor(((d.soft + d.hard) * u.strength) / 100000);
    if (hit <= 0) continue;
    stamp++;
    // u のまわり range マスの国 (自国でも戦争相手でもない)
    let ring = [u.hex];
    const mark = new Set<number>([u.hex]);
    for (let r = 0; r <= range; r++) {
      const next: number[] = [];
      for (const h of ring) {
        const c = hx.controller[h];
        if (c && c !== u.country && seen.get(c) !== stamp) {
          seen.set(c, stamp);
          const k = world.countries[c];
          if (k && k.alive && !k.rebel && !atWar(world, u.country, c)) {
            const key = pairKey(u.country, c);
            const v = side.get(key) ?? [0, 0];
            v[u.country < c ? 0 : 1] += hit;
            side.set(key, v);
          }
        }
        if (r === range) continue;
        neighbors(world.map, h, nb);
        for (const x of nb)
          if (x >= 0 && !mark.has(x)) {
            mark.add(x);
            next.push(x);
          }
      }
      ring = next;
    }
  }
  const keys = new Set<string>([...trade, ...ally, ...side.keys()]);
  for (const k of [...keys].sort()) {
    const [a, b] = k.split(',').map(Number);
    if (!world.countries[a]?.alive || !world.countries[b]?.alive) continue;
    if (atWar(world, a, b)) continue;
    // 資源の取り決め: どちらかが商業共和制なら伸び ×1.5 (S5-06。2 国の大きい方)。国の歩み (S5-01): 港の自由 = さらに × 1.5、陣営の盟主 = 同盟の関係の上限 80 → 90 (どちらかの国が持てば)
    const pa = world.countries[a];
    const pb = world.countries[b];
    if (trade.has(k))
      addRelation(
        world,
        a,
        b,
        Math.floor(
          (Math.round(R.tradePerDay * Math.max(govFieldMul(pa!, 'tradeRelMul'), govFieldMul(pb!, 'tradeRelMul'))) *
            (1000 + Math.max(policyEffect(pa, 'tradeRel'), policyEffect(pb, 'tradeRel')))) /
            1000,
        ),
      );
    if (ally.has(k))
      addRelation(world, a, b, R.alliancePerDay, R.allianceCap + Math.max(policyEffect(pa, 'allianceRelCap'), policyEffect(pb, 'allianceRelCap')));
    const s = side.get(k);
    if (s && s[0] !== s[1]) addRelation(world, a, b, R.borderPerDay);
  }
  // 国の歩み (S5-01)「使節の派遣」: 戦争していない国との関係が毎日 +0.02 (国の番号の順)
  for (const c of world.countries) {
    const e = c && c.alive && !c.rebel ? policyEffect(c, 'relPeaceDaily') : 0;
    if (e <= 0) continue;
    for (const o of world.countries)
      if (o && o.alive && !o.rebel && o.id !== c!.id && !atWar(world, c!.id, o.id)) addRelation(world, c!.id, o.id, e);
  }
}

// ------------------------------------------------------------------ 破棄・未払い・差し押さえ (S4-04)

const BR = D.break;

/** 条約を破った罰 (9 章): 安定度 −20・全部の国との関係 −30・緊張度 +5・30 日 新しい条約なし・会議の票 1 年半分 */
export function breachPenalty(world: World, breaker: number, half = false): void {
  const c = world.countries[breaker];
  const k = half ? 2 : 1;
  c.stability = Math.max(0, c.stability + Math.trunc(BR.stability / k));
  for (const o of world.countries)
    if (o && o.alive && !o.rebel && o.id !== breaker)
      addRelation(world, breaker, o.id, Math.trunc(BR.relationAll / k));
  world.tension = Math.min(100_000, world.tension + Math.trunc(BR.tension / k));
  const d = diploOf(world);
  d.broke = { ...(d.broke ?? {}), [breaker]: world.tick };
}

/** 破棄の命令の中身 (罰・相手は 30 日猶予なしで宣戦できる・不可侵の印を消す) */
function breakTreatyNow(world: World, breaker: number, t: Treaty, why: 'break' | 'unpaid'): void {
  const i = world.treaties.indexOf(t);
  if (i < 0) return;
  world.treaties.splice(i, 1);
  dmzVer++;
  for (const c of t.clauses) passageEnded(world, c);
  // 同盟をすぐ捨てるのは破棄の罰の半分 (S4-06)
  breachPenalty(world, breaker, why === 'break' && t.clauses.some((c) => c.kind === 'alliance'));
  const d = diploOf(world);
  d.freeWar = d.freeWar ?? {};
  for (const p of t.parties) {
    if (p === breaker) continue;
    d.freeWar[`${p},${breaker}`] = world.tick + BR.freeWarDays * DAY;
    // 段階 2 の講和の 1 年 (noWarUntil) も消える
    delete world.countries[p].noWarUntil[breaker];
    delete world.countries[breaker].noWarUntil[p];
  }
  if (t.filed)
    d.filedBreaches = [...(d.filedBreaches ?? []), { country: breaker, treaty: t.id, tick: world.tick }];
  const other = t.parties.find((p) => p !== breaker) ?? breaker;
  addLog(
    world,
    'treatyBroken',
    [breaker, other],
    -1,
    why === 'unpaid'
      ? `${countryName(world, breaker)}、賠償の未払いで${countryName(world, other)}との第 ${t.id} 条約を破る。`
      : `${countryName(world, breaker)}、${countryName(world, other)}との第 ${t.id} 条約${t.template ? ` (${D.templates[t.template]?.name ?? ''})` : ''}を破棄。`,
  );
}

/** 命令 breakTreaty: 自分が結んだ条約をまるごと捨てる。だめなら理由 */
export function breakTreaty(world: World, country: number, id: number): string | null {
  const t = world.treaties.find((x) => x.id === id);
  if (!t || !t.parties.includes(country)) return 'その条約はない';
  breakTreatyNow(world, country, t, 'break');
  return null;
}

/** 破った国は 30 日 新しい条約を結べない。だめなら理由 */
export function noNewTreaty(world: World, a: number, b: number): string | null {
  const br = world.diplo?.broke ?? {};
  for (const c of [a, b])
    if (br[c] !== undefined && world.tick < br[c] + BR.noTreatyDays * DAY)
      return `${countryName(world, c)}は条約を破って 30 日たっていない (新しい条約を結べない)`;
  return null;
}

/** 協約会議の票の重さが半分か (破ってから 1 年。S4-09 が使う) */
export function voteHalved(world: World, country: number): boolean {
  const t = world.diplo?.broke?.[country];
  return t !== undefined && world.tick < t + BR.voteHalfDays * DAY;
}

/** b が a を破ったので、a から b へ猶予なしで宣戦できる刻みの中か */
export function freeWarAgainst(world: World, a: number, b: number): boolean {
  return (world.diplo?.freeWar?.[`${a},${b}`] ?? -1) > world.tick;
}

/** 宣戦したとき (commands.ts の declareWar から): 関係 −50。破棄された側からの宣戦なら猶予なしの印 */
export function noteWarStart(world: World, a: number, b: number): void {
  addRelation(world, a, b, R.declareWar);
  const d = diploOf(world);
  if (joining || freeWarAgainst(world, a, b)) d.noGrace = [...(d.noGrace ?? []), `${a},${b},${world.tick}`];
  if (joining) {
    // 同盟の約束での参戦: 2 か国までに数えない。相手の同盟国には呼びかけない (連なりで世界の戦争にしない)
    d.defensive = [...(d.defensive ?? []), `${a},${b},${world.tick}`];
    return;
  }
  // 攻められた b の同盟国に参戦の呼びかけ (S4-06)
  for (const m of alliesOf(world, b)) {
    if (m === a || atWar(world, m, a) || nonAggressionBetween(world, m, a)) continue;
    d.calls = [...(d.calls ?? []), { member: m, ally: b, enemy: a, until: world.tick + AL.callTicks }];
    addLog(
      world,
      'allyCall',
      [m, b, a],
      -1,
      `${countryName(world, b)}の同盟国${countryName(world, m)}に、${countryName(world, a)}との戦争への参戦の呼びかけ。`,
    );
  }
}

/** a → b の戦争 (始まりの刻み start) が猶予なしで始まったか (inGrace が使う) */
export function warWithoutGrace(world: World, a: number, b: number, start: number): boolean {
  return !!world.diplo?.noGrace?.includes(`${a},${b},${start}`);
}

/**
 * 命令 seize: 賠償の未払いが 30 日分たまったら、受け取る国が差し押さえる (9 章)。
 * 未払いの値打ちだけ、払う国の持つ「受け取る国の銘柄」を受け取る国のものにし、以後 受け取る国から払う国への資源の取り決めの受け取りを未払いに回す
 */
export function seize(world: World, country: number, id: number): string | null {
  const t = world.treaties.find((x) => x.id === id);
  if (!t || !t.parties.includes(country)) return 'その条約はない';
  const c = t.clauses.find(
    (x): x is Extract<TreatyClause, { kind: 'reparation' }> => x.kind === 'reparation' && x.payee === country,
  );
  if (!c) return '受け取る賠償がない';
  if (c.owed < c.perDay * BR.seizeDays) return `未払いが ${BR.seizeDays} 日分たまっていない`;
  const want = toMoney(c.res, c.owed);
  const got = seizeValue(world, c.payer, country, want);
  c.owed = Math.max(0, c.owed - fromMoney(c.res, got));
  c.seizing = true;
  addLog(
    world,
    'seized',
    [country, c.payer],
    -1,
    `${countryName(world, country)}、賠償の未払いで${countryName(world, c.payer)}の持ち株と貿易の受け取りを差し押さえ。`,
  );
  return null;
}

// ------------------------------------------------------------------ 講和の条項と戦勝の点 (S4-05)

const V = D.victory;
const PW = D.peaceWeight;
const K = 1000;

function warKey(world: World, a: number, b: number): string | null {
  const w = world.wars.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
  return w ? `${w.a},${w.b},${w.startTick}` : null;
}

/** 戦勝の点を足す (pts は点のまま。戦争していなければ何もしない) */
export function addVictory(world: World, me: number, enemy: number, pts: number): void {
  if (!me || !enemy || !atWar(world, me, enemy)) return;
  const k = warKey(world, me, enemy);
  if (!k) return;
  const d = diploOf(world);
  d.vp = d.vp ?? {};
  const key = `${k}:${me}`;
  d.vp[key] = (d.vp[key] ?? 0) + Math.round(pts * K);
}

/** 壊した師団 (戦いで兵力 0。となりにいる戦争の相手の部隊のうち番号の小さい国の点) */
export function creditDestroyed(world: World, occ: Occupancy, u: Unit): void {
  const by = enemyNear(world, occ, u.country, u.hex);
  if (by) addVictory(world, by, u.country, V.division);
}

/** 沈めた艦 (生産点 ÷ 500)。by = 沈めた国 (分からなければ 0) */
export function creditSunk(world: World, by: number, loser: number, type: number): void {
  if (by) addVictory(world, by, loser, Math.floor(unitDefs[type].production / V.shipDiv));
}

/** 都市を取る・首都の陥落 */
export function creditCity(world: World, me: number, enemy: number, capital: boolean): void {
  addVictory(world, me, enemy, capital ? V.capital : V.city);
}

function enemyNear(world: World, occ: Occupancy, country: number, h: number): number {
  let best = 0;
  let bestId = Infinity;
  neighbors(world.map, h, nb);
  for (const x of [h, ...nb]) {
    if (x < 0) continue;
    for (const id of occ.get(x)) {
      const v = world.units.get(id);
      if (v && v.id < bestId && atWar(world, v.country, country)) {
        bestId = v.id;
        best = v.country;
      }
    }
  }
  return best;
}

/** me の enemy との戦争での戦勝の点 (× 1000): 自分の点 − 相手の点 (占領中のマスを含む)。負もある */
export function victoryPoints(world: World, me: number, enemy: number): number {
  const k = warKey(world, me, enemy);
  if (!k) return 0;
  const vp = world.diplo?.vp ?? {};
  let p = (vp[`${k}:${me}`] ?? 0) - (vp[`${k}:${enemy}`] ?? 0);
  const hx = world.map.hex;
  let held = 0;
  for (const cid of world.map.chunks.keys()) {
    const base = cid << 10;
    for (let i = 0; i < 625; i++) {
      const h = base + i;
      const o = hx.owner[h];
      const c = hx.controller[h];
      if (o === enemy && c === me) held++;
      else if (o === me && c === enemy) held--;
    }
  }
  p += held * V.hex * K;
  return p;
}

/** 講和の条項の重さ (× 1000)。proposer が相手 other に負わせる条項だけ数える */
export function peaceWeight(world: World, other: number, clauses: ClauseInput[], days: number): number {
  let w = 0;
  const hx = world.map.hex;
  for (const c of clauses)
    switch (c.kind) {
      case 'territory':
        if (c.from === other)
          for (const h of c.hexes)
            w += (hx.site[h] === SITE.capital ? PW.capital : hx.site[h] >= SITE.city ? PW.city : PW.hex) * K;
        break;
      case 'reparation':
        if (c.payer === other) w += Math.floor((toMoney(c.res, c.perDay) * c.days) / PW.moneyPerPoint);
        break;
      case 'demilitarized':
        if (c.country === other) w += Math.round(c.hexes.length * PW.dmzHex * K);
        break;
      case 'armyCap':
        if (c.country === other) w += PW.armyCap * K;
        break;
      case 'puppet':
        if (c.country === other) w += puppetWeight(world, other);
        break;
      case 'nonAggression':
        w += Math.floor(((days < 0 ? 365 : days) * PW.nonAggressionYear * K) / 365);
        break;
    }
  return w;
}

// ------------------------------------------------------------------ 同盟 (S4-06)

const AL = D.alliance;
/** 参戦の宣戦の途中 (noteWarStart が見る) */
let joining = false;

/** country の同盟国 (同盟の約束が効いている国、番号の順) */
export function alliesOf(world: World, country: number): number[] {
  const out = new Set<number>();
  for (const t of world.treaties) {
    if (!t.parties.includes(country)) continue;
    if (!t.clauses.some((c) => c.kind === 'alliance' && clauseLive(world, t, c))) continue;
    for (const p of t.parties) if (p !== country && world.countries[p]?.alive) out.add(p);
  }
  return [...out].sort((a, b) => a - b);
}

/** 参戦で始まった戦争の数 (warsCount から引く) */
export function defensiveWars(world: World, country: number): number {
  const d = world.diplo?.defensive;
  if (!d?.length) return 0;
  let n = 0;
  for (const k of d) {
    const [a, b] = k.split(',').map(Number);
    if (a === country || b === country) n++;
  }
  return n;
}

type Declare = (world: World, a: number, b: number) => void;

function settleCall(world: World, i: number, join: boolean, declare: Declare): void {
  const d = diploOf(world);
  const c = d.calls![i];
  d.calls!.splice(i, 1);
  if (!join) {
    addLog(
      world,
      'allyCall',
      [c.member, c.ally, c.enemy],
      -1,
      `${countryName(world, c.member)}、${countryName(world, c.enemy)}との戦争に参戦しない。`,
    );
    return;
  }
  if (atWar(world, c.member, c.enemy)) return;
  joining = true;
  try {
    declare(world, c.member, c.enemy);
  } finally {
    joining = false;
  }
}

/** 協約連盟の侵略の認定で参戦する (STAGE6 S6-02): 同盟の参戦と同じく猶予なし・2 か国の数に入らない */
export function joinAsDefender(world: World, member: number, enemy: number, declare: Declare): void {
  if (atWar(world, member, enemy)) return;
  joining = true;
  try {
    declare(world, member, enemy);
  } finally {
    joining = false;
  }
}

/** 参戦の形で宣戦する (猶予なし・2 か国に数えない。段階 6 の従属国の参戦が使う) */
export function declareAsJoin(world: World, a: number, b: number, declare: Declare): void {
  if (atWar(world, a, b)) return;
  const was = joining;
  joining = true;
  try {
    declare(world, a, b);
  } finally {
    joining = was;
  }
}

/** 命令 answerAllyCall: 同盟国が攻められた戦争に参戦するか (enemy = 攻めた国)。だめなら理由 */
export function answerAllyCall(
  world: World,
  country: number,
  enemy: number,
  join: boolean,
  declare: Declare,
): string | null {
  const d = diploOf(world);
  const i = (d.calls ?? []).findIndex((c) => c.member === country && c.enemy === enemy);
  if (i < 0) return 'その参戦の呼びかけはない';
  settleCall(world, i, join, declare);
  return null;
}

/** 毎日: 参戦の呼びかけ (コンピューターは選ぶ・期限で留守の指示・選ばないと破った扱い) */
function callsDay(world: World, declare: Declare): void {
  const d = world.diplo;
  if (!d?.calls?.length) return;
  for (let i = d.calls.length - 1; i >= 0; i--) {
    const c = d.calls[i];
    const m = world.countries[c.member];
    // 同盟国の戦争が終わった・国がない → 呼びかけは消える
    if (
      !m?.alive ||
      !world.countries[c.enemy]?.alive ||
      !atWar(world, c.ally, c.enemy) ||
      atWar(world, c.member, c.enemy)
    ) {
      d.calls.splice(i, 1);
      continue;
    }
    if (!m.isPlayer) {
      // コンピューターの国: 2 か国と戦っていなければ参戦する (S4-12 で点数に)
      settleCall(world, i, warsCountOf(world, c.member) < 2, declare);
      continue;
    }
    if (world.tick < c.until) continue;
    const rules = world.stage3?.nations[c.member]?.autoReply ?? [];
    const r = rules.find((x) => (x.kind === 'allyCall' || x.kind === '*') && x.answer !== 'hold');
    if (r) {
      settleCall(world, i, r.answer === 'accept', declare);
      continue;
    }
    // 選ばなかった: 破った扱い (関係だけ。相手 −50・全部 −10)
    d.calls.splice(i, 1);
    addRelation(world, c.member, c.ally, BR.allyIgnorePartner);
    for (const o of world.countries)
      if (o && o.alive && !o.rebel && o.id !== c.member && o.id !== c.ally)
        addRelation(world, c.member, o.id, BR.allyIgnoreAll);
    addLog(
      world,
      'allyCall',
      [c.member, c.ally],
      -1,
      `${countryName(world, c.member)}、同盟の約束を果たさず (${countryName(world, c.ally)}への参戦を選ばなかった)。`,
    );
  }
}

function warsCountOf(world: World, c: number): number {
  let n = 0;
  for (const o of world.countries[c].atWarWith) if (!world.countries[o]?.rebel) n++;
  return n - defensiveWars(world, c);
}

/** 命令 leaveAlliance: 同盟を 30 日後に解く (予告すれば罰なし) */
export function leaveAlliance(world: World, country: number, id: number): string | null {
  const t = world.treaties.find((x) => x.id === id);
  if (!t || !t.parties.includes(country)) return 'その条約はない';
  if (!t.clauses.some((c) => c.kind === 'alliance')) return '同盟の条約ではない';
  const end = world.tick + AL.leaveNoticeDays * DAY;
  if (t.end !== -1 && t.end <= end) return 'もう解くことになっている';
  t.end = end;
  addLog(
    world,
    'treaty',
    t.parties,
    -1,
    `${countryName(world, country)}、第 ${t.id} 条約 (同盟) を 30 日後に解くと予告。`,
  );
  return null;
}

// ------------------------------------------------------------------ 通行の許可と鉄道移動 (S4-07)

const PASS_EXIT_DAYS = D.clauses.demilitarizedClearDays; // 期限が切れたら 7 日で外へ (帯と同じ 7 日)
const passCache = new WeakMap<World, { ver: number; n: number; tick: number; m: Map<number, Set<number>> }>();

/** country の部隊が controller の土地に入れるか (通行の許可、または許可が切れて出ていくあいだ) */
export function mayPass(world: World, country: number, controller: number): boolean {
  if (world.countries[controller]?.s6?.overlord?.of === country) return true; // 本国の部隊は従属国の土地を通れる (段階 6)
  if (!world.treaties.length && !world.diplo?.exits?.length) return false;
  const tick = Math.floor(world.tick / DAY);
  let got = passCache.get(world);
  if (!got || got.ver !== dmzVer || got.n !== world.treaties.length || got.tick !== tick) {
    const m = new Map<number, Set<number>>();
    const add = (a: number, b: number) => {
      let s = m.get(a);
      if (!s) m.set(a, (s = new Set()));
      s.add(b);
    };
    for (const t of world.treaties)
      for (const c of t.clauses)
        if (c.kind === 'passage' && clauseLive(world, t, c)) add(c.grantee, c.grantor);
    for (const e of world.diplo?.exits ?? []) add(e.country, e.grantor);
    got = { ver: dmzVer, n: world.treaties.length, tick, m };
    passCache.set(world, got);
  }
  return !!got.m.get(country)?.has(controller) && !atWar(world, country, controller);
}

/**
 * country の補給の道すじが通れる、ほかの国 (11/16 囲まれた飛び地への補給。国の番号の小さい順):
 * 同盟国 (GAME_RULES 4 章「補給路と港を使える」) と、通行の許可をくれた国 (mayPass と同じ条項。本国から見た従属国も)。
 * 戦争している国は除く。mayPass と違い、許可が切れて外へ出ていく 7 日 (exits) は数えない (補給は許可が切れた刻みに止まる)
 */
export function supplyPassOf(world: World, country: number): number[] {
  const out = new Set<number>();
  if (world.treaties.length) {
    for (const a of alliesOf(world, country)) out.add(a);
    for (const t of world.treaties)
      for (const c of t.clauses)
        if (c.kind === 'passage' && c.grantee === country && clauseLive(world, t, c)) out.add(c.grantor);
  }
  for (const c of world.countries) if (c?.s6?.overlord?.of === country) out.add(c.id);
  return [...out]
    .filter((o) => o !== country && world.countries[o]?.alive && !atWar(world, country, o))
    .sort((a, b) => a - b);
}

/** 通行の許可の条項がなくなった (期限・破棄): 中にいる部隊は 7 日で外へ */
function passageEnded(world: World, c: TreatyClause): void {
  if (c.kind !== 'passage') return;
  const d = diploOf(world);
  d.exits = [
    ...(d.exits ?? []),
    { country: c.grantee, grantor: c.grantor, until: world.tick + PASS_EXIT_DAYS * DAY },
  ];
}

/** 毎日: 通行の許可が切れた国の部隊を外へ。期限の日に出られない部隊は近い自国のマスへ、移せなければ抑留 (消える) */
function exitsDay(world: World, occ: Occupancy, ch: Changes, hooks: DiploHooks): void {
  const d = world.diplo;
  if (!d?.exits?.length) return;
  const hx = world.map.hex;
  const keep: typeof d.exits = [];
  for (const e of d.exits) {
    const still = mayPassWithout(world, e);
    const late = world.tick >= e.until;
    const inside = [...world.units.values()]
      .filter((u) => u.country === e.country && !u.atSea && hx.controller[u.hex] === e.grantor)
      .sort((a, b) => a.id - b.id);
    if (still) continue; // また許可をもらった
    for (const u of inside) {
      const out = new Set<number>();
      const to = nearestOutside(world, u.country, u.hex, out);
      if (!late) {
        if ((u.order.kind === 'idle' || u.order.kind === 'hold') && to >= 0) hooks.orderMove(world, u, to);
        continue;
      }
      if (to >= 0) moveOut(world, u, out, occ, ch);
      else {
        hooks.disband(
          world,
          occ,
          u,
          ch,
          `${countryName(world, e.grantor)}、通行の許可の切れた${countryName(world, u.country)}軍の一個師団を抑留。`,
        );
      }
    }
    if (!late) keep.push(e);
  }
  d.exits = keep;
  dmzVer++;
}

/** e の国が、ほかの条約でまだ通れるか */
function mayPassWithout(world: World, e: { country: number; grantor: number }): boolean {
  for (const t of world.treaties)
    for (const c of t.clauses)
      if (
        c.kind === 'passage' &&
        c.grantee === e.country &&
        c.grantor === e.grantor &&
        clauseLive(world, t, c)
      )
        return true;
  return false;
}

// ------------------------------------------------------------------ コンピューターの国の外交 (S4-12)

const AIP = D.aiPropose;

/** country の陸でとなりの国 (番号の順) */
function landNeighborsOf(world: World, country: number): number[] {
  const hx = world.map.hex;
  const out = new Set<number>();
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== country) continue;
      neighbors(world.map, h, nb);
      for (const x of nb) {
        if (x < 0) continue;
        const c = hx.controller[x];
        if (c && c !== country && isLandHex(world, x)) out.add(c);
      }
    }
  return [...out].sort((a, b) => a - b);
}

/**
 * コンピューターの国が自分から出す提案 (1 週に 1 回、14 章・S4-12):
 * 同盟好き ≥ 6 → 関係 50 以上で共通の敵がいる国に同盟、経済好き ≥ 6 → 足りない資源を持つ関係 0 以上の国に貿易、
 * 慎重さ ≥ 6 → 総合の力が自分の 1.5 倍以上のとなりの国に不可侵。人の国へ出すのは 1 週に 1 つまで
 */
function aiProposeWeek(world: World, country: number, hooks: DiploHooks): void {
  const me = world.countries[country];
  const pr = hooks.persona(me);
  let toHuman = 0;
  const send = (to: number, template: string, clauses?: ClauseInput[]): void => {
    const t = world.countries[to];
    if (!t?.alive || t.rebel || atWar(world, country, to)) return;
    if (t.isPlayer && toHuman >= AIP.humanPerWeek) return;
    const d = diploOf(world);
    if (d.proposals.some((p) => p.from === country && p.to === to && p.template === template)) return;
    if (activeClauses(world, country, to).some((x) => x.t.template === template)) return;
    if (
      propose(world, country, { kind: 'propose', target: to, template, ...(clauses ? { clauses } : {}) }) ===
        null &&
      t.isPlayer
    )
      toHuman++;
  };
  const others = world.countries
    .filter((c): c is Country => !!c && c.alive && !c.rebel && c.id !== country)
    .sort((a, b) => a.id - b.id);
  if (pr.alliance >= AIP.allianceMin) {
    const mine = me.atWarWith;
    for (const o of others)
      if (
        relationOf(world, country, o.id) >= AIP.allianceRelation &&
        o.atWarWith.some((x) => mine.includes(x))
      )
        send(o.id, 'alliance');
  }
  if (pr.economy >= AIP.tradeMin) {
    for (const res of pr.lacks) {
      if (!MONEY_KEYS.has(res)) continue;
      const amt = AIP.tradeAmount;
      const seller = others.find(
        (o) =>
          relationOf(world, country, o.id) >= 0 &&
          (o.stock[res] ?? 0) >= amt * AIP.tradeStockDays &&
          !activeClauses(world, country, o.id).some((x) => x.c.kind === 'trade'),
      );
      if (!seller) continue;
      const pay = toMoney(res, amt);
      if ((me.stock.money ?? 0) < pay * AIP.tradeStockDays) continue;
      send(seller.id, 'trade', [
        { kind: 'trade', from: country, give: 'money', giveAmt: pay, get: res, getAmt: amt },
      ]);
      break;
    }
  }
  if (pr.caution >= AIP.cautionMin) {
    const p = powerOf(world, country);
    for (const o of landNeighborsOf(world, country))
      if (powerOf(world, o) * 2 >= p * 3 && !nonAggressionBetween(world, country, o))
        send(o, 'nonAggression');
  }
}

// ------------------------------------------------------------------ 兵器の輸出の見本 (S4-10)

const SAMPLE_DAYS = 7;

/** 命令 requestSample: ほかの国の設計の見本の試験を頼む (7 日で 軽攻・重攻・防御か突破・速さ が見える) */
export function requestSample(world: World, country: number, design: number): string | null {
  const d = b2(world).designs.find((x) => x.id === design);
  if (!d || d.country === country) return 'その設計はない';
  if (d.origin) return '買った・借りた図面は売り物ではない';
  if (atWar(world, country, d.country)) return '戦争している国の設計は試せない';
  const dp = diploOf(world);
  if ((dp.samples ?? []).some((x) => x.country === country && x.design === design)) return 'もう頼んである';
  dp.samples = [...(dp.samples ?? []), { country, design, ready: world.tick + SAMPLE_DAYS * DAY }];
  return null;
}

/** 見本の試験の結果 (済んでいなければ null)。defOrBreak は防御と突破の大きい方 (kind で分かる) */
export function designSample(
  world: World,
  country: number,
  design: number,
): {
  soft: number;
  hard: number;
  defOrBreak: number;
  kind: 'defense' | 'breakthrough';
  speed: number;
} | null {
  const sm = world.diplo?.samples?.find((x) => x.country === country && x.design === design);
  const d = b2(world).designs.find((x) => x.id === design);
  if (!sm || !d || world.tick < sm.ready) return null;
  const st = { ...unitTypeByKey[d.unit], ...d.stats };
  const br = st.breakthrough ?? 0;
  const df = st.defense ?? 0;
  return {
    soft: st.soft ?? 0,
    hard: st.hard ?? 0,
    defOrBreak: Math.max(br, df),
    kind: br > df ? 'breakthrough' : 'defense',
    speed: st.speed ?? 0,
  };
}

// ------------------------------------------------------------------ 命令

export type Stage4Command =
  | ProposeCommand
  | { kind: 'answerProposal'; id: number; accept: boolean }
  | { kind: 'withdrawProposal'; id: number }
  /** 条約をまるごと捨てる (S4-04。罰が当たる) */
  | { kind: 'breakTreaty'; id: number }
  /** 賠償の未払いの差し押さえ (受け取る国。未払い 30 日分から) */
  | { kind: 'seize'; id: number }
  /** 同盟国が攻められた戦争に参戦するか (S4-06。enemy = 攻めた国) */
  | { kind: 'answerAllyCall'; enemy: number; join: boolean }
  /** 同盟を 30 日後に解く (罰なし) */
  | { kind: 'leaveAlliance'; id: number }
  /** 図面の見本の試験を頼む (S4-10) */
  | { kind: 'requestSample'; design: number };

/** 段階 4 の命令の一覧 (サーバーの受け口もここから自動で受ける) */
export const STAGE4_COMMANDS = new Set<string>([
  'propose',
  'answerProposal',
  'withdrawProposal',
  'breakTreaty',
  'seize',
  'answerAllyCall',
  'leaveAlliance',
  'requestSample',
  // まとめて建てる・まとめて取り消す (build.ts、11/13 ユーザー「建築メニューで一気に」)
  'buildBatch',
  'cancelBuildMany',
  // 協約会議 (council.ts、S4-09)
  'submitMotion',
  'supportMotion',
  'setVote',
  'leaveCouncil',
  // 株の市場 (market.ts、S4-11)
  'buyShares',
  'sellShares',
  'setCapitalBlock',
]);
