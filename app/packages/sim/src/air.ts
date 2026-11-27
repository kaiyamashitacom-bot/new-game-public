// 空の部隊と空域 (S2-23、GAME_RULES 5 章「空の部隊」・6 章「空の戦い」「1 刻みの計算」「爆撃」・10 章の空域)。
// - 空域 = 25 × 25 マスの区画 (= 地図の区画の番号)。航空団は world.b2.wings、基地は空港 (6 団、小さな飛行場 2) か空母
// - 任務 airMission { wingIds, kind, hex }: 基地から目標 (空域の真ん中かマス) までが航続 (片道) の中
// - 制空の度合い c = (自分 ÷ 相手 − 1) を 0〜1 に (制空・迎え撃ちの航空団の 対空戦 × 兵力 %。相手がいなければ 1)
// - 兵力の減り: r = 相手の 対空戦 × 兵力 % の合計 ÷ 自分の側の 防御 × 兵力 % の合計 (0.1〜4)、−0.1 × r %/刻み。
//   自分の側の c ≥ 0.5 なら爆撃機・輸送機の受ける分は半分。高射砲 (陸の対空・艦の対空) は −0.1 × 受けた ÷ 防御
// - 30% を切ったら基地へ戻って補充 (空港の働きの割合で 1 日 +2%)。満タンまで任務に出ない
// - 戦略爆撃: 壊れ度 + 対地 × 0.1% × 兵力 % × 効き目 /刻み (建物・鉄道・建設中の物は 2 倍の進みが下がる)
// - 地上支援: 1 航空団 +5% (最大 +30%) × 効き目。艦隊・港湾攻撃: 海の戦いと同じ式で艦を撃つ
// - 輸送: 囲まれた部隊に 1 日 3 日分の物資 (兵力 % × 効き目)、空挺の降下 (20 マス、結束 −30)
import { unitDefs, type UnitDef } from '@game/data';
import type { Battle, Unit, World } from './state';
import { b2, type AirMissionKind, type Wing } from './state2b';
import { chunkOf, distance, neighbors } from './hex';
import { defOf } from './models';
import { addLog, atWar, countryName, isLandHex, unitDef, TICKS_PER_DAY } from './world';
import { airportsOf, wingsAt } from './production2b';
import { bigWork } from './shape';
import { unitNeeds } from './logistics';
import { fortAt } from './fort';
import type { Changes } from './occupy';
import { occupy } from './occupy';
import { techEffect } from './research';
import { aaFireMul, enemyAirMul } from './defense';
import { pruneFormations } from './formation';
import { shipDef } from './naval';
import { checkReactorAccident } from './tech_buildings';
import { wasteland } from './wmd';
import { bombardMul, seaControl } from './seacontrol';

const ONE = 1000;
const nb6 = new Int32Array(6);
const SUPPORT_PER_WING = 50;
const SUPPORT_MAX = 300;
const BOMBERS = new Set(['tacBomber', 'heavyBomber', 'carrierAir', 'jetBomber', 'rotorAttack']);
const TRANSPORTS = new Set(['transportAir', 'rotorTransport']);
const FIGHTER_KINDS: AirMissionKind[] = ['superiority', 'intercept'];
/** 飛行機の航続をなくす (11/13 ユーザー「飛行機の範囲無限化」)。任務・灰燼弾を運ぶ爆撃機は距離で断らない (空挺の降下の 20 マスも 11/14 になくした) */
export const AIR_RANGE_UNLIMITED = true;

export function wingDef(world: World, w: Wing): UnitDef {
  return defOf(world, w.type, w.model);
}
const airOf = (world: World, w: Wing) => wingDef(world, w).air!;

/** 空域の真ん中のマス */
export function zoneCenter(zone: number): number {
  return (zone << 10) + 12 * 25 + 12;
}
/** 航空団のいる所 (空港のマスか空母のマス) */
export function wingHome(world: World, w: Wing): number {
  if (w.carrier >= 0) return b2(world).ships.find((s) => s.id === w.carrier)?.hex ?? -1;
  return w.base;
}

/** 任務を出す (airMission)。kind = superiority / intercept / support / strategic / naval / transport / recon。hex = 目標 */
export function orderAirMission(
  world: World,
  country: number,
  ids: number[],
  kind: AirMissionKind | 'none',
  hex: number,
  supplyUnit?: number,
): { id: number; reason: string }[] {
  const out: { id: number; reason: string }[] = [];
  for (const id of ids) {
    const w = b2(world).wings.find((x) => x.id === id);
    if (!w || w.country !== country) {
      out.push({ id, reason: '自国の航空団ではない' });
      continue;
    }
    if (kind === 'none') {
      w.mission = null;
      continue;
    }
    const why = missionCheck(world, w, kind, hex);
    if (why) {
      out.push({ id, reason: why });
      continue;
    }
    w.mission = { kind, zone: chunkOf(hex), hex, supplyUnit };
  }
  zoneCache = null;
  return out;
}

export function missionCheck(world: World, w: Wing, kind: AirMissionKind, hex: number): string | null {
  if (!world.map.chunks.has(hex >> 10)) return 'そのマスはない';
  if (w.resting) return '補充中';
  const key = unitDefs[w.type].key;
  const a = airOf(world, w);
  const fighterOk = a.airAttack >= 12; // 戦闘機・艦上機・噴進戦闘機
  if ((kind === 'superiority' || kind === 'intercept') && !fighterOk) return '制空は戦闘機の任務';
  if ((kind === 'strategic' || kind === 'support') && !(a.ground > 0)) return '対地の力がない';
  if (kind === 'naval' && !(a.naval > 0)) return '対艦の力がない';
  if (kind === 'transport' && !TRANSPORTS.has(key)) return '輸送は輸送機の任務';
  if (kind === 'recon' && key !== 'reconAir') return '偵察は偵察機の任務';
  if (kind === 'intercept' && world.map.hex.controller[zoneCenter(chunkOf(hex))] !== w.country)
    return '迎え撃ちは自国の空域だけ';
  const home = wingHome(world, w);
  const target =
    kind === 'superiority' || kind === 'intercept' || kind === 'recon' ? zoneCenter(chunkOf(hex)) : hex;
  if (home < 0) return '基地がない';
  if (!AIR_RANGE_UNLIMITED && distance(world.map, home, target) > a.range) return `航続 ${a.range} マスの外`;
  return null;
}

/** 基地を移す (airBase): 自国の空港 (空きのある所) か、自国の空母 (艦上機だけ、載る数まで) */
export function orderAirBase(
  world: World,
  country: number,
  ids: number[],
  base: number,
  carrier = -1,
): string | null {
  const s = b2(world);
  for (const id of ids) {
    const w = s.wings.find((x) => x.id === id);
    if (!w || w.country !== country) return '自国の航空団ではない';
    if (carrier >= 0) {
      const sh = s.ships.find((x) => x.id === carrier && x.country === country);
      const deck = sh ? (shipDef(world, sh).sea?.deck ?? 0) : 0;
      if (!deck) return '空母ではない';
      if (unitDefs[w.type].key !== 'carrierAir') return '空母に載るのは艦上機だけ';
      if (s.wings.filter((x) => x.carrier === carrier).length >= deck)
        return `空母に載るのは ${deck} 航空団まで`;
      w.carrier = carrier;
      w.base = -1;
    } else {
      const ap = airportsOf(world, country).find((a) => a.hex === base);
      if (!ap) return '自国の使える空港ではない';
      if (wingsAt(world, base) >= ap.cap) return `この空港は ${ap.cap} 航空団まで`;
      w.base = base;
      w.carrier = -1;
    }
    w.mission = null;
  }
  zoneCache = null;
  return null;
}

// ---------------------------------------------------------------- 制空の度合い
type ZoneState = {
  fight: Map<number, number>;
  def: Map<number, number>;
  air: Map<number, number>;
  wings: Wing[];
};
let zoneCache: { tick: number; world: World; zones: Map<number, ZoneState>; n: number } | null = null;

function activeWings(world: World): Wing[] {
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  return b2(world).wings.filter((w) => w.mission && !w.resting && w.grounded !== day && w.strength > 0);
}
function zones(world: World): Map<number, ZoneState> {
  const n = b2(world).wings.length;
  if (zoneCache && zoneCache.world === world && zoneCache.tick === world.tick && zoneCache.n === n)
    return zoneCache.zones;
  const zs = new Map<number, ZoneState>();
  for (const w of activeWings(world)) {
    const z = w.mission!.zone;
    let st = zs.get(z);
    if (!st) zs.set(z, (st = { fight: new Map(), def: new Map(), air: new Map(), wings: [] }));
    st.wings.push(w);
    const a = airOf(world, w);
    const p = w.strength / 100;
    st.air.set(w.country, (st.air.get(w.country) ?? 0) + Math.floor(a.airAttack * p));
    st.def.set(w.country, (st.def.get(w.country) ?? 0) + Math.floor(a.defense * p));
    if (FIGHTER_KINDS.includes(w.mission!.kind))
      st.fight.set(w.country, (st.fight.get(w.country) ?? 0) + Math.floor(a.airAttack * p));
  }
  zoneCache = { tick: world.tick, world, zones: zs, n };
  return zs;
}
function enemySum(world: World, m: Map<number, number>, country: number): number {
  let v = 0;
  for (const [c, x] of m) if (c !== country && atWar(world, c, country)) v += x;
  return v;
}

/** 国 country の空域 zone での制空の度合い c ‰ (0〜1000。相手の戦闘機がいなければ 1000) */
export function airControl(world: World, zone: number, country: number): number {
  const st = zones(world).get(zone);
  const opp = st ? enemySum(world, st.fight, country) : 0;
  if (opp === 0) return 1000;
  const own = st!.fight.get(country) ?? 0;
  return Math.max(0, Math.min(1000, Math.floor((own * 1000) / opp) - 1000));
}
/** 爆撃・地上支援の効き目 ‰ */
export function airEffect(world: World, zone: number, country: number): number {
  const st = zones(world).get(zone);
  const own = airControl(world, zone, country);
  let e = st && enemySum(world, st.fight, country) > 0 ? own : 1000;
  let enemyC = 0;
  if (st)
    for (const c of st.fight.keys())
      if (c !== country && atWar(world, c, country)) enemyC = Math.max(enemyC, airControl(world, zone, c));
  if (enemyC > own) e = Math.floor((e * (1000 - Math.floor(enemyC / 2))) / 1000);
  return e;
}

// ---------------------------------------------------------------- 陸の戦いへ (combat.ts の strike から)
/** 地上支援の倍率 ×1000 (1 航空団 +5%、最大 +30%、効き目をかける) */
export function airSupportMul(world: World, b: Battle, country: number): number {
  const s = world.b2;
  if (!s || !s.wings.length) return ONE;
  const z = chunkOf(b.hex);
  let n = 0;
  for (const w of activeWings(world))
    if (w.country === country && w.mission!.kind === 'support' && w.mission!.zone === z) n++;
  if (!n) return ONE;
  const bonus = Math.min(
    SUPPORT_MAX + techEffect(world.countries[country], 'airSupport'),
    n * SUPPORT_PER_WING,
  );
  // 空の見張り (S2-40): 守る国の空での敵の地上支援 −20%
  const owner = world.map.hex.controller[b.hex];
  const watch = owner && owner !== country ? enemyAirMul(world.countries[owner]) : 1000;
  return ONE + Math.floor((Math.floor((bonus * airEffect(world, z, country)) / 1000) * watch) / 1000);
}
/**
 * 艦砲射撃の打撃 ×1000 (戦場のとなりの海の戦艦・巡洋艦 3 隻まで、軽攻 = shore × 兵力 %。戦艦 20・重巡洋艦 10・軽巡洋艦 5)。
 * 制海 (S6-01): 艦のいる区画の制海 500 以上で全部、300〜499 で半分、300 未満で 0
 */
export function shoreBombard(world: World, b: Battle, country: number, hardness: number): number {
  const s = world.b2;
  if (!s || !s.ships.length) return 0;
  neighbors(world.map, b.hex, nb6);
  const near = new Set([...nb6].filter((x) => x >= 0));
  const big = s.ships
    .filter((x) => x.country === country && !x.retreating && near.has(x.hex))
    .filter((x) => ['battleship', 'heavyCruiser', 'lightCruiser'].includes(unitDefs[x.type].key))
    .slice(0, 3);
  let v = 0;
  for (const x of big) {
    const sh = shipDef(world, x).sea!.shore ?? 0;
    const k = bombardMul(seaControl(world, chunkOf(x.hex), country));
    if (!sh || !k) continue;
    v += Math.floor((Math.floor((((sh * 1000 * (ONE - hardness)) / ONE) * x.strength) / 100000) * k) / ONE);
  }
  return v;
}
/** 高射砲旅団 (同じマスの味方への空の打撃 −40%) */
function flakShield(world: World, h: number, country: number): number {
  for (const u of unitsByHex(world).get(h) ?? [])
    if (u.country === country && unitDefs[u.type].key === 'antiAir') return 600;
  return 1000;
}
/** マス → 陸の部隊 (刻みごとに 1 回作る。空の計算の高射砲を数えるため) */
let byHexCache: { world: World; tick: number; n: number; map: Map<number, Unit[]> } | null = null;
function unitsByHex(world: World): Map<number, Unit[]> {
  if (
    byHexCache &&
    byHexCache.world === world &&
    byHexCache.tick === world.tick &&
    byHexCache.n === world.units.size
  )
    return byHexCache.map;
  const map = new Map<number, Unit[]>();
  for (const u of world.units.values()) {
    const a = map.get(u.hex);
    if (a) a.push(u);
    else map.set(u.hex, [u]);
  }
  byHexCache = { world, tick: world.tick, n: world.units.size, map };
  return map;
}

// ---------------------------------------------------------------- 1 刻み
/** 空の 1 刻み: 空の戦い・高射砲・爆撃・艦隊攻撃・空挺 (tick2b から) */
export function airTick(world: World, ch: Changes): void {
  const s = world.b2;
  if (!s || !s.wings.length) return;
  zoneCache = null;
  const zs = zones(world);
  const loss = new Map<number, number>(); // 兵力 ×1000 の % (×1000)
  for (const [z, st] of zs) {
    for (const w of st.wings) {
      // 空の戦い: 相手の 対空戦 ÷ 自分の側の防御 (0.1〜4)
      const opp = enemySum(world, st.air, w.country);
      if (opp > 0) {
        const mine = Math.max(1, st.def.get(w.country) ?? 1);
        const r = Math.max(100, Math.min(4000, Math.floor((opp * 1000) / mine)));
        let l = Math.floor(r / 10); // 0.1 × r % → ×1000
        const key = unitDefs[w.type].key;
        if ((BOMBERS.has(key) || TRANSPORTS.has(key)) && airControl(world, z, w.country) >= 500)
          l = Math.floor(l / 2);
        loss.set(w.id, (loss.get(w.id) ?? 0) + l);
      }
      // 高射砲: 目標のマスとそのとなりの敵の対空 (陸の部隊・艦・高射砲陣地)
      const m = w.mission!;
      if (m.kind === 'support' || m.kind === 'strategic' || m.kind === 'naval' || m.kind === 'transport') {
        const aa = flakAt(world, m.hex, w.country);
        if (aa > 0) {
          const d = airOf(world, w).defense;
          loss.set(w.id, (loss.get(w.id) ?? 0) + Math.floor((aa * 100) / Math.max(1, d)));
        }
      }
    }
  }
  // 爆撃・艦隊攻撃・輸送
  for (const w of activeWings(world)) {
    const m = w.mission!;
    const p = w.strength;
    const eff = airEffect(world, m.zone, w.country);
    if (m.kind === 'strategic') {
      // 空の見張り (S2-40): 自国の空での敵の戦略爆撃 −20%
      const owner = world.map.hex.controller[m.hex];
      const watch = owner && owner !== w.country ? enemyAirMul(world.countries[owner]) : 1000;
      bomb(world, w, m.hex, Math.floor((Math.floor((airOf(world, w).ground * p * eff) / 100000) * watch) / 1000), ch);
    }
    if (m.kind === 'naval') navalStrike(world, w, eff, ch);
  }
  // 兵力を減らす・戻る
  for (const w of s.wings) {
    const l = loss.get(w.id);
    if (!l) continue;
    w.strength = Math.max(0, w.strength - Math.floor(l));
    if (w.strength < 30000) {
      w.resting = true;
      w.mission = null;
    }
  }
  s.wings = s.wings.filter((w) => w.strength > 0);
  dropParas(world, ch);
  pruneFormations(world); // 落ちた団を編隊から外す
}

/** 目標のマスとそのとなりの、country の敵の対空の合計 (陸の部隊の対空・高射砲陣地・艦の対空) */
function flakAt(world: World, h: number, country: number): number {
  neighbors(world.map, h, nb6);
  const near = new Set([h, ...nb6].filter((x) => x >= 0));
  let v = 0;
  const by = unitsByHex(world);
  for (const x of near)
    for (const u of by.get(x) ?? [])
      if (atWar(world, u.country, country)) {
        const aa = Math.floor((unitDef(u).antiAir * u.strength) / 100000);
        // 空の見張り (S2-40): 高射砲旅団の対空 +20%
        v += unitDef(u).key === 'antiAir' ? Math.floor((aa * aaFireMul(world.countries[u.country])) / 1000) : aa;
      }
  for (const x of near) {
    const f = fortAt(world, x);
    if (f && f.key === 'flak' && atWar(world, world.map.hex.controller[x], country)) {
      const o = world.countries[world.map.hex.controller[x]];
      v += Math.floor(((14 + Math.floor(techEffect(o, 'flak') / 100)) * aaFireMul(o)) / 1000); // 空の見張り +20%
    }
  }
  for (const s of world.b2?.ships ?? [])
    if (near.has(s.hex) && atWar(world, s.country, country)) v += shipDef(world, s).sea!.antiAir;
  return v;
}

/** 爆撃: 壊れ度 + 対地 × 0.1% × 兵力 % × 効き目 /刻み (たまった分を整数の壊れ度に)。v = 対地 × 兵力% × 効き目 ×1000 */
function bomb(world: World, w: Wing, h: number, v: number, ch: Changes): void {
  const hx = world.map.hex;
  const owner = hx.controller[h];
  if (!owner || !atWar(world, owner, w.country)) return;
  const dmg = Math.floor((v * flakShield(world, h, owner)) / 10000); // 壊れ度 ×1000 (対地 × 0.1%)
  const acc0 = b2(world).bombAcc;
  const key = `${w.country}:${h}`;
  const acc = (acc0[key] ?? 0) + dmg;
  const whole = Math.floor(acc / 1000);
  acc0[key] = acc - whole * 1000;
  if (!whole) return;
  const wasBroken = hx.buildingDamage[h] >= 100;
  if (hx.building[h]) {
    hx.buildingDamage[h] = Math.min(100, hx.buildingDamage[h] + whole);
    checkReactorAccident(world, h, (x, y) => wasteland(world, x, y));
  }
  // 鉄道の辺: 壊れ度 50 を超えた爆撃のマスの鉄道は切れる
  const rk = `${w.country}:r${h}`;
  if (hx.rails[h] && (acc0[rk] = (acc0[rk] ?? 0) + whole) >= 50) {
    hx.railDamage[h] |= hx.rails[h];
    acc0[rk] = 0;
  }
  // 建設途中の物: 入る壊れ度の 2 倍の % だけ進みが下がる (4 章「攻撃された工事」)
  for (const j of world.buildJobs)
    if (j.hex === h && j.paid && j.country === owner)
      j.progress = Math.max(0, j.progress - Math.floor((j.daysTotal * 1000 * whole * 2) / 100));
  ch.hexes.add(h);
  if (!wasBroken && hx.buildingDamage[h] >= 100 && hx.building[h])
    // 大破したときだけ 1 行
    addLog(world, 'bombing', [w.country, owner], h, `${countryName(world, owner)}の施設、空襲により大破。`);
}

/** 艦隊・港湾攻撃: 目標の空域の敵の艦に、対艦 × 兵力 % × 効き目 を防御の割合で (海の戦いの式) */
function navalStrike(world: World, w: Wing, eff: number, ch: Changes): void {
  const s = b2(world);
  const targets = s.ships.filter(
    (x) =>
      chunkOf(x.hex) === w.mission!.zone &&
      atWar(world, x.country, w.country) &&
      unitDefs[x.type].key !== 'submarine',
  );
  if (!targets.length) return;
  const att = airOf(world, w).naval;
  const tot = targets.reduce((a, x) => a + shipDef(world, x).sea!.defense, 0);
  for (const t of targets) {
    const d = shipDef(world, t).sea!.defense;
    const dmg = Math.floor((((((att * w.strength) / 100) * d) / tot) * eff) / 1000);
    t.strength = Math.max(0, t.strength - Math.floor((6 * dmg) / d));
  }
  for (const t of targets.filter((x) => x.strength <= 0)) {
    s.ships.splice(s.ships.indexOf(t), 1);
    for (const id of t.cargo) world.units.delete(id);
    ch.chunks.add(chunkOf(t.hex));
    addLog(
      world,
      'sunk',
      [t.country],
      t.hex,
      `${countryName(world, t.country)}の${unitDefs[t.type].name}、空襲により撃沈さる。`,
    );
  }
}

// ---------------------------------------------------------------- 空挺・輸送
/** 空挺の降下 (paradrop): 輸送機の基地にいる空挺の部隊を 20 マス先 (航続の中) の陸へ。降りた日は結束 −30。敵の部隊のいるマスは不可 */
export function orderParadrop(
  world: World,
  country: number,
  unitIds: number[],
  wingId: number,
  target: number,
): string | null {
  const s = b2(world);
  const w = s.wings.find((x) => x.id === wingId && x.country === country);
  if (!w || !TRANSPORTS.has(unitDefs[w.type].key)) return '自国の輸送機の航空団がない';
  if (w.resting) return '輸送機は補充中';
  const home = wingHome(world, w);
  if (!isLandHex(world, target)) return '陸のマスにだけ降りられる';
  // 降下の距離の制限なし (11/14 ユーザー「20マスの制限解除」)。航続の決まりを戻したときだけ 20 マスと航続の短い方
  if (!AIR_RANGE_UNLIMITED && distance(world.map, home, target) > Math.min(20, airOf(world, w).range)) return '20 マスの外';
  for (const u of world.units.values())
    if (u.hex === target && u.country !== country) return '部隊のいるマスには降りられない';
  for (const id of unitIds) {
    const u = world.units.get(id);
    if (!u || u.country !== country || unitDefs[u.type].key !== 'airborne') return '空挺の部隊だけ降りられる';
    if (u.hex !== home) return '輸送機の基地にいる空挺だけ';
  }
  s.drops ??= [];
  for (const id of unitIds) s.drops.push({ unit: id, hex: target });
  return null;
}
function dropParas(world: World, ch: Changes): void {
  const s = b2(world);
  if (!s.drops?.length) return;
  for (const d of s.drops) {
    const u = world.units.get(d.unit);
    if (!u) continue;
    ch.chunks.add(chunkOf(u.hex));
    u.hex = d.hex;
    u.order = { kind: 'idle' };
    u.path = [];
    u.org = Math.max(0, u.org - 30000);
    ch.chunks.add(chunkOf(d.hex));
    const c = world.map.hex.controller[d.hex];
    if (c && c !== u.country && atWar(world, u.country, c)) occupy(world, d.hex, u.country, ch);
  }
  s.drops = [];
}

/** 国の 1 日の航空団: 維持・燃料 (任務の日だけ。足りない日は飛ばない)・補充・基地を失ったら移る・空からの補給 */
export function airDay(world: World, country: number): void {
  const s = world.b2;
  if (!s) return;
  const c = world.countries[country];
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  const ports = airportsOf(world, country);
  for (const w of s.wings) {
    if (w.country !== country) continue;
    const d = wingDef(world, w);
    c.stock.money -= d.production * 10;
    c.ledger.out.money = (c.ledger.out.money ?? 0) + d.production * 10;
    // 基地の空港が使えない → いちばん近い空きのある空港へ (なければ消える)
    if (w.carrier < 0 && !ports.some((a) => a.hex === w.base)) {
      const free = ports
        .filter((a) => wingsAt(world, a.hex) < a.cap)
        .sort(
          (a, b) => distance(world.map, w.base, a.hex) - distance(world.map, w.base, b.hex) || a.hex - b.hex,
        )[0];
      if (free) w.base = free.hex;
      else w.strength = 0;
      w.mission = null;
    }
    if (w.mission) {
      if (c.stock.oil >= d.oilPerDay * 1000) c.stock.oil -= d.oilPerDay * 1000;
      else w.grounded = day + 1;
    }
    if (w.resting) {
      const big =
        w.carrier < 0 ? world.bigBuildings.find((b) => b.key === 'airport' && b.hex === w.base) : undefined;
      const work = big ? bigWork(world, big, country) : 1000;
      w.strength = Math.min(100000, w.strength + Math.floor((2000 * work) / 1000));
      if (w.strength >= 100000) w.resting = false;
    }
    // 空からの補給: 目標の部隊に 1 日 3 日分 × 兵力 % × 効き目
    if (w.mission?.kind === 'transport' && w.mission.supplyUnit !== undefined) {
      const u = world.units.get(w.mission.supplyUnit);
      if (u && u.country === country) airSupply(world, w, u);
    }
  }
  s.wings = s.wings.filter((w) => w.strength > 0);
}
function airSupply(world: World, w: Wing, u: Unit): void {
  const n = unitNeeds(u.type);
  const k = Math.floor((3 * w.strength * airEffect(world, w.mission!.zone, w.country)) / 100000);
  const carry = u.carry ?? { food: 0, fuel: 0, ammo: 0 };
  carry.food = Math.min(n[0] * 20, carry.food + Math.floor((n[0] * k) / 1000));
  carry.fuel = Math.min(n[1] * 20, carry.fuel + Math.floor((n[1] * k) / 1000));
  carry.ammo = Math.min(n[2] * 20, carry.ammo + Math.floor((n[2] * k) / 1000));
  u.carry = carry;
}

/** 偵察の任務の空域 (霧 S2-30 で「空域の全部が見える」に使う) */
export function reconZones(world: World, country: number): number[] {
  return activeWings(world)
    .filter((w) => w.country === country && w.mission!.kind === 'recon')
    .map((w) => w.mission!.zone)
    .sort((a, b) => a - b);
}

/**
 * 画面へ: 空中戦 (同じ空域に、戦争している国どうしの任務中の航空団がいる所。11/13 ユーザー「上空で戦闘」)。
 * 見るだけ (world を書きかえない)。sides = 国ごとの 航空団の数・兵力の合計 (%)・戦闘機の数・制空 ‰
 */
export type AirFightView = {
  zone: number;
  /** 目標のマス (いちばん番号の小さい航空団の任務のマス) */
  hex: number;
  sides: { country: number; wings: number; strength: number; fighters: number; control: number }[];
};
export function airFightsView(world: World): AirFightView[] {
  if (!world.b2 || !world.b2.wings.length) return [];
  const out: AirFightView[] = [];
  for (const [z, st] of [...zones(world)].sort((a, b) => a[0] - b[0])) {
    const cs = [...new Set(st.wings.map((w) => w.country))].sort((a, b) => a - b);
    if (!cs.some((a) => cs.some((b) => a < b && atWar(world, a, b)))) continue;
    const ws = [...st.wings].sort((a, b) => a.id - b.id);
    out.push({
      zone: z,
      hex: ws[0].mission!.hex,
      sides: cs.map((c) => {
        const mine = ws.filter((w) => w.country === c);
        return {
          country: c,
          wings: mine.length,
          strength: Math.floor(mine.reduce((a, w) => a + w.strength, 0) / 1000),
          fighters: mine.filter((w) => FIGHTER_KINDS.includes(w.mission!.kind)).length,
          control: airControl(world, z, c),
        };
      }),
    });
  }
  return out;
}

/** 画面へ: 航空団の一覧 */
export function wingsView(world: World) {
  const fl = new Map<number, number>();
  for (const f of world.b2?.formations ?? []) for (const id of f.wings) fl.set(id, f.id);
  return b2(world).wings.map((w) => ({
    formation: fl.get(w.id),
    id: w.id,
    country: w.country,
    unitKey: unitDefs[w.type].key,
    model: w.model,
    base: w.base,
    carrier: w.carrier,
    strength: Math.floor(w.strength / 1000),
    mission: w.mission ? { kind: w.mission.kind, zone: w.mission.zone, hex: w.mission.hex } : null,
    resting: w.resting,
  }));
}
