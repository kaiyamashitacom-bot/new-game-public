// 荒れ地 (灰燼弾・原子力の事故) と灰燼弾 (S2-29、GAME_RULES 8 章「灰燼弾」)。
// 荒れ地: 決まった年のあいだ 生産・食料・建設が 0、そのあと 5 年かけて少しずつ戻る (wasteShare ‰)
import type { World } from './state';
import { b2 } from './state2b';
import { TICKS_PER_DAY } from './world';

const YEAR = 365 * TICKS_PER_DAY;
const RECOVER_YEARS = 5;

let cache: { list: unknown; n: number; map: Map<number, { until: number; recover: number }> } | null = null;
function wasteMap(world: World) {
  const list = world.b2?.wastes;
  if (!list || !list.length) return null;
  if (!cache || cache.list !== list || cache.n !== list.length) {
    const map = new Map<number, { until: number; recover: number }>();
    for (const w of list) {
      const o = map.get(w.hex);
      if (!o || o.recover < w.recover) map.set(w.hex, { until: w.until, recover: w.recover });
    }
    cache = { list, n: list.length, map };
  }
  return cache.map;
}

/** マスを荒れ地にする (years 年 + 5 年で戻る) */
export function wasteland(world: World, h: number, years: number, recoverYears = RECOVER_YEARS): void {
  const until = world.tick + years * YEAR;
  b2(world).wastes.push({ hex: h, start: world.tick, until, recover: until + recoverYears * YEAR });
}

/** 荒れ地のマスの働き ‰ (荒れ地でなければ 1000、荒れ地のあいだ 0、戻るあいだ 0 → 1000) */
export function wasteShare(world: World, h: number): number {
  const m = wasteMap(world);
  const w = m?.get(h);
  if (!w || world.tick >= w.recover) return 1000;
  if (world.tick < w.until) return 0;
  return Math.floor(((world.tick - w.until) * 1000) / (w.recover - w.until));
}

/** 戻りきった荒れ地を一覧から外す (世界の 1 日) */
export function wasteDay(world: World): void {
  const s = world.b2;
  if (!s || !s.wastes.length) return;
  s.wastes = s.wastes.filter((w) => w.recover > world.tick);
}

// ---------------------------------------------------------------- 灰燼弾 (S2-29)
// 決まりはゲームの釣り合いのためだけの数 (実在の兵器のしくみ・数値には触れない)。数は data/stage2/wmd.json
import { wmdTable, unitDefs } from '@game/data';
import { SITE, chunkOf, distance } from './hex';
import { ringHexes } from './tech_buildings';
import { hasTech, techEffect } from './research';
import { addLog, atWar, countryName } from './world';
import { AIR_RANGE_UNLIMITED, airControl, wingHome } from './air';
import { buildingId } from './economy';
import type { Changes } from './occupy';
import type { WmdState } from './state2b';

const W = wmdTable;
const H = wmdTable.heavy;
const DAY = TICKS_PER_DAY;
/** 灰燼弾か天焼弾か (11/20) の名前 */
const bombName = (heavy: boolean) => (heavy ? '天焼弾' : '灰燼弾');

export function wmdOf(world: World, country: number): WmdState {
  const s = b2(world);
  s.wmd[country] ??= { count: 0, building: null, lastUse: -1 };
  return s.wmd[country];
}
/** 持っている数 (どの国のも見える) */
export function wmdCount(world: World, country: number): number {
  return world.b2?.wmd[country]?.count ?? 0;
}
function specialLabOk(world: World, country: number): boolean {
  const id = buildingId('specialLab');
  const hx = world.map.hex;
  for (const cid of [...world.map.chunks.keys()].sort((a, b) => a - b))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (
        hx.building[h] === id &&
        hx.owner[h] === country &&
        hx.controller[h] === country &&
        hx.buildingDamage[h] < 100
      )
        return true;
    }
  return false;
}

/** 持てる数の上限: wmd.json の 1 国 2 発 × 研究「灰燼弾の貯蔵庫」(wmdMax +100%。11/19) */
export function wmdMax(world: World, country: number): number {
  const c = world.countries[country];
  if (!c) return W.maxPerCountry;
  return Math.floor((W.maxPerCountry * (1000 + techEffect(c, 'wmdMax'))) / 1000);
}

/**
 * ほかの国から見える数 (11/19 ユーザー「上限を超えている分は隠しといて」): 持っている数を、その国の上限までに切る。
 * 管理する人のコード (核・特別・最強) で上限を超えて持っていても、国の一覧には上限までしか出さない。
 * 世界の中身を変えない (研究がまだない国は表の上限のまま。researchOf は作るので呼ばない)
 */
export function wmdPublicCount(world: World, country: number): number {
  const n = wmdCount(world, country);
  if (n <= 0) return 0;
  const c = world.countries[country];
  return Math.min(n, c?.research ? wmdMax(world, country) : W.maxPerCountry);
}

/** 作れない理由 (null = 作れる) */
export function cannotBuildWmd(world: World, country: number): string | null {
  const c = world.countries[country];
  if (!hasTech(c, 'wmd')) return '研究「灰燼弾」が要る';
  if (!specialLabOk(world, country)) return '特殊研究所が要る';
  const st = wmdOf(world, country);
  if (st.building || st.heavyBuilding) return 'もう 1 発作っている';
  const max = wmdMax(world, country);
  if (st.count >= max) return `1 国 ${max} 発まで`;
  if ((c.stock.lumen ?? 0) < W.cost.lumen * 1000) return '光鉱が足りない';
  if ((c.stock.money ?? 0) < W.cost.money * 1000) return 'お金が足りない';
  return null;
}
/** 作り始める (buildWmd): 光鉱とお金をそのとき払い、生産点はあとから軍需工場の点を回す。最低 360 日 */
export function orderBuildWmd(world: World, country: number): string | null {
  const why = cannotBuildWmd(world, country);
  if (why) return why;
  const c = world.countries[country];
  c.stock.lumen -= W.cost.lumen * 1000;
  c.stock.money -= W.cost.money * 1000;
  wmdOf(world, country).building = { progress: 0, start: world.tick };
  return null;
}
/** 解体 (dismantleWmd): 光鉱の半分が戻る */
export function orderDismantleWmd(world: World, country: number): string | null {
  const st = wmdOf(world, country);
  if (st.count <= 0) return '灰燼弾を持っていない';
  st.count--;
  world.countries[country].stock.lumen += Math.floor((W.cost.lumen * 1000) / 2);
  addLog(
    world,
    'wmd',
    [country],
    world.countries[country].capital,
    `${countryName(world, country)}、灰燼弾 1 発を解体。`,
  );
  return null;
}

// ---------------------------------------------------------------- 天焼弾 (11/20)
// ユーザー「水爆を追加する。(近未来の1番最後」。画面の名前は架空の「天焼弾」。灰燼弾 1 発を材料に作る。
// 運ぶのは灰燼弾と同じ 3 つ (爆撃機・地対地誘導弾・大陸間弾道ミサイル)。数は wmd.json の heavy、決まりは design/GOUKA_SPEC.md

/** 持っている天焼弾の数 (どの国のも見える) */
export function wmdHeavyCount(world: World, country: number): number {
  return world.b2?.wmd[country]?.heavy ?? 0;
}
/** 持てる天焼弾の数: 灰燼弾の上限の半分 (切り上げ) */
export function wmdHeavyMax(world: World, country: number): number {
  return Math.ceil(wmdMax(world, country) / 2);
}
/** ほかの国から見える天焼弾の数 (上限を超えた分は出さない。世界を変えない) */
export function wmdHeavyPublic(world: World, country: number): number {
  const n = wmdHeavyCount(world, country);
  if (n <= 0) return 0;
  const c = world.countries[country];
  return Math.min(n, c?.research ? wmdHeavyMax(world, country) : Math.ceil(W.maxPerCountry / 2));
}
/** 帳簿の欄に出す天焼弾の様子 (研究が済んだか・持っている数・上限・作っている 1 発の進み ‰・作れない理由) */
export function wmdHeavyView(world: World, country: number) {
  const st = wmdOf(world, country);
  return {
    tech: hasTech(world.countries[country], 'wmdHeavy'),
    count: st.heavy ?? 0,
    max: wmdHeavyMax(world, country),
    building: st.heavyBuilding
      ? Math.min(999, Math.floor((st.heavyBuilding.progress * 1000) / (H.cost.production * 1000)))
      : null,
    reason: cannotBuildHeavy(world, country),
  };
}
/** 天焼弾を作れない理由 (null = 作れる) */
export function cannotBuildHeavy(world: World, country: number): string | null {
  const c = world.countries[country];
  if (!hasTech(c, 'wmdHeavy')) return '研究「天焼弾」が要る';
  if (!specialLabOk(world, country)) return '特殊研究所が要る';
  const st = wmdOf(world, country);
  if (st.building || st.heavyBuilding) return 'もう 1 発作っている';
  const max = wmdHeavyMax(world, country);
  if ((st.heavy ?? 0) >= max) return `1 国 ${max} 発まで`;
  if (st.count <= 0) return '材料の灰燼弾 1 発が要る';
  if ((c.stock.lumen ?? 0) < H.cost.lumen * 1000) return '光鉱が足りない';
  if ((c.stock.money ?? 0) < H.cost.money * 1000) return 'お金が足りない';
  return null;
}
/** 天焼弾を作り始める (buildWmd heavy): 灰燼弾 1 発・光鉱・お金をそのとき使い、生産点はあとから。最低 540 日 */
export function orderBuildHeavy(world: World, country: number): string | null {
  const why = cannotBuildHeavy(world, country);
  if (why) return why;
  const c = world.countries[country];
  c.stock.lumen -= H.cost.lumen * 1000;
  c.stock.money -= H.cost.money * 1000;
  const st = wmdOf(world, country);
  st.count--;
  st.heavyBuilding = { progress: 0, start: world.tick };
  return null;
}
/** 天焼弾の解体 (dismantleWmd heavy): 光鉱の半分が戻る。材料の灰燼弾は戻らない */
export function orderDismantleHeavy(world: World, country: number): string | null {
  const st = wmdOf(world, country);
  if ((st.heavy ?? 0) <= 0) return '天焼弾を持っていない';
  st.heavy = (st.heavy ?? 0) - 1;
  world.countries[country].stock.lumen += Math.floor((H.cost.lumen * 1000) / 2);
  addLog(
    world,
    'wmd',
    [country],
    world.countries[country].capital,
    `${countryName(world, country)}、天焼弾 1 発を解体。`,
  );
  return null;
}

/** 作っている 1 発に生産点を回す (最低の日数より早くはできない)。使った点を返す */
function feed(
  job: { progress: number; start: number },
  world: World,
  pts: number,
  need: number,
  minDays: number,
): number {
  const days = Math.floor((world.tick - job.start) / DAY) + 1;
  const cap = Math.floor((need * Math.min(days, minDays)) / minDays);
  const use = Math.max(0, Math.min(pts, cap - job.progress));
  job.progress += use;
  return use;
}

/** 1 日の灰燼弾・天焼弾づくり: 軍需工場の生産点 pts の前から使い、余りを返す (改装・生産の列より先) */
export function wmdProductionDay(world: World, country: number, pts: number): number {
  const st = world.b2?.wmd[country];
  if (!st || pts <= 0) return pts;
  const c = world.countries[country];
  if (st.building) {
    const need = W.cost.production * 1000;
    pts -= feed(st.building, world, pts, need, W.minDays); // 360 日より早くはできない
    if (st.building.progress >= need) {
      st.building = null;
      st.count++;
      addLog(world, 'wmd', [country], c.capital, `${c.name}、灰燼弾を保有。列国に緊張走る。`);
    }
  } else if (st.heavyBuilding) {
    const need = H.cost.production * 1000;
    pts -= feed(st.heavyBuilding, world, pts, need, H.minDays); // 540 日より早くはできない
    if (st.heavyBuilding.progress >= need) {
      st.heavyBuilding = null;
      st.heavy = (st.heavy ?? 0) + 1;
      addLog(world, 'wmd', [country], c.capital, `${c.name}、天焼弾を保有。列国に戦慄走る。`);
    }
  }
  return pts;
}

/** 使えない理由 (null = 使える)。carrier = 航空団の番号 (重爆撃機・噴進爆撃機) か陸の部隊の番号 (地対地誘導弾旅団) */
export function cannotLaunchWmd(
  world: World,
  country: number,
  carrier: number,
  target: number,
  heavy = false,
): string | null {
  const st = wmdOf(world, country);
  if ((heavy ? (st.heavy ?? 0) : st.count) <= 0) return `${bombName(heavy)}を持っていない`;
  if (W.useEveryYears > 0 && st.lastUse >= 0 && world.tick - st.lastUse < W.useEveryYears * 365 * DAY)
    return `${W.useEveryYears} 年に 1 発まで`;
  const owner = world.map.hex.controller[target];
  if (!world.map.chunks.has(target >> 10)) return 'そのマスはない';
  if (owner && world.countries[owner].protectedUntilTick > world.tick) return '建国の保護中の国には使えない';
  if (!owner || !atWar(world, country, owner)) return '戦争している相手の所だけ';
  const w = b2(world).wings.find((x) => x.id === carrier && x.country === country);
  if (w) {
    const k = unitDefs[w.type].key;
    if (k !== 'heavyBomber' && k !== 'jetBomber') return '運べるのは重爆撃機・噴進爆撃機・地対地誘導弾';
    if (w.resting) return '航空団は補充中';
    const home = wingHome(world, w);
    if (!AIR_RANGE_UNLIMITED && distance(world.map, home, target) > (unitDefs[w.type].air?.range ?? 0)) return '航続の外';
    return null;
  }
  const u = world.units.get(carrier);
  if (!u || u.country !== country || !unitDefs[u.type].missile)
    return '運べるのは重爆撃機・噴進爆撃機・地対地誘導弾';
  if (distance(world.map, u.hex, target) > W.missileRange) return `${W.missileRange} マスの外`;
  return null;
}
/** 使う (launchWmd)。確認 2 回は画面。次の刻みに落ちる (迎え撃ちはそのとき) */
export function orderLaunchWmd(
  world: World,
  country: number,
  carrier: number,
  target: number,
  heavy = false,
): string | null {
  const why = cannotLaunchWmd(world, country, carrier, target, heavy);
  if (why) return why;
  const st = wmdOf(world, country);
  if (heavy) st.heavy = (st.heavy ?? 0) - 1;
  else st.count--;
  st.lastUse = world.tick;
  const byAir = b2(world).wings.some((x) => x.id === carrier);
  // edgeB: 灰燼弾 -2 = 爆撃機・-3 = 誘導弾、天焼弾 -4 = 爆撃機・-5 = 誘導弾
  const edgeB = (byAir ? -2 : -3) - (heavy ? 2 : 0);
  b2(world).strikes.push({ country, brigade: carrier, target, edgeB, tick: world.tick });
  return null;
}

/** 灰燼弾・天焼弾 (heavy、11/20) が落ちる (迎え撃ちを越えたとき) */
export function detonate(world: World, country: number, target: number, ch: Changes, heavy = false): void {
  const B = heavy ? H : W;
  const hx = world.map.hex;
  const victim = hx.controller[target];
  const s = b2(world);
  const coreSet = new Set(ringHexes(world, target, B.coreRadius));
  const ringAll = ringHexes(world, target, B.ringRadius);
  const ringSet = new Set(ringAll.filter((h) => !coreSet.has(h)));
  const shockSet = new Set(ringHexes(world, target, B.shockRadius).filter((h) => !coreSet.has(h) && !ringSet.has(h)));
  const core = [...coreSet];
  const ring = [...ringSet];
  const shock = [...shockSet];
  const shockLoss = heavy ? H.shockStrengthLoss : 0;
  for (const u of [...world.units.values()]) {
    if (coreSet.has(u.hex)) {
      world.units.delete(u.id);
      ch.removedUnits.push(u.id);
    } else if (ringSet.has(u.hex)) {
      u.strength = Math.floor((u.strength * (1000 - B.ringStrengthLoss)) / 1000);
      u.org = 0;
    } else if (shockSet.has(u.hex)) {
      u.org = Math.max(0, u.org - B.shockOrg * 1000);
      if (shockLoss) u.strength = Math.floor((u.strength * (1000 - shockLoss)) / 1000);
    }
  }
  s.ships = s.ships.filter((x) => !coreSet.has(x.hex));
  for (const x of s.ships)
    if (ringSet.has(x.hex)) x.strength = Math.floor((x.strength * (1000 - B.ringStrengthLoss)) / 1000);
    else if (shockLoss && shockSet.has(x.hex)) x.strength = Math.floor((x.strength * (1000 - shockLoss)) / 1000);
  if (heavy)
    // 天焼弾: 基地が芯・輪にある航空団は強さ −95% で補充中、衝撃の範囲は −30% (30% を切れば補充中)
    for (const w of s.wings) {
      if (w.base < 0) continue;
      const hit = coreSet.has(w.base) || ringSet.has(w.base) ? H.ringStrengthLoss : shockSet.has(w.base) ? shockLoss : 0;
      if (!hit) continue;
      w.strength = Math.floor((w.strength * (1000 - hit)) / 1000);
      if (w.strength < 300 || hit === H.ringStrengthLoss) {
        w.resting = true;
        w.mission = null;
      }
    }
  for (const h of core) {
    hx.building[h] = 0;
    hx.buildingDamage[h] = 0;
    hx.fort[h] = 0;
    hx.fortHp[h] = 0;
    hx.roads[h] = 0;
    hx.rails[h] = 0;
    hx.population[h] = Math.floor((hx.population[h] * (1000 - B.corePopLoss)) / 1000);
    if (hx.site[h] !== SITE.none) {
      const owner = world.countries[hx.owner[h]];
      hx.site[h] = SITE.none; // 町の跡 (人口・税・研究の出どころでなくなる)
      if (owner && owner.capital === h) moveCapital(world, owner.id);
    }
    ch.hexes.add(h);
    ch.chunks.add(chunkOf(h));
  }
  world.buildJobs = world.buildJobs.filter((j) => !coreSet.has(j.hex) && !ringSet.has(j.hex));
  for (const h of ring) {
    if (heavy) {
      // 天焼弾: 輪の建物・防御物は消え、町・都市は跡になる
      hx.building[h] = 0;
      hx.buildingDamage[h] = 0;
      hx.fort[h] = 0;
      hx.fortHp[h] = 0;
      if (hx.site[h] !== SITE.none) {
        const owner = world.countries[hx.owner[h]];
        hx.site[h] = SITE.none;
        if (owner && owner.capital === h) moveCapital(world, owner.id);
      }
      ch.chunks.add(chunkOf(h));
    } else {
      if (hx.building[h]) hx.buildingDamage[h] = 100;
      if (hx.fort[h]) hx.fortHp[h] = 0;
    }
    hx.population[h] = Math.floor((hx.population[h] * (1000 - B.ringPopLoss)) / 1000);
    ch.hexes.add(h);
  }
  if (heavy)
    for (const h of shock) {
      if (hx.building[h]) hx.buildingDamage[h] = Math.min(100, hx.buildingDamage[h] + H.shockBuildingDamage);
      hx.population[h] = Math.floor((hx.population[h] * (1000 - H.shockPopLoss)) / 1000);
      ch.hexes.add(h);
    }
  for (const d of world.depots)
    if (shockSet.has(d.hex) || ringSet.has(d.hex)) {
      // 灰燼弾は半分、天焼弾は 0
      d.food = heavy ? 0 : Math.floor(d.food / 2);
      d.fuel = heavy ? 0 : Math.floor(d.fuel / 2);
      d.ammo = heavy ? 0 : Math.floor(d.ammo / 2);
    }
  for (const h of [...core, ...ring]) wasteland(world, h, B.wasteYears, heavy ? H.recoverYears : RECOVER_YEARS);
  // 世界の反発
  world.tension = Math.min(100000, world.tension + B.tension * 1000);
  const c = world.countries[country];
  c.stability = Math.max(
    0,
    c.stability + (c.gov === 'democracy' ? B.userStabilityDemocracy : B.userStability),
  );
  c.warWeariness = Math.min(100, c.warWeariness + B.userWeariness);
  if (victim)
    world.countries[victim].stability = Math.max(0, world.countries[victim].stability + B.victimStability);
  s.hostility[country] = world.tick + B.hostilityYears * 365 * DAY;
  addLog(
    world,
    'wmd',
    [country, victim],
    target,
    heavy
      ? `${c.name}、天焼弾を使用。${countryName(world, victim)}の広い一帯、天の火に焼かれる。`
      : `${c.name}、灰燼弾を使用。${countryName(world, victim)}の一帯、灰燼に帰す。`,
  );
}

/** 首都を失った: いちばん近い自国の都市 → 町へ移す (なければそのまま)。安定度 −40 */
function moveCapital(world: World, country: number): void {
  const c = world.countries[country];
  const hx = world.map.hex;
  let best = -1;
  let bd = Infinity;
  for (const cid of [...world.map.chunks.keys()].sort((a, b) => a - b))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.owner[h] !== country || hx.controller[h] !== country || hx.site[h] === SITE.none) continue;
      const d = distance(world.map, c.capital, h) - (hx.site[h] === SITE.city ? 1000 : 0);
      if (d < bd) {
        bd = d;
        best = h;
      }
    }
  c.stability = Math.max(0, c.stability + W.capitalStability);
  if (best < 0) return;
  hx.site[best] = SITE.capital;
  c.capital = best;
}

/** 灰燼弾を持つ国にコンピューターは宣戦しない (自分も持っていて相手を恨む、使った国への一斉の敵視の間は例外) */
export function wmdDeters(world: World, from: number, target: number): boolean {
  if (wmdCount(world, target) <= 0 && wmdHeavyCount(world, target) <= 0) return false;
  if ((world.b2?.hostility[target] ?? -1) > world.tick) return false;
  return true;
}

/** 落ちる前の迎え撃ち (次の刻み): 爆撃機は相手の制空 c ≥ 0.5 で落ちる、誘導弾は防空誘導弾 1 旅団で 1 発止まる */
export function wmdIntercepted(
  world: World,
  country: number,
  target: number,
  byAir: boolean,
  samUsed: Map<number, number>,
): boolean {
  const z = chunkOf(target);
  const victim = world.map.hex.controller[target];
  if (byAir)
    return victim ? airControl(world, z, victim) >= 500 && airControl(world, z, country) < 500 : false;
  return samStops(world, country, z, samUsed);
}
/** 防空誘導弾: 空域 z の、country と戦争している国の防空誘導弾旅団 1 つにつき 1 刻みに 1 発 (来た順) */
export function samStops(world: World, country: number, z: number, used: Map<number, number>): boolean {
  let sams = 0;
  for (const u of world.units.values())
    if (unitDefs[u.type].sam && chunkOf(u.hex) === z && atWar(world, u.country, country)) sams++;
  const k = used.get(z) ?? 0;
  if (k < sams) {
    used.set(z, k + 1);
    return true;
  }
  return false;
}
