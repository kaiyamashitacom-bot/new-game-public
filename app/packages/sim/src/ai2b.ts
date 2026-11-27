// コンピューターの国の研究・設計・海・空 (S2-24、GAME_RULES 8 章「コンピューターの国の枝の選び方」・14 章)。AI は使わずルールで。
// - 研究: 枠が空けば、木の好み (性格・世界づくり部の researchFocus) × 前の研究からの近さ (段の低い順・日数の短い順) で選ぶ。
//   分かれ道は 8 章の表の道だけ (ほかの枝は、ほかに研究する物がなくなってから)。水上艦は海好き 3 以下なら研究しない
// - 設計: 戦車の節を研究し終えたら、決まった 3 つの型から性格で 1 つ (攻めっ気 ≥ 7 火力 / 慎重さ ≥ 6 装甲 / ほか 速さ)
// - 改装: 前線にいない (都市・町の) 部隊から古い順に、同時に 部隊の数の 5% (最低 1) まで、同じ木の新しい型へ
// - 海: 海好きと造船所で船を作る (戦艦・空母・巡洋艦・駆逐艦、輸送船団には護衛)。戦争中は戦う艦を敵の港の沖へ
// - 空: 空港があれば航空団を作る。前線の空域に戦闘機、攻める戦場に戦術爆撃機、相手の軍需工場に重爆撃機
import { unitDefs, unitTypeByKey, worldProfiles } from '@game/data';
import type { Country, World } from './state';
import { b2 } from './state2b';
import {
  TECH_BY_KEY,
  TECH_NODES,
  activeResearch,
  cannotResearch,
  hasTech,
  nodeDays,
  researchOf,
  researchSlots,
} from './research';
import { orderDesign } from './design';
import { orderRefit, airportsOf, shipyardHexes, waterNextTo, isPortHex } from './production2b';
import { modelLine, productionLock } from './models';
import { orderProduction } from './production';
import { SITE, chunkOf, distance } from './hex';
import { atWar, chunksControlledBy, TICKS_PER_DAY } from './world';
import { orderAirMission } from './air';
import { orderShipMove, sailable } from './naval';
import { lanePath, lanesOf } from './sealanes';
import { seaControlOf } from './seacontrol';
import { buildingId } from './economy';
import { orderLaunchWmd, wmdCount } from './wmd';
import { declareWar, warsStartedThisWeek } from './commands';
import { policyOnDeclareWar } from './policy';
import { nonAggressionBetween } from './diplomacy';
import { plain } from '@game/data';
import { aiOrbitDay } from './orbit';

type Persona = {
  aggression: number;
  caution: number;
  economy: number;
  navy: number;
  grudge: number;
  alliance: number;
};
/** 国の性格 (世界づくり部の nation_profiles。建てた国・ない国は 5) */
export function personaOf(c: Country): Persona & { focus: Record<string, number>; lacks: string[] } {
  const p = worldProfiles.find((x) => x.key === c.key) as
    { persona: Persona; researchFocus?: Record<string, number>; lacks?: string[] } | undefined;
  return {
    aggression: c.personality.aggression,
    caution: c.personality.caution,
    economy: p?.persona.economy ?? 5,
    navy: p?.persona.navy ?? 5,
    grudge: p?.persona.grudge ?? 5,
    alliance: p?.persona.alliance ?? 5,
    focus: p?.researchFocus ?? {},
    lacks: p?.lacks ?? [],
  };
}

/** 山が 20% 以上の国か (自国が持つ陸のマスで数える) */
const mtCache = new WeakMap<Country, boolean>();
function mountainous(world: World, c: Country): boolean {
  const got = mtCache.get(c);
  if (got !== undefined) return got;
  const v = mountainous0(world, c);
  mtCache.set(c, v);
  return v;
}
function mountainous0(world: World, c: Country): boolean {
  const hx = world.map.hex;
  let land = 0;
  let mt = 0;
  for (const cid of [...world.map.chunks.keys()].sort((a, b) => a - b))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.owner[h] !== c.id) continue;
      land++;
      if (hx.terrain[h] === 5 || hx.terrain[h] === 12) mt++;
    }
  return land > 0 && mt * 5 >= land;
}

/** 分かれ道ごとのコンピューターの道 (GAME_RULES 8 章の表)。null = その木を研究しない */
export function aiBranch(world: World, c: Country, fork: string): string | null {
  const p = personaOf(c);
  switch (fork) {
    case 'infantry':
      return p.aggression >= 6 ? 'motor' : mountainous(world, c) ? 'mountain' : 'motor';
    case 'armor':
      return p.aggression >= 7 ? 'heavy' : p.caution >= 6 ? 'destroyer' : 'assault';
    case 'artillery':
      return p.caution >= 6 ? 'heavy' : p.aggression >= 6 ? 'selfPropelled' : 'rocket';
    case 'surface':
      return p.navy >= 7 ? 'carrier' : p.navy >= 4 ? 'bigGun' : null;
    case 'submarine':
      return p.grudge >= 6 ? 'raider' : 'fleet';
    case 'fighter':
      return p.caution >= 6 ? 'interceptor' : 'longRange';
    case 'bomber':
      return p.caution >= 6 ? 'twin' : 'dive';
    case 'industry':
      return p.economy >= 7
        ? 'light'
        : p.aggression >= 7
          ? 'heavy'
          : p.lacks.includes('oil') || p.lacks.includes('rubber')
            ? 'chemical'
            : 'power';
    case 'naval':
      return p.navy >= 5 ? 'fleet' : 'raid';
    case 'defense': // 防衛の木 (S2-40): 慎重さ ≥ 7 城壁 / 経済好き ≥ 6 空の守り / ほか 陣地
      return p.caution >= 7 ? 'wall' : p.economy >= 6 ? 'air' : 'trench';
  }
  return null;
}

const FOCUS_OF: Record<string, string> = {
  infantry: 'land',
  armor: 'armor',
  artillery: 'land',
  surface: 'naval',
  submarine: 'naval',
  air: 'air',
  industry: 'industry',
  electronics: 'electronics',
  defense: 'fort', // 防衛の木 (S2-40。前の築城と同じ好み)
  doctrine: 'doctrine',
  newEra: 'armor',
};
/** 木の好み (大きいほど先に) */
function treeWeight(c: Country, tree: string): number {
  const p = personaOf(c);
  const f = p.focus[FOCUS_OF[tree]];
  if (f !== undefined) return f;
  switch (tree) {
    case 'armor':
      return 3 + Math.floor(p.aggression / 2);
    case 'artillery':
      return 2 + Math.floor(p.caution / 2);
    case 'surface':
      return p.navy;
    case 'submarine':
      return Math.floor((p.navy + p.grudge) / 2);
    case 'industry':
      return 3 + Math.floor(p.economy / 2);
    case 'defense':
      return p.caution;
    default:
      return 5;
  }
}

/** 研究の候補の点数 (大きいほど先)。null = 選ばない */
function nodeScore(world: World, c: Country, key: string, strict: boolean): number | null {
  const n = TECH_BY_KEY.get(key)!;
  if (n.fork && strict) {
    const want = aiBranch(world, c, n.fork);
    if (want === null || n.branch !== want) return null;
  }
  if (strict && n.tree === 'surface' && aiBranch(world, c, 'surface') === null && !n.start) return null;
  return treeWeight(c, n.tree) * 1000 - n.tier * 1500 - nodeDays(world, c, key) * 5;
}

/** コンピューターの研究: 列が枠より短ければ足す */
export function aiResearchDay(world: World, country: number): void {
  const c = world.countries[country];
  const r = researchOf(c);
  const slots = researchSlots(c);
  r.queue = r.queue.filter((k) => !r.done.includes(k));
  for (let strict = 1; strict >= 0 && activeResearch(c).length < slots; strict--) {
    const cands: [number, string][] = [];
    for (const n of TECH_NODES) {
      if (r.done.includes(n.key) || r.queue.includes(n.key) || cannotResearch(c, n.key)) continue;
      const s = nodeScore(world, c, n.key, strict === 1);
      if (s !== null) cands.push([s, n.key]);
    }
    cands.sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? -1 : 1));
    for (const [, k] of cands) {
      if (activeResearch(c).length >= slots) break;
      r.queue.push(k);
    }
  }
}

// ---------------------------------------------------------------- 設計・改装
const PRESETS = {
  fire: { firepower: 8, armor: 4, engine: 4, reliability: 4 },
  armor: { firepower: 6, armor: 8, engine: 3, reliability: 3 },
  speed: { firepower: 5, armor: 4, engine: 8, reliability: 3 },
};
const TANK_NODES = ['mt1', 'mt2', 'mt3', 'ht1', 'ht2', 'sg1', 'sg2', 'td1', 'td2'];

/** コンピューターの設計: 研究し終えた戦車の節ごとに、性格の型を 1 つ */
export function aiDesignDay(world: World, country: number): void {
  const c = world.countries[country];
  const p = personaOf(c);
  const preset = p.aggression >= 7 ? PRESETS.fire : p.caution >= 6 ? PRESETS.armor : PRESETS.speed;
  const s = b2(world);
  for (const k of TANK_NODES) {
    if (!hasTech(c, k) || s.designs.some((d) => d.country === country && d.node === k)) continue;
    const name = `${TECH_BY_KEY.get(k)!.name}・${c.name.slice(0, 2)}式`;
    if (orderDesign(world, country, k, name, preset) === null) return; // 1 日 1 つ
  }
}

/** いちばん新しい型 (同じ木の、研究し終えた型か試作の終わった設計。生産点のいちばん高い物) */
function bestModelFor(world: World, c: Country, type: number): { to: string; prod: number } | null {
  const line = modelLine(world, type);
  let best: { to: string; prod: number } | null = null;
  const consider = (to: string, unit: string, model: string | undefined, prod: number) => {
    if (productionLock(world, c.id, unit, model)) return;
    if (modelLine(world, unitTypeByKey[unit].id, model).tree !== line.tree) return;
    if (!best || prod > best.prod) best = { to, prod };
  };
  for (const d of b2(world).designs)
    if (d.country === c.id && d.readyTick <= world.tick)
      consider('d' + d.id, d.unit, 'd' + d.id, d.stats.production ?? 0);
  for (const k of researchOf(c).done) {
    const n = TECH_BY_KEY.get(k);
    if (n?.variant && n.variant.base === unitDefs[type].key)
      consider(k, n.variant.base, k, unitDefs[type].production + n.tier);
  }
  return best;
}

/** コンピューターの改装: 都市・町にいる戦っていない部隊から古い順 (番号の小さい順) に、同時に部隊の 5% (最低 1) まで */
export function aiRefitDay(world: World, country: number, inBattle: Set<number>): void {
  const c = world.countries[country];
  const s = b2(world);
  const busy = s.refits.filter((r) => r.country === country).length;
  const mine = [...world.units.values()].filter((u) => u.country === country);
  let room = Math.max(1, Math.floor(mine.length / 20)) - busy;
  const bestByType = new Map<number, { to: string; prod: number } | null>();
  if (room <= 0 || c.ledger.overDebt) return;
  for (const u of mine.sort((a, b) => a.id - b.id)) {
    if (room <= 0) break;
    if (inBattle.has(u.id) || world.map.hex.site[u.hex] === SITE.none) continue;
    let best = bestByType.get(u.type);
    if (best === undefined) bestByType.set(u.type, (best = bestModelFor(world, c, u.type)));
    if (!best || best.to === u.model || (best.to === unitDefs[u.type].key && !u.model)) continue;
    if (orderRefit(world, country, [u.id], best.to, inBattle).length === 0) room--;
  }
}

// ---------------------------------------------------------------- 海・空の生産と任務
function pickShip(world: World, c: Country): string | null {
  const p = personaOf(c);
  const s = b2(world);
  const mine = s.ships.filter((x) => x.country === c.id).map((x) => unitDefs[x.type].key);
  const n = (k: string) => mine.filter((x) => x === k).length;
  const order: string[] = [];
  if (p.navy >= 7 && hasTech(c, 'cv1') && n('carrier') * 4 < mine.length + 1) order.push('carrier');
  if (hasTech(c, 'bb1') && n('battleship') * 5 < mine.length + 1) order.push('battleship');
  if (p.grudge >= 6 && n('submarine') * 3 < mine.length + 1) order.push('submarine');
  if (n('convoy') * 3 < mine.length) order.push('convoy');
  order.push(
    n('destroyer') <= n('lightCruiser') + n('heavyCruiser')
      ? 'destroyer'
      : hasTech(c, 'ca1')
        ? 'heavyCruiser'
        : 'lightCruiser',
  );
  return order.find((k) => !productionLock(world, c.id, k)) ?? null;
}
function pickWing(world: World, c: Country): string | null {
  const mine = b2(world)
    .wings.filter((x) => x.country === c.id)
    .map((x) => unitDefs[x.type].key);
  const n = (k: string) => mine.filter((x) => x === k).length;
  const order: string[] = [];
  if (n('fighter') * 2 <= mine.length) order.push('fighter');
  if (hasTech(c, 'hb1') && n('heavyBomber') * 5 < mine.length) order.push('heavyBomber');
  order.push('tacBomber', 'fighter');
  return order.find((k) => !productionLock(world, c.id, k)) ?? null;
}

/** コンピューターの海と空の生産 (列に海・空の物がなければ 1 つずつ) */
export function aiNavyAirProduction(world: World, country: number): void {
  const c = world.countries[country];
  if (c.ledger.overDebt) return;
  const p = personaOf(c);
  const land = [...world.units.values()].filter((u) => u.country === country).length;
  const jobs = world.prodJobs.filter((j) => j.country === country);
  const s = b2(world);
  const ships = s.ships.filter((x) => x.country === country).length;
  const wings = s.wings.filter((x) => x.country === country).length;
  if (
    p.navy >= 4 &&
    shipyardHexes(world, country).length &&
    !jobs.some((j) => unitDefs[j.unitType].domain === 'sea')
  ) {
    if (ships * 40 < land * p.navy) {
      const k = pickShip(world, c);
      if (k) orderProduction(world, country, k, 1);
    }
  }
  if (airportsOf(world, country).length && !jobs.some((j) => unitDefs[j.unitType].domain === 'air')) {
    if (wings * 6 < land) {
      const k = pickWing(world, c);
      if (k) orderProduction(world, country, k, 1);
    }
  }
}

/** コンピューターの空の任務 (毎日): 戦闘機は前線の空域、戦術爆撃機は自国の戦場、重爆撃機は相手の軍需工場 */
export function aiAirMissions(world: World, country: number): void {
  const c = world.countries[country];
  const s = b2(world);
  const mine = s.wings.filter((w) => w.country === country && !w.resting);
  if (!mine.length) return;
  const myBattles = world.battles
    .filter((b) => b.attacker === country || b.defender === country)
    .sort(
      (a, b) => distance(world.map, c.capital, a.hex) - distance(world.map, c.capital, b.hex) || a.id - b.id,
    );
  const front = myBattles[0]?.hex ?? -1;
  for (const w of mine) {
    const key = unitDefs[w.type].key;
    if (w.mission && (key !== 'heavyBomber' || world.tick % (TICKS_PER_DAY * 7) !== 0)) {
      if (w.mission.kind !== 'intercept' || front < 0) continue;
    }
    if (key === 'fighter' || key === 'carrierAir' || key === 'jetFighter') {
      if (front >= 0 && !orderAirMission(world, country, [w.id], 'superiority', front).length) continue;
      orderAirMission(world, country, [w.id], 'intercept', c.capital);
    } else if (key === 'tacBomber' || key === 'rotorAttack') {
      if (front >= 0) orderAirMission(world, country, [w.id], 'support', front);
      else w.mission = null;
    } else if (key === 'heavyBomber' || key === 'jetBomber') {
      const t = enemyFactory(world, country, w.base);
      if (t >= 0) orderAirMission(world, country, [w.id], 'strategic', t);
      else w.mission = null;
    }
  }
}
/** 戦争している相手の軍需工場 (壊れ度 80 未満。国ごと・日ごとに 1 回作る) */
let factoryCache: { world: World; day: number; map: Map<number, number[]> } | null = null;
function enemyFactories(world: World, country: number): number[] {
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  if (!factoryCache || factoryCache.world !== world || factoryCache.day !== day)
    factoryCache = { world, day, map: new Map() };
  const got = factoryCache.map.get(country);
  if (got) return got;
  const hx = world.map.hex;
  const arms = buildingId('armsFactory');
  const out: number[] = [];
  for (const e of world.countries[country].atWarWith)
    for (const cid of chunksControlledBy(world, e))
      for (let i = 0; i < 625; i++) {
        const h = (cid << 10) + i;
        if (hx.building[h] === arms && hx.controller[h] === e && hx.buildingDamage[h] < 80) out.push(h);
      }
  out.sort((a, b) => a - b);
  factoryCache.map.set(country, out);
  return out;
}
/** 相手の軍需工場 (戦争している国の、基地にいちばん近いもの) */
function enemyFactory(world: World, country: number, from: number): number {
  if (from < 0) return -1;
  let best = -1;
  let bd = Infinity;
  for (const h of enemyFactories(world, country)) {
    const d = distance(world.map, from, h);
    if (d < bd) {
      bd = d;
      best = h;
    }
  }
  return best;
}

/**
 * コンピューターの艦: 戦争中は戦う艦 (輸送船団でない) を、いちばん近い敵の港の沖へ。平和なら港に。
 * 海好き 6 以上の国は、自分の海の道の通る区画で制海が 500 を切った所があれば、先にそこへ回す (海の道を守る。S6-01)
 */
export function aiNavalMoves(world: World, country: number): void {
  const c = world.countries[country];
  const s = b2(world);
  const war = s.ships.filter(
    (x) =>
      x.country === country && !x.retreating && x.order.kind === 'idle' && unitDefs[x.type].key !== 'convoy',
  );
  if (!war.length || !c.atWarWith.length) return;
  const guard = personaOf(c).navy >= LANE_GUARD_NAVY ? weakLaneHex(world, country) : -1;
  for (const x of war) {
    if (guard >= 0) {
      if (chunkOf(x.hex) !== chunkOf(guard)) orderShipMove(world, country, [x.id], guard);
      continue;
    }
    const t = enemyPortWater(world, country, x.hex);
    if (t >= 0 && t !== x.hex) orderShipMove(world, country, [x.id], t);
  }
}
const LANE_GUARD_NAVY = 6;
const LANE_GUARD_BELOW = 500;
/** 自分の海の道 (作った順) の通るマスのうち、制海が 500 を切った区画の最初のマス (なければ -1) */
function weakLaneHex(world: World, country: number): number {
  for (const l of lanesOf(world, country)) {
    const parties = l.partner === country ? [country] : [country, l.partner];
    const seen = new Set<number>();
    for (const h of lanePath(world, l.from, l.to) ?? []) {
      const z = chunkOf(h);
      if (seen.has(z)) continue;
      seen.add(z);
      if (seaControlOf(world, z, parties) < LANE_GUARD_BELOW) return h;
    }
  }
  return -1;
}
/** 戦争している相手の港のとなりの海のマス (国ごと・日ごとに 1 回作る) */
let portCache: { world: World; day: number; map: Map<number, number[]> } | null = null;
function enemyPortWaters(world: World, country: number): number[] {
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  if (!portCache || portCache.world !== world || portCache.day !== day)
    portCache = { world, day, map: new Map() };
  const got = portCache.map.get(country);
  if (got) return got;
  const hx = world.map.hex;
  const out: number[] = [];
  for (const e of world.countries[country].atWarWith)
    for (const cid of chunksControlledBy(world, e))
      for (let i = 0; i < 625; i++) {
        const h = (cid << 10) + i;
        if (hx.controller[h] !== e || !isPortHex(world, e, h)) continue;
        for (const w of waterNextTo(world, h)) if (sailable(world, w)) out.push(w);
      }
  const list = [...new Set(out)].sort((a, b) => a - b);
  portCache.map.set(country, list);
  return list;
}
function enemyPortWater(world: World, country: number, from: number): number {
  let best = -1;
  let bd = Infinity;
  for (const w of enemyPortWaters(world, country)) {
    const d = distance(world.map, from, w);
    if (d < bd && d <= 75) {
      bd = d;
      best = w;
    }
  }
  return best;
}

/**
 * 灰燼弾 (S2-29): 先には使わない。自国に落とされたか、首都の陥落の数えが始まったときだけ、その相手の軍がいちばん多いマスへ 1 発。
 * 使った国への世界の一斉の敵視 (3 年): 週に 1 回、まだ戦っていなければ宣戦する (世界で 1 週 2 つまで)
 */
export function aiWmdDay(world: World, country: number): void {
  const c = world.countries[country];
  const s = world.b2;
  if (!s) return;
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  if (day % 7 === country % 7)
    for (const [k, until] of Object.entries(s.hostility)) {
      const t = Number(k);
      if (until <= world.tick || t === country || atWar(world, country, t) || !world.countries[t]?.alive)
        continue;
      if (warsStartedThisWeek(world) >= plain.maxNewWarsPerWeek) break;
      if (world.countries[t].protectedUntilTick > world.tick) continue;
      if (nonAggressionBetween(world, country, t)) continue; // 不可侵の期間 (S4-03)
      policyOnDeclareWar(world, country);
      declareWar(world, country, t);
    }
  if (wmdCount(world, country) <= 0) return;
  const struck = world.log.some(
    (e) => e.kind === 'wmd' && e.countries[1] === country && e.tick > world.tick - TICKS_PER_DAY * 30,
  );
  const enemy = struck
    ? world.log.filter((e) => e.kind === 'wmd' && e.countries[1] === country).at(-1)!.countries[0]
    : c.capitalHeldSince >= 0
      ? world.map.hex.controller[c.capital]
      : 0;
  if (!enemy || !atWar(world, country, enemy)) return;
  // その相手の部隊がいちばん多いマス (同じなら番号の小さいマス)
  const count = new Map<number, number>();
  for (const u of world.units.values())
    if (u.country === enemy) count.set(u.hex, (count.get(u.hex) ?? 0) + 1);
  const target = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];
  if (target === undefined) return;
  const carriers = [
    ...b2(world)
      .wings.filter((w) => w.country === country)
      .map((w) => w.id),
    ...[...world.units.values()]
      .filter((u) => u.country === country && unitDefs[u.type].missile)
      .map((u) => u.id),
  ];
  for (const id of carriers) if (orderLaunchWmd(world, country, id, target) === null) return;
}

/** コンピューターの国の 2b の 1 日 */
export function ai2bDay(world: World, country: number, inBattle: Set<number>): void {
  aiWmdDay(world, country);
  aiResearchDay(world, country);
  aiDesignDay(world, country);
  aiRefitDay(world, country, inBattle);
  aiNavyAirProduction(world, country);
  aiAirMissions(world, country);
  aiNavalMoves(world, country);
  aiOrbitDay(world, country); // ミサイル発射炉・衛星・大陸間弾道ミサイル・衛星落とし (S2-39)
}
