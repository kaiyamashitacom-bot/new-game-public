// コンピューターの国 (STAGE1 S1-11、GAME_RULES 14 章の簡単版)。AI (言語モデル) は使わず、ルールで動く。
// すべて「候補に点数をつけて一番高いものを選ぶ」。同点は番号の小さい方。
// - 戦略 (ゲーム 1 週に 1 回): 宣戦・講和・海を渡る攻め
// - 作戦 (ゲーム 1 日に 1 回): 前線に部隊を割り当て、勝てる所を攻める
// - 戦術 (毎刻み): 結束 20 を切った戦場から退く
import { surpriseGraceDays } from '../stage6mul';
import { wmdDeters } from '../wmd';
import { combat, found, marketTable as M, plain, rules, unitDefs } from '@game/data';
import { SITE, chunkOf, distance, neighbors } from '../hex';
import { attackersOf, estimateAttack, retreat } from '../combat';
import { controlledCounts, declareWar, orderUnit, warsStartedThisWeek } from '../commands';
import { isCoastal } from '../move';
import type { Changes } from '../occupy';
import type { Unit, War, World } from '../state';
import { seaComponents } from '../supply';
import { unitVisibleTo, visibleHexes } from '../fog';
import { planInvasion } from './invasion';
import { seaControl } from '../seacontrol';
import { nonAggressionBetween, warWithoutGrace } from '../diplomacy';
import { heldValue } from '../market';
import {
  Occupancy,
  TICKS_PER_DAY,
  addLog,
  atWar,
  chunksControlledBy,
  landComponents,
  countryName,
  isLandHex,
  isWaterHex,
  touchControl,
  warsCount,
} from '../world';
import { policyEffect, policyOnDeclareWar } from '../policy';

const A = rules.ai;
const MAX_REPLANS_PER_DAY = 12;
/** 運ぶ形の世界は 1 日 6 部隊・4,000 マスまで (補給・部隊の増えで重くなったため。重さ PRF2-01) */
const MAX_REPLANS_LOGISTICS = 6;
const AI_PATH_NODES_LOGISTICS = 4000;
/** コンピューターの道さがしで調べるマスの上限 (行けない所を調べ尽くして重くならないように) */
const AI_PATH_NODES = 6000;
const nb = new Int32Array(6);
const nb2 = new Int32Array(6);

/** 攻める先の候補 1 つの材料 */
export type AttackFeatures = {
  /** 相手の減り方 ÷ 自分の減り方 (estimateAttack、1000 倍。上は 5000) */
  ratio: number;
  /** 値打ち (首都 20・都市 10・町 3・ふつう 1) */
  value: number;
  /** 攻めに加わる方向の数 */
  dirs: number;
  /** 攻めに加わる部隊の数 */
  units: number;
  /** 攻める先にいる敵の部隊の数 */
  enemyUnits: number;
  /** 攻める先から自分の首都までのマス数 */
  toMyCapital: number;
  /** 攻める先から相手の首都までのマス数 */
  toEnemyCapital: number;
};
/** 攻める先の選び方。need (1000 倍) 未満の比なら攻めない。score の高い順に部隊を出す */
export type AttackBrain = { need: number; score(f: AttackFeatures): number };
let attackBrainOf: ((country: number) => AttackBrain | undefined) | null = null;
/**
 * 軍師 (別のリポジトリ game-ai) の学習と審査のためだけの差し口。国ごとに攻める先の選び方を差し替える。
 * 本番では使わない。引数なしで本番の選び方 (LEARNED) に戻す
 */
export function setAttackBrains(fn: ((country: number) => AttackBrain | undefined) | null = null): void {
  attackBrainOf = fn;
}

/**
 * 2 を底にした対数の 1000 倍 (x は 1 以上の整数)。小数の Math.log は端末で値がずれることがあるので、
 * 整数の掛け算と割り算だけで出す (2 進の小数を 10 けた。誤差は 1 未満)
 */
export function log2Milli(x: number): number {
  x = Math.max(1, Math.floor(x));
  const n = 31 - Math.clz32(x);
  const ONE = 65536;
  let y = Math.floor((x * ONE) / 2 ** n); // 1 以上 2 未満を 65536 倍
  let frac = 0;
  for (let bit = 512; bit >= 1; bit >>= 1) {
    y = Math.floor((y * y) / ONE);
    if (y >= 2 * ONE) {
      frac += bit;
      y = Math.floor(y / 2);
    }
  }
  return n * 1000 + Math.floor((frac * 1000) / 1024);
}

const LOG2_1000 = log2Milli(1000);
const AB = A.attackBrain;

/**
 * 攻める先の選び方 (11/25 ユーザー「本番に入れる」): 軍師 (game-ai) が本物の世界で学んだ重み (rules.json ai.attackBrain)。
 * 点 = 重み × 材料 の足し算 (どちらも 1000 倍の整数)。前の式「比 × 値打ち × (1 + 方向)」は重み 1・1・1・線 1.5 に当たる
 */
export const LEARNED: AttackBrain = {
  need: AB.need,
  score: (f) =>
    AB.logRatio * (log2Milli(f.ratio) - LOG2_1000) +
    AB.logValue * log2Milli(f.value) +
    AB.logDirs * log2Milli(1 + f.dirs) +
    AB.logUnits * log2Milli(f.units) +
    AB.enemyUnits * f.enemyUnits * 1000 +
    AB.nearHome * f.toMyCapital * 100 +
    AB.nearEnemyCap * f.toEnemyCapital * 100,
};

/** 国の総合の力 (部隊の打撃の合計) */
export function powerOf(world: World, country: number): number {
  let p = 0;
  for (const u of world.units.values()) {
    if (u.country !== country) continue;
    const d = unitDefs[u.type];
    p += Math.floor(((d.soft + d.hard) * u.strength) / 100000);
  }
  return p;
}

function isAI(world: World, c: number): boolean {
  const k = world.countries[c];
  return !!k && k.alive && !k.isPlayer;
}

// ------------------------------------------------------------------ 戦術 (毎刻み)

export function aiTactics(world: World, occ: Occupancy, ch: Changes): void {
  for (const b of [...world.battles].sort((x, y) => x.id - y.id)) {
    const att = attackersOf(world, occ, b).filter((u) => isAI(world, u.country));
    if (att.length) {
      const avg = Math.floor(att.reduce((s, u) => s + u.org, 0) / att.length);
      if (avg < A.retreatOrg) for (const u of att) orderUnit(world, u, 'hold', -1);
    }
    if (isAI(world, b.defender)) {
      const def = occ
        .get(b.hex)
        .map((id) => world.units.get(id)!)
        .filter((u) => u.country === b.defender && !u.atSea);
      if (def.length) {
        const avg = Math.floor(def.reduce((s, u) => s + u.org, 0) / def.length);
        if (avg < A.retreatOrg && avg >= combat.frontMinOrg) retreat(world, occ, b, def, ch);
      }
    }
  }
}

// ------------------------------------------------------------------ 作戦 (1 日に 1 回)

type Scan = {
  /** 戦争の相手と接する自分のマス → となりの敵の重さ (部隊の幅の合計 + 1) */
  warFront: Map<number, number>;
  /** 戦争していない国と接する自分のマス */
  peaceBorder: number[];
  /** 陸で接する国 */
  landNeighbors: Set<number>;
  /** 戦争の相手ごとに、陸の前線があるか */
  frontWith: Set<number>;
};

function scanBorders(world: World, occ: Occupancy, country: number): Scan {
  const hx = world.map.hex;
  // 霧 (S2-30・F1): 運ぶ形の世界では、コンピューターも見えている敵の部隊だけを数える
  const mask = world.logistics ? visibleHexes(world, country) : undefined;
  const warFront = new Map<number, number>();
  const peaceBorder: number[] = [];
  const landNeighbors = new Set<number>();
  const frontWith = new Set<number>();
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== country) continue;
      neighbors(world.map, h, nb);
      let threat = 0;
      let war = false;
      let peace = false;
      for (let d = 0; d < 6; d++) {
        const n = nb[d];
        if (n < 0) continue;
        const o = hx.controller[n];
        if (o === 0 || o === country || !isLandHex(world, n)) continue;
        landNeighbors.add(o);
        if (atWar(world, country, o)) {
          war = true;
          frontWith.add(o);
          for (const id of occ.get(n)) {
            const v = world.units.get(id)!;
            if (v.country === o && (!mask || unitVisibleTo(world, country, v, mask)))
              threat += unitDefs[v.type].width;
          }
        } else peace = true;
      }
      if (war) warFront.set(h, threat + 1);
      else if (peace) peaceBorder.push(h);
    }
  return { warFront, peaceBorder, landNeighbors, frontWith };
}

/** 作戦: 部隊を前線・首都・国境に割り当て、勝てる所を攻める */
export function aiOperations(world: World, occ: Occupancy, country: number, inBattle: Set<number>): Scan {
  const c = world.countries[country];
  const scan = scanBorders(world, occ, country);
  const free: Unit[] = [];
  const hx0 = world.map.hex;
  for (const u of world.units.values()) {
    if (u.country !== country || u.atSea || inBattle.has(u.id)) continue;
    if (u.order.kind === 'attack' || u.order.kind === 'sea') continue;
    if (c.invasion && u.hex === c.invasion.port) continue; // 上陸の計画で輸送船団を待っている部隊 (NAV-05)
    // 開拓のために無主地にとどまっている部隊はそのまま (24 刻みで自国になる)
    if (hx0.controller[u.hex] === 0 && u.order.kind !== 'move') continue;
    free.push(u);
  }
  if (free.length === 0) return scan;
  // 戦争していなければ、ゆっくり開拓する (1 日 2 マス。候補地とそのまわり 15 マスには入らない)
  // 開拓は部隊を歩かせず、1 日の終わりに自動の開拓と同じ形で (S2-34、autocolonize.ts の aiAutoColonize)

  // 置き場所 (同じマスに何個までほしいか)
  const want = new Map<number, number>();
  const add = (h: number, n: number) => want.set(h, (want.get(h) ?? 0) + n);
  // 首都に最低 2 師団 (海に面した首都は 4 師団。RC-08)
  const guard =
    c.capital >= 0 && isCoastal(world, c.capital) ? found.coastalCapitalGuard : plain.capitalGuard;
  if (c.capital >= 0 && world.map.hex.controller[c.capital] === country) add(c.capital, guard);
  let left = free.length - guard;
  if (scan.warFront.size > 0) {
    const front = [...scan.warFront.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    // 1 巡目: 脅威の大きい順に 1 つずつ、2 巡目以降: 脅威が 2 以上の所に足す
    for (let round = 0; round < 3 && left > 0; round++)
      for (const [h, t] of front) {
        if (left <= 0) break;
        if (round > 0 && t <= round * 2) continue;
        add(h, 1);
        left--;
      }
  }
  // 運ぶ形の補給 (S2-06): 平和な国境は末端の届く所 (50% 以上) だけに置く
  const border = world.logistics ? scan.peaceBorder.filter((h) => world.supply[h] >= 50) : scan.peaceBorder;
  if (left > 0 && border.length > 0) {
    const step = Math.max(2, Math.ceil(border.length / left));
    for (let k = 0; k < border.length && left > 0; k += step) {
      add(border[k], 1);
      left--;
    }
  }
  // 残りは補給の拠点 (首都・都市・町・港・鉄道の終点) に順に置く (届かない所で飢えないように)
  if (world.logistics && left > 0) {
    const ds = world.depots.filter(
      (d) => d.country === country && world.map.hex.controller[d.hex] === country,
    );
    for (let k = 0; left > 0 && ds.length > 0 && k < left * 2; k++) {
      add(ds[k % ds.length].hex, 1);
      left--;
    }
  }

  const land = landComponents(world);
  // ふらつき止め: いま置き場所にいる・向かっている部隊はそのまま
  const filled = new Map<number, number>();
  const unassigned: Unit[] = [];
  for (const u of free) {
    const goal = u.order.kind === 'move' ? u.order.target : u.hex;
    const w = want.get(goal) ?? 0;
    const f = filled.get(goal) ?? 0;
    if (f < w) filled.set(goal, f + 1);
    else unassigned.push(u);
  }
  const open: number[] = [];
  for (const [h, w] of [...want.entries()].sort((a, b) => a[0] - b[0]))
    for (let k = filled.get(h) ?? 0; k < w; k++) open.push(h);
  // 運ぶ形の世界 (DQ30): 補給の届かない所 (50% 未満) にいる部隊を先に、毎日戻す (道さがしの数も 2 倍まで使ってよい)
  const far = (u: Unit) => world.logistics === true && u.order.kind !== 'move' && world.supply[u.hex] < 50;
  if (world.logistics) unassigned.sort((a, b) => Number(far(b)) - Number(far(a)) || a.id - b.id);
  // 1 日に道をさがし直すのは 12 部隊まで (重い刻みを防ぐ。残りは次の日に)
  let planned = 0;
  for (const u of unassigned) {
    const limit = world.logistics ? MAX_REPLANS_LOGISTICS : MAX_REPLANS_PER_DAY;
    if (planned >= limit && !(far(u) && planned < limit * 2)) break;
    if (open.length === 0) break;
    let bi = -1;
    let bd = 1 << 30;
    for (let k = 0; k < open.length; k++) {
      if (land[open[k]] !== land[u.hex]) continue; // 海の向こうへは歩いて行けない
      const d = distance(world.map, u.hex, open[k]);
      if (d < bd) {
        bd = d;
        bi = k;
      }
    }
    if (bi < 0) continue;
    const target = open[bi];
    open.splice(bi, 1);
    if (target === u.hex) {
      orderUnit(world, u, 'hold', -1);
      continue;
    }
    planned++;
    orderUnit(world, u, 'move', target, {
      maxNodes: world.logistics ? AI_PATH_NODES_LOGISTICS : AI_PATH_NODES,
    });
  }

  // 攻める (DQ11): となりの敵のマスごとに、そこへ攻めに加われる自分の部隊 (となりのマスにいて戦っていない) を集め、
  // 新しい式で「相手の減り方 ÷ 自分の減り方」を見積もる。1.5 (慎重さ 6 以上は 2.0) を超えたら攻める。
  // 敵のいないマスは取りに行く。点数 = 比 × 値打ち (首都 20・都市 10・町 3・ふつう 1) × (1 + 囲む方向の数)
  if (scan.warFront.size > 0) {
    const brain = attackBrainOf?.(country);
    const need = (brain ?? LEARNED).need;
    const targets = new Set<number>();
    for (const h of scan.warFront.keys()) {
      neighbors(world.map, h, nb);
      for (let d = 0; d < 6; d++) {
        const n = nb[d];
        if (n < 0 || !isLandHex(world, n)) continue;
        const o = world.map.hex.controller[n];
        if (!atWar(world, country, o)) continue;
        if (world.countries[o]?.isPlayer && inGrace(world, country, o)) continue;
        targets.add(n);
      }
    }
    const used = new Set<number>();
    const scored: { n: number; score: number; units: Unit[] }[] = [];
    for (const n of [...targets].sort((a, b) => a - b)) {
      neighbors(world.map, n, nb2);
      const units: Unit[] = [];
      for (let k = 0; k < 6; k++) {
        const h = nb2[k];
        if (h < 0 || world.map.hex.controller[h] !== country) continue;
        const here = occ
          .get(h)
          .map((id) => world.units.get(id)!)
          .filter(
            (u) =>
              u.country === country &&
              !inBattle.has(u.id) &&
              u.order.kind !== 'move' &&
              u.org >= A.retreatOrg * 2 &&
              u.regroupUntil <= world.tick,
          );
        // 前線を空にしないよう、マスに 2 個以上いれば 1 個は残す
        units.push(...(here.length >= 2 ? here.slice(1) : here));
      }
      // 運ぶ形の世界 (S2-10・7-2): 補給の届かない部隊 (末端 50% 未満) では攻めない
      if (world.logistics) units.splice(0, units.length, ...units.filter((u) => world.supply[u.hex] >= 50));
      if (units.length === 0) continue;
      const ratio = estimateAttack(world, occ, units, n);
      if (ratio < need) continue;
      const site = world.map.hex.site[n];
      const value = site === SITE.capital ? 20 : site === SITE.city ? 10 : site === SITE.town ? 3 : 1;
      const dirs = new Set(units.map((u) => u.hex)).size;
      const o = world.map.hex.controller[n];
      const eCap = world.countries[o]?.capital ?? -1;
      const f: AttackFeatures = {
        ratio: Math.min(ratio, 5000),
        value,
        dirs,
        units: units.length,
        enemyUnits: occ.get(n).filter((id) => world.units.get(id)!.country === o).length,
        toMyCapital: c.capital >= 0 ? distance(world.map, n, c.capital) : 0,
        toEnemyCapital: eCap >= 0 ? distance(world.map, n, eCap) : 0,
      };
      scored.push({ n, score: (brain ?? LEARNED).score(f), units });
    }
    scored.sort((a, b) => b.score - a.score || a.n - b.n);
    for (const t of scored) {
      const go = t.units.filter((u) => !used.has(u.id));
      if (go.length === 0) continue;
      for (const u of go) {
        used.add(u.id);
        orderUnit(world, u, 'attack', t.n, { path: [t.n] });
      }
    }
  }
  return scan;
}

// ------------------------------------------------------------------ 戦略 (1 週に 1 回)

export function aiStrategy(world: World, occ: Occupancy, country: number, scan: Scan): void {
  const c = world.countries[country];
  if (!c.alive) return;
  // 講和: コンピューターどうしは自動。遊ぶ人との戦争は、条件を満たしたら遊ぶ人に申し入れる (RC-14)
  for (const w of [...world.wars]) {
    if (w.a !== country && w.b !== country) continue;
    const other = w.a === country ? w.b : w.a;
    if (world.countries[other]?.rebel) continue; // 反乱軍とは講和しない
    if (!peaceAllowed(world, w)) continue;
    if (isAI(world, other)) makePeace(world, country, other);
    else if (
      world.countries[other]?.alive &&
      !world.peaceOffers.some((o) => o.from === country && o.to === other)
    ) {
      world.peaceOffers.push({ from: country, to: other, tick: world.tick });
      addLog(
        world,
        'peaceOffer',
        [country, other],
        -1,
        `${c.name}、${countryName(world, other)}に講和を申し入れる。`,
      );
    }
  }
  // 宣戦
  const line =
    A.warTensionBase - c.personality.aggression * A.warTensionPerAggression + c.warLineShift * 1000;
  if (
    warsCount(world, c) < plain.maxWars &&
    world.tension >= line &&
    warsStartedThisWeek(world) < plain.maxNewWarsPerWeek // 世界で 1 週に 2 つまで (DQ16)
  ) {
    const myPower = powerOf(world, country);
    let best = -1;
    let bestRatio = 0;
    const cands = new Set(scan.landNeighbors);
    for (const o of nearCountries(world, country)) cands.add(o);
    for (const o of [...cands].sort((a, b) => a - b)) {
      const t = world.countries[o];
      if (!t.alive || t.rebel || atWar(world, country, o)) continue;
      if (t.protectedUntilTick > world.tick) continue; // 建国の保護 ①
      // 国の歩み (S5-01)「中立の誓い」: 宣戦の線が 20 高くないと相手に選ばない (点 −20)
      if (world.tension < line - policyEffect(t, 'aiWarTarget')) continue;
      if (wmdDeters(world, country, o)) continue; // 灰燼弾を持つ国には宣戦しない (2b、S2-29)
      if (warsCount(world, t) >= plain.maxWarsDefender) continue; // 守る側も 2 か国まで (N4。反乱軍との戦争は数えない)
      if ((c.noWarUntil[o] ?? 0) > world.tick) continue; // 講和から 1 年 (DQ12)
      if (nonAggressionBetween(world, country, o)) continue; // 不可侵の期間 (S4-03)
      if (t.isPlayer) {
        // 遊ぶ人から宣戦していなければ、遊ぶ人の国と戦うコンピューターの国は 1 か国まで (③)
        const playerStarted = world.wars.some((w) => w.a === o);
        let attackers = 0;
        for (const k of world.countries)
          if (k && k.alive && !k.isPlayer && k.atWarWith.includes(o)) attackers++;
        if (attackers >= (playerStarted ? plain.maxHumanTargets : 1)) continue;
      }
      const p = powerOf(world, o);
      if (p * 1000 > myPower * A.warPowerRatio) continue;
      // 持っている相手の株の値打ちだけ攻めにくい (18 章。お金 100 ごとに比 −0.001)
      const held = Math.floor(heldValue(world, country, o) / (M.ai.warHeldPer * 1000));
      const ratio = (p > 0 ? Math.floor((myPower * 1000) / p) : 1 << 30) - held;
      if (ratio > bestRatio) {
        bestRatio = ratio;
        best = o;
      }
    }
    if (best > 0) {
      policyOnDeclareWar(world, country); // 国の歩み: 中立の誓いを破る (S5-01)
      declareWar(world, country, best);
    }
  }
  // 海を渡る攻め: 陸の前線がない戦争の相手へ
  for (const enemy of c.atWarWith) {
    if (scan.frontWith.has(enemy)) continue;
    seaInvasion(world, occ, country, enemy);
  }
}

/** 都市・首都のうち、敵に支配されている割合 (×1000) */
function lostCityShare(world: World, country: number): number {
  const c = world.countries[country];
  if (!c.startCities) return 0;
  let lost = 0;
  const hx = world.map.hex;
  for (const cid of world.map.chunks.keys()) {
    const base = cid << 10;
    for (let i = 0; i < 625; i++) {
      const h = base + i;
      if (hx.owner[h] === country && hx.site[h] >= SITE.city && hx.controller[h] !== country) lost++;
    }
  }
  return Math.floor((lost * 1000) / c.startCities);
}

/** 講和: そのときの支配のまま */
export function makePeace(world: World, a: number, b: number): void {
  const A2 = world.countries[a];
  const B2 = world.countries[b];
  A2.atWarWith = A2.atWarWith.filter((x) => x !== b);
  B2.atWarWith = B2.atWarWith.filter((x) => x !== a);
  world.wars = world.wars.filter((w) => !((w.a === a && w.b === b) || (w.a === b && w.b === a)));
  world.peaceOffers = world.peaceOffers.filter(
    (o) => !((o.from === a && o.to === b) || (o.from === b && o.to === a)),
  );
  world.battles = world.battles.filter(
    (x) => !((x.attacker === a && x.defender === b) || (x.attacker === b && x.defender === a)),
  );
  const hx = world.map.hex;
  for (const cid of world.map.chunks.keys()) {
    const base = cid << 10;
    for (let i = 0; i < 625; i++) {
      const h = base + i;
      const o = hx.owner[h];
      const c = hx.controller[h];
      if ((o === a && c === b) || (o === b && c === a)) {
        hx.owner[h] = c;
        touchControl(world);
        if (hx.site[h] === SITE.capital) hx.site[h] = SITE.city;
      }
    }
  }
  for (const u of world.units.values()) {
    if ((u.country === a || u.country === b) && u.order.kind === 'attack') {
      const tc = hx.controller[u.order.target];
      if (tc === a || tc === b) {
        u.order = { kind: 'idle' };
        u.path = [];
        u.moveProgress = 0;
      }
    }
  }
  // 講和から 1 年はおたがいに宣戦できない。緊張度 −4 (DQ12)
  const until = world.tick + plain.peaceNoWarDays * TICKS_PER_DAY;
  A2.noWarUntil[b] = until;
  B2.noWarUntil[a] = until;
  // 条約として持つ (22:52、段階 4 で条項を選ぶ形に広げる)。番号は建設・生産の列と同じ世界で 1 つの番号
  world.treaties.push({
    id: world.nextJobId++,
    parties: [Math.min(a, b), Math.max(a, b)],
    clauses: [{ kind: 'statusQuo' }, { kind: 'nonAggression', until }],
    start: world.tick,
    end: -1,
  });
  world.tension = Math.max(0, world.tension + rules.tension.perPeace);
  addLog(
    world,
    'peace',
    [a, b],
    -1,
    `${A2.name}と${countryName(world, b)}、講和を結ぶ。現在の線をもって国境とする。`,
  );
}

/** 上陸の場所の点: 制海 500 以上の海から上がれる海岸 +1000 (町 1 つ分。S6-01) */
const SEA_HELD = 500;
const SEA_HELD_SCORE = 1000;
/** 港から、敵の海岸 (都市を高く) へ輸送船団で上陸する計画を立てる (積むのは幅 4 まで。ai/invasion.ts) */
function seaInvasion(world: World, occ: Occupancy, country: number, enemy: number): void {
  const comp = seaComponents(world);
  const hx = world.map.hex;
  const fogMask = world.logistics ? visibleHexes(world, country) : undefined; // 霧の中の敵は数えない (F1)
  const idle = [...world.units.values()].filter(
    (u) =>
      u.country === country &&
      !u.atSea &&
      (u.order.kind === 'idle' || u.order.kind === 'hold') &&
      hx.site[u.hex] !== SITE.none &&
      hx.site[u.hex] !== SITE.capital &&
      isCoastal(world, u.hex),
  );
  if (idle.length === 0) return;
  const port = idle[0].hex;
  const seas = new Set<number>();
  neighbors(world.map, port, nb);
  for (let d = 0; d < 6; d++) if (nb[d] >= 0 && comp[nb[d]] >= 0) seas.add(comp[nb[d]]);
  let best = -1;
  let bestScore = -1;
  for (const cid of chunksControlledBy(world, enemy)) {
    const base = cid << 10;
    for (let i = 0; i < 625; i++) {
      const h = base + i;
      if (hx.controller[h] !== enemy || !isLandHex(world, h)) continue;
      neighbors(world.map, h, nb2);
      let onSea = false;
      let held = false;
      for (let d = 0; d < 6; d++)
        if (nb2[d] >= 0 && isWaterHex(world, nb2[d]) && seas.has(comp[nb2[d]])) {
          onSea = true;
          // 制海 (S6-01): 上陸する海の区画の制海が 500 以上 (攻めの倍率 ×0.5 以上・上陸の命令が通る)
          held ||= seaControl(world, chunkOf(nb2[d]), country) >= SEA_HELD;
        }
      if (!onSea) continue;
      const enemiesThere = occ
        .get(h)
        .filter((id) => !fogMask || unitVisibleTo(world, country, world.units.get(id)!, fogMask)).length;
      const site = hx.site[h];
      const score =
        (site >= SITE.city ? 3000 : site === SITE.town ? 2000 : 1000) +
        (held ? SEA_HELD_SCORE : 0) -
        distance(world.map, port, h) -
        enemiesThere * 500;
      if (score > bestScore) {
        bestScore = score;
        best = h;
      }
    }
  }
  if (best < 0) return;
  // 輸送船団で渡る (NAV-05。段階 1 の簡単な輸送 sea は 2b で消した)
  planInvasion(world, country, port, best, enemy);
}

export { isAI };

/** コンピューターが遊ぶ人の国に宣戦してから 8 週の猶予の間か */
export function inGrace(world: World, from: number, player: number): boolean {
  const w = world.wars.find((x) => x.a === from && x.b === player);
  if (!w) return false;
  if (warWithoutGrace(world, from, player, w.startTick)) return false; // 条約を破った国への宣戦は猶予なし (S4-04)
  const days = surpriseGraceDays(world, from, player, w.startTick) ?? found.warGraceDays; // 奇襲は人の国へ 3 日 (段階 6)
  return world.tick < w.startTick + days * TICKS_PER_DAY;
}

/**
 * 講和の条件 (STAGE1 S1-11): 片方が都市の 30% 以上を失った、または 1 年たって前線が 5% も動かない。
 * 1 年の区切りを過ぎて動いていたら、区切りを今にずらす (このとき戦争の記録を書きかえる)。
 */
export function peaceAllowed(world: World, w: War): boolean {
  if (lostCityShare(world, w.a) >= A.peaceCitiesLost || lostCityShare(world, w.b) >= A.peaceCitiesLost)
    return true;
  if (world.tick - w.checkTick < plain.peaceAfterDays * TICKS_PER_DAY) return false;
  const counts = controlledCounts(world);
  const a = counts.get(w.a) ?? 0;
  if (Math.abs(a - w.aHexesAtCheck) * 1000 < w.aHexesAtCheck * A.peaceFrontChange) return true;
  w.checkTick = world.tick;
  w.aHexesAtCheck = a;
  w.bHexesAtCheck = counts.get(w.b) ?? 0;
  return false;
}

/**
 * 自国の領土から、無主地を通る陸の道で 20 マス以内に領土がある国 (DQ14)。
 * 領土の端から、マス数で 20 まで無主地を広げて探す (重さではなく数)
 */
export function nearCountries(world: World, country: number): number[] {
  const range = plain.nearWarRange;
  if (range <= 0) return [];
  const hx = world.map.hex;
  const dist = new Map<number, number>();
  const q: number[] = [];
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== country) continue;
      neighbors(world.map, h, nb);
      for (let d = 0; d < 6; d++) {
        const n = nb[d];
        if (n >= 0 && hx.controller[n] === 0 && isLandHex(world, n) && !dist.has(n)) {
          dist.set(n, 1);
          q.push(n);
        }
      }
    }
  const found2 = new Set<number>();
  for (let k = 0; k < q.length; k++) {
    const h = q[k];
    const d0 = dist.get(h)!;
    neighbors(world.map, h, nb);
    for (let d = 0; d < 6; d++) {
      const n = nb[d];
      if (n < 0 || !isLandHex(world, n)) continue;
      const o = hx.controller[n];
      if (o !== 0 && o !== country) found2.add(o);
      if (o === 0 && !dist.has(n) && d0 < range) {
        dist.set(n, d0 + 1);
        q.push(n);
      }
    }
  }
  return [...found2].sort((a, b) => a - b);
}
