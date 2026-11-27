// 補給 (STAGE1 S1-10、GAME_RULES 7 章)。量は数えず「距離」だけ。
// - 出発点: 首都 100、都市 80、町 50 (占領した首都・都市は都市、町は町として使える)
// - 自国が支配するマスと無主地を通る (N3)。同盟国と通行の許可をくれた国のマスも通る (11/16 囲まれた飛び地。出発点は自国の物だけ)。戦争している国の陸の部隊がいるマスは通れない (DQ15)。1 マスの重さ = 地形の移動の重さ × (道路 0.5 / 鉄道 0.2) × (砂漠 1.5)
// - 港どうしは海の道 (11/16、sealanes.ts) の線でつながる (海のマス 1 つ 0.05 ÷ 線の太さ。切れた線は使えない。DQ4)
// - 空港どうしは空の道 (11/16、airlanes.ts) の線でつながる (空港の間のマス 1 つ 0.05 ÷ 線の太さ + 積み下ろし 20)
// - 重さ d: 0〜10 は 100%、10〜50 は 100% → 40%、それより遠いと 40%、道がつながらないと 25%
// - 出発点の強さが 100 より小さいときは、その分だけ上限が下がる (町から出る補給は最大 50%)
// - 国ごとにゲーム 1 日に 1 回 (国の番号で時間をずらす)
import { cityTerrain, infraRule, plain, supplyRules, terrains } from '@game/data';
import { SITE, neighbors } from './hex';
import { multiSourceDistances } from './path';
import type { World } from './state';
import { ownLaneLinks } from './sealanes';
import { airHopCost, ownAirLinks } from './airlanes';
import { supplyPassOf } from './diplomacy';
import { atWar, chunksControlledBy, isWaterHex } from './world';
import { isWallHex, wallBlocksSupply } from './fort';
import { techEffect } from './research';

const S = supplyRules;
const FULL = S.fullUntil; // 10 × 1000
const FADE = S.fadeUntil; // 50 × 1000
const FAR = S.farPercent / 1000;
const CUT = S.cutPercent / 1000;

/** 補給の重さ d (×1000) → 強さ (%) */
export function supplyPercent(d: number): number {
  if (d <= FULL) return 100;
  if (d >= FADE) return FAR;
  return 100 - Math.floor(((d - FULL) * (100 - FAR)) / (FADE - FULL));
}

/** 海の区切り (つながった海ごとの番号)。地図が広がったら作り直す */
const seaCache = new WeakMap<World, { version: number; comp: Int32Array }>();
export function seaComponents(world: World): Int32Array {
  const c = seaCache.get(world);
  if (c && c.version === world.mapVersion && c.comp.length === world.map.capacity << 10) return c.comp;
  const n = world.map.capacity << 10;
  const comp = new Int32Array(n).fill(-1);
  const ids = [...world.map.chunks.keys()].sort((a, b) => a - b);
  const q: number[] = [];
  const nb = new Int32Array(6);
  for (const cid of ids)
    for (let i = 0; i < 625; i++) {
      const s = (cid << 10) + i;
      if (comp[s] >= 0 || !isWaterHex(world, s)) continue;
      comp[s] = s;
      q.length = 0;
      q.push(s);
      for (let k = 0; k < q.length; k++) {
        const h = q[k];
        neighbors(world.map, h, nb);
        for (let d = 0; d < 6; d++) {
          const j = nb[d];
          if (j >= 0 && comp[j] < 0 && isWaterHex(world, j)) {
            comp[j] = s;
            q.push(j);
          }
        }
      }
    }
  seaCache.set(world, { version: world.mapVersion, comp });
  return comp;
}

let reachBuf = new Uint8Array(0);
function reachScratch(world: World): Uint8Array {
  const n = world.map.capacity << 10;
  if (reachBuf.length !== n) reachBuf = new Uint8Array(n);
  return reachBuf;
}

let bestBuf = new Uint8Array(0);
function bestScratch(world: World): Uint8Array {
  const n = world.map.capacity << 10;
  if (bestBuf.length !== n) bestBuf = new Uint8Array(n);
  return bestBuf;
}

let blockBuf = new Uint8Array(0);
let blockFor = -1;
/** 補給が通れる、ほかの国の印 (国の番号で引く。measureSupply の中で blockFor の国の分だけ立てる) */
let passBuf = new Uint8Array(0);

/**
 * 補給が通れる、ほかの国の印 (11/16 囲まれた飛び地): 同盟国と通行の許可をくれた国 (diplomacy.ts supplyPassOf) に 1 を立て、立てた国の一覧を返す (後で消す用)。
 * 補給を 1 回測るごとに 1 回だけ作る (1 歩ごとには条約を見ない)
 */
export function markSupplyPass(world: World, country: number, mark: Uint8Array): number[] {
  const out = supplyPassOf(world, country);
  for (const c of out) mark[c] = 1;
  return out;
}
/**
 * 補給を止める敵の部隊のマス (DQ15): 測るその時点で、戦争している国の陸の部隊がいるマス。
 * 持ち主・支配が誰でも (無主地でも、自国のマスでも) 通れない。戦争していない国の部隊は止めない。
 * 段階 2 の幹線の「道すじが使えない」もこの関数を使う。戻り値は印をつけたマスの一覧 (後で消す用)
 */
export function markEnemyUnitHexes(world: World, country: number, mark: Uint8Array): number[] {
  const out: number[] = [];
  for (const u of world.units.values()) {
    if (u.atSea || !atWar(world, country, u.country) || mark[u.hex]) continue;
    mark[u.hex] = 1;
    out.push(u.hex);
  }
  return out;
}

/** 補給の出発点 (段階 2 で { hex, stock, capacity } に増える。S1-10) */
export type SupplySource = { hex: number; strength: number };

/** 末端の測り結果: その国が支配するマスごとの強さ (%) と「囲まれた (道がない)」か */
/** hexes = 自国が支配するマス。open = 通った無主地・同盟国・通行の許可をくれた国のマスの強さ (開拓に出た部隊・よその国にいる部隊用。N3) */
export type SupplyMeasure = {
  hexes: number[];
  percent: Uint8Array;
  cut: Uint8Array;
  open: Map<number, number>;
};

/** (1) 出発点の一覧: 自分の首都 100、都市 (占領した首都も) 80、町 50 */
export function supplySources(world: World, country: number): SupplySource[] {
  const hx = world.map.hex;
  const out: SupplySource[] = [];
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== country) continue;
      const site = hx.site[h];
      if (site === SITE.none) continue;
      const strength =
        site === SITE.capital && hx.owner[h] === country
          ? plain.supplySources.capital
          : site >= SITE.city
            ? plain.supplySources.city
            : plain.supplySources.town;
      out.push({ hex: h, strength });
    }
  return out;
}

/**
 * (2) 末端: 出発点から重さを測る。重さ 50 までは近いほど強く、それより遠いと 40%、道がつながらないと 25% (囲まれた)。
 * 自国が支配する陸だけを通る。港どうしは海の道の線で「海のマス × 0.05 ÷ 線の太さ」でつながる (DQ4・11/16)。
 */
export function measureSupply(world: World, country: number, allSources: SupplySource[]): SupplyMeasure {
  const n = world.map.capacity << 10;
  if (blockBuf.length !== n) blockBuf = new Uint8Array(n);
  const blocked = markEnemyUnitHexes(world, country, blockBuf);
  if (passBuf.length < world.countries.length) passBuf = new Uint8Array(world.countries.length + 16);
  const passed = markSupplyPass(world, country, passBuf);
  blockFor = country;
  try {
    return measureInner(
      world,
      country,
      allSources.filter((s) => !blockBuf[s.hex]),
    );
  } finally {
    for (const h of blocked) blockBuf[h] = 0;
    for (const c of passed) passBuf[c] = 0;
    blockFor = -1;
  }
}

function measureInner(world: World, country: number, sources: SupplySource[]): SupplyMeasure {
  const hx = world.map.hex;
  const hexes: number[] = [];
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] === country) hexes.push(h);
    }
  // 同じ強さの出発点ごとにまとめて測る (強い順)
  const strengths = [...new Set(sources.map((s) => s.strength))].sort((a, b) => b - a);
  // 港どうしは海の道 (11/16、sealanes.ts) の線でだけつながる。切れた線は使えない
  const links = ownLaneLinks(world, country).filter((l) => l.strength > 0);
  const seaCost = S.seaCostPerHex; // 0.05 × 1000 = 50
  // 線の端から端への重さ (海の道 = 海のマス × 0.05 ÷ 線の太さ + 積み下ろし 10、そのあとに空の道 = 空港の間のマス × 0.05 ÷ 線の太さ + 20)
  const hops: { a: number; b: number; base: number }[] = links.map((l) => ({
    a: l.a,
    b: l.b,
    base: Math.floor((l.len * seaCost * 1000) / l.strength) + FULL,
  }));
  for (const l of ownAirLinks(world, country))
    if (l.strength > 0) hops.push({ a: l.a, b: l.b, base: airHopCost(l.len, l.strength) });
  const best = bestScratch(world);
  const touched: number[] = [];
  const cost = (from: number, to: number, dir: number) => stepSupplyCost(world, country, from, to, dir);
  // 国の研究 supply (鉄道網・自動車化・通信網。11/16 総合受付): 重さ d を ×1000/(1000 + supply) に縮める。探す上限も同じだけ広げる
  const sk =
    1000 + Math.max(0, world.countries[country] ? techEffect(world.countries[country], 'supply') : 0);
  const shrink = (d: number) => (sk === 1000 ? d : Math.floor((d * 1000) / sk));
  const fade = sk === 1000 ? FADE : Math.ceil((FADE * sk) / 1000);
  for (const cap of strengths) {
    const src = sources.filter((s) => s.strength === cap).map((s) => s.hex);
    multiSourceDistances(world.map, src, cost, fade, (h, d) => {
      if (hx.controller[h] !== country) touched.push(h);
      const v = Math.min(cap, supplyPercent(shrink(d)));
      if (v > best[h]) best[h] = v;
    });
    // 港どうし・空港どうし: 線の片方の端に届いていれば、もう片方の端から陸で広げ直す (重さ = 上の hops)。
    // 線の先の線へも届くよう、広げる端がなくなるまでくり返す
    const done = new Set<number>();
    for (let pass = 0; pass <= hops.length; pass++) {
      let any = false;
      for (const l of hops)
        for (const [a, p] of [
          [l.a, l.b],
          [l.b, l.a],
        ]) {
          if (done.has(p) || !best[a] || best[p] >= cap) continue;
          const base = l.base;
          if (base >= fade) continue;
          done.add(p);
          any = true;
          multiSourceDistances(world.map, [p], cost, fade - base, (h, d) => {
            if (hx.controller[h] !== country) touched.push(h);
            const v = Math.min(cap, supplyPercent(shrink(d + base)));
            if (v > best[h]) best[h] = v;
          });
        }
      if (!any) break;
    }
  }
  // つながっているか (港どうしも数える)
  const reach = reachScratch(world);
  const q: number[] = [];
  for (const s of sources)
    if (!reach[s.hex]) {
      reach[s.hex] = 1;
      q.push(s.hex);
    }
  const sea = new Map<number, number[]>();
  for (const l of hops)
    for (const [a, b] of [
      [l.a, l.b],
      [l.b, l.a],
    ]) {
      let x = sea.get(a);
      if (!x) sea.set(a, (x = []));
      x.push(b);
    }
  const nb = new Int32Array(6);
  for (let k = 0; k < q.length; k++) {
    const h = q[k];
    neighbors(world.map, h, nb);
    for (let d = 0; d < 6; d++) {
      const j = nb[d];
      if (j >= 0 && !reach[j] && cost(h, j, d) >= 0) {
        reach[j] = 1;
        q.push(j);
        if (hx.controller[j] !== country) touched.push(j);
      }
    }
    for (const p of sea.get(h) ?? [])
      if (!reach[p]) {
        reach[p] = 1;
        q.push(p);
      }
  }
  const percent = new Uint8Array(hexes.length);
  const cut = new Uint8Array(hexes.length);
  hexes.forEach((h, k) => {
    percent[k] = best[h] || (reach[h] ? FAR : CUT);
    cut[k] = reach[h] ? 0 : 1;
    best[h] = 0;
    reach[h] = 0;
  });
  // 通った無主地・同盟国と通行の許可をくれた国のマス: 強さを残してから使い回しの配列を戻す
  const open = new Map<number, number>();
  for (const h of touched) {
    if (hx.controller[h] !== country && !open.has(h)) open.set(h, best[h] || (reach[h] ? FAR : CUT));
    best[h] = 0;
    reach[h] = 0;
  }
  return { hexes, percent, cut, open };
}

/**
 * (3) 部隊ごとの足り具合 (糧食・燃料・弾薬、0〜1000)。段階 1 は 3 つとも補給の強さ × 10。
 * 戦い・結束の戻り・補充はこの 3 つを読む。自国の支配でないマス (無主地など) は届かない扱い
 */
export function writeUnitSupply(world: World, country: number, m?: SupplyMeasure): void {
  if (world.logistics) return; // 運ぶ形 (S2-06) は logisticsDay が届いた量で書く
  const hx = world.map.hex;
  for (const u of world.units.values()) {
    if (u.country !== country || u.atSea) continue;
    const ctl = hx.controller[u.hex];
    const v = (ctl === country ? world.supply[u.hex] : (m?.open.get(u.hex) ?? CUT)) * 10;
    u.supplyFood = v;
    u.supplyFuel = v;
    u.supplyAmmo = v;
  }
}

/** 1 つの国の補給: 出発点 → 末端 → マスと部隊に書く (ゲーム 1 日に 1 回) */
export function computeSupply(world: World, country: number): SupplyMeasure {
  const m = measureSupply(world, country, supplySources(world, country));
  m.hexes.forEach((h, k) => (world.supply[h] = m.percent[k]));
  writeUnitSupply(world, country, m);
  return m;
}

/** 補給の 1 歩の重さ ×1000 (自国が支配する陸・無主地・同盟国と通行の許可をくれた国の陸) */
export function stepSupplyCost(world: World, country: number, from: number, to: number, dir: number): number {
  const hx = world.map.hex;
  // 通れるのは自国が支配するマスと無主地 (N3)、同盟国と通行の許可をくれた国のマス (11/16。measureSupply の中で印をつける)。
  // 敵・中立の国のマスは通れない
  const ctl = hx.controller[to];
  if (ctl !== country && ctl !== 0 && !(blockFor === country && passBuf[ctl])) return -1;
  // 戦争している国の陸の部隊がいるマスは通れない (DQ15。measureSupply の中で印をつける)
  // ほかの国の防壁も通れない (S2-05、RC-27)。城門は同盟国・通行の許可をくれた国の物なら通る (11/16。印は measureSupply で立てた物)
  if (wallBlocksSupply(world, country, to, blockFor === country ? passBuf : undefined)) return -1;
  // 防壁のマスは誰の補給の道すじも通さない (23:1x): 自国の壁のマスまでは届くが、そこから先へは出ない。城門は通る
  if (isWallHex(world, from)) return -1;
  if (blockFor === country && blockBuf[to]) return -1;
  const tid = hx.terrain[to];
  if (!T_LAND[tid]) return -1;
  let c = hx.site[to] === SITE.city ? cityTerrain.moveCost : T_MOVE[tid];
  if (hx.rails[from] & (1 << dir)) c = Math.floor((c * infraRule.railSupply) / 1000);
  else if (hx.roads[from] & (1 << dir)) c = Math.floor((c * infraRule.roadSupply) / 1000);
  return Math.floor((c * T_SUPPLY[tid]) / 1000);
}
// 地形ごとの値の表 (terrainAt を毎回呼ばずに引く)
const T_LAND = terrains.map((t) => !t.water && t.passable);
const T_MOVE = terrains.map((t) => t.moveCost);
const T_SUPPLY = terrains.map((t) => t.supplyCost);

/** 囲まれている (補給が届かない) か */
export function isCut(world: World, h: number): boolean {
  return world.supply[h] <= CUT;
}
