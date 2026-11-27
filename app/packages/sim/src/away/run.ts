// 交代中の国を動かす (STAGE3 S3-08 留守の指示・S3-07 ログアウト中の交代 (守りだけ)、GAME_RULES 13 章)。
// 優先の順: 1 作戦の線 (ops.ts、留守でなくても動く) → 2 留守の指示 → 3 コンピューターの守り (+ 列が空のときの補い fill.ts)。
// コンピューターの守りは、宣戦・敵国の領土への攻め込み・講和の判断・提案をしない。取り返すのは自国の正式な領土 (owner) だけ。
import { combat, rules, unitDefs } from '@game/data';
import { attackersOf, estimateAttack, retreat } from '../combat';
import { applyCommands, orderUnit, type Rejection } from '../commands';
import { distance, neighbors } from '../hex';
import type { Changes } from '../occupy';
import type { Unit, World } from '../state';
import { Occupancy, atWar, landComponents } from '../world';
import { awayFill } from './fill';
import { ADVANCE_RATIO, PATH_NODES, advanceStep, frontScan, type FrontScan } from './front';
import { hasOperation, operationsDay } from './ops';
import {
  FALLBACK_COHESION,
  FALLBACK_STRENGTH,
  addReport,
  awayOrderOf,
  isAway,
  nationAway,
  pruneAway,
  type AwayOrder,
} from './state';

const A = rules.ai;
/** 首都に最低 4 師団 (13 章) */
const CAPITAL_GUARD = 4;
/** 1 日に道をさがし直すのは 12 部隊まで (コンピューターの国と同じ) */
const MAX_REPLANS = 12;
/** 取り返すときの比 (×1000) */
const RETAKE_RATIO = 1500;
const nb = new Int32Array(6);

/** 交代中の遊ぶ人の国 (番号の順) */
function awayNations(world: World): number[] {
  if (!world.stage3) return [];
  return Object.keys(world.stage3.nations)
    .map(Number)
    .filter((c) => isAway(world, c) && world.countries[c]?.alive && world.countries[c].isPlayer)
    .sort((a, b) => a - b);
}

/** 毎刻み: 退く線・戦場から退く (aiTactics の守りの国の分と同じ考え) */
export function awayTactics(world: World, occ: Occupancy, ch: Changes): void {
  const nations = awayNations(world);
  if (!nations.length) return;
  const set = new Set(nations);
  // 退く線 (留守の指示 fallback): 兵力・結束がここまで減ったら線へ
  for (const c of nations) {
    const n = nationAway(world, c);
    for (const u of [...world.units.values()].filter((v) => v.country === c).sort((a, b) => a.id - b.id)) {
      const o = awayOrderOf(world, u.id, c);
      if (o?.kind !== 'fallback' || n.fellBack.includes(u.id) || u.atSea) continue;
      const s = (o.strength ?? FALLBACK_STRENGTH) * 100;
      const k = (o.cohesion ?? FALLBACK_COHESION) * 1000;
      if (u.strength >= s && u.org >= k) continue;
      const to = nearestOnLine(world, u, o.line, c);
      if (to < 0) continue;
      if (to === u.hex || !orderUnit(world, u, 'move', to, { maxNodes: PATH_NODES })) {
        n.fellBack.push(u.id);
        addReport(world, c, `${unitName(u)}、退く線へ後退 (兵力 ${Math.floor(u.strength / 1000)}%)。`);
      }
    }
  }
  // 戦場: 結束の落ちた所から退く
  for (const b of [...world.battles].sort((x, y) => x.id - y.id)) {
    const att = attackersOf(world, occ, b).filter((u) => set.has(u.country));
    if (att.length) {
      const avg = Math.floor(att.reduce((s, u) => s + u.org, 0) / att.length);
      if (avg < A.retreatOrg) for (const u of att) orderUnit(world, u, 'hold', -1);
    }
    if (set.has(b.defender)) {
      const def = occ
        .get(b.hex)
        .map((id) => world.units.get(id)!)
        .filter((u) => u.country === b.defender && !u.atSea);
      if (def.length) {
        const avg = Math.floor(def.reduce((s, u) => s + u.org, 0) / def.length);
        if (avg < A.retreatOrg && avg >= combat.frontMinOrg) {
          retreat(world, occ, b, def, ch);
          addReport(world, b.defender, `戦場から後退 (結束 ${Math.floor(avg / 1000)})。`);
        }
      }
    }
  }
}

/** 国の 1 日 (countryDay と同じ時): 留守の指示を進め、指示のない部隊を守りに並べ、外交の自動の答え */
export function awayDay(world: World, occ: Occupancy, country: number, inBattle: Set<number>): void {
  const c = world.countries[country];
  if (!c || !c.alive || !c.isPlayer || !world.stage3?.nations[country]) return;
  pruneAway(world);
  const n = nationAway(world, country);
  let scanned: FrontScan | undefined;
  const scan = (): FrontScan => (scanned ??= frontScan(world, occ, country));
  // 1. 作戦の線 (留守でなくても)
  const ops = n.armies.some(hasOperation)
    ? operationsDay(world, occ, country, inBattle, scan)
    : new Set<number>();
  if (!n.away) return;
  const mine = [...world.units.values()]
    .filter((u) => u.country === country && !u.atSea && !ops.has(u.id))
    .sort((a, b) => a.id - b.id);
  const free: Unit[] = [];
  let replans = 0;
  const go = (u: Unit, kind: 'move' | 'attack', to: number): void => {
    if (replans >= MAX_REPLANS) return;
    if (u.order.kind === kind && u.order.target === to) return;
    replans++;
    orderUnit(world, u, kind, to, { maxNodes: PATH_NODES });
  };
  // 2. 留守の指示
  const armySlot = new Map<number, number>();
  for (const a of n.armies)
    if (a.away?.kind === 'holdLine') {
      const line = a.away.line;
      a.units.forEach((id, i) => armySlot.set(id, line[i % line.length]));
    }
  for (const u of mine) {
    const o: AwayOrder | undefined = awayOrderOf(world, u.id, country);
    if (!o || n.fellBack.includes(u.id)) {
      if (!o && !n.fellBack.includes(u.id)) free.push(u);
      continue;
    }
    if (inBattle.has(u.id)) continue;
    switch (o.kind) {
      case 'hold':
        if (o.hex !== undefined && o.hex !== u.hex) go(u, 'move', o.hex);
        else if (u.order.kind !== 'hold') orderUnit(world, u, 'hold', -1);
        break;
      case 'holdLine': {
        const slot = armySlot.get(u.id) ?? o.line[0];
        if (slot === u.hex) {
          if (u.order.kind !== 'hold') orderUnit(world, u, 'hold', -1);
        } else go(u, kindFor(world, country, slot), slot);
        break;
      }
      case 'advance': {
        // 途中の敵のマスは比 1.2 以上のときだけ攻める。下回るとその手前で待って毎日見直す
        const group = mine.filter((v) => {
          const vo = awayOrderOf(world, v.id, country);
          return vo?.kind === 'advance' && vo.hex === o.hex && !inBattle.has(v.id);
        });
        const was = u.order.kind;
        const r = advanceStep(world, occ, u, o.hex, group, ADVANCE_RATIO, (v, kind, to, path) => {
          if (kind === 'hold') {
            orderUnit(world, v, 'hold', -1);
            return true;
          }
          if (v.order.kind === kind && v.order.target === to) return true;
          if (replans >= MAX_REPLANS) return false;
          replans++;
          return orderUnit(world, v, kind, to, path ? { path } : { maxNodes: PATH_NODES }) === null;
        });
        if (r === 'arrived' && u.order.kind !== 'hold') {
          orderUnit(world, u, 'hold', -1);
          addReport(world, country, `${unitName(u)}、目標に到着。`);
        } else if (r === 'waiting' && was !== 'hold')
          addReport(world, country, `${unitName(u)}、目標への途中で敵が強く (比 1.2 未満)、手前で待機。`);
        break;
      }
      case 'fallback':
        // 減るまではコンピューターの守りに入れる
        free.push(u);
        break;
    }
  }
  // 3. コンピューターの守り (指示のない部隊だけ)
  defend(
    world,
    occ,
    country,
    free.filter((u) => !inBattle.has(u.id) && u.order.kind !== 'attack'),
    inBattle,
    replans,
    scan,
  );
  // 外交の自動の答え (講和の申し入れ)
  autoReply(world, country);
  // 列が空のときの守りの補い
  awayFill(world, country, scan);
}

function kindFor(world: World, country: number, hex: number): 'move' | 'attack' {
  const o = world.map.hex.controller[hex];
  return o !== 0 && o !== country && atWar(world, country, o) ? 'attack' : 'move';
}

/** 線のうち、部隊にいちばん近い自国 (なければどこでも) のマス。同じなら番号の小さいマス */
function nearestOnLine(world: World, u: Unit, line: number[], country: number): number {
  let best = -1;
  let bd = Infinity;
  for (const own of [true, false]) {
    for (const h of [...line].sort((a, b) => a - b)) {
      if (own && world.map.hex.controller[h] !== country) continue;
      const d = distance(world.map, u.hex, h);
      if (d < bd) {
        bd = d;
        best = h;
      }
    }
    if (best >= 0) return best;
  }
  return best;
}

function unitName(u: Unit): string {
  return `第${u.id}${unitDefs[u.type]?.name ?? '部隊'}`;
}

/** 守りの線に並べる・首都に 4 師団・取られた自国のマスを比 1.5 以上で取り返す */
function defend(
  world: World,
  occ: Occupancy,
  country: number,
  free: Unit[],
  inBattle: Set<number>,
  used: number,
  scan: () => FrontScan,
): void {
  const c = world.countries[country];
  const hx = world.map.hex;
  // 戦争の相手と接する自国のマス → 脅威 (となりの敵の幅 + 1)
  const { front, retake } = scan();
  // 取り返す (先に。勝てる所だけ)
  const usedIds = new Set<number>();
  for (const x of [...retake].sort((a, b) => a - b)) {
    neighbors(world.map, x, nb);
    const units: Unit[] = [];
    for (let d = 0; d < 6; d++) {
      const h = nb[d];
      if (h < 0 || hx.controller[h] !== country) continue;
      const here = occ
        .get(h)
        .map((id) => world.units.get(id)!)
        .filter(
          (u) =>
            u.country === country &&
            !inBattle.has(u.id) &&
            !usedIds.has(u.id) &&
            free.includes(u) &&
            u.org >= A.retreatOrg * 2 &&
            u.regroupUntil <= world.tick,
        );
      units.push(...(here.length >= 2 ? here.slice(1) : here));
    }
    if (!units.length || estimateAttack(world, occ, units, x) < RETAKE_RATIO) continue;
    for (const u of units) {
      usedIds.add(u.id);
      orderUnit(world, u, 'attack', x, { path: [x] });
    }
    addReport(world, country, `失地の奪回へ (${units.length} 個師団)。`);
  }
  // 並べる
  const want = new Map<number, number>();
  const add = (h: number, k: number) => want.set(h, (want.get(h) ?? 0) + k);
  const rest = free.filter((u) => !usedIds.has(u.id));
  if (c.capital >= 0 && hx.controller[c.capital] === country) add(c.capital, CAPITAL_GUARD);
  let left = rest.length - CAPITAL_GUARD;
  const fr = [...front.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  for (let round = 0; round < 3 && left > 0; round++)
    for (const [h, t] of fr) {
      if (left <= 0) break;
      if (round > 0 && t <= round * 2) continue;
      add(h, 1);
      left--;
    }
  if (!fr.length) return; // 戦争していなければ動かさない (いまの所で守る)
  const filled = new Map<number, number>();
  const unassigned: Unit[] = [];
  for (const u of rest) {
    const goal = u.order.kind === 'move' ? u.order.target : u.hex;
    const f = filled.get(goal) ?? 0;
    if (f < (want.get(goal) ?? 0)) filled.set(goal, f + 1);
    else unassigned.push(u);
  }
  const open: number[] = [];
  for (const [h, w] of [...want.entries()].sort((a, b) => a[0] - b[0]))
    for (let k = filled.get(h) ?? 0; k < w; k++) open.push(h);
  const land = landComponents(world);
  let planned = used;
  for (const u of unassigned) {
    if (planned >= MAX_REPLANS || !open.length) break;
    let bi = -1;
    let bd = 1 << 30;
    for (let k = 0; k < open.length; k++) {
      if (land[open[k]] !== land[u.hex]) continue;
      const d = distance(world.map, u.hex, open[k]);
      if (d < bd) {
        bd = d;
        bi = k;
      }
    }
    if (bi < 0) continue;
    const to = open.splice(bi, 1)[0];
    if (to === u.hex) orderUnit(world, u, 'hold', -1);
    else {
      planned++;
      orderUnit(world, u, 'move', to, { maxNodes: PATH_NODES });
    }
  }
}

/** 講和の申し入れへの自動の答え (規則に当たった物だけ。当たらなければ保留 = 何もしない) */
function autoReply(world: World, country: number): void {
  const rules0 = nationAway(world, country).autoReply.filter((r) => r.kind === 'peace');
  if (!rules0.length) return;
  for (const o of world.peaceOffers.filter((x) => x.to === country).sort((a, b) => a.from - b.from)) {
    const fromAI = !world.countries[o.from]?.isPlayer;
    const r = rules0.find((x) => (x.when ?? []).every((w) => w.fromAI === undefined || w.fromAI === fromAI));
    if (!r || r.answer === 'hold') continue;
    const out: Rejection[] = [];
    applyCommands(
      world,
      [{ country, seq: -1, cmd: { kind: 'answerPeace', from: o.from, accept: r.answer === 'accept' } }],
      out,
    );
    addReport(
      world,
      country,
      `${world.countries[o.from]?.name ?? '他国'}の講和の申し入れを自動で${r.answer === 'accept' ? '受けた' : '断った'}。`,
    );
  }
}
