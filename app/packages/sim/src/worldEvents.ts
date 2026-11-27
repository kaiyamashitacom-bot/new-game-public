// 国際緊張でイベント「世界の出来事」(STAGE5_NEW_RULES 4 章 S5-04)。開発部 11/16
// 世界の緊張度の帯ごとに 1 年の回数 k が決まり、各月の 1 日の 0 時に floor(m×k÷12) > floor((m−1)×k÷12) の月だけ 1 つ起こる。
// どれが: その帯で起こりうる出来事のうち対象が見つかる物で、過去 12 か月に起きた物を外し、重みのいちばん高い物 (同じなら表の順)。
// 対象: 表の決め方 (同じなら国の番号の小さい方)。同じ国は 6 か月に 1 回まで (全部の国の出来事を除く)。運なし。
// 選ぶ期限 30 日。過ぎたら選択肢 ①。コンピューターは起きた刻みに選ぶ。出来事で動く緊張度は 1 年 +5・−5 まで。
// world.wevents ははじめて起きたときに作る (それより前の保存の指紋は変わらない)。
// まだしないこと (TO_DEV_SIM): 小競り合い ② の掘り込み ×2・諜報 ② の霧が晴れる (効き目の印 watch だけ置く)・留守の答え
import { worldEventsTable as E, type WorldEventDef } from '@game/data';
import { personaOf } from './ai2b';
import { powerOf } from './ai/index';
import { councilOf } from './council';
import { addRelation, relationOf, victoryPoints } from './diplomacy';
import { neighbors } from './hex';
import { activeResearch, nodeCost, researchOf } from './research';
import { addMod, addStability, moveTension, nations } from './mods';
import type { Changes } from './occupy';
import type { Country, World } from './state';
import { addLog, atWar, dateOf, isLandHex, TICKS_PER_DAY, touchControl } from './world';

const ONE = 1000;
const DAY = TICKS_PER_DAY;
const YEAR = 365 * DAY;
const MONTH = Math.round(YEAR / 12);

export type WEvent = {
  id: number;
  key: string;
  tick: number;
  /** 対象の国 (表の決め方の順) と、選ぶ国 */
  targets: number[];
  choosers: number[];
  /** 国 → 選んだ番号 (0 = ①) */
  answers: Record<number, number>;
  due: number;
  done?: boolean;
  /** 産地の取り合いのマス */
  hex?: number;
};
export type WorldEvents = {
  list: WEvent[];
  nextId: number;
  /** 起きた出来事 (12 か月で外す) と、国が対象になった刻み (6 か月に 1 回) */
  past: { key: string; tick: number }[];
  nationAt: Record<number, number>;
  /** 出来事で動いた緊張度 (その年、×1000) */
  year: number;
  up: number;
  down: number;
};

const DEF = new Map(E.events.map((d, i) => [d.key, { ...d, index: i }]));
export const eventDef = (key: string): (WorldEventDef & { index: number }) | undefined => DEF.get(key);

/** 緊張度の帯 */
export function bandOf(tension: number): (typeof E.bands)[number] {
  let b = E.bands[0];
  for (const x of E.bands) if (tension >= x.min * ONE) b = x;
  return b;
}

/** 帯の回数 k で、月 m (1〜12) に起こるか */
export function eventMonth(m: number, k: number): boolean {
  return Math.floor((m * k) / 12) > Math.floor(((m - 1) * k) / 12);
}

function evOf(world: World): WorldEvents {
  return (world.wevents ??= {
    list: [],
    nextId: 1,
    past: [],
    nationAt: {},
    year: dateOf(world.tick).year,
    up: 0,
    down: 0,
  });
}

/** 出来事で動く緊張度 (1 年 +5・−5 まで) */
function eventTension(world: World, d: number): void {
  const ev = evOf(world);
  const y = dateOf(world.tick).year;
  if (ev.year !== y) Object.assign(ev, { year: y, up: 0, down: 0 });
  const cap = E.yearTensionCap * ONE;
  const v = d > 0 ? Math.min(d, cap - ev.up) : -Math.min(-d, cap - ev.down);
  if (!v) return;
  if (v > 0) ev.up += v;
  else ev.down -= v;
  moveTension(world, v);
}

// ---------------------------------------------------------------- 対象を探す

type Found = { targets: number[]; choosers: number[]; hex?: number };
type Ctx = { all: Country[]; free: (c: number) => boolean; borders: Map<number, Set<number>> };

/** 陸で接している国 (支配するマスどうし) */
function borderMap(world: World): Map<number, Set<number>> {
  const hx = world.map.hex;
  const out = new Map<number, Set<number>>();
  const nb = new Int32Array(6);
  for (const cid of [...world.map.chunks.keys()].sort((a, b) => a - b))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      const a = hx.controller[h];
      if (!a || !isLandHex(world, h)) continue;
      neighbors(world.map, h, nb);
      for (const x of nb) {
        const b = x >= 0 ? hx.controller[x] : 0;
        if (!b || b === a || !isLandHex(world, x)) continue;
        if (!out.has(a)) out.set(a, new Set());
        out.get(a)!.add(b);
      }
    }
  return out;
}

const peace = (world: World, a: number, b: number) => !atWar(world, a, b);
const income = (c: Country) => c.ledger?.in.money ?? 0;

/** 2 国の組 (番号の小さい順) を、点の小さい順 (同じなら番号) で 1 つ */
function bestPair(
  ctx: Ctx,
  ok: (a: Country, b: Country) => boolean,
  score: (a: Country, b: Country) => number,
): Found | null {
  let best: [number, Country, Country] | null = null;
  for (let i = 0; i < ctx.all.length; i++)
    for (let j = i + 1; j < ctx.all.length; j++) {
      const a = ctx.all[i];
      const b = ctx.all[j];
      if (!ctx.free(a.id) || !ctx.free(b.id) || !ok(a, b)) continue;
      const s = score(a, b);
      if (!best || s < best[0]) best = [s, a, b];
    }
  return best ? { targets: [best[1].id, best[2].id], choosers: [best[1].id, best[2].id] } : null;
}

/** いちばん点の高い国 (同じなら番号の小さい方) */
function bestOne(ctx: Ctx, ok: (c: Country) => boolean, score: (c: Country) => number): Country | null {
  let best: Country | null = null;
  for (const c of ctx.all) if (ctx.free(c.id) && ok(c) && (!best || score(c) > score(best))) best = c;
  return best;
}

const FIND: Record<string, (world: World, ctx: Ctx) => Found | null> = {
  // 1 となりどうしで平和、関係がいちばん低い 2 国 (関係 0 以下)
  skirmish: (w, ctx) =>
    bestPair(
      ctx,
      (a, b) => !!ctx.borders.get(a.id)?.has(b.id) && peace(w, a.id, b.id) && relationOf(w, a.id, b.id) <= 0,
      (a, b) => relationOf(w, a.id, b.id),
    ),
  // 2 総合の力が上から 2 国 (平和、関係 20 未満)
  armsRace: (w, ctx) => {
    const top = ctx.all
      .filter((c) => ctx.free(c.id))
      .sort((a, b) => powerOf(w, b.id) - powerOf(w, a.id) || a.id - b.id);
    if (top.length < 2) return null;
    const [a, b] = top;
    if (!peace(w, a.id, b.id) || relationOf(w, a.id, b.id) >= 20 * ONE) return null;
    const t = [a.id, b.id].sort((x, y) => x - y);
    return { targets: t, choosers: t };
  },
  // 3 食料の 1 日の産出がいちばん多い国
  harvest: (_w, ctx) => {
    const c = bestOne(
      ctx,
      (x) => (x.ledger?.in.food ?? 0) > 0,
      (x) => x.ledger?.in.food ?? 0,
    );
    return c ? { targets: [c.id], choosers: [c.id] } : null;
  },
  // 4 戦争中の国のとなりの平和な国で、戦争中のとなりがいちばん多い国
  refugees: (_w, ctx) => {
    const warring = (c: Country) =>
      [...(ctx.borders.get(c.id) ?? [])].filter((x) => ctx.all.find((y) => y.id === x)?.atWarWith.length)
        .length;
    const c = bestOne(ctx, (x) => !x.atWarWith.length && warring(x) > 0, warring);
    return c ? { targets: [c.id], choosers: [c.id] } : null;
  },
  // 5 安定度がいちばん低い国 X (60 未満) と、X と関係がいちばん高い国 Y (Y が選ぶ)
  scholars: (w, ctx) => {
    const x = bestOne(
      ctx,
      (c) => c.stability < 60,
      (c) => -c.stability * 10000 - c.id,
    );
    if (!x) return null;
    const y = bestOne(
      ctx,
      (c) => c.id !== x.id,
      (c) => relationOf(w, x.id, c.id),
    );
    return y ? { targets: [x.id, y.id], choosers: [y.id] } : null;
  },
  // 6 同じ区画 (25 × 25) に艦がいる平和な 2 国 (関係 10 未満)、艦の数の合計がいちばん多い組
  seaIncident: (w, ctx) => {
    const per = new Map<string, number>();
    const chunks = new Map<number, Set<number>>();
    for (const s of w.b2?.ships ?? []) {
      if (s.strength <= 0) continue;
      const k = `${s.country}:${s.hex >> 10}`;
      per.set(k, (per.get(k) ?? 0) + 1);
      if (!chunks.has(s.hex >> 10)) chunks.set(s.hex >> 10, new Set());
      chunks.get(s.hex >> 10)!.add(s.country);
    }
    return bestPair(
      ctx,
      (a, b) =>
        peace(w, a.id, b.id) &&
        relationOf(w, a.id, b.id) < 10 * ONE &&
        [...chunks.values()].some((set) => set.has(a.id) && set.has(b.id)),
      (a, b) => {
        let n = 0;
        for (const [ch, set] of chunks)
          if (set.has(a.id) && set.has(b.id))
            n = Math.max(n, (per.get(`${a.id}:${ch}`) ?? 0) + (per.get(`${b.id}:${ch}`) ?? 0));
        return -n;
      },
    );
  },
  // 7 平和な組で関係がいちばん低い 2 国。総合の力の小さい方が見つけた側 (選ぶ)
  spy: (w, ctx) => {
    const p = bestPair(
      ctx,
      (a, b) => peace(w, a.id, b.id),
      (a, b) => relationOf(w, a.id, b.id),
    );
    if (!p) return null;
    const [a, b] = p.targets;
    const finder = powerOf(w, a) <= powerOf(w, b) ? a : b;
    return { targets: [finder, finder === a ? b : a], choosers: [finder] };
  },
  // 8 無主地の「多い」産地 1 マスで、2 国の領土がどちらも 10 マス以内。力の大きい方が選ぶ
  deposit: (w, ctx) => {
    const hx = w.map.hex;
    for (const cid of [...w.map.chunks.keys()].sort((a, b) => a - b))
      for (let i = 0; i < 625; i++) {
        const h = (cid << 10) + i;
        if (hx.owner[h] || ((hx.deposit[h] >> 3) & 3) !== 3 || hx.deposit[h] & 32 || !isLandHex(w, h))
          continue;
        const near = new Set<number>();
        const seen = new Set([h]);
        let front = [h];
        const nb = new Int32Array(6);
        for (let k = 0; k < 10 && near.size < 2; k++) {
          const next: number[] = [];
          for (const x of front) {
            neighbors(w.map, x, nb);
            for (const y of nb) {
              if (y < 0 || seen.has(y)) continue;
              seen.add(y);
              next.push(y);
              const o = hx.owner[y];
              if (o && ctx.free(o) && ctx.all.some((c) => c.id === o)) near.add(o);
            }
          }
          front = next;
        }
        const two = [...near].sort((a, b) => a - b).slice(0, 2);
        if (two.length < 2 || !peace(w, two[0], two[1])) continue;
        const big = powerOf(w, two[0]) >= powerOf(w, two[1]) ? two[0] : two[1];
        return { targets: [big, big === two[0] ? two[1] : two[0]], choosers: [big], hex: h };
      }
    return null;
  },
  // 9 攻めっ気がいちばん高い平和な国
  mobilize: (_w, ctx) => {
    const c = bestOne(
      ctx,
      (x) => !x.atWarWith.length,
      (x) => x.personality.aggression,
    );
    return c ? { targets: [c.id], choosers: [c.id] } : null;
  },
  // 10・12 世界の全部の国
  peaceCall: (_w, ctx) =>
    ctx.all.length ? { targets: ctx.all.map((c) => c.id), choosers: ctx.all.map((c) => c.id) } : null,
  shadow: (_w, ctx) =>
    ctx.all.length ? { targets: ctx.all.map((c) => c.id), choosers: ctx.all.map((c) => c.id) } : null,
  // 11 お金の 1 日の入りがいちばん多い国
  expo: (_w, ctx) => {
    const c = bestOne(ctx, (x) => income(x) > 0, income);
    return c ? { targets: [c.id], choosers: [c.id] } : null;
  },
};
const EVERYONE = new Set(['peaceCall', 'shadow']);

// ---------------------------------------------------------------- 起こす (毎月 1 日の 0 時)

export function eventsMonth(world: World, ch: Changes): void {
  const band = bandOf(world.tension);
  const m = dateOf(world.tick).month;
  if (!eventMonth(m, band.perYear)) return;
  const all = nations(world);
  const ev = world.wevents;
  const since = world.tick - E.sameNationMonths * MONTH;
  const recent = new Set(
    (ev?.past ?? []).filter((p) => p.tick > world.tick - E.sameEventMonths * MONTH).map((p) => p.key),
  );
  const borders = borderMap(world);
  const cands = E.events
    .map((d, i) => ({ d, i, w: d.weight[band.key] ?? 0 }))
    .filter((x) => x.w > 0 && !recent.has(x.d.key))
    .sort((a, b) => b.w - a.w || a.i - b.i);
  for (const { d } of cands) {
    const free = (c: number) => EVERYONE.has(d.key) || !((ev?.nationAt[c] ?? -Infinity) > since);
    const f = FIND[d.key]?.(world, { all, free, borders });
    if (!f) continue;
    startEvent(world, d, f, ch);
    return;
  }
}

function startEvent(world: World, d: WorldEventDef, f: Found, ch: Changes): void {
  const ev = evOf(world);
  const e: WEvent = {
    id: ev.nextId++,
    key: d.key,
    tick: world.tick,
    targets: f.targets,
    choosers: f.choosers,
    answers: {},
    due: world.tick + E.answerDays * DAY,
    ...(f.hex !== undefined ? { hex: f.hex } : {}),
  };
  ev.list.push(e);
  ev.past.push({ key: d.key, tick: world.tick });
  ev.past = ev.past.filter((p) => p.tick > world.tick - YEAR);
  if (!EVERYONE.has(d.key)) for (const c of f.targets) ev.nationAt[c] = world.tick;
  const names = EVERYONE.has(d.key) ? '世界の国' : f.targets.map((c) => world.countries[c].name).join('・');
  addLog(
    world,
    'worldEvent',
    EVERYONE.has(d.key) ? [] : f.targets,
    f.hex ?? world.countries[f.targets[0]]?.capital ?? -1,
    `世界の出来事「${d.name}」: ${names}。${d.text}`,
  );
  // コンピューターの国は起きた刻みに選ぶ
  for (const c of f.choosers) if (!world.countries[c].isPlayer) e.answers[c] = aiChoice(world, e, c);
  maybeResolve(world, e, ch);
}

/** 期限が来た出来事を ① で済ませる (毎日 0 時) */
export function eventsDay(world: World, ch: Changes): void {
  const ev = world.wevents;
  if (!ev) return;
  for (const e of ev.list) if (!e.done && world.tick >= e.due) maybeResolve(world, e, ch, true);
  // 済んで 1 年たった物を外す (最後の 20 は残す)
  const old = ev.list.filter((e) => e.done && e.tick < world.tick - YEAR);
  if (old.length && ev.list.length > 20)
    ev.list = ev.list.filter((e) => !old.includes(e) || ev.list.indexOf(e) >= ev.list.length - 20);
  for (const k of Object.keys(ev.nationAt))
    if (ev.nationAt[+k] <= world.tick - E.sameNationMonths * MONTH) delete ev.nationAt[+k];
}

// ---------------------------------------------------------------- 命令 answerEvent

export type EventCommand = { kind: 'answerEvent'; id: number; option: number };

export function answerEvent(
  world: World,
  country: number,
  id: number,
  option: number,
  ch?: Changes,
): string | null {
  const e = world.wevents?.list.find((x) => x.id === Number(id));
  if (!e || e.done) return 'その出来事はもう済んだ';
  if (!e.choosers.includes(country)) return 'この国が選ぶ出来事ではない';
  if (e.answers[country] !== undefined) return 'もう選んだ';
  const d = eventDef(e.key)!;
  if (!(Number.isInteger(option) && option >= 0 && option < d.options.length)) return '選択肢の番号が違う';
  e.answers[country] = option;
  maybeResolve(world, e, ch);
  return null;
}

/** みなが選んだか期限が来たら効き目を出す (選んでいない国は ①) */
function maybeResolve(world: World, e: WEvent, ch: Changes | undefined, due = false): void {
  if (e.done) return;
  const live = e.choosers.filter((c) => world.countries[c]?.alive);
  if (!due && live.some((c) => e.answers[c] === undefined)) return;
  for (const c of live) e.answers[c] ??= 0;
  e.done = true;
  const d = eventDef(e.key)!;
  for (const c of live) {
    const o = e.answers[c];
    apply(world, e, c, o, ch);
    // 諜報の「黙って見張る」は公開しない (記録に書かない)。全部の国の出来事は ① を選んだ国だけ書く
    const secret = e.key === 'spy' && d.options[o][0] === 'watch';
    if (!secret && (!EVERYONE.has(e.key) || o === 0))
      addLog(
        world,
        'worldEvent',
        [c],
        -1,
        `${world.countries[c].name}は「${d.name}」で「${d.options[o][1]}」を選んだ`,
      );
  }
  after(world, e, live);
}

// ---------------------------------------------------------------- 効き目

const rel = (w: World, a: number, b: number, v: number) => addRelation(w, a, b, v * ONE);
const relAll = (w: World, a: number, v: number) => {
  for (const c of nations(w)) if (c.id !== a) rel(w, a, c.id, v);
};
const money = (c: Country, v: number) => (c.stock.money = (c.stock.money ?? 0) + v * ONE);
const halfYear = 180;

function other(e: WEvent, c: number): number {
  return e.targets.find((x) => x !== c) ?? 0;
}

function apply(world: World, e: WEvent, x: number, o: number, ch: Changes | undefined): void {
  const c = world.countries[x];
  const y = other(e, x);
  const cap = c.ledger?.storeCap ?? 0;
  switch (e.key) {
    case 'skirmish':
      if (o === 0) rel(world, x, y, -5);
      else if (o === 1) {
        rel(world, x, y, -15);
        eventTension(world, ONE);
      } else {
        money(c, -300);
        rel(world, x, y, 10);
      }
      return;
    case 'armsRace':
      if (o === 0) {
        addMod(world, c, 'arms', 100, halfYear, DAY);
        addMod(world, c, 'civ', -100, halfYear, DAY);
        eventTension(world, ONE);
      } else if (o === 1) addStability(c, -5 * ONE);
      else {
        const k = councilOf(world);
        const pair: [number, number] = [Math.min(x, y), Math.max(x, y)];
        if (
          !k.motions.some((m) => m.kind === 'disarm' && m.pair?.[0] === pair[0] && m.pair?.[1] === pair[1])
        ) {
          const land = (id: number) =>
            [...world.units.values()].filter((u) => u.country === id && !u.atSea).length;
          k.motions.push({
            kind: 'disarm',
            pair,
            what: 'land',
            max: Math.min(9999, Math.max(land(x), land(y))),
            id: k.nextId++,
            by: x,
            support: [],
            tick: world.tick,
          });
        }
        eventTension(world, -ONE);
      }
      return;
    case 'harvest': {
      const amt = Math.floor(cap / 5);
      if (o === 0) c.stock.food = Math.min(cap, (c.stock.food ?? 0) + amt);
      else if (o === 1) c.stock.money = (c.stock.money ?? 0) + Math.floor(amt * E.foodPrice * E.sellMul);
      else for (const n of neighborsOf(world, x)) rel(world, x, n, 5);
      return;
    }
    case 'refugees':
      if (o === 0) {
        c.stock.manpower = (c.stock.manpower ?? 0) + 5000 * ONE;
        addStability(c, -5 * ONE);
        relAll(world, x, 3);
      } else if (o === 1) {
        for (const n of neighborsOf(world, x)) if (world.countries[n]?.atWarWith.length) rel(world, x, n, -5);
      } else {
        c.stock.food = Math.max(0, (c.stock.food ?? 0) - Math.floor(cap / 10));
        relAll(world, x, 5);
      }
      return;
    case 'scholars': {
      const from = e.targets[0];
      if (o === 0) {
        const r = researchOf(c);
        for (const k of activeResearch(c)) {
          const cost = nodeCost(world, c, k);
          r.progress[k] = Math.min(cost - 1, (r.progress[k] ?? 0) + Math.floor(cost / 10));
        }
        rel(world, x, from, -10);
      } else rel(world, x, from, 5);
      return;
    }
    case 'seaIncident':
      if (o === 0) {
        addStability(c, -3 * ONE);
        rel(world, x, y, 5);
      } else {
        rel(world, x, y, -10);
        eventTension(world, ONE);
      }
      return;
    case 'spy':
      if (o === 0) rel(world, x, y, -10);
      else addMod(world, c, 'watch', y, 90, DAY); // 霧が晴れるのはまだ (印だけ)
      return;
    case 'deposit': {
      const h = e.hex ?? -1;
      const hx = world.map.hex;
      const to = o === 0 ? x : y;
      if (h >= 0 && !hx.owner[h] && world.countries[to]?.alive) {
        hx.owner[h] = to;
        hx.controller[h] = to;
        ch?.hexes.add(h);
        touchControl(world);
      }
      if (o === 0) {
        rel(world, x, y, -10);
        eventTension(world, ONE);
      } else {
        rel(world, x, y, 5);
        addStability(c, -2 * ONE);
      }
      return;
    }
    case 'mobilize':
      if (o === 0) {
        c.stock.manpower = (c.stock.manpower ?? 0) + Math.floor((c.ledger?.manpowerCap ?? 0) / 10) * ONE;
        eventTension(world, 2 * ONE);
        addStability(c, -5 * ONE);
      } else {
        eventTension(world, -ONE);
        addStability(c, 2 * ONE);
      }
      return;
    case 'expo':
      if (o === 0) {
        money(c, -2000);
        relAll(world, x, 5);
        addStability(c, 5 * ONE);
      }
      return;
    case 'shadow':
      if (o === 0) {
        addMod(world, c, 'arms', 100, halfYear, DAY);
        addMod(world, c, 'money', -100, halfYear, DAY);
        addStability(c, 5 * ONE);
      } else {
        addMod(world, c, 'civ', 50, halfYear, DAY);
        addStability(c, -5 * ONE);
      }
      return;
  }
}

/** 両方の答えで決まる効き目 */
function after(world: World, e: WEvent, live: number[]): void {
  if (e.key === 'skirmish' && live.length === 2 && live.every((c) => e.answers[c] === 2)) {
    rel(world, live[0], live[1], 10);
    eventTension(world, -ONE);
  }
  if (e.key === 'peaceCall' && live.length) {
    const yes = live.filter((c) => e.answers[c] === 0).length;
    eventTension(world, -Math.floor((yes * 4 * ONE) / live.length));
    addLog(world, 'worldEvent', [], -1, `平和の呼びかけ: ${live.length} 国のうち ${yes} 国が賛成した`);
  }
}

function neighborsOf(world: World, c: number): number[] {
  return [...(borderMap(world).get(c) ?? [])].sort((a, b) => a - b);
}

// ---------------------------------------------------------------- コンピューターの選び方 (表のとおり)

function aiChoice(world: World, e: WEvent, x: number): number {
  const c = world.countries[x];
  const p = personaOf(c);
  switch (e.key) {
    case 'skirmish':
      return p.aggression >= 7 ? 1 : p.caution >= 6 ? 2 : 0;
    case 'armsRace':
      return p.aggression >= 6 ? 0 : p.alliance >= 6 ? 2 : 1;
    case 'harvest':
      return p.economy >= 6 ? 1 : p.alliance >= 6 ? 2 : 0;
    case 'refugees':
      return p.caution >= 6 ? 1 : p.alliance >= 6 ? 2 : 0;
    case 'scholars':
      return p.caution >= 7 ? 1 : 0;
    case 'seaIncident':
      return p.grudge >= 6 ? 1 : 0;
    case 'spy':
      return p.grudge >= 6 ? 0 : 1;
    case 'deposit':
      return p.aggression >= 5 ? 0 : 1;
    case 'mobilize':
      return p.aggression >= 7 ? 0 : 1;
    case 'peaceCall': {
      // 戦争中で優勢 (戦勝の点が上) → 反対
      const winning = c.atWarWith.some((y) => victoryPoints(world, x, y) > victoryPoints(world, y, x));
      if (winning) return 1;
      return 0;
    }
    case 'expo':
      return (c.stock.money ?? 0) >= income(c) * 30 ? 0 : 1;
    case 'shadow':
      return c.atWarWith.length ? 0 : 1;
  }
  return 0;
}

/** 画面: 自分が選ぶ出来事 (期限つき) と、最近の出来事 (公開の分) */
export function eventsView(world: World, me: number) {
  const ev = world.wevents;
  if (!ev) return { open: [], recent: [] };
  const card = (e: WEvent) => {
    const d = eventDef(e.key)!;
    return {
      id: e.id,
      key: e.key,
      name: d.name,
      text: d.text,
      tick: e.tick,
      due: e.due,
      daysLeft: Math.max(0, Math.ceil((e.due - world.tick) / DAY)),
      targets: e.targets,
      hex: e.hex ?? world.countries[e.targets[0]]?.capital ?? -1,
      options: d.options.map(([key, name, effect]) => ({ key, name, effect })),
      answer: e.answers[me] ?? null,
      done: !!e.done,
    };
  };
  return {
    open: ev.list.filter((e) => !e.done && e.choosers.includes(me) && e.answers[me] === undefined).map(card),
    recent: ev.list.slice(-6).reverse().map(card),
  };
}
