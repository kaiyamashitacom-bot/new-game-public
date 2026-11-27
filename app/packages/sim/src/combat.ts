// 陸の戦い・退き方 (STAGE1 S1-09、GAME_RULES 6 章 18:05 改訂の「比」の形)。運なし。
// design/tools/combat_ratio.py と同じ式を 1000 倍の整数・切り捨てで計算する。
//
// 前の列: 結束 10 以上だけ。結束 30 以上 (番号順) → 30 未満 (結束の高い順、同じなら番号順)。幅に入るだけ
// 幅: 守る側 12 × 地形の幅、攻める側 (12 + 6 × (方向 − 1)、最大 24) × 地形の幅 (切り捨て)
// X の打撃 S = Σ [軽攻 × (1 − h_Y) + 重攻 × h_Y] × 兵力% × 貫通の係数 × 攻めの倍率 (0.1〜3.0)
// Y の受け止め T = Σ (守る側: 防御 / 攻める側: 突破) × 兵力% × 守りの倍率 (守る側だけ、0.1〜3.0)
// 比 r = S ÷ T (0.1〜4.0)。Y の前の列は 1 つずつ 結束 −K × r、兵力 −0.1 × r %
// 全部の戦場を先に計算し、まとめて反映する。前の列に出せる部隊がいない側の負け (同時なら攻める側の負け)
import { resistDefenseAdd, surpriseAttackAdd } from './stage6mul';
import { airSupportMul, shoreBombard } from './air';
import { landingMul, seaControl } from './seacontrol';
import { aidTable, combat as C, diplomacyTable as D, plain, riverRule, stage1, veterancyTable as XP } from '@game/data';
import { SITE, chunkOf, neighbors, riverEdgeSize } from './hex';
import { canEnter } from './move';
import { occupy, type Changes } from './occupy';
import type { Battle, Unit, World } from './state';
import { Occupancy, addLog, atWar, countryName, isLandHex, terrainAt, unitDef, widthAt } from './world';
import { addExp, rankMul } from './veterancy';
import {
  FORT_EROSION,
  FORT_EROSION_ENGINEER,
  FORT_EROSION_WALL,
  FORT_HP_SCALE,
  fortAt,
  fortController,
  noteWallEntry,
  wallExitOk,
} from './fort';
import { ACT_FOUGHT, unitNeeds } from './logistics';
import { fortFireMul, mineLossMul, trenchDefAdd } from './defense';
import { jobsUnderAttack } from './build';
import { addVictory, creditDestroyed } from './diplomacy';
import { exerciseLinkMul } from './exercise';
import { techEffect } from './research';
import { policyLandDefense } from './policy';

const hasEngineer = (us: Unit[]) => us.some((u) => unitDef(u).key === 'engineer');

const MOUNTAIN = 5;
const HILL = 4;
const ONE = 1000;

export type SideState = { front: Unit[]; reserve: Unit[] };

export type BattleNumbers = {
  attacker: SideState;
  defender: SideState;
  /** 攻める側の打撃 S / 守る側の受け止め T / 守る側が受ける比 (×1000) */
  attackS: number;
  defendT: number;
  defRatio: number;
  /** 守る側の打撃 S / 攻める側の受け止め T / 攻める側が受ける比 (×1000) */
  defendS: number;
  attackT: number;
  attRatio: number;
  directions: number;
  /** このままの減り方で、それぞれの前の列が戦えなくなるまでのおおよその刻み */
  defTicksLeft: number;
  attTicksLeft: number;
  /** この刻みに防御物の耐久が減る量 (耐久 × FORT_HP_SCALE × 1000。S2-05・DQ22) と、そのマスの防御物 */
  fortHit: number;
  fort: string | null;
};

const nb = new Int32Array(6);
const nb2 = new Int32Array(6);
const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
const mulMilli = (a: number, m: number) => Math.floor((a * m) / ONE);

/** 部隊の補給の強さ (%)。戦いは弾薬の足り具合を読む (段階 1 は 3 つとも同じ値。S1-10) */
export function supplyOf(_world: World, u: Unit): number {
  if (u.atSea) return 100;
  return Math.floor(u.supplyAmmo / 10);
}

/**
 * 打撃の補給の倍率 ×1000。段階 1 = 補給の強さ。運ぶ形 (S2-06、7-2) = 弾薬 (0.25 + 0.75q) × 車両は燃料 (0.5 + 0.5q)
 */
export function attackSupplyMul(world: World, u: Unit): number {
  if (!world.logistics) return Math.floor((ONE * supplyOf(world, u)) / 100);
  if (u.atSea) return ONE;
  let m = 250 + Math.floor((750 * u.supplyAmmo) / ONE);
  if (unitNeeds(u.type)[1] > 0) m = mulMilli(m, 500 + Math.floor((500 * u.supplyFuel) / ONE));
  return m;
}

function battleAt(world: World, h: number): Battle | undefined {
  return world.battles.find((b) => b.hex === h);
}

/** 攻める側の部隊 (となりにいて、このマスへの攻撃の命令。自分のマスが攻められている部隊は守る側なので除く) */
export function attackersOf(world: World, occ: Occupancy, b: Battle): Unit[] {
  const out: Unit[] = [];
  neighbors(world.map, b.hex, nb);
  for (let d = 0; d < 6; d++) {
    const h = nb[d];
    if (h < 0 || battleAt(world, h)) continue;
    for (const id of occ.get(h)) {
      const u = world.units.get(id)!;
      if (u.order.kind !== 'attack' && u.order.kind !== 'sea') continue;
      if (u.order.target !== b.hex || !atWar(world, u.country, b.defender)) continue;
      out.push(u);
    }
  }
  return out.sort((x, y) => x.id - y.id);
}

export function defendersOf(world: World, occ: Occupancy, b: Battle): Unit[] {
  const out: Unit[] = [];
  for (const id of occ.get(b.hex)) {
    const u = world.units.get(id)!;
    if (!u.atSea && u.country === b.defender) out.push(u);
  }
  return out;
}

function splitFront(units: Unit[], width: number): SideState {
  const ok = units.filter((u) => u.org >= C.frontMinOrg);
  const fresh = ok.filter((u) => u.org >= C.reserveSwapOrg).sort((a, b) => a.id - b.id);
  const tired = ok.filter((u) => u.org < C.reserveSwapOrg).sort((a, b) => b.org - a.org || a.id - b.id);
  const front: Unit[] = [];
  const reserve: Unit[] = units.filter((u) => u.org < C.frontMinOrg);
  let used = 0;
  for (const u of [...fresh, ...tired]) {
    const w = unitDef(u).width;
    if (used + w <= width) {
      front.push(u);
      used += w;
    } else reserve.push(u);
  }
  return { front, reserve };
}

function weightedAvg(units: Unit[], key: 'hardness' | 'armor'): number {
  let w = 0;
  let s = 0;
  for (const u of units) {
    const d = unitDef(u);
    s += d[key] * d.width;
    w += d.width;
  }
  return w ? Math.floor(s / w) : 0;
}

function dirTo(world: World, a: number, b: number): number {
  neighbors(world.map, a, nb2);
  for (let d = 0; d < 6; d++) if (nb2[d] === b) return d;
  return -1;
}

/** X の前の列が Y の前の列を打つ打撃 S (×1000) */
function strike(world: World, b: Battle, xs: Unit[], ys: Unit[], attacking: boolean): number {
  const h = weightedAvg(ys, 'hardness');
  const arm = weightedAvg(ys, 'armor');
  const t = terrainAt(world, b.hex);
  const terr = world.map.hex.terrain[b.hex];
  let total = 0;
  for (const u of xs) {
    const d = unitDef(u);
    let s = Math.floor((d.soft * (ONE - h) + d.hard * h) / ONE);
    s = Math.floor((s * u.strength) / 100000);
    if (d.piercing < arm)
      s = mulMilli(s, Math.max(C.pierceMin, ONE - Math.floor(((arm - d.piercing) * C.pierceStep) / ONE)));
    let m = attackSupplyMul(world, u);
    if (attacking) {
      // 防御物 (S2-05): 鉄条網は装甲のない部隊、対戦車障害物は硬い部隊の打撃を減らす
      const f = fortAt(world, b.hex);
      if (f) {
        if (f.attackSoftMul && d.armor === 0) m = mulMilli(m, ONE + f.attackSoftMul);
        if (f.attackHardMul && d.hardness >= f.hardFrom) m = mulMilli(m, ONE + f.attackHardMul);
      }
      if (d.vehicle) m = mulMilli(m, ONE + t.armorAttack);
      const dir = dirTo(world, u.hex, b.hex);
      const rs = dir >= 0 ? riverEdgeSize(world.map, u.hex, dir) : 0;
      if (rs) m = mulMilli(m, riverRule.crossAttack[rs]);
      // 上陸: 前の ×0.5 を、浅い海の区画の制海で ×0.4 (300)〜×0.5 (500)〜×0.75 (1000) に (S6-01)
      if (u.atSea) m = mulMilli(m, landingMul(seaControl(world, chunkOf(u.hex), u.country)));
      if (world.s6) m = mulMilli(m, ONE + surpriseAttackAdd(world, u.country, b.defender)); // 奇襲の 3 日 (段階 6)
    }
    if (d.mountainBonus > 0 && (terr === MOUNTAIN || terr === HILL)) m = mulMilli(m, ONE + d.mountainBonus);
    m = mulMilli(m, rankMul(u)); // 経験の倍率 (S2-18)
    // 国の研究 (11/16 総合受付): 車両は armorAttack (機動戦・電撃の突破ほか)、それ以外は infAttack (歩兵の戦術ほか)
    const tc = world.countries[u.country];
    if (tc) m = mulMilli(m, ONE + techEffect(tc, d.vehicle ? 'armorAttack' : 'infAttack'));
    total += mulMilli(s, clamp(m, C.mulMin, C.mulMax));
  }
  // 共同演習の連携 (STAGE6 S6-04): 演習した 2 国が同じ戦場で戦うと打撃 +5%
  if (world.exercises) total = mulMilli(total, exerciseLinkMul(world, xs));
  // 段階 2b: 地上支援 (航空団 +5%、最大 +30%) と艦砲射撃 (戦場のとなりの海の戦艦)
  const side = xs[0]?.country ?? 0;
  if (side && world.b2)
    total = mulMilli(total, airSupportMul(world, b, side)) + shoreBombard(world, b, side, h);
  return total;
}

/** 守りの倍率: 地形 × 掘り込み (前の列の幅の重みの平均) × 首都 (段階 1 は都市の +40% の代わりに ×1.5。目安の表と同じ) */
function defenseMul(world: World, b: Battle, front: Unit[]): number {
  const hx = world.map.hex;
  const isCapital = hx.site[b.hex] === SITE.capital && world.countries[hx.owner[b.hex]]?.capital === b.hex;
  let m = isCapital ? stage1.capitalDefense : ONE + terrainAt(world, b.hex).defense;
  let w = 0;
  let e = 0;
  for (const u of front) {
    const wd = unitDef(u).width;
    e += u.entrench * wd;
    w += wd;
  }
  if (w) m = mulMilli(m, ONE + Math.floor(e / w));
  // 防御物 (S2-05): 塹壕・トーチカ・大要塞の受け止め + (かけ算。上限・下限は 0 章のまま)
  const f = fortAt(world, b.hex);
  // 縦深陣地 (防衛の木 S2-40): 塹壕の受け止め +15% → +25%
  if (f?.defenseBonus)
    m = mulMilli(m, ONE + f.defenseBonus + trenchDefAdd(world.countries[fortController(world, b.hex)], f.key));
  return m;
}

/** Y の受け止め T (×1000) */
function block(world: World, b: Battle, ys: Unit[], defending: boolean): number {
  const mul = defending ? defenseMul(world, b, ys) : ONE;
  const terr = world.map.hex.terrain[b.hex];
  let total = 0;
  for (const u of ys) {
    const d = unitDef(u);
    let v = Math.floor(((defending ? d.defense : d.breakthrough) * u.strength) / 100000);
    if (defending) {
      let m = mul;
      if (d.mountainBonus > 0 && (terr === MOUNTAIN || terr === HILL)) m = mulMilli(m, ONE + d.mountainBonus);
      m = mulMilli(m, rankMul(u)); // 経験の倍率 (S2-18)
      // 国の研究の守り landDefense (暗号・不動の守りほか。11/16 総合受付)
      const tc = world.countries[u.country];
      // + 国の歩み (S5-01): 辺境の守備 (首都から 30 マス以上の自国のマス)・市民の守り (相手が先に宣戦した戦争)
      if (tc) m = mulMilli(m, ONE + techEffect(tc, 'landDefense') + policyLandDefense(world, tc, b.hex));
      if (tc?.s6?.mob) m = mulMilli(m, ONE + resistDefenseAdd(world, u.country, b.hex)); // 最後の総動員 自国の土地 +20% (段階 6)
      // 弾薬が足りないと守り × (0.6 + 0.4q) (7-2)
      if (world.logistics && !u.atSea) m = mulMilli(m, 600 + Math.floor((400 * u.supplyAmmo) / ONE));
      v = mulMilli(v, clamp(m, C.mulMin, C.mulMax));
    } else v = mulMilli(v, clamp(rankMul(u), C.mulMin, C.mulMax));
    total += v;
  }
  return total;
}

function ratioOf(S: number, T: number): number {
  if (T <= 0) return C.ratioMax;
  return clamp(Math.floor((S * ONE) / T), C.ratioMin, C.ratioMax);
}

function ticksLeft(front: Unit[], ratio: number): number {
  let best = 0;
  const per = Math.max(1, mulMilli(C.K, ratio));
  for (const u of front) best = Math.max(best, Math.ceil((u.org - C.frontMinOrg + 1) / per));
  return best;
}

/** 戦いの数字 (画面の予想にも使う) */
export function battleNumbers(world: World, occ: Occupancy, b: Battle): BattleNumbers {
  const att = attackersOf(world, occ, b);
  const def = defendersOf(world, occ, b);
  const dirs = Math.min(Math.floor(C.maxDirections / ONE), new Set(att.map((u) => u.hex)).size);
  const tw = terrainAt(world, b.hex).width;
  const aw = Math.floor(
    (Math.min(C.attackerWidth + Math.max(0, dirs - 1) * C.extraDirectionWidth, C.maxAttackerWidth) * tw) /
      (ONE * ONE),
  );
  const dw = Math.floor((C.defenderWidth * tw) / (ONE * ONE));
  const A = splitFront(att, aw);
  const D = splitFront(def, dw);
  const aS = strike(world, b, A.front, D.front, true);
  let dS = strike(world, b, D.front, A.front, false);
  // 防御物 (DQ22): 耐久 − S × 0.02 (防壁 0.05、工兵 ×3)。守る側に当たる打撃は減らさない。トーチカ・大要塞は撃ち返す
  const f = fortAt(world, b.hex);
  let fortHit = 0;
  if (f) {
    const rate =
      (f.blocksEntry ? FORT_EROSION_WALL : FORT_EROSION) * (hasEngineer(A.front) ? FORT_EROSION_ENGINEER : 1);
    fortHit = Math.floor((aS * rate * FORT_HP_SCALE) / ONE);
    if (f.fireSoft || f.fireHard) {
      const h = weightedAvg(A.front, 'hardness');
      const fm = fortFireMul(world.countries[fortController(world, b.hex)], f.key); // 要塞砲 +30% (S2-40)
      dS += Math.floor((Math.floor((f.fireSoft * (ONE - h) + f.fireHard * h) / ONE) * fm) / ONE);
    }
  }
  const dT = block(world, b, D.front, true);
  const aT = block(world, b, A.front, false);
  const dr = ratioOf(aS, dT);
  const ar = ratioOf(dS, aT);
  return {
    attacker: A,
    defender: D,
    attackS: aS,
    defendT: dT,
    defRatio: dr,
    defendS: dS,
    attackT: aT,
    attRatio: ar,
    directions: dirs,
    defTicksLeft: ticksLeft(D.front, dr),
    attTicksLeft: ticksLeft(A.front, ar),
    fortHit,
    fort: f?.key ?? null,
  };
}

export function unitsInBattles(world: World, occ: Occupancy): Set<number> {
  const s = new Set<number>();
  for (const b of world.battles) {
    for (const u of attackersOf(world, occ, b)) s.add(u.id);
    for (const u of defendersOf(world, occ, b)) s.add(u.id);
  }
  return s;
}

/** 攻撃の命令で敵のいるマスにぶつかった → 戦場を作る (同じマスに戦場があれば加わる) */
export function startBattle(world: World, u: Unit, hex: number, defender: number): Battle {
  let b = battleAt(world, hex);
  if (!b) {
    b = {
      id: world.nextBattleId++,
      hex,
      attacker: u.country,
      defender,
      startTick: world.tick,
      amphibious: u.atSea,
    };
    world.battles.push(b);
  }
  return b;
}

/** 1 刻みぶんの戦い: 決着を見る → 残りの戦場を全部計算 → まとめて反映 */
export function resolveBattles(world: World, occ: Occupancy, ch: Changes): void {
  if (world.battles.length === 0) return;
  world.battles.sort((a, b) => a.id - b.id);
  const done = new Set<number>();
  const results: BattleNumbers[] = [];
  const resultHex: number[] = [];
  for (const b of world.battles) {
    const n = battleNumbers(world, occ, b);
    // 戦った日の印 (S2-06: 弾薬・燃料を使う)。前の列だけ
    for (const u of n.attacker.front) u.act = (u.act ?? 0) | ACT_FOUGHT;
    for (const u of n.defender.front) u.act = (u.act ?? 0) | ACT_FOUGHT;
    const att = [...n.attacker.front, ...n.attacker.reserve];
    const def = [...n.defender.front, ...n.defender.reserve];
    const wallUp = !!fortAt(world, b.hex)?.blocksEntry;
    if (att.length > 0 && (n.defender.front.length > 0 || wallUp) && n.attacker.front.length > 0) {
      results.push(n);
      resultHex.push(b.hex);
      continue;
    }
    done.add(b.id);
    if (att.length === 0) continue;
    // 経験 (S2-18): 戦いの終わりに勝った側 +20・負けた側 +5 (控えも)
    const attWon = n.attacker.front.length > 0;
    for (const u of att) addExp(world, u, attWon ? XP.win : XP.lose);
    for (const u of def) addExp(world, u, attWon ? XP.lose : XP.win);
    if (n.attacker.front.length > 0) {
      retreat(world, occ, b, def, ch);
      advance(world, occ, b, att, ch);
      if (def.length)
        addLog(
          world,
          'battleWon',
          [b.attacker, b.defender],
          b.hex,
          `${countryName(world, b.attacker)}軍、${countryName(world, b.defender)}軍の陣地を突破。`,
        );
    } else {
      for (const u of att) {
        u.order = { kind: 'hold' };
        u.path = [];
        u.moveProgress = 0;
      }
    }
  }
  for (let k = 0; k < results.length; k++) {
    const n = results[k];
    // 防壁は耐久のある間、攻める打撃を全部受け止める (守る側は減らない。DQ22)
    if (!fortAt(world, resultHex[k])?.blocksEntry) applyLoss(world, n.defender.front, n.defRatio);
    applyLoss(world, n.attacker.front, n.attRatio);
    // 前の列にいた刻みごとに経験 +1
    if (world.tick % XP.frontEveryTicks === 0) {
      for (const u of n.attacker.front) addExp(world, u, XP.frontPerTick);
      for (const u of n.defender.front) addExp(world, u, XP.frontPerTick);
    }
  }
  // 防御物の耐久と地雷原 (S2-05)
  const hx = world.map.hex;
  for (let k = 0; k < results.length; k++) {
    const n = results[k];
    const h = resultHex[k];
    if (world.buildJobs.length) jobsUnderAttack(world, h, n.attackS, hasEngineer(n.attacker.front)); // 工事が削れる (23:09)
    const f = fortAt(world, h);
    if (!f) continue;
    if (f.strengthLossPerTick) {
      const loss = Math.floor(
        (Math.floor((f.strengthLossPerTick * mineLossMul(world.countries[fortController(world, h)], f.key)) / ONE) *
          100 *
          (hasEngineer(n.attacker.front) ? f.engineerShare : ONE)) /
          ONE,
      ); // 縦深陣地: 地雷原の減り ×1.5 (S2-40)
      for (const u of n.attacker.front) u.strength = Math.max(0, u.strength - loss);
    }
    if (n.fortHit > 0) {
      // fortHit は 耐久 × HP_SCALE × 1000。1 刻みに最低 0.1 は削る
      const left = hx.fortHp[h] - Math.max(1, Math.floor(n.fortHit / ONE));
      hx.fortHp[h] = Math.max(0, left);
      if (left <= 0) {
        hx.fort[h] = 0;
        ch.hexes.add(h);
      }
    }
  }
  if (done.size) world.battles = world.battles.filter((b) => !done.has(b.id));
  for (const u of [...world.units.values()])
    if (u.strength <= 0) {
      creditDestroyed(world, occ, u); // 壊した師団 3 点 (S4-05)
      removeUnit(world, occ, u, ch);
    }
}

function applyLoss(world: World, front: Unit[], ratio: number): void {
  const org = mulMilli(C.K, ratio);
  const str = Math.floor((ratio * C.strengthLossPerRatio) / 1000); // 0.1 × r %。兵力 1% = 1000
  for (const u of front) {
    u.org = Math.max(0, u.org - org);
    const lost = Math.min(u.strength, str);
    u.strength -= lost;
    // 失った兵員 (厭戦のもと。S2-09): 兵員 × 失った兵力の割合
    const c = world.countries[u.country];
    if (u.volunteer) volunteerLoss(world, u, lost);
    else if (c) c.lostManpower = (c.lostManpower ?? 0) + Math.floor((unitDef(u).manpower * lost) / 100);
  }
}

function removeUnit(world: World, occ: Occupancy, u: Unit, ch: Changes): void {
  world.units.delete(u.id);
  occ.remove(u.hex, u.id);
  ch.removedUnits.push(u.id);
  ch.chunks.add(chunkOf(u.hex));
}

/**
 * 守る側が退く。番号の小さい順に、となりのマスのうち「自国が支配し、敵の部隊がいなく、幅が入る」所へ。
 * 選ぶ順: 補給の強いマス → 番号の小さいマス。退く先がなければ降伏 (部隊が消える)。
 * 退いた部隊は 24 刻みのあいだ攻める命令を受けられない (立て直し)。
 */
export function retreat(world: World, occ: Occupancy, b: Battle, units: Unit[], ch: Changes): void {
  for (const u of [...units].sort((x, y) => x.id - y.id)) {
    neighbors(world.map, u.hex, nb);
    let best = -1;
    let bestSup = -1;
    for (let d = 0; d < 6; d++) {
      const h = nb[d];
      if (h < 0 || !isLandHex(world, h) || world.map.hex.controller[h] !== u.country) continue;
      if (!canEnter(world, u.country, h, false)) continue;
      if (!wallExitOk(world, u, u.hex, h)) continue; // 防壁からは入ってきたマスと城門へだけ (23:1x)
      let enemy = false;
      for (const id of occ.get(h)) if (world.units.get(id)!.country !== u.country) enemy = true;
      if (enemy || widthAt(world, occ, h) + unitDef(u).width > plain.maxWidthPerHex) continue;
      const sup = world.supply[h];
      if (sup > bestSup || (sup === bestSup && h < best)) {
        bestSup = sup;
        best = h;
      }
    }
    u.path = [];
    u.moveProgress = 0;
    u.entrench = 0;
    u.stillTicks = 0;
    u.order = { kind: 'idle' };
    if (best < 0) {
      addLog(
        world,
        'surrender',
        [u.country, b.attacker],
        u.hex,
        `包囲下の${countryName(world, u.country)}軍の一個師団、降伏。`,
      );
      const lc = world.countries[u.country];
      if (u.volunteer) volunteerLoss(world, u, u.strength);
      else if (lc) lc.lostManpower = (lc.lostManpower ?? 0) + Math.floor((unitDef(u).manpower * u.strength) / 100);
      addVictory(world, b.attacker, u.country, D.victory.division); // 降伏した師団も壊した師団 (S4-05)
      removeUnit(world, occ, u, ch);
      continue;
    }
    occ.move(u.id, u.hex, best);
    ch.chunks.add(chunkOf(u.hex));
    ch.chunks.add(chunkOf(best));
    noteWallEntry(world, u, u.hex, best);
    u.hex = best;
    u.regroupUntil = world.tick + C.regroupTicks / ONE;
  }
}

/** 勝った攻める側のうち結束 10 以上が、番号の小さい順に幅 12 まで入る。入ったら占領 */
function advance(world: World, occ: Occupancy, b: Battle, att: Unit[], ch: Changes): void {
  let entered = false;
  for (const u of [...att].sort((x, y) => x.id - y.id)) {
    u.path = [];
    u.moveProgress = 0;
    u.order = { kind: 'idle' };
    if (u.org < C.frontMinOrg) continue;
    if (widthAt(world, occ, b.hex) + unitDef(u).width > plain.maxWidthPerHex) continue;
    occ.move(u.id, u.hex, b.hex);
    ch.chunks.add(chunkOf(u.hex));
    ch.chunks.add(chunkOf(b.hex));
    noteWallEntry(world, u, u.hex, b.hex);
    u.hex = b.hex;
    u.atSea = false;
    u.entrench = 0;
    u.stillTicks = 0;
    entered = true;
  }
  if (entered) occupy(world, b.hex, b.attacker, ch);
}

/**
 * 攻める前の見積もり (コンピューターの国の判断用。DQ11): units が target を攻めたときの
 * 「守る側の減り方 ÷ 攻める側の減り方」×1000。敵がいなければとても大きい
 */
export function estimateAttack(world: World, occ: Occupancy, units: Unit[], target: number): number {
  const enemy = world.map.hex.controller[target];
  const b: Battle = {
    id: -1,
    hex: target,
    attacker: units[0]?.country ?? 0,
    defender: enemy,
    startTick: world.tick,
    amphibious: false,
  };
  const def = defendersOf(world, occ, b);
  if (def.length === 0) return 1000000;
  const dirs = Math.min(Math.floor(C.maxDirections / ONE), new Set(units.map((u) => u.hex)).size);
  const tw = terrainAt(world, target).width;
  const aw = Math.floor(
    (Math.min(C.attackerWidth + Math.max(0, dirs - 1) * C.extraDirectionWidth, C.maxAttackerWidth) * tw) /
      (ONE * ONE),
  );
  const dw = Math.floor((C.defenderWidth * tw) / (ONE * ONE));
  const A = splitFront(units, aw);
  const D = splitFront(def, dw);
  if (D.front.length === 0) return 1000000;
  if (A.front.length === 0) return 0;
  const dr = ratioOf(strike(world, b, A.front, D.front, true), block(world, b, D.front, true));
  const ar = ratioOf(strike(world, b, D.front, A.front, false), block(world, b, A.front, false));
  // 前の列が戦えなくなるまでの時間で比べる (結束の多い方が長くもつ)
  const myOrg = Math.floor(A.front.reduce((s, u) => s + u.org, 0) / A.front.length);
  const theirOrg = Math.floor(D.front.reduce((s, u) => s + u.org, 0) / D.front.length);
  const myTime = Math.floor((myOrg * ONE) / Math.max(1, ar));
  const theirTime = Math.floor((theirOrg * ONE) / Math.max(1, dr));
  return theirTime > 0 ? Math.floor((myTime * ONE) / theirTime) : 1000000;
}

/** 義勇軍 (S5-03) の失った兵員は、送った国の厭戦に半分 (aid.json volunteer.wearinessMul) */
function volunteerLoss(world: World, u: Unit, lost: number): void {
  const c = world.countries[u.volunteer!.owner];
  if (!c) return;
  const n = Math.floor((unitDef(u).manpower * lost) / 100);
  c.lostManpower = (c.lostManpower ?? 0) + Math.floor((n * Math.round(aidTable.volunteer.wearinessMul * 1000)) / 1000);
}
