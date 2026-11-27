// 海の部隊 (S2-22、GAME_RULES 5 章「海の部隊」・6 章「海の戦い」「海の戦いの 1 刻みの計算」・7-2 の海の道)。
// - 艦は world.b2.ships (陸の部隊とは別)。海のマス (深い海・浅い海。嵐・氷原は通れない) を進む。速さ × 3 マス/日
// - 海戦: 同じかとなりのマスにいる、戦争している国どうしの艦の集まりごと。見えている相手だけ撃てる
//   探知 = 最大値 + (隻数 − 1) × 1 (最大 +5) + レーダー。潜水艦の隠密は深い海 × 1.25・浅い海 × 0.75
//   打撃 = 対艦 (潜水艦へは対潜) × 兵力 %、防御の割合で分ける (潜水艦は輸送船団を先に)。装甲 1 点差 −3% (最大 −50%)
//   兵力の減り = 6 × 受けた ÷ 防御 (%/刻み)。30% 未満で港へ (自分より速い敵に 2 日追われ、その打撃の半分を受ける)。0 で沈む
// - 輸送船団: 陸の部隊を幅 4 まで積む (loadShip)。浅い海のマスから、となりの陸へ上陸 (landShip)。沈むと積んだ部隊も失う
// - 海の道 (7-2): 11/16 から港と港を結ぶ線ごと (sealanes.ts)。線の上の敵の軍艦で細る・切れる。自国の駆逐艦・輸送船団の護衛 1 つが 1 隻を打ち消す
// - 制海 (S6-01、seacontrol.ts): 上陸は浅い海の区画の制海 300 から。陸の部隊を載せた輸送船団は制海 200 未満の区画へ入れない
//   (入っている区画で下がったら いちばん近い自国の港へ)。空の輸送船団はその区画で速さ × 0.5
import { TERRAIN, plain, unitDefs, type UnitDef } from '@game/data';
import type { World } from './state';
import { b2, type Ship } from './state2b';
import { chunkOf, distance, neighbors } from './hex';
import { defOf } from './models';
import { techEffect } from './research';
import { addLog, atWar, chunksControlledBy, countryName, isWaterHex, TICKS_PER_DAY } from './world';
import { isPortHex, waterNextTo } from './production2b';
import type { Changes } from './occupy';
import { creditSunk } from './diplomacy';
import {
  EMPTY_CONVOY_SLOW,
  SEA_LANDING_MIN,
  SEA_TRANSPORT_MIN,
  seaControl,
  seaControlTick,
} from './seacontrol';

const nb6 = new Int32Array(6);
export const RETREAT_AT = 30000;
const LOSS_K = 6;
const ARMOR_STEP = 30; // ‰ / 点
const CHASE_TICKS = 48;

export function shipDef(world: World, s: Ship): UnitDef {
  return defOf(world, s.type, s.model);
}
export const seaOf = (world: World, s: Ship) => shipDef(world, s).sea!;

/** 艦が通れる海のマス (深い海・浅い海) */
export function sailable(world: World, h: number): boolean {
  const t = world.map.hex.terrain[h];
  return h >= 0 && (t === TERRAIN.deepSea || t === TERRAIN.shallowSea);
}

/** 海の道さがし (幅優先、マスの番号の小さい順にとなりを見る)。届かなければ null */
export function seaPath(world: World, from: number, to: number, limit = 40_000): number[] | null {
  if (from === to) return [];
  if (!sailable(world, to)) return null;
  const prev = new Map<number, number>([[from, -1]]);
  let q = [from];
  let seen = 0;
  while (q.length && seen < limit) {
    const next: number[] = [];
    for (const h of q) {
      neighbors(world.map, h, nb6);
      // 湖 (flags bit2) の船は湖の中だけ、外の海の船は湖へ入れない
      const lake = world.map.hex.flags[h] & 4;
      const ns = [...nb6]
        .filter((x) => x >= 0 && !prev.has(x) && sailable(world, x) && (world.map.hex.flags[x] & 4) === lake)
        .sort((a, b) => a - b);
      for (const x of ns) {
        prev.set(x, h);
        seen++;
        if (x === to) {
          const path: number[] = [];
          for (let y = to; y !== from; y = prev.get(y)!) path.push(y);
          return path.reverse();
        }
        next.push(x);
      }
    }
    q = next;
  }
  return null;
}

/** 艦を動かす命令 (shipMove)。退いている艦は動かせない */
export function orderShipMove(
  world: World,
  country: number,
  ids: number[],
  target: number,
): { id: number; reason: string }[] {
  const out: { id: number; reason: string }[] = [];
  for (const id of ids) {
    const s = b2(world).ships.find((x) => x.id === id);
    if (!s || s.country !== country) {
      out.push({ id, reason: '自国の艦ではない' });
      continue;
    }
    if (s.retreating) {
      out.push({ id, reason: '港へ退いている' });
      continue;
    }
    const p = seaPath(world, s.hex, target);
    if (!p) {
      out.push({ id, reason: 'そこへは海でつながっていない' });
      continue;
    }
    // 制海 (S6-01): 陸の部隊を載せた輸送船団は、制海 200 未満の区画を通れない
    const low = loaded(world, s) ? lowZoneOn(world, s.country, p) : -1;
    if (low >= 0) {
      out.push({
        id,
        reason: `部隊を載せた船団は制海 ${SEA_TRANSPORT_MIN} 未満の海へ入れない (制海 ${low})`,
      });
      continue;
    }
    s.order = { kind: 'move', target };
    s.path = p;
  }
  return out;
}

/** 陸の部隊を載せている (輸送船団) */
function loaded(world: World, s: Ship): boolean {
  return s.cargo.some((id) => world.units.get(id)?.atSea);
}
/** 道すじ path の通る区画のうち、制海が輸送の下限より低い所の制海 (なければ -1)。命令を確かめるときは作り直した値で */
function lowZoneOn(world: World, country: number, path: number[]): number {
  seaControlTick(world);
  const seen = new Set<number>();
  for (const h of path) {
    const z = chunkOf(h);
    if (seen.has(z)) continue;
    seen.add(z);
    const c = seaControl(world, z, country);
    if (c < SEA_TRANSPORT_MIN) return c;
  }
  return -1;
}

/**
 * 積める数 (11/19 ユーザー「輸送船がスタックされていたら、上限も一緒に増える」): 同じマスに重なった自国の輸送船団
 * (退いていない物) の積める数を足し合わせ、どの 1 隻にもまとめて積める。cap = 足した上限、used = その船団たちが積んでいる数
 */
export function cargoPool(world: World, ship: Ship): { cap: number; used: number } {
  let cap = 0;
  let used = 0;
  for (const x of b2(world).ships) {
    if (x.country !== ship.country || x.hex !== ship.hex) continue;
    if (x.id !== ship.id && x.retreating) continue;
    const c = seaOf(world, x).cargo ?? 0;
    if (!c) continue;
    cap += c;
    used += x.cargo.filter((id) => world.units.get(id)?.atSea).length;
  }
  return { cap, used };
}

/** 輸送船団に陸の部隊を積む (となりの陸のマスの、自国の戦っていない部隊。重なった輸送船団の分だけ多く積める) */
export function orderLoad(
  world: World,
  country: number,
  shipId: number,
  unitIds: number[],
  inBattle: Set<number>,
): string | null {
  const s = b2(world).ships.find((x) => x.id === shipId);
  if (!s || s.country !== country) return '自国の艦ではない';
  const cargo = seaOf(world, s).cargo ?? 0;
  if (!cargo) return '輸送船団だけが部隊を積める';
  // 積める数は部隊の数 (11/14 ユーザー「輸送団の容量を10部隊」。前は幅 4 = 歩兵 2 つ)。重なった輸送船団の分を足す (11/19)
  const pool = cargoPool(world, s);
  let n = pool.used;
  neighbors(world.map, s.hex, nb6);
  const near = new Set([...nb6].filter((x) => x >= 0));
  for (const id of unitIds) {
    const u = world.units.get(id);
    if (!u || u.country !== country || u.atSea) return 'その部隊は積めない';
    if (!near.has(u.hex)) return '艦のとなりのマスの部隊だけ';
    if (inBattle.has(id)) return '戦っている部隊は積めない';
    if (++n > pool.cap) return `積めるのは ${pool.cap} 部隊まで`;
  }
  for (const id of unitIds) {
    const u = world.units.get(id)!;
    u.atSea = true;
    u.hex = s.hex;
    u.order = { kind: 'idle' };
    u.path = [];
    s.cargo.push(id);
  }
  return null;
}

/** 上陸 (landShip): 浅い海のマスから、となりの陸のマスへだけ。積んだ部隊がそのマスへ渡る (敵がいれば上陸の戦い) */
export function orderLand(world: World, country: number, shipId: number, target: number): string | null {
  const s = b2(world).ships.find((x) => x.id === shipId);
  if (!s || s.country !== country) return '自国の艦ではない';
  if (!s.cargo.length) return '積んでいる部隊がない';
  if (world.map.hex.terrain[s.hex] !== TERRAIN.shallowSea) return '上陸は浅い海のマスからだけ';
  if (distance(world.map, s.hex, target) !== 1 || isWaterHex(world, target))
    return 'となりの陸のマスへだけ上陸できる';
  // 制海 (S6-01): 上陸する浅い海の区画の制海が 300 未満なら断る
  seaControlTick(world);
  const sc = seaControl(world, chunkOf(s.hex), country);
  if (sc < SEA_LANDING_MIN) return `この海の制海 ${sc} では上陸できない (${SEA_LANDING_MIN} から)`;
  for (const id of s.cargo) {
    const u = world.units.get(id);
    if (!u) continue;
    u.hex = s.hex;
    u.atSea = true;
    u.order = { kind: 'sea', target };
    u.path = [target];
    u.moveProgress = 0;
  }
  // 部隊は陸に上がるまで積み荷に残る (11/16「上陸しようとすると海の上で動けなくなる」)。上陸がうまくいかなければ船に乗ったまま
  // (もう一度上陸を命じられる)。陸に上がった部隊は landing.ts の pruneCargo が外す
  addLog(world, 'landing', [country], target, `${countryName(world, country)}の部隊、上陸を開始。`);
  return null;
}

// ---------------------------------------------------------------- 1 刻み
/** 艦の 1 刻み: 移動 → 海戦 → 退く・沈む (tick.ts の戦いのあと) */
export function navalTick(world: World, ch: Changes): void {
  const s = world.b2;
  if (!s || !s.ships.length) return;
  moveShips(world, ch);
  convoysBack(world);
  seaBattles(world, ch);
}

function moveShips(world: World, ch: Changes): void {
  const s = b2(world);
  for (const sh of s.ships) {
    if (sh.order.kind === 'idle' || !sh.path.length) continue;
    const sea = seaOf(world, sh);
    let step = Math.floor((sea.speed * 1000 * plain.moveSpeedMul) / TICKS_PER_DAY);
    // 制海 (S6-01): 輸送船団だけ見る。空の船団は制海 200 未満の区画で速さ × 0.5、載せた船団は そういう区画へ入らない
    const convoy = (sea.cargo ?? 0) > 0;
    const full = convoy && loaded(world, sh);
    if (convoy && !full && seaControl(world, chunkOf(sh.hex), sh.country) < SEA_TRANSPORT_MIN)
      step = Math.floor((step * EMPTY_CONVOY_SLOW) / 1000);
    sh.moveProgress += step;
    while (sh.moveProgress >= 1000 && sh.path.length) {
      const next = sh.path[0];
      if (!sailable(world, next)) {
        sh.path = [];
        break;
      }
      if (
        full &&
        sh.order.kind === 'move' &&
        chunkOf(next) !== chunkOf(sh.hex) &&
        seaControl(world, chunkOf(next), sh.country) < SEA_TRANSPORT_MIN
      ) {
        sh.path = [];
        break;
      }
      sh.moveProgress -= 1000;
      ch.chunks.add(chunkOf(sh.hex));
      sh.hex = sh.path.shift()!;
      ch.chunks.add(chunkOf(sh.hex));
      for (const id of sh.cargo) {
        const u = world.units.get(id);
        if (u) u.hex = sh.hex;
      }
    }
    if (!sh.path.length) {
      sh.moveProgress = 0;
      if (sh.retreating && inPort(world, sh)) sh.retreating = false;
      sh.order = { kind: 'idle' };
    }
  }
}

/**
 * 制海 (S6-01): 陸の部隊を載せた輸送船団が、制海 200 未満の区画にいる (入ったあとで下がった) → いちばん近い自国の港へ戻る。
 * もう港へ向かっている船団・上陸の途中の船団 (部隊が陸へ向かっている) はそのまま
 */
function convoysBack(world: World): void {
  for (const sh of b2(world).ships) {
    if (sh.retreating || sh.order.kind === 'port' || !(seaOf(world, sh).cargo ?? 0) || !loaded(world, sh))
      continue;
    if (sh.cargo.some((id) => world.units.get(id)?.order.kind === 'sea')) continue;
    if (seaControl(world, chunkOf(sh.hex), sh.country) >= SEA_TRANSPORT_MIN) continue;
    const port = nearestPortWater(world, sh);
    if (port < 0 || port === sh.hex) continue;
    const p = seaPath(world, sh.hex, port);
    if (!p) continue;
    sh.order = { kind: 'port', target: port };
    sh.path = p;
    sh.moveProgress = 0;
  }
}

/** 艦が自国の港のとなりにいるか */
export function inPort(world: World, sh: Ship): boolean {
  neighbors(world.map, sh.hex, nb6);
  for (let d = 0; d < 6; d++) if (nb6[d] >= 0 && isPortHex(world, sh.country, nb6[d])) return true;
  return false;
}

/** 国 country から見た、艦 t の隠密 (潜水艦は深い海 × 1.25・浅い海 × 0.75) ×1000 */
function stealthOf(world: World, t: Ship): number {
  const sea = seaOf(world, t);
  const base = sea.stealth * 1000;
  if (unitDefs[t.type].key !== 'submarine') return base;
  // DQB1: 深い海 × 1.1・浅い海 × 0.75、切り捨て (整数の隠密に)
  const mul = world.map.hex.terrain[t.hex] === TERRAIN.deepSea ? 1100 : 750;
  return Math.floor((sea.stealth * mul) / 1000) * 1000;
}
/** 国の探知 ×1000 = 最大値 + (隻数 − 1) × 1 (最大 +5) + レーダー。艦の集まり ships の中で */
export function detectionOf(world: World, ships: Ship[], country: number): number {
  let max = 0;
  let n = 0;
  for (const x of ships) {
    if (x.country !== country) continue;
    n++;
    max = Math.max(max, seaOf(world, x).detection);
  }
  if (!n) return 0;
  const c = world.countries[country];
  return (max + Math.min(5, n - 1)) * 1000 + techEffect(c, 'detection');
}

/** 戦争している艦どうしが同じかとなりのマスにいる集まり (艦の番号の小さい順で決まる) */
function clusters(world: World): Ship[][] {
  const ships = b2(world).ships.filter((x) => x.strength > 0);
  const parent = ships.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const byHex = new Map<number, number[]>();
  ships.forEach((x, i) => byHex.set(x.hex, [...(byHex.get(x.hex) ?? []), i]));
  const fighting = new Set<number>();
  ships.forEach((x, i) => {
    neighbors(world.map, x.hex, nb6);
    for (const h of [x.hex, ...nb6]) {
      if (h < 0) continue;
      for (const j of byHex.get(h) ?? []) {
        if (j === i || !atWar(world, x.country, ships[j].country)) continue;
        fighting.add(i);
        fighting.add(j);
        parent[find(i)] = find(j);
      }
    }
  });
  const groups = new Map<number, Ship[]>();
  ships.forEach((x, i) => {
    if (!fighting.has(i)) return;
    const r = find(i);
    groups.set(r, [...(groups.get(r) ?? []), x]);
  });
  return [...groups.values()];
}

function seaBattles(world: World, ch: Changes): void {
  const s = b2(world);
  const loss = new Map<number, number>();
  /** 艦ごとにいちばん多く打った国 (沈めた国の戦勝の点、S4-05) */
  const hitBy = new Map<number, { c: number; d: number }>();
  for (const g of clusters(world)) {
    const countries = [...new Set(g.map((x) => x.country))].sort((a, b) => a - b);
    const det = new Map(countries.map((c) => [c, detectionOf(world, g, c)]));
    for (const a of g) {
      if (a.retreating) continue;
      const sa = seaOf(world, a);
      const isSub = unitDefs[a.type].key === 'submarine';
      // 見えている相手 (退いている艦は、自分より遅いものを追うときだけ)
      let targets = g.filter(
        (t) =>
          atWar(world, a.country, t.country) &&
          // DQB1: 水上艦はいつも見える。比べ算は潜水艦を見つけるときだけ
          (unitDefs[t.type].key !== 'submarine' || det.get(a.country)! >= stealthOf(world, t)) &&
          (!t.retreating || (t.chasedUntil > world.tick && seaOf(world, t).speed < sa.speed)),
      );
      if (isSub) {
        const conv = targets.filter((t) => (seaOf(world, t).cargo ?? 0) > 0);
        if (conv.length) targets = conv;
      }
      if (!targets.length) continue;
      const tot = targets.reduce((x, t) => x + seaOf(world, t).defense, 0);
      for (const t of targets) {
        const st = seaOf(world, t);
        const att = unitDefs[t.type].key === 'submarine' ? sa.antiSub : sa.antiShip;
        if (!att) continue;
        const arm = Math.max(500, 1000 - ARMOR_STEP * Math.max(0, st.armor - sa.armor));
        // 打撃 ×1000 = 攻め × 兵力 % × 防御の割合 × 装甲
        let dmg = Math.floor((((att * a.strength) / 100) * st.defense * arm) / tot / 1000);
        // 国の研究 (11/16 総合受付): 潜水艦が打つときは subAttack (群狼戦術ほか)、ほかの艦は surfaceAttack (射撃管制ほか)
        dmg = Math.floor(
          (dmg * (1000 + techEffect(world.countries[a.country], isSub ? 'subAttack' : 'surfaceAttack'))) /
            1000,
        );
        if (t.retreating) dmg = Math.floor(dmg / 2);
        loss.set(t.id, (loss.get(t.id) ?? 0) + Math.floor((LOSS_K * dmg * 1000) / st.defense));
        const hb = hitBy.get(t.id);
        if (!hb || dmg > hb.d) hitBy.set(t.id, { c: a.country, d: dmg });
      }
    }
  }
  if (!loss.size) return;
  const sunk: Ship[] = [];
  for (const x of s.ships) {
    const l = loss.get(x.id);
    if (!l) continue;
    x.strength = Math.max(0, x.strength - Math.floor(l / 1000));
    if (x.strength <= 0) sunk.push(x);
  }
  // 30% を切った艦は港へ (相手に自分より速い艦がいれば 2 日追われる)
  for (const x of s.ships) {
    if (x.strength <= 0 || x.retreating || x.strength >= RETREAT_AT) continue;
    x.retreating = true;
    const sp = seaOf(world, x).speed;
    const faster = s.ships.some(
      (y) =>
        y.strength >= RETREAT_AT &&
        atWar(world, x.country, y.country) &&
        distance(world.map, x.hex, y.hex) <= 1 &&
        seaOf(world, y).speed > sp,
    );
    x.chasedUntil = faster ? world.tick + CHASE_TICKS : -1;
    const port = nearestPortWater(world, x);
    const p = port >= 0 ? seaPath(world, x.hex, port) : null;
    x.order = p ? { kind: 'port', target: port } : { kind: 'idle' };
    x.path = p ?? [];
  }
  for (const x of sunk) {
    creditSunk(world, hitBy.get(x.id)?.c ?? 0, x.country, x.type);
    s.ships.splice(s.ships.indexOf(x), 1);
    for (const id of x.cargo) world.units.delete(id);
    ch.chunks.add(chunkOf(x.hex));
    addLog(
      world,
      'sunk',
      [x.country],
      x.hex,
      `${countryName(world, x.country)}の${unitDefs[x.type].name}、撃沈さる。`,
    );
  }
}

/** いちばん近い自国の港のとなりの海のマス (なければ -1) */
function nearestPortWater(world: World, x: Ship): number {
  let best = -1;
  let bd = Infinity;
  const hx = world.map.hex;
  for (const cid of chunksControlledBy(world, x.country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== x.country || !isPortHex(world, x.country, h)) continue;
      for (const w of waterNextTo(world, h)) {
        if (!sailable(world, w)) continue;
        const d = distance(world.map, x.hex, w);
        if (d < bd) {
          bd = d;
          best = w;
        }
      }
    }
  return best;
}

/** 国の 1 日の艦: 港での修理 (+5%/日)・維持のお金 (生産点 × 0.01)・燃料 (動いた艦の石油) */
export function navalDay(world: World, country: number): void {
  const s = world.b2;
  if (!s) return;
  const c = world.countries[country];
  for (const x of s.ships) {
    if (x.country !== country) continue;
    const d = shipDef(world, x);
    c.stock.money -= d.production * 10;
    c.ledger.out.money = (c.ledger.out.money ?? 0) + d.production * 10;
    if (x.order.kind !== 'idle') c.stock.oil = Math.max(0, c.stock.oil - d.oilPerDay * 1000);
    if (!x.retreating && x.order.kind === 'idle' && inPort(world, x))
      x.strength = Math.min(100000, x.strength + 5000);
  }
}

/** 画面へ: 艦の一覧 (自国は全部、ほかの国は霧の中を除くのは画面 / Worker の仕事) */
export function shipsView(world: World) {
  return b2(world).ships.map((x) => ({
    id: x.id,
    country: x.country,
    unitKey: unitDefs[x.type].key,
    model: x.model,
    hex: x.hex,
    strength: Math.floor(x.strength / 1000),
    order: x.order.kind,
    target: 'target' in x.order ? x.order.target : -1,
    retreating: x.retreating,
    cargo: [...x.cargo],
    // あといくつ積めるか (重なった輸送船団の分も。輸送船団でなければ 0。11/19)
    cargoRoom: (seaOf(world, x).cargo ?? 0) ? Math.max(0, cargoPool(world, x).cap - cargoPool(world, x).used) : 0,
  }));
}
