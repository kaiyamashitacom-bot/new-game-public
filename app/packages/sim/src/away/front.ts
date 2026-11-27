// 段階 3a: 留守の指示・作戦の線・コンピューターの守りで使う共通の部品 (サーバー部)。
// - frontScan: 戦争の相手と接する自国のマスと、その脅威 (14 章の守りの点数 = となりの敵の幅 + 1)
// - advanceStep: 目標のマスへ 1 日ぶん進める。途中の敵のマスは比 (×1000) 以上のときだけ攻め、下回るとその手前で待つ
import { unitDefs } from '@game/data';
import { estimateAttack } from '../combat';
import { distance, neighbors } from '../hex';
import { canEnter, stepCost } from '../move';
import { findPath } from '../path';
import type { Unit, World } from '../state';
import { Occupancy, atWar, chunksControlledBy, isLandHex } from '../world';

const nb = new Int32Array(6);
const MIN_STEP = 500;
export const PATH_NODES = 6000;
/** 「目標へ進む」で途中の敵のマスを攻める比 (STAGE3「3a の詰め」・13 章の「目標まで攻める」と同じ 1.2) */
export const ADVANCE_RATIO = 1200;

export type FrontScan = {
  /** 戦争の相手と接する自国のマス → 脅威 */
  front: Map<number, number>;
  /** 自国の正式な領土で敵が支配するマス (取り返す候補) */
  retake: Set<number>;
};

export function frontScan(world: World, occ: Occupancy, country: number): FrontScan {
  const hx = world.map.hex;
  const front = new Map<number, number>();
  const retake = new Set<number>();
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== country) continue;
      neighbors(world.map, h, nb);
      let threat = 0;
      let war = false;
      for (let d = 0; d < 6; d++) {
        const x = nb[d];
        if (x < 0 || !isLandHex(world, x)) continue;
        const o = hx.controller[x];
        if (o === 0 || o === country || !atWar(world, country, o)) continue;
        war = true;
        if (hx.owner[x] === country) retake.add(x);
        for (const id of occ.get(x)) {
          const v = world.units.get(id)!;
          if (v.country === o) threat += unitDefs[v.type].width;
        }
      }
      if (war) front.set(h, threat + 1);
    }
  return { front, retake };
}

/** 敵 (戦争の相手) のマスも通れるものとした道 (from を含まない)。見つからなければ null */
function freePath(world: World, u: Unit, goal: number): number[] | null {
  const country = u.country;
  return findPath(
    world.map,
    u.hex,
    goal,
    (_from, to, dir) => (canEnter(world, country, to, true) ? stepCost(world, u.type, _from, to, dir) : -1),
    MIN_STEP,
    PATH_NODES,
  );
}

function enemyLand(world: World, country: number, h: number): boolean {
  const o = world.map.hex.controller[h];
  return o !== 0 && o !== country && atWar(world, country, o);
}

function enemyUnitsAt(world: World, occ: Occupancy, country: number, h: number): boolean {
  for (const id of occ.get(h)) {
    const v = world.units.get(id)!;
    if (v.country !== country && !v.atSea && atWar(world, country, v.country)) return true;
  }
  return false;
}

function enemyAt(world: World, occ: Occupancy, country: number, h: number): boolean {
  return enemyLand(world, country, h) || enemyUnitsAt(world, occ, country, h);
}

export type AdvanceResult = 'arrived' | 'moving' | 'attacking' | 'waiting' | 'blocked';

/**
 * 目標 goal へ 1 日ぶん進める。group = いっしょに攻める部隊 (同じマスにいて同じ目標を持つもの。u を含む)。
 * order(u, kind, to, path?) は道さがしの数を数える側の関数 (false = 今日はもう数が尽きた)。
 */
export function advanceStep(
  world: World,
  occ: Occupancy,
  u: Unit,
  goal: number,
  group: Unit[],
  ratio: number,
  order: (u: Unit, kind: 'move' | 'attack' | 'hold', to: number, path?: number[]) => boolean,
): AdvanceResult {
  if (u.hex === goal) return 'arrived';
  // もう同じ攻めに向かっている部隊はそのまま
  if (u.order.kind === 'attack' && u.path.length > 0) return 'attacking';
  const p = freePath(world, u, goal);
  if (!p || !p.length) return 'blocked';
  const k = p.findIndex((h) => enemyAt(world, occ, u.country, h));
  if (k < 0) {
    if (u.order.kind === 'move' && u.order.target === goal) return 'moving';
    return order(u, 'move', goal) ? 'moving' : 'blocked';
  }
  if (k > 0) {
    const to = p[k - 1];
    if (u.order.kind === 'move' && u.order.target === to) return 'moving';
    return order(u, 'move', to) ? 'moving' : 'blocked';
  }
  const x = p[0];
  // となりが敵の部隊のいない敵のマス: 部隊のいない敵のマスが続く所まで、まとめて進む
  if (!enemyUnitsAt(world, occ, u.country, x) && enemyLand(world, u.country, x)) {
    let j = 0;
    while (
      j + 1 < p.length &&
      enemyLand(world, u.country, p[j + 1]) &&
      !enemyUnitsAt(world, occ, u.country, p[j + 1])
    )
      j++;
    return order(u, 'attack', p[j], p.slice(0, j + 1)) ? 'attacking' : 'blocked';
  }
  // となりに敵の部隊: 比を見て攻めるか待つ
  const units = group.filter((v) => v.hex === u.hex && v.regroupUntil <= world.tick);
  if (units.length && estimateAttack(world, occ, units, x) >= ratio) {
    for (const v of units) order(v, 'attack', x, [x]);
    return 'attacking';
  }
  if (u.order.kind !== 'hold') order(u, 'hold', -1);
  return 'waiting';
}

/** 線 line の上に部隊を並べる (14 章の守りの点数 = 脅威の高いマスから。同じなら線の順)。部隊 → 並ぶマス */
export function lineSlots(
  world: World,
  units: Unit[],
  line: number[],
  threat: Map<number, number>,
): Map<number, number> {
  const out = new Map<number, number>();
  const hs = [...new Set(line)];
  if (!hs.length || !units.length) return out;
  const order = hs
    .map((h, i) => ({ h, i, t: threat.get(h) ?? 0 }))
    .sort((a, b) => b.t - a.t || a.i - b.i)
    .map((x) => x.h);
  // 数が足りるなら全部のマスに 1 つ、残りは脅威の順にくり返す
  const slots: number[] = [];
  for (let k = 0; k < units.length; k++) slots.push(order[k % order.length]);
  // 近い順に割り当てる (部隊の番号の順)
  const left = [...units].sort((a, b) => a.id - b.id);
  const rest: Unit[] = [];
  for (const u of left) {
    // 向かっている先 (動いている間) か、いまいるマスのスロットを先に取る (毎日並べ直しても行き先が揺れない)
    const goal =
      (u.order.kind === 'move' || u.order.kind === 'attack') && u.path.length ? u.order.target : u.hex;
    const k = slots.indexOf(goal);
    if (k >= 0) {
      slots.splice(k, 1);
      out.set(u.id, goal);
    } else rest.push(u);
  }
  for (const u of rest) {
    let bi = 0;
    let bd = Infinity;
    for (let k = 0; k < slots.length; k++) {
      const d = distance(world.map, u.hex, slots[k]);
      if (d < bd) {
        bd = d;
        bi = k;
      }
    }
    out.set(u.id, slots.splice(bi, 1)[0]);
  }
  return out;
}
