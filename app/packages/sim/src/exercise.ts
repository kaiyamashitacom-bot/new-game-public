// 共同軍事演習 (design/STAGE6_DIPLO_MILITARY.md 4 章、S6-04)。運なし・整数。
// - 呼びかけた国 (場所の国) と、同盟国か関係 50 以上の国の 2〜4 国。場所は自国の土地の 1 区画 (陸) か、自国の港のとなりの海の 1 区画 (海)
// - 各国が部隊 2〜12 (陸の部隊と艦) を出す。呼びかけから 7 日で始まり (答えと集まり)、14 日続く。演習のあいだは場所の国の土地を通れる
// - 14 日を終えた日に、区画にいる部隊は 経験 +40 (599 まで)・結束 +10。加わった国どうし 関係 +10 (同じ組は 180 日に 1 回)、
//   365 日の「連携」(同じ戦場で戦うと打撃 +5%)。緊張度 +0.5、場所が加わっていない国の国境から 10 マス以内なら +1.5 とその国の関係 −10
// - 費用: 演習のあいだ 部隊 1 つに お金 20/日 (出した国が払う)。加わった国が戦争に入ったら、その国は外れる
// まだ入れていない物 (引き継ぎ書): 演習中の部隊は攻められない以外の「戦えない」、空の部隊、弾薬の半分の使い方
import { exerciseTable as K, plain } from '@game/data';
import { distance, neighbors } from './hex';
import { orderUnit } from './commands';
import type { Unit, World } from './state';
import { addRelation, alliesOf, relationOf } from './diplomacy';
import { isPortHex } from './production2b';
import { addLog, chunksControlledBy, countryName, isLandHex, isWaterHex } from './world';
import { orgCap } from './veterancy';
import { personaOf } from './ai2b';

const ONE = 1000;
const m = (x: number) => Math.round(x * ONE);
const DAY = plain.ticksPerDay;

export type ExerciseMember = {
  country: number;
  /** 出す陸の部隊と艦の番号 */
  units: number[];
  ships: number[];
  /** 答え (呼びかけた国は true。null = まだ) */
  accepted: boolean | null;
  /** 戦争に入って外れた */
  out?: boolean;
};
export type Exercise = {
  id: number;
  host: number;
  /** 場所の区画 (25 × 25) */
  zone: number;
  sea: boolean;
  members: ExerciseMember[];
  /** 始まる刻み・終わる刻み */
  start: number;
  end: number;
};
export type ExerciseState = {
  list: Exercise[];
  nextId: number;
  /** 連携 (2 国の組 "a,b" → いつまで) */
  links: Record<string, number>;
  /** 関係が上がった組 "a,b" → 刻み (180 日に 1 回) */
  pairs: Record<string, number>;
  /** コンピューターの国が最後に呼びかけた刻み */
  aiLast: Record<number, number>;
};

export function exercisesOf(world: World): ExerciseState {
  return (world.exercises ??= { list: [], nextId: 1, links: {}, pairs: {}, aiLast: {} });
}

const pairKey = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
const alive = (world: World, c: number) => !!world.countries[c]?.alive && !world.countries[c].rebel;
const atAnyWar = (world: World, c: number) =>
  world.countries[c].atWarWith.some((o) => !world.countries[o]?.rebel);

/** 区画の陸のマス・海のマス */
function zoneHexes(world: World, zone: number): number[] {
  if (!world.map.chunks.has(zone)) return [];
  const out: number[] = [];
  for (let i = 0; i < 625; i++) out.push((zone << 10) + i);
  return out;
}

/** 場所の区画が使えるか (陸: 自国が持ち支配する陸のマスがある。海: 自国の港のとなりの海のマスがある) */
export function exerciseZoneOk(world: World, host: number, zone: number, sea: boolean): string | null {
  const hs = zoneHexes(world, zone);
  if (!hs.length) return 'その区画はない';
  const hx = world.map.hex;
  const nb = new Int32Array(6);
  if (!sea) {
    if (hs.some((h) => isLandHex(world, h) && hx.owner[h] === host && hx.controller[h] === host)) return null;
    return '陸の演習は自国の土地の区画で';
  }
  for (const h of hs) {
    if (!isWaterHex(world, h)) continue;
    neighbors(world.map, h, nb);
    for (const x of nb) if (x >= 0 && isPortHex(world, host, x)) return null;
  }
  return '海の演習は自国の港のとなりの海の区画で';
}

function checkForces(world: World, country: number, units: number[], ships: number[]): string | null {
  const n = units.length + ships.length;
  if (n < K.minUnits || n > K.maxUnits) return `部隊は ${K.minUnits}〜${K.maxUnits}`;
  if (new Set(units).size !== units.length || new Set(ships).size !== ships.length) return '同じ部隊が 2 回';
  for (const id of units) {
    const u = world.units.get(id);
    if (!u || u.country !== country || u.atSea) return 'その部隊は出せない';
  }
  const all = world.b2?.ships ?? [];
  for (const id of ships)
    if (!all.some((s) => s.id === id && s.country === country)) return 'その艦は出せない';
  for (const e of world.exercises?.list ?? [])
    for (const mb of e.members)
      if (mb.units.some((x) => units.includes(x)) || mb.ships.some((x) => ships.includes(x)))
        return 'ほかの演習に出ている部隊がある';
  return null;
}

/** 命令 proposeExercise: 共同演習を呼びかける */
export function proposeExercise(
  world: World,
  host: number,
  zone: number,
  sea: boolean,
  partners: number[],
  units: number[],
  ships: number[] = [],
): string | null {
  if (!alive(world, host)) return '国がない';
  if (atAnyWar(world, host)) return '戦争中は演習を呼びかけられない';
  const ps = [...new Set(partners.map((x) => Math.floor(Number(x))))].sort((a, b) => a - b);
  if (ps.length + 1 < K.minNations || ps.length + 1 > K.maxNations)
    return `演習は ${K.minNations}〜${K.maxNations} 国`;
  for (const p of ps) {
    if (p === host || !alive(world, p)) return '相手の国がない';
    if (!alliesOf(world, host).includes(p) && relationOf(world, host, p) < m(K.minRelation))
      return `${countryName(world, p)}は同盟国でも関係 ${K.minRelation} 以上でもない`;
  }
  if ((world.exercises?.list ?? []).some((e) => e.host === host)) return '演習はいちどに 1 つまで';
  const why = exerciseZoneOk(world, host, zone, sea) ?? checkForces(world, host, units, ships);
  if (why) return why;
  const s = exercisesOf(world);
  const start = world.tick + K.gatherDays * DAY;
  const e: Exercise = {
    id: s.nextId++,
    host,
    zone,
    sea,
    members: [
      { country: host, units: [...units], ships: [...ships], accepted: true },
      ...ps.map((p) => ({ country: p, units: [], ships: [], accepted: null })),
    ],
    start,
    end: start + K.days * DAY,
  };
  s.list.push(e);
  addLog(
    world,
    'exercise',
    [host, ...ps],
    -1,
    `${countryName(world, host)}、${ps.map((p) => countryName(world, p)).join('・')}に共同演習を呼びかける。`,
  );
  return null;
}

/** 命令 answerExercise: 呼びかけに答える (受けるなら出す部隊) */
export function answerExercise(
  world: World,
  country: number,
  id: number,
  accept: boolean,
  units: number[] = [],
  ships: number[] = [],
): string | null {
  const e = world.exercises?.list.find((x) => x.id === id);
  const mb = e?.members.find((x) => x.country === country);
  if (!e || !mb || mb.country === e.host) return 'その演習の呼びかけはない';
  if (world.tick >= e.start) return 'もう始まった';
  if (!accept) {
    mb.accepted = false;
    mb.units = [];
    mb.ships = [];
    return null;
  }
  if (atAnyWar(world, country)) return '戦争中は演習に加われない';
  mb.units = [];
  mb.ships = [];
  const why = checkForces(world, country, units, ships);
  if (why) return why;
  mb.accepted = true;
  mb.units = [...new Set(units)];
  mb.ships = [...new Set(ships)];
  return null;
}

/** 演習のあいだ、場所の国の土地を通れるか (move.ts の canEnter) */
export function exercisePass(world: World, country: number, controller: number): boolean {
  const l = world.exercises?.list;
  if (!l?.length) return false;
  for (const e of l)
    if (
      e.host === controller &&
      world.tick < e.end &&
      e.members.some((x) => x.country === country && x.accepted && !x.out)
    )
      return true;
  return false;
}

/** 同じ戦場で戦う部隊に、演習の連携のある 2 国がいれば 打撃の倍率 ×1000 (combat.ts の strike) */
export function exerciseLinkMul(world: World, front: Unit[]): number {
  const links = world.exercises?.links;
  if (!links || front.length < 2) return ONE;
  const cs = [...new Set(front.map((u) => u.country))];
  for (let i = 0; i < cs.length; i++)
    for (let j = i + 1; j < cs.length; j++)
      if ((links[pairKey(cs[i], cs[j])] ?? -1) > world.tick) return ONE + m(K.linkMul);
  return ONE;
}

/** 演習の区画にいる部隊・艦 */
function inZone(world: World, e: Exercise, mb: ExerciseMember): { units: Unit[]; ships: number } {
  const units: Unit[] = [];
  for (const id of mb.units) {
    const u = world.units.get(id);
    if (u && u.country === mb.country && u.hex >> 10 === e.zone) units.push(u);
  }
  let ships = 0;
  for (const s of world.b2?.ships ?? [])
    if (mb.ships.includes(s.id) && s.country === mb.country && s.hex >> 10 === e.zone) ships++;
  return { units, ships };
}

/** 世界の 0 時: 呼びかけの答え (コンピューター)・始まり・費用・終わりの効き目・コンピューターの呼びかけ */
export function exerciseDay(world: World): void {
  const s = world.exercises;
  if (s) {
    for (const k of Object.keys(s.links)) if (s.links[k] <= world.tick) delete s.links[k];
    for (const e of [...s.list]) stepExercise(world, s, e);
  }
  aiProposeExercise(world);
}

function stepExercise(world: World, s: ExerciseState, e: Exercise): void {
  // コンピューターの国の答え: 関係 50 以上・戦争していなければ受ける (部隊 4)
  for (const mb of e.members) {
    if (mb.accepted !== null || world.tick >= e.start) continue;
    const c = world.countries[mb.country];
    if (!c || c.isPlayer) continue;
    const ok =
      alive(world, mb.country) &&
      !atAnyWar(world, mb.country) &&
      (relationOf(world, mb.country, e.host) >= m(K.minRelation) ||
        alliesOf(world, mb.country).includes(e.host));
    const units = ok ? pickUnits(world, mb.country, e) : [];
    if (ok && units.length >= K.minUnits) {
      mb.accepted = true;
      mb.units = units;
      sendTo(world, e, units);
    } else mb.accepted = false;
  }
  // 戦争に入った国は外れる
  for (const mb of e.members)
    if (mb.accepted && !mb.out && (!alive(world, mb.country) || atAnyWar(world, mb.country))) mb.out = true;
  const live = e.members.filter((x) => x.accepted && !x.out);
  if (world.tick >= e.start && live.length < K.minNations) {
    s.list = s.list.filter((x) => x !== e);
    addLog(
      world,
      'exercise',
      e.members.map((x) => x.country),
      -1,
      `${countryName(world, e.host)}の呼びかけた共同演習は取りやめ。`,
    );
    return;
  }
  if (world.tick < e.start) return;
  // 費用: 部隊 1 つに お金 20/日
  for (const mb of live) {
    const c = world.countries[mb.country];
    const cost = (mb.units.length + mb.ships.length) * m(K.moneyPerUnit);
    c.stock.money -= cost;
    c.ledger.out.money = (c.ledger.out.money ?? 0) + cost;
  }
  if (world.tick < e.end) return;
  // 終わり: 効き目
  s.list = s.list.filter((x) => x !== e);
  const ids = live.map((x) => x.country);
  for (const mb of live) {
    const z = inZone(world, e, mb);
    for (const u of z.units) {
      if (u.exp < K.expCap) u.exp = Math.min(K.expCap, u.exp + K.exp);
      u.org = Math.min(orgCap(u), u.org + m(K.org));
    }
    for (const sh of world.b2?.ships ?? [])
      if (
        mb.ships.includes(sh.id) &&
        sh.country === mb.country &&
        sh.hex >> 10 === e.zone &&
        sh.exp < K.expCap
      )
        sh.exp = Math.min(K.expCap, sh.exp + K.exp);
  }
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++) {
      const k = pairKey(ids[i], ids[j]);
      s.links[k] = world.tick + K.linkDays * DAY;
      if (world.tick - (s.pairs[k] ?? -Infinity) >= K.pairCooldownDays * DAY) {
        s.pairs[k] = world.tick;
        addRelation(world, ids[i], ids[j], m(K.relation));
      }
    }
  // 見せつけ: 場所の区画から 10 マス以内に国境のある、加わっていない国
  const near = nearCountries(world, e.zone, new Set(ids));
  world.tension = Math.min(100_000, world.tension + m(near.length ? K.tensionNear : K.tension));
  for (const o of near) for (const c of ids) addRelation(world, o, c, m(K.nearRelation));
  addLog(
    world,
    'exercise',
    ids,
    -1,
    `${ids.map((c) => countryName(world, c)).join('・')}の共同演習が終わる${near.length ? ` (${near.map((o) => countryName(world, o)).join('・')}は見せつけと受け取る)` : ''}。`,
  );
}

/** 区画から 10 マス以内のマスを支配する、加わっていない国 (番号の順) */
function nearCountries(world: World, zone: number, members: Set<number>): number[] {
  const hx = world.map.hex;
  const dist = new Map<number, number>();
  const q: number[] = [];
  for (const h of zoneHexes(world, zone)) {
    dist.set(h, 0);
    q.push(h);
  }
  const nb = new Int32Array(6);
  const out = new Set<number>();
  for (let k = 0; k < q.length; k++) {
    const h = q[k];
    const d = dist.get(h)!;
    const c = hx.controller[h];
    if (c && !members.has(c) && alive(world, c)) out.add(c);
    if (d >= K.nearBorder) continue;
    neighbors(world.map, h, nb);
    for (const x of nb)
      if (x >= 0 && !dist.has(x)) {
        dist.set(x, d + 1);
        q.push(x);
      }
  }
  return [...out].sort((a, b) => a - b);
}

/** 区画の中心に近い自国の陸の部隊 (戦っていない・ほかの演習に出ていない、近い順 → 番号の順) */
function pickUnits(world: World, country: number, e: Exercise, n: number = K.aiUnits): number[] {
  const center = (e.zone << 10) + 312;
  const busy = new Set<number>();
  for (const x of world.exercises?.list ?? [])
    for (const mb of x.members) for (const id of mb.units) busy.add(id);
  const inBattle = new Set(world.battles.map((b) => b.hex));
  const mine = [...world.units.values()]
    .filter(
      (u) =>
        u.country === country &&
        !u.atSea &&
        !busy.has(u.id) &&
        !inBattle.has(u.hex) &&
        u.order.kind !== 'attack',
    )
    .sort((a, b) => distance(world.map, a.hex, center) - distance(world.map, b.hex, center) || a.id - b.id);
  return mine.slice(0, n).map((u) => u.id);
}

/** コンピューターの国の部隊を区画の場所の国の陸のマスへ動かす */
function sendTo(world: World, e: Exercise, ids: number[]): void {
  if (e.sea) return;
  const hx = world.map.hex;
  const spot = zoneHexes(world, e.zone).find(
    (h) => isLandHex(world, h) && hx.owner[h] === e.host && hx.controller[h] === e.host,
  );
  if (spot === undefined) return;
  for (const id of ids) {
    const u = world.units.get(id);
    if (u && u.hex >> 10 !== e.zone) orderUnit(world, u, 'move', spot);
  }
}

/** コンピューターの国 (同盟好き 6 以上) は 1 年に 1 回、同盟国に呼びかける (自国の首都の区画、部隊 4) */
function aiProposeExercise(world: World): void {
  const day = Math.floor(world.tick / DAY);
  for (const c of world.countries) {
    if (!c || c.isPlayer || !alive(world, c.id) || c.capital < 0) continue;
    if ((day + c.id) % 30 !== 0) continue; // 30 日に 1 回だけ見る (重さ)
    if (personaOf(c).alliance < K.aiAlliance) continue;
    const last = world.exercises?.aiLast[c.id] ?? -Infinity;
    if (world.tick - last < K.aiEveryDays * DAY) continue;
    if (atAnyWar(world, c.id) || (world.exercises?.list ?? []).some((e) => e.host === c.id)) continue;
    const allies = alliesOf(world, c.id)
      .filter((o) => alive(world, o) && !atAnyWar(world, o))
      .slice(0, K.maxNations - 1);
    if (!allies.length) continue;
    const zone = c.capital >> 10;
    const fake: Exercise = { id: 0, host: c.id, zone, sea: false, members: [], start: 0, end: 0 };
    const units = pickUnits(world, c.id, fake);
    if (units.length < K.minUnits) continue;
    if (proposeExercise(world, c.id, zone, false, allies, units) === null) {
      exercisesOf(world).aiLast[c.id] = world.tick;
      const e = world.exercises!.list[world.exercises!.list.length - 1];
      sendTo(world, e, units);
    }
  }
}

// ------------------------------------------------------------------ 画面・命令

export type ExerciseView = {
  id: number;
  host: number;
  zone: number;
  sea: boolean;
  start: number;
  end: number;
  running: boolean;
  members: {
    country: number;
    name: string;
    accepted: boolean | null;
    out: boolean;
    units: number;
    inZone: number;
  }[];
  /** この国が答える番 */
  mine: boolean;
};

export function exerciseView(
  world: World,
  country: number,
): { list: ExerciseView[]; links: { with: number; until: number }[] } {
  const s = world.exercises;
  const list = (s?.list ?? [])
    .filter((e) => e.members.some((x) => x.country === country))
    .map((e) => ({
      id: e.id,
      host: e.host,
      zone: e.zone,
      sea: e.sea,
      start: e.start,
      end: e.end,
      running: world.tick >= e.start,
      members: e.members.map((mb) => {
        const z = inZone(world, e, mb);
        return {
          country: mb.country,
          name: countryName(world, mb.country),
          accepted: mb.accepted,
          out: !!mb.out,
          units: mb.units.length + mb.ships.length,
          inZone: z.units.length + z.ships,
        };
      }),
      mine: e.members.some((x) => x.country === country && x.accepted === null),
    }));
  const links: { with: number; until: number }[] = [];
  for (const [k, until] of Object.entries(s?.links ?? {})) {
    const [a, b] = k.split(',').map(Number);
    if (a === country) links.push({ with: b, until });
    else if (b === country) links.push({ with: a, until });
  }
  return { list, links: links.sort((x, y) => x.with - y.with) };
}

/** 演習の場所の候補 (自国の首都・都市・町のある区画。陸の演習。番号の順) */
export function exerciseZones(world: World, country: number): { zone: number; hex: number }[] {
  const hx = world.map.hex;
  const c = world.countries[country];
  const out = new Map<number, number>();
  if (c?.capital >= 0) out.set(c.capital >> 10, c.capital);
  for (const cid of [...chunksControlledBy(world, country)].sort((a, b) => a - b))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.site[h] && hx.owner[h] === country && hx.controller[h] === country && !out.has(cid))
        out.set(cid, h);
    }
  return [...out].map(([zone, hex]) => ({ zone, hex })).sort((a, b) => a.zone - b.zone);
}

export const EXERCISE_COMMANDS = new Set<string>(['proposeExercise', 'answerExercise']);
export type ExerciseCommand =
  | {
      kind: 'proposeExercise';
      zone: number;
      sea?: boolean;
      partners: number[];
      units?: number[];
      ships?: number[];
      /** units を渡さないとき: 区画に近い自国の陸の部隊をこの数だけ選ぶ (画面のボタン) */
      count?: number;
    }
  | {
      kind: 'answerExercise';
      id: number;
      accept: boolean;
      units?: number[];
      ships?: number[];
      count?: number;
    };

const countOf = (n: unknown) => Math.max(0, Math.min(K.maxUnits, Math.floor(Number(n) || 0)));
const ints = (a: unknown): number[] =>
  Array.isArray(a) ? a.map((x) => Math.floor(Number(x))).filter(Number.isFinite) : [];

export function applyExercise(world: World, country: number, cmd: ExerciseCommand): string | null {
  switch (cmd.kind) {
    case 'proposeExercise': {
      const zone = Math.floor(Number(cmd.zone));
      let units = ints(cmd.units);
      if (!units.length && cmd.count !== undefined)
        units = pickUnits(
          world,
          country,
          { id: 0, host: country, zone, sea: false, members: [], start: 0, end: 0 },
          countOf(cmd.count),
        );
      return proposeExercise(world, country, zone, !!cmd.sea, ints(cmd.partners), units, ints(cmd.ships));
    }
    case 'answerExercise': {
      const id = Math.floor(Number(cmd.id));
      let units = ints(cmd.units);
      const e = world.exercises?.list.find((x) => x.id === id);
      if (cmd.accept && !units.length && cmd.count !== undefined && e)
        units = pickUnits(world, country, e, countOf(cmd.count));
      return answerExercise(world, country, id, !!cmd.accept, units, ints(cmd.ships));
    }
  }
  return 'ない命令';
}
