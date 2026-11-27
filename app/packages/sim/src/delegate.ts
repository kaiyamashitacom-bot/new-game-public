// 部隊を任せる (S2-36、GAME_RULES 13 章「部隊を任せる」・14 章「遊ぶ人が任せた部隊」)。
// - 部隊に delegate { kind: hold | push | advance | colonize, home, hex?, boldness, retreat, state: task | falling | paused }
// - 動く先・攻める先はゲーム 1 日に 1 回 (国の 1 日)、部隊の番号の順。下がる決まりは毎刻み
// - 攻め先の点数はコンピューターの作戦 (aiOperations) と同じ式: 比 (estimateAttack) × 値打ち (首都 20・都市 10・町 3・ほか 1) × (1 + 囲む方向の数)
// - 宣戦・講和・生産はさわらない。ログアウト中 (stage3 の away) は push を hold として扱う
import { plain, rules } from '@game/data';
import type { Unit, World } from './state';
import { SITE, distance, neighbors } from './hex';
import { Occupancy, TICKS_PER_DAY, addLog, atWar, isLandHex, unitDef, widthAt } from './world';
import { estimateAttack } from './combat';
import { orderUnit } from './commands';
import { inGrace, nearCountries } from './ai/index';
import { autoColonizeOf, avoidCtx, avoidHex, colonizeScore, type AvoidCtx } from './autocolonize';
import { claimable, walkClaimToday } from './found';
import { unitNeeds } from './logistics';

export type DelegateKind = 'hold' | 'push' | 'advance' | 'colonize' | 'claim';
export type Delegate = {
  kind: DelegateKind;
  /** 守る場所 (担当の範囲の真ん中) */
  home: number;
  /** advance の目標 */
  hex?: number;
  /** 攻める比の下限 ‰ (1200 強気 / 1500 ふつう / 2000 慎重) */
  boldness: number;
  /** 下がる数: 兵力 ‰・結束 (0〜100)・補給の足り具合 ‰ */
  retreat: { strength: number; cohesion: number; supply: number };
  state: 'task' | 'falling' | 'paused';
  /** 任せた側が出した命令の目標 (手で命令を出したかを見分ける) */
  planned?: number;
  /** 空き地を取る (claim) の様子の 1 行。「携行が少ないので補給に戻る」のあいだは満ちるまで戻る (11/13) */
  note?: string;
};

const RANGE = 8;
const RETAKE = 1500;
const ADVANCE_RATIO = 1200;
const BACK_STRENGTH = 80000;
const BACK_ORG = 70000;
const nb6 = new Int32Array(6);

/** 命令 setDelegate { target: 部隊の番号の列, on, kind, hex?, boldness?, retreat? } */
export function orderDelegate(
  world: World,
  country: number,
  cmd: {
    target: number[];
    on: boolean;
    kind?: DelegateKind;
    hex?: number;
    boldness?: number;
    retreat?: Partial<Delegate['retreat']>;
  },
): { id: number; reason: string }[] {
  const out: { id: number; reason: string }[] = [];
  const kind = cmd.kind ?? 'hold';
  if (cmd.on && !['hold', 'push', 'advance', 'colonize', 'claim'].includes(kind))
    return [{ id: -1, reason: '任務がない' }];
  if (cmd.on && kind === 'advance' && !(cmd.hex !== undefined && isLandHex(world, cmd.hex)))
    return [{ id: -1, reason: '目標まで攻めるには陸のマスが要る' }];
  const bold = cmd.boldness ?? 1500;
  if (![1200, 1500, 2000].includes(bold)) return [{ id: -1, reason: '攻めっ気は 1200 / 1500 / 2000' }];
  for (const id of cmd.target ?? []) {
    const u = world.units.get(id);
    if (!u || u.country !== country) {
      out.push({ id, reason: '自国の部隊ではない' });
      continue;
    }
    if (!cmd.on) {
      delete u.delegate;
      continue;
    }
    u.delegate = {
      kind,
      home: u.hex,
      hex: kind === 'advance' ? cmd.hex : undefined,
      boldness: bold,
      retreat: { strength: 500, cohesion: 30, supply: 500, ...(cmd.retreat ?? {}) },
      state: 'task',
    };
  }
  return out;
}

function enemyNear(world: World, occ: Occupancy, u: Unit, h: number): boolean {
  neighbors(world.map, h, nb6);
  for (const x of [h, ...nb6]) {
    if (x < 0) continue;
    for (const id of occ.get(x)) {
      const v = world.units.get(id);
      if (v && v.country !== u.country && atWar(world, u.country, v.country)) return true;
    }
  }
  return false;
}

/** 下がる先: 敵と接していない、いちばん近い自国のマス (補給の強い方、同じなら番号の小さい方)。なければ -1 */
function fallbackHex(world: World, occ: Occupancy, u: Unit): number {
  const hx = world.map.hex;
  let best = -1;
  let key = Infinity;
  const seen = new Set<number>([u.hex]);
  let ring = [u.hex];
  for (let d = 1; d <= 10 && best < 0; d++) {
    const next: number[] = [];
    for (const h of ring) {
      neighbors(world.map, h, nb6);
      for (const x of [...nb6]) {
        if (x < 0 || seen.has(x) || !isLandHex(world, x)) continue;
        seen.add(x);
        if (hx.controller[x] !== u.country) continue;
        next.push(x);
        if (enemyNear(world, occ, u, x)) continue;
        const k = (100 - world.supply[x]) * (1 << 22) + x;
        if (k < key) {
          key = k;
          best = x;
        }
      }
    }
    ring = next;
  }
  return best;
}

/** 毎刻み: 下がる決まり (兵力・結束・補給・囲まれそう) と、手で命令を出したら止める (tick2b から) */
export function delegateTick(world: World): void {
  let occ: Occupancy | null = null;
  for (const u of world.units.values()) {
    const d = u.delegate;
    if (!d) continue;
    // 手で move / attack を出した (任せた側の目標と違う) → 止める。済んだら着いたマスで続ける
    const ord = u.order;
    if (d.state === 'task' && (ord.kind === 'move' || ord.kind === 'attack') && ord.target !== d.planned)
      d.state = 'paused';
    if (d.state === 'paused' && ord.kind === 'move' && u.path.length === 1 && u.stillTicks >= TICKS_PER_DAY) {
      // 行き先のマスが いっぱい (幅の上限) で 1 日入れない: となりまで来たので済んだとみなす (S9)
      occ ??= new Occupancy(world);
      if (widthAt(world, occ, u.path[0]) + unitDef(u).width > plain.maxWidthPerHex) {
        u.order = { kind: 'idle' };
        u.path = [];
        u.moveProgress = 0;
      }
    }
    if (d.state === 'paused' && (u.order.kind === 'idle' || u.order.kind === 'hold')) {
      d.state = 'task';
      d.home = u.hex;
    }
    if (d.state === 'paused') continue;
    if (d.state === 'falling') {
      if (u.strength >= BACK_STRENGTH && u.org >= BACK_ORG) {
        d.state = 'task';
        d.home = u.hex;
      }
      continue;
    }
    occ ??= new Occupancy(world);
    let own = 0;
    neighbors(world.map, u.hex, nb6);
    for (const x of nb6) if (x >= 0 && world.map.hex.controller[x] === u.country) own++;
    const R = d.retreat;
    const low =
      u.strength < R.strength * 100 ||
      u.org < R.cohesion * 1000 ||
      u.supplyFood < R.supply ||
      (own <= 1 && enemyNear(world, occ, u, u.hex));
    if (!low) continue;
    d.state = 'falling';
    const to = fallbackHex(world, occ, u);
    if (to >= 0 && to !== u.hex) {
      d.planned = to;
      orderUnit(world, u, 'move', to);
    }
  }
}

/** 攻め先の点数 (aiOperations と同じ式) */
function attackScore(world: World, n: number, ratio: number, units: Unit[]): number {
  const site = world.map.hex.site[n];
  const value = site === SITE.capital ? 20 : site === SITE.city ? 10 : site === SITE.town ? 3 : 1;
  const dirs = new Set(units.map((u) => u.hex)).size;
  return Math.min(ratio, 5000) * value * (1 + dirs);
}

/** 任せた部隊のうち、n のとなりにいて攻めに加われるもの */
function attackers(world: World, occ: Occupancy, country: number, n: number, inBattle: Set<number>): Unit[] {
  neighbors(world.map, n, nb6);
  const out: Unit[] = [];
  for (const h of [...nb6]) {
    if (h < 0 || world.map.hex.controller[h] !== country) continue;
    for (const id of occ.get(h)) {
      const u = world.units.get(id)!;
      if (u.country !== country || !u.delegate || u.delegate.state !== 'task' || inBattle.has(u.id)) continue;
      if (u.org < rules.ai.retreatOrg * 2 || u.regroupUntil > world.tick) continue;
      out.push(u);
    }
  }
  return out.sort((a, b) => a.id - b.id);
}

/** 担当の範囲 (center から 8 マス) の攻め先 (戦争している相手の支配するマスで、自国の支配するマスのとなり) */
function targetsNear(world: World, country: number, center: number, own: (h: number) => boolean): number[] {
  const hx = world.map.hex;
  const out = new Set<number>();
  const seen = new Set<number>([center]);
  let ring = [center];
  for (let d = 0; d < RANGE; d++) {
    const next: number[] = [];
    for (const h of ring) {
      neighbors(world.map, h, nb6);
      for (const x of [...nb6]) {
        if (x < 0 || seen.has(x)) continue;
        seen.add(x);
        next.push(x);
        const o = hx.controller[x];
        if (!o || o === country || !atWar(world, country, o) || !isLandHex(world, x) || !own(x)) continue;
        if (world.countries[o]?.isPlayer && (inGrace(world, country, o) || inGrace(world, o, country)))
          continue;
        neighbors(world.map, x, nb6);
        if ([...nb6].some((y) => y >= 0 && hx.controller[y] === country)) out.add(x);
      }
    }
    ring = next;
  }
  return [...out].sort((a, b) => a - b);
}

/** 国の 1 日: 任せた部隊の動く先・攻める先 (部隊の番号の順) */
export function delegateDay(world: World, country: number, inBattle: Set<number>): void {
  const mine = [...world.units.values()]
    .filter((u) => u.country === country && u.delegate)
    .sort((a, b) => a.id - b.id);
  if (!mine.length) return;
  const occ = new Occupancy(world);
  const away = !!world.stage3?.nations[country]?.away;
  const c = world.countries[country];
  let attacks = 0;
  for (const u of mine) {
    const d = u.delegate!;
    if (d.state !== 'task' || inBattle.has(u.id) || u.order.kind === 'attack') continue;
    let kind = d.kind;
    if (kind === 'push' && away) kind = 'hold';
    if (kind === 'advance') {
      if (u.hex === d.hex) {
        d.kind = 'hold';
        d.home = u.hex;
        continue;
      }
      if (u.order.kind === 'move' && u.order.target === d.hex) {
        const next = u.path[0];
        const o = next !== undefined ? world.map.hex.controller[next] : 0;
        if (
          o &&
          o !== country &&
          atWar(world, country, o) &&
          estimateAttack(world, occ, [u], next) < ADVANCE_RATIO
        ) {
          orderUnit(world, u, 'hold', -1); // 比 1.2 未満: となりで待つ (次の日にまた道をさがす)
        }
        continue;
      }
      d.planned = d.hex;
      orderUnit(world, u, 'move', d.hex!);
      continue;
    }
    if (kind === 'claim') {
      // 空き地を取る (11/13 01:2x): 戦争していない日に、近い無主地へ歩き、通ったマスを取る
      if (c.atWarWith.length) continue;
      claimStep(world, country, u);
      continue;
    }
    if (kind === 'colonize') {
      if (c.atWarWith.length) continue;
      const t = colonizeTarget(world, country, u);
      if (t >= 0 && t !== u.hex && !(u.order.kind === 'move' && u.order.target === t)) {
        d.planned = t;
        orderUnit(world, u, 'move', t);
      }
      continue;
    }
    // hold / push: 攻め先を担当の範囲で選ぶ (hold は取られた自国のマスだけ、比 1.5)
    const center = kind === 'push' ? u.hex : d.home;
    const need = kind === 'push' ? d.boldness : RETAKE;
    const own = kind === 'push' ? () => true : (h: number) => world.map.hex.owner[h] === country;
    let best: { n: number; score: number; units: Unit[] } | null = null;
    for (const n of targetsNear(world, country, center, own)) {
      if (kind === 'push' && u.supplyFood < 500) break; // 補給が届かない所からは押さない
      const units = attackers(world, occ, country, n, inBattle);
      if (!units.includes(u)) continue;
      const ratio = estimateAttack(world, occ, units, n);
      if (ratio < need) continue;
      const score = attackScore(world, n, ratio, units);
      if (!best || score > best.score || (score === best.score && n < best.n)) best = { n, score, units };
    }
    if (best) {
      for (const v of best.units) {
        if (v.order.kind === 'attack') continue;
        v.delegate!.planned = best.n;
        orderUnit(world, v, 'attack', best.n, { path: [best.n] });
      }
      attacks++;
      continue;
    }
    // 攻め先がなければ守りの場所へ (push は いまのマスが守りの場所)
    if (kind === 'push') d.home = u.hex;
    if (u.hex !== d.home && !(u.order.kind === 'move' && u.order.target === d.home)) {
      d.planned = d.home;
      orderUnit(world, u, 'move', d.home);
    }
  }
  if (attacks && c.isPlayer)
    addLog(world, 'delegate', [country], -1, `任せた部隊、${attacks}か所で攻撃を開始。`);
}

/** 開拓の手伝いの行く先: 都市・町から 16 マス以上の、国境のとなりの無主地 (12 章の点数、取らないマスは除く) */
function colonizeTarget(world: World, country: number, u: Unit): number {
  const hx = world.map.hex;
  const a = autoColonizeOf(world, country);
  if (hx.owner[u.hex] === 0 && hx.controller[u.hex] === 0) return u.hex; // いま無主地の上: 自国になるまで待つ
  let best = -1;
  let bs = -Infinity;
  const seen = new Set<number>();
  for (const cid of [...world.map.chunks.keys()].sort((x, y) => x - y)) {
    if (distance(world.map, (cid << 10) + 312, u.hex) > 40) continue;
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== country) continue;
      neighbors(world.map, h, nb6);
      for (const n of [...nb6]) {
        if (n < 0 || seen.has(n) || hx.owner[n] !== 0 || hx.controller[n] !== 0 || !isLandHex(world, n))
          continue;
        seen.add(n);
        if (!claimable(world, country, n) || avoidHex(world, country, n)) continue; // 11/13: 都市・町から 16 マスの制限はやめた
        const s = colonizeScore(world, country, n, a.policy, a.mark);
        if (s > bs || (s === bs && n < best)) {
          bs = s;
          best = n;
        }
      }
    }
  }
  return best;
}

/** 携行が 10 日分を切ったか / 満ちたか (糧食で見る) */
function carryLow(u: Unit, days: number): boolean {
  const need = unitNeeds(u.type)[0];
  return need > 0 && (u.carry?.food ?? need * 20) < need * days;
}

/** 空き地を取る 1 日の判断 (行く先はゲーム 1 日に 1 回決め直す) */
function claimStep(world: World, country: number, u: Unit): void {
  const d = u.delegate!;
  const hx = world.map.hex;
  // 携行が少ないので補給に戻る (末端の届く割合 50% 以上のいちばん近い自国のマス)。満ちたら続ける
  if (d.note === '携行が少ないので補給に戻る' ? carryLow(u, 20) : carryLow(u, 10)) {
    d.note = '携行が少ないので補給に戻る';
    if (hx.controller[u.hex] === country && world.supply[u.hex] >= 50) return;
    const back = nearest(
      world,
      u.hex,
      (h) => hx.controller[h] === country && hx.owner[h] === country && world.supply[h] >= 50,
    );
    if (back >= 0 && !(u.order.kind === 'move' && u.order.target === back)) orderUnit(world, u, 'move', back);
    return;
  }
  const t = walkClaimToday(world, country);
  if (t.count >= t.cap) {
    d.note = `今日の上限 ${t.count}/${t.cap}、待つ`;
    return;
  }
  const a = autoColonizeOf(world, country);
  // 近い順 (マスの数) → 地形・食料・産地の点 → マスの番号
  const { hex: best, dist: bd } = nearestClaim(world, country, u.hex, (h) =>
    colonizeScore(world, country, h, a.policy, a.mark),
  );
  if (best < 0) {
    d.kind = 'hold';
    d.home = u.hex;
    d.note = undefined;
    orderUnit(world, u, 'hold', -1);
    return;
  }
  d.note = `${bd} マス先の空き地へ`;
  d.planned = best;
  if (!(u.order.kind === 'move' && u.order.target === best)) orderUnit(world, u, 'move', best);
}

/** from からいちばん近い取れる空き地 (同じ近さは score の高い順 → マスの番号)。なければ -1 */
/**
 * 取れるマスか (claimable かつ avoidHex でない) の覚え。11/19「重さの原因探して」: 部隊ごとに 25 マスの輪 (約 2,000 マス) を見るたび、
 * 敵の部隊のまわりを数え直していた。命令を出すだけの間 (マスの持ち主・部隊の場所・戦場は変わらない) は使い回す
 */
type ClaimMemo = { ctx: AvoidCtx; ok: Map<number, boolean> };
function claimMemo(world: World, country: number): ClaimMemo {
  return { ctx: avoidCtx(world, country), ok: new Map() };
}

function nearestClaim(
  world: World,
  country: number,
  from: number,
  score: (h: number) => number,
  memo: ClaimMemo = claimMemo(world, country),
): { hex: number; dist: number } {
  let best = -1;
  let bd = Infinity;
  let bs = -Infinity;
  for (const h of ringsFrom(world, from, 25)) {
    const dd = distance(world.map, from, h);
    if (dd > bd) break;
    let ok = memo.ok.get(h);
    if (ok === undefined)
      memo.ok.set(h, (ok = claimable(world, country, h) && !avoidHex(world, country, h, memo.ctx)));
    if (!ok) continue;
    const sc = score(h);
    if (dd < bd || sc > bs || (sc === bs && h < best)) {
      bd = dd;
      bs = sc;
      best = h;
    }
  }
  return { hex: best, dist: bd };
}

/** h から近い順のマス (r マスまで。同じ近さは番号の小さい順) */
function ringsFrom(world: World, h: number, r: number): number[] {
  const out: number[] = [h];
  const seen = new Set<number>([h]);
  let ring = [h];
  for (let k = 0; k < r && ring.length; k++) {
    const next: number[] = [];
    for (const x of ring) {
      neighbors(world.map, x, nb6);
      for (const y of nb6)
        if (y >= 0 && !seen.has(y)) {
          seen.add(y);
          next.push(y);
        }
    }
    next.sort((a, b) => a - b);
    out.push(...next);
    ring = next;
  }
  return out;
}

function nearest(world: World, from: number, ok: (h: number) => boolean): number {
  for (const h of ringsFrom(world, from, 30)) if (ok(h) && isLandHex(world, h)) return h;
  return -1;
}

/**
 * コンピューターの国の歩いて取る (11/13 01:4x 設計部 22aa827、14 章): 首都の 4 師団を除き、近い国がない国は全部、
 * 近い国ができたら半分 (切り上げ)、戦争中は 0。速い部隊から (速さの大きい順 → 番号の小さい順)。
 * 行く先は任務 claim と同じ (いちばん近い空き地、携行 10 日分を切ったら補給に戻る)。同じ近さの中は、
 * 攻めっ気 7 以上 → いちばん近いほかの国の首都の方、ほか → 本土のまとまり (自国のとなりの数) の多い方
 */
export function aiWalkClaimDay(world: World, country: number, inBattle: Set<number>): void {
  const c = world.countries[country];
  if (!c || c.isPlayer || c.atWarWith.length) return;
  const land = [...world.units.values()]
    .filter(
      (u) =>
        u.country === country &&
        !u.atSea &&
        unitDef(u).domain === 'land' &&
        !inBattle.has(u.id) &&
        !u.delegate,
    )
    .sort((a, b) => a.id - b.id);
  const atCap = land.filter((u) => u.hex === c.capital).slice(0, 4);
  const rest = land
    .filter((u) => !atCap.includes(u))
    .sort((a, b) => unitDef(b).speed - unitDef(a).speed || a.id - b.id);
  const n = nearCountries(world, country).length ? Math.ceil(rest.length / 2) : rest.length;
  const t = walkClaimToday(world, country);
  if (t.count >= t.cap) return;
  const hx = world.map.hex;
  // 同じ近さの中の順
  let toward = -1;
  if (c.personality.aggression >= 7) {
    let bd = Infinity;
    for (const o of world.countries)
      if (o && o.alive && !o.rebel && o.id !== country && o.capital >= 0) {
        const d = distance(world.map, c.capital, o.capital);
        if (d < bd) {
          bd = d;
          toward = o.capital;
        }
      }
  }
  const tie = (h: number) => {
    if (toward >= 0) return -distance(world.map, h, toward);
    neighbors(world.map, h, nb6);
    let k = 0;
    for (const x of nb6) if (x >= 0 && hx.owner[x] === country) k++;
    return k;
  };
  let memo: ClaimMemo | undefined;
  for (const u of rest.slice(0, n)) {
    const need = unitNeeds(u.type)[0];
    const low = need > 0 && (u.carry?.food ?? need * 20) < need * (u.walkTarget === -2 ? 20 : 10);
    if (low) {
      // 携行が少ないので補給に戻る (満ちるまで。walkTarget = -2 は戻っている印)
      u.walkTarget = -2;
      if (hx.controller[u.hex] === country && world.supply[u.hex] >= 50) continue;
      const back = nearest(
        world,
        u.hex,
        (h) => hx.controller[h] === country && hx.owner[h] === country && world.supply[h] >= 50,
      );
      if (back >= 0 && !(u.order.kind === 'move' && u.order.target === back))
        orderUnit(world, u, 'move', back);
      continue;
    }
    delete u.walkTarget;
    const { hex: goal } = nearestClaim(world, country, u.hex, tie, (memo ??= claimMemo(world, country)));
    if (goal >= 0 && goal !== u.hex && !(u.order.kind === 'move' && u.order.target === goal))
      orderUnit(world, u, 'move', goal);
  }
}

/** 画面へ: 任せた部隊のいまの様子の 1 行 */
export function delegateStatus(world: World, u: Unit): string {
  const d = u.delegate;
  if (!d) return '';
  if (d.state === 'paused') return '手での命令を実行中。済めば任務に戻る';
  if (d.state === 'falling') return '損耗のため後退中';
  const name = {
    hold: '守る',
    push: '押す',
    advance: '目標まで攻める',
    colonize: '開拓の手伝い',
    claim: '空き地を取る',
  }[d.kind];
  if (d.kind === 'claim') {
    if (d.note) return `${name}: ${d.note}`;
  }
  if (u.order.kind === 'attack') return `${name}: 攻撃中`;
  if (u.order.kind === 'move') return `${name}: 移動中`;
  return `${name}: 待機`;
}
