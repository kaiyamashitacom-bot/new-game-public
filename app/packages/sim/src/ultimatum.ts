// 最後通牒 (S6-06、design/STAGE6_DIPLO_MILITARY.md 6 章)。
// - ultimatum { to, clauses, days, dropAlliance?, leaveCouncil? }: 相手が負う条項 (講和の条項と同じ形) を突きつける。重さ 120 まで
// - 期限: 人の国へは 60 日 (宣戦の猶予と同じ)、コンピューターの国へは 7〜30 日。突きつけた日に関係 −20・緊張度 +1
// - answerUltimatum { id, accept }: 飲むと条項がその日に効き、1 年の不戦。断る・期限切れは突きつけた国から猶予なしの宣戦
// - withdrawUltimatum { id }: 取り下げ (安定度 −5)
// - コンピューターの国は期限の 1 日目に答える (力の比・重さ・恨み深さ・慎重さの点)
import { SITE, neighbors } from './hex';
import { ultimatumTable as U, unitDefs } from '@game/data';
import type { ClauseInput, World } from './state';
import { s6Of, type Ultimatum } from './stage6state';
import {
  addRelation,
  alliesOf,
  checkClauses,
  diploOf,
  nonAggressionBetween,
  peaceWeight,
  signTreaty,
} from './diplomacy';
import { govWarTension } from './politics';
import {
  TICKS_PER_DAY,
  addLog,
  atWar,
  chunksControlledBy,
  countryName,
  isLandHex,
  type Occupancy,
} from './world';
import { leaveCouncil } from './council';
import type { Changes } from './occupy';
import { personaOf } from './ai2b';

const K = 1000;
type Declare = (world: World, a: number, b: number) => void;

/** 要求に使える条項 (相手 to が負うものだけ) */
function demandOk(c: ClauseInput, to: number): string | null {
  switch (c.kind) {
    case 'territory':
      return c.from === to ? null : '領土は相手から受け取る形だけ';
    case 'reparation':
    case 'payment':
      return c.payer === to ? null : '払うのは相手だけ';
    case 'demilitarized':
    case 'armyCap':
      return c.country === to ? null : '守るのは相手だけ';
    case 'passage':
      return c.grantor === to ? null : '通行の許可を出すのは相手だけ';
    default:
      return '最後通牒に入れられない条項';
  }
}

/** 国の総合の力 (陸の打撃の合計。diplomacy の powerOf と同じ数え方) */
export function powerOf(world: World, country: number): number {
  let p = 0;
  for (const u of world.units.values()) {
    if (u.country !== country) continue;
    const d = unitDefs[u.type];
    p += Math.floor(((d.soft + d.hard) * u.strength) / 100000);
  }
  return p;
}

/** 要求の重さ × 1000 (講和の重さ + 同盟を解く 20・連盟を抜ける 20) */
export function ultimatumWeight(
  world: World,
  to: number,
  clauses: ClauseInput[],
  dropAlliance?: number,
  leave?: boolean,
): number {
  return (
    peaceWeight(world, to, clauses, 0) +
    (dropAlliance !== undefined ? U.allianceWeight * K : 0) +
    (leave ? U.leaveWeight * K : 0)
  );
}

export type UltimatumCommand = {
  kind: 'ultimatum';
  to: number;
  clauses: ClauseInput[];
  days?: number;
  dropAlliance?: number;
  leaveCouncil?: boolean;
  /** 国境のマスを n マス要求する (sim が選ぶ: 自国に接する相手のマスから広がり順。首都は入れず、都市は 1 つまで) */
  borderHexes?: number;
};

/** 国境のマスの要求 (相手 to の、from の土地に接するマスから広がり順に n マス) */
export function borderDemand(world: World, from: number, to: number, n: number): number[] {
  const hx = world.map.hex;
  const cap = world.countries[to]?.capital;
  const ok = (h: number) =>
    h >= 0 && hx.owner[h] === to && hx.controller[h] === to && h !== cap && isLandHex(world, h);
  const nb = new Int32Array(6);
  const start: number[] = [];
  for (const cid of [...chunksControlledBy(world, to)].sort((a, b) => a - b))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (!ok(h)) continue;
      neighbors(world.map, h, nb);
      if ([...nb].some((y) => y >= 0 && hx.controller[y] === from)) start.push(h);
    }
  const out: number[] = [];
  const seen = new Set(start);
  let cities = 0;
  const q = [...start];
  for (let i = 0; i < q.length && out.length < n; i++) {
    const h = q[i];
    if (hx.site[h] >= SITE.city) {
      if (cities >= U.maxCities) continue;
      cities++;
    }
    out.push(h);
    neighbors(world.map, h, nb);
    for (const y of nb)
      if (!seen.has(y) && ok(y)) {
        seen.add(y);
        q.push(y);
      }
  }
  return out.sort((a, b) => a - b);
}

/** 突きつけられるか (だめなら理由) */
export function cannotUltimatum(world: World, from: number, to: number): string | null {
  const t = world.countries[to];
  const me = world.countries[from];
  if (!t || !t.alive || t.rebel || to === from) return '突きつけられない相手';
  if (me.s6?.overlord) return '従属国は最後通牒を出せない';
  if (t.s6?.overlord?.of === from) return '自分の従属国には出せない';
  if (atWar(world, from, to)) return 'すでに戦争中';
  if (nonAggressionBetween(world, from, to)) return '不可侵の条約がある (破棄が先)';
  if ((me.noWarUntil[to] ?? 0) > world.tick) return '講和のあとの不戦の期間';
  if (t.protectedUntilTick > world.tick) return '相手は建国の保護の間';
  const line = govWarTension(me);
  if (world.tension < line) return `世界の緊張度が ${line / K} に達していない`;
  const s = world.s6;
  if (s?.ultimatums.some((x) => x.from === from)) return '同時に出せる最後通牒は 1 つ';
  const last = s?.lastUltimatum[`${from},${to}`];
  if (last !== undefined && world.tick < last + U.cooldownDays * TICKS_PER_DAY)
    return `同じ相手には ${U.cooldownDays} 日に 1 つ`;
  return null;
}

/** 命令 ultimatum */
export function issueUltimatum(world: World, from: number, cmd: UltimatumCommand): string | null {
  const to = Math.floor(Number(cmd.to));
  const why = cannotUltimatum(world, from, to);
  if (why) return why;
  const clauses = (Array.isArray(cmd.clauses) ? cmd.clauses : []).map((c) => ({ ...c })) as ClauseInput[];
  const nb = Math.floor(Number(cmd.borderHexes ?? 0));
  if (nb > 0) {
    const hs = borderDemand(world, from, to, Math.min(nb, U.maxHexes));
    if (!hs.length) return '相手に自国と接するマスがない';
    clauses.push({ kind: 'territory', from: to, hexes: hs });
  }
  if (!clauses.length && cmd.dropAlliance === undefined && !cmd.leaveCouncil) return '要求がない';
  for (const c of clauses) {
    const bad = demandOk(c, to);
    if (bad) return bad;
  }
  if (clauses.length) {
    const bad = checkClauses(world, from, to, 'nonAggression', clauses);
    if (bad) return bad;
  }
  const hx = world.map.hex;
  const hexes = clauses.flatMap((c) => (c.kind === 'territory' ? c.hexes : []));
  if (hexes.length > U.maxHexes) return `領土は ${U.maxHexes} マスまで`;
  if (hexes.filter((h) => hx.site[h] >= SITE.city).length > U.maxCities)
    return `都市は ${U.maxCities} つまで`;
  if (cmd.dropAlliance !== undefined) {
    const t = world.treaties.find((x) => x.id === Number(cmd.dropAlliance));
    if (!t || !t.parties.includes(to) || !t.clauses.some((c) => c.kind === 'alliance'))
      return '相手の同盟の条約ではない';
  }
  const weight = ultimatumWeight(world, to, clauses, cmd.dropAlliance, !!cmd.leaveCouncil);
  if (weight > U.maxWeight * K) return `要求の重さは ${U.maxWeight} まで (今 ${Math.ceil(weight / K)})`;
  let days: number;
  if (world.countries[to].isPlayer) days = U.humanDays;
  else {
    days = cmd.days === undefined ? U.aiDays[0] : Math.floor(Number(cmd.days));
    if (!(days >= U.aiDays[0] && days <= U.aiDays[1])) return `期限は ${U.aiDays[0]}〜${U.aiDays[1]} 日`;
  }
  const s = s6Of(world);
  const u: Ultimatum = {
    id: s.nextId++,
    from,
    to,
    clauses,
    ...(cmd.dropAlliance !== undefined ? { dropAlliance: Number(cmd.dropAlliance) } : {}),
    ...(cmd.leaveCouncil ? { leaveCouncil: true } : {}),
    weight,
    tick: world.tick,
    expires: world.tick + days * TICKS_PER_DAY,
  };
  s.ultimatums.push(u);
  s.lastUltimatum[`${from},${to}`] = world.tick;
  addRelation(world, from, to, U.relation * K);
  world.tension = Math.min(100 * K, world.tension + U.tension * K);
  addLog(
    world,
    'ultimatum',
    [from, to],
    -1,
    `${countryName(world, from)}、${countryName(world, to)}に最後通牒。期限は ${days} 日。`,
  );
  return null;
}

/** 飲む */
function accept(world: World, u: Ultimatum, occ: Occupancy | null, ch: Changes | null): void {
  const s = s6Of(world);
  s.ultimatums = s.ultimatums.filter((x) => x !== u);
  const A = world.countries[u.from];
  const B = world.countries[u.to];
  // 要求の条項と 1 年の不戦 (不可侵の条項) を 1 つの条約に
  signTreaty(
    world,
    u.from,
    u.to,
    'nonAggression',
    [...u.clauses, { kind: 'nonAggression' }],
    U.truceDays,
    occ,
    ch,
  );
  if (u.dropAlliance !== undefined) {
    const t = world.treaties.find((x) => x.id === u.dropAlliance);
    if (t) t.end = world.tick + 1; // 同盟を解く (その日で終わり)
  }
  if (u.leaveCouncil) leaveCouncil(world, u.to, true);
  B.noWarUntil[u.from] = Math.max(B.noWarUntil[u.from] ?? 0, world.tick + U.truceDays * TICKS_PER_DAY);
  A.noWarUntil[u.to] = Math.max(A.noWarUntil[u.to] ?? 0, world.tick + U.truceDays * TICKS_PER_DAY);
  B.stability = Math.max(0, B.stability + U.acceptStab);
  A.stability = Math.min(100, A.stability + U.issuerStab);
  world.tension = Math.max(0, world.tension + U.acceptTension * K);
  addLog(world, 'ultimatum', [u.to, u.from], -1, `${B.name}、${A.name}の最後通牒を受け入れる。`);
}

/** 断る・期限切れ: 突きつけた国から猶予なしの宣戦 (取りやめなし) */
function reject(world: World, u: Ultimatum, declare: Declare, expired: boolean): void {
  const s = s6Of(world);
  s.ultimatums = s.ultimatums.filter((x) => x !== u);
  addLog(
    world,
    'ultimatum',
    [u.to, u.from],
    -1,
    expired
      ? `${countryName(world, u.from)}の最後通牒、期限が切れる。`
      : `${countryName(world, u.to)}、${countryName(world, u.from)}の最後通牒を拒否。`,
  );
  if (!world.countries[u.from]?.alive || !world.countries[u.to]?.alive || atWar(world, u.from, u.to)) return;
  declare(world, u.from, u.to);
  markNoGrace(world, u.from, u.to);
}

/** a → b の今の戦争を猶予なしにする (diplomacy の noGrace の印) */
export function markNoGrace(world: World, a: number, b: number): void {
  const w = world.wars.find((x) => x.a === a && x.b === b);
  if (!w) return;
  const d = diploOf(world);
  const key = `${a},${b},${w.startTick}`;
  if (!d.noGrace?.includes(key)) d.noGrace = [...(d.noGrace ?? []), key];
}

/** 命令 answerUltimatum (受けた国だけ) */
export function answerUltimatum(
  world: World,
  country: number,
  id: number,
  yes: boolean,
  declare: Declare,
  occ: Occupancy | null,
  ch: Changes | null,
): string | null {
  const u = world.s6?.ultimatums.find((x) => x.id === Number(id));
  if (!u || u.to !== country) return 'その最後通牒はない';
  if (yes) {
    // 出したあとに状態が変わった (マスを失ったなど) なら飲めない → 断ったのと同じ扱いにはしない
    const bad = u.clauses.length ? checkClauses(world, u.from, u.to, 'nonAggression', u.clauses) : null;
    if (bad) return `飲めない (${bad})`;
    accept(world, u, occ, ch);
  } else reject(world, u, declare, false);
  return null;
}

/** 命令 withdrawUltimatum (突きつけた国だけ) */
export function withdrawUltimatum(world: World, country: number, id: number): string | null {
  const s = world.s6;
  const u = s?.ultimatums.find((x) => x.id === Number(id));
  if (!s || !u || u.from !== country) return 'その最後通牒はない';
  s.ultimatums = s.ultimatums.filter((x) => x !== u);
  const c = world.countries[country];
  c.stability = Math.max(0, c.stability + U.withdrawStab);
  addLog(world, 'ultimatum', [country, u.to], -1, `${c.name}、最後通牒を取り下げる。`);
  return null;
}

/** コンピューターの答えの点 (0 より大きければ飲む) */
export function aiUltimatumScore(world: World, u: Ultimatum): number {
  const p = personaOf(world.countries[u.to]);
  const mine = Math.max(1, powerOf(world, u.to));
  const theirs = powerOf(world, u.from);
  // (相手の力 ÷ 自分の力 − 1) × 50 − 重さ − 恨み深さ × 3 + 慎重さ × 3
  return (
    Math.floor(((theirs - mine) * U.aiPowerMul) / mine) -
    Math.ceil(u.weight / K) -
    p.grudge * U.aiGrudge +
    p.caution * U.aiCaution
  );
}

/** 世界の 1 日: 期限切れ・滅んだ国・コンピューターの答え */
export function ultimatumDay(
  world: World,
  declare: Declare,
  occ: Occupancy | null,
  ch: Changes | null,
): void {
  const s = world.s6;
  if (!s?.ultimatums.length) return;
  for (const u of [...s.ultimatums].sort((a, b) => a.id - b.id)) {
    if (!world.countries[u.from]?.alive || !world.countries[u.to]?.alive || atWar(world, u.from, u.to)) {
      s.ultimatums = s.ultimatums.filter((x) => x !== u);
      continue;
    }
    if (
      !world.countries[u.to].isPlayer &&
      world.tick >= u.tick + TICKS_PER_DAY - 1 &&
      world.tick < u.expires
    ) {
      const ok =
        aiUltimatumScore(world, u) > 0 &&
        !(u.clauses.length && checkClauses(world, u.from, u.to, 'nonAggression', u.clauses));
      if (ok) accept(world, u, occ, ch);
      else reject(world, u, declare, false);
      continue;
    }
    if (world.tick >= u.expires) reject(world, u, declare, true);
  }
}

/** 相手の同盟の条約 (要求「同盟を解く」の選び先) */
export function allianceTreatiesOf(world: World, country: number): { id: number; with: number }[] {
  const out: { id: number; with: number }[] = [];
  for (const t of world.treaties)
    if (t.parties.includes(country) && t.clauses.some((c) => c.kind === 'alliance'))
      for (const p of t.parties)
        if (p !== country && alliesOf(world, country).includes(p)) out.push({ id: t.id, with: p });
  return out;
}
