// 移動と道さがし (STAGE1 S1-08)。
// - 1 マス進むのに要る量 = 移動の重さ × 24。毎刻み、部隊の速さ (平地のマス/日 × 1000) ずつたまる
//   → 平地の歩兵は 24 刻みで 1 マス、道路なら 12 刻み、山は 72 刻み (3 日)
// - 鉄道: 戦っていない部隊が自国の鉄道の上を進むとき 1 日 20 マス
// - 1 マスの幅の合計 12 まで。いっぱいなら手前で待つ。待ちの順番は部隊の番号の小さい順
import { exercisePass } from './exercise';
import { infraRule, plain, riverRule, unitDefs } from '@game/data';
import { distance, neighbors, opposite, riverEdgeSize } from './hex';
import { findPath } from './path';
import type { Unit, World } from './state';
import { Occupancy, TICKS_PER_DAY, atWar, isLandHex, isWaterHex, terrainAt, unitDef, widthAt } from './world';
import { ACT_MOVED, unitNeeds } from './logistics';
import { isGateHex, isWallHex, noteWallEntry, sameFortress, wallBlocks, wallExitOk } from './fort';
import { dmzAt, mayPass } from './diplomacy';

const MOUNTAIN = 5;

/** 部隊がこのマスに入れるか (戦争の相手のマスは、攻撃のときだけ) */
export function canEnter(world: World, country: number, h: number, attacking: boolean): boolean {
  if (!isLandHex(world, h)) return false;
  const c = world.map.hex.controller[h];
  if (world.treaties.length && dmzAt(world, country, h)) return false; // 非武装の帯 (S4-03): 道さがしで避ける
  if (c === 0 || c === country) return true;
  if (!attacking && mayPass(world, country, c)) return true; // 通行の許可 (S4-07)
  if (!attacking && world.exercises && exercisePass(world, country, c)) return true; // 共同演習の場所の国 (STAGE6 S6-04)
  return attacking && atWar(world, country, c);
}

/** 1 歩 (from → to、方向 dir) の重さ ×1000。入れなければ -1 */
export function stepCost(world: World, unitType: number, from: number, to: number, dir: number): number {
  const hx = world.map.hex;
  const t = terrainAt(world, to);
  let c = t.moveCost;
  const def = unitDefs[unitType];
  if (def.mountainBonus > 0 && hx.terrain[to] === MOUNTAIN) c = Math.floor(c / 2);
  if (hx.rails[from] & (1 << dir)) c = Math.floor((c * infraRule.railMove) / 1000);
  else if (hx.roads[from] & (1 << dir)) c = Math.floor((c * infraRule.roadMove) / 1000);
  const rs = riverEdgeSize(world.map, from, dir);
  if (rs) c += riverRule.crossMoveCost[rs];
  return c;
}

/**
 * 1 歩の重さのいちばん小さい値 (平地 1.0 × 道路・鉄道 0.5 = 500)。A* の見積もりに使う。
 * これより小さくすると調べるマスが増えて遅く、大きくすると最短でなくなる
 */
const MIN_STEP = 500;

/** 部隊の道をさがす。attackTarget のときは最後のマスだけ敵のマスでもよい */
export function planPath(
  world: World,
  u: Unit,
  target: number,
  attack: boolean,
  maxNodes = 60000,
): number[] | null {
  const country = u.country;
  return findPath(
    world.map,
    u.hex,
    target,
    (from, to, dir) => {
      if (!canEnter(world, country, to, attack && to === target)) return -1;
      // 防壁のマスは通り抜けない (23:1x): 壁から出られるのは入ってきたマスと となりの城門だけ
      if (from === u.hex ? !wallExitOk(world, u, from, to) : isWallHex(world, from) && !isGateHex(world, to))
        return -1;
      return stepCost(world, u.type, from, to, dir);
    },
    MIN_STEP,
    maxNodes,
  );
}

/** 鉄道で進めるか (自国の鉄道の線の上、戦っていない) */
function railStep(world: World, u: Unit, from: number, to: number, dir: number, inBattle: boolean): boolean {
  if (inBattle) return false;
  const hx = world.map.hex;
  return (
    (hx.rails[from] & (1 << dir)) !== 0 &&
    passable(world, u.country, hx.controller[from]) &&
    passable(world, u.country, hx.controller[to])
  );
}

/** 鉄道でたどれる持ち主: 自国と通行の許可をもらった国 (S4-07。相手が戦っている敵の支配するマスは、許可の国の支配ではないので通れない) */
function passable(world: World, country: number, c: number): boolean {
  return c === country || (c !== 0 && mayPass(world, country, c));
}

export type MoveHooks = {
  /** 部隊が新しいマスに入った (占領の判断などに) */
  entered(u: Unit, from: number, to: number): void;
  /** 敵のいるマスへ進もうとした (戦いを始める) */
  bump(u: Unit, target: number): void;
  /** 部隊が戦いに加わっているか */
  inBattle(u: Unit): boolean;
};

/** 1 刻みぶんの移動。部隊の番号の小さい順 */
export function moveUnits(world: World, occ: Occupancy, hooks: MoveHooks): void {
  const maxW = plain.maxWidthPerHex;
  for (const u of world.units.values()) {
    const ord = u.order;
    if (ord.kind !== 'move' && ord.kind !== 'attack' && ord.kind !== 'sea') continue;
    if (u.path.length === 0) {
      if (ord.kind === 'move' || ord.kind === 'sea') u.order = { kind: 'idle' };
      continue;
    }
    const busy = hooks.inBattle(u);
    if (busy && !u.atSea) continue;
    // 海の上は 1 刻みに何マスも進める
    for (let guard = 0; guard < 8 && u.path.length > 0; guard++) {
      const next = u.path[0];
      const dir = dirBetween(world, u.hex, next);
      if (dir < 0) {
        u.path = [];
        break;
      }
      const side = sideAt(world, occ, next);
      if (side !== 0 && side !== u.country) {
        // 敵がいる: 攻撃の命令 (または上陸) なら戦いへ、そうでなければ止まる
        if (
          atWar(world, u.country, side) &&
          (ord.kind === 'attack' || ord.kind === 'sea') &&
          u.path.length === 1
        ) {
          hooks.bump(u, next);
        } else {
          u.path = [];
          u.order = { kind: 'idle' };
        }
        break;
      }
      // 防壁 (S2-05): 壊すまで入れない。攻撃の命令ならそのマスで戦い (壁を削る)、上陸は止める
      if (wallBlocks(world, u.country, next)) {
        if (ord.kind === 'attack' && !u.atSea && u.path.length === 1) hooks.bump(u, next);
        else {
          u.path = [];
          u.order = { kind: 'idle' };
        }
        break;
      }
      // 味方の防壁から出られるのは入ってきたマスと となりの城門だけ (23:1x)
      if (!u.atSea && !wallExitOk(world, u, u.hex, next)) {
        u.path = [];
        u.order = { kind: 'idle' };
        break;
      }
      const landing = u.atSea && isLandHex(world, next);
      if (!u.atSea || landing) {
        if (!canEnter(world, u.country, next, ord.kind === 'attack' || landing)) {
          u.path = [];
          u.order = { kind: 'idle' };
          break;
        }
        if (widthAt(world, occ, next) + unitDef(u).width > maxW) break; // いっぱい: 待つ
      }
      let need: number;
      let gain: number;
      let rail = false;
      if (u.atSea && !landing) {
        need = 1000 * TICKS_PER_DAY;
        gain = plain.seaHexesPerDay * 1000 * plain.moveSpeedMul;
      } else if ((rail = railStep(world, u, u.hex, next, dir, busy))) {
        need = 1000 * TICKS_PER_DAY;
        gain = plain.railHexesPerDay * 1000 * plain.moveSpeedMul;
      } else {
        need = stepCost(world, u.type, u.hex, next, dir) * TICKS_PER_DAY;
        gain = unitDef(u).speed * plain.moveSpeedMul; // 速さの倍率 6 (21:54 は 3、11/19 ユーザーが世界を ×2 にしたので 2 倍)
      }
      // 運ぶ形の補給 (S2-06): 車両の部隊は 速さ × 燃料の足り具合 (0 なら動けない)。動いた日は燃料を使う
      if (world.logistics && !u.atSea && unitNeeds(u.type)[1] > 0)
        gain = Math.floor((gain * u.supplyFuel) / 1000);
      if (gain <= 0) break;
      u.act = (u.act ?? 0) | ACT_MOVED;
      if (guard === 0) u.moveProgress += gain;
      if (u.moveProgress < need) break;
      u.moveProgress -= need;
      const from = u.hex;
      occ.move(u.id, from, next);
      u.hex = next;
      noteWallEntry(world, u, from, next);
      u.path.shift();
      u.stillTicks = 0;
      if (!sameFortress(world, from, next)) u.entrench = 0; // 大要塞の 4 マスの中は掘り込みが消えない (22:48)
      if (landing) u.atSea = false;
      hooks.entered(u, from, next);
      if (!u.atSea && !rail) break; // 陸は 1 刻みに 1 マスまで (鉄道移動と海は 1 刻みに 8 マスまで。11/19 速さ 2 倍で 4 → 8)
    }
    if (u.path.length === 0) {
      u.moveProgress = 0;
      if (u.order.kind === 'move' || u.order.kind === 'sea') u.order = { kind: 'idle' };
      if (u.order.kind === 'attack' && u.hex === u.order.target) u.order = { kind: 'idle' };
    }
  }
}

function sideAt(world: World, occ: Occupancy, h: number): number {
  for (const id of occ.get(h)) {
    const v = world.units.get(id);
    if (v && !v.atSea) return v.country;
  }
  return 0;
}

const nbCache = new Int32Array(6);
function dirBetween(world: World, a: number, b: number): number {
  neighbors(world.map, a, nbCache);
  for (let d = 0; d < 6; d++) if (nbCache[d] === b) return d;
  return -1;
}

/** マスが海に面しているか */
export function isCoastal(world: World, h: number): boolean {
  neighbors(world.map, h, nbCache);
  for (let d = 0; d < 6; d++) if (nbCache[d] >= 0 && isWaterHex(world, nbCache[d])) return true;
  return false;
}

export { distance, opposite };

/** 部隊の「次のマスまでの進み具合」0〜1000 (画面で札を動かす用。鉄道・海・地形の重さを正しく使う) */
export function moveFraction(world: World, u: Unit): number {
  if (u.path.length === 0) return 0;
  const next = u.path[0];
  const dir = dirBetween(world, u.hex, next);
  if (dir < 0) return 0;
  const landing = u.atSea && isLandHex(world, next);
  let need: number;
  if ((u.atSea && !landing) || railStep(world, u, u.hex, next, dir, false)) need = 1000 * TICKS_PER_DAY;
  else need = stepCost(world, u.type, u.hex, next, dir) * TICKS_PER_DAY;
  return need > 0 ? Math.min(1000, Math.floor((u.moveProgress * 1000) / need)) : 0;
}
