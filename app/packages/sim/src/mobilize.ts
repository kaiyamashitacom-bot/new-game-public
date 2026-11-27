// 最後の総動員 (画面の名前「総抵抗」。S6-10、design/STAGE6_DIPLO_MILITARY.md 10 章)。
// 国が危ないとき、国の全部の力を守りに回す。増えるもの・失うものだけを決める (表現は 10 章の決まりのとおり)。
// - 使える条件 (戦争中で、どれか 1 つ): 首都から 10 マス以内に敵の陸の部隊 / 自国の都市・町の半分以上を占領された / 首都を失って遷都した
// - 1 つの戦争に 1 回。講和まで、または 180 日まで。途中でやめると安定度 −10
// - 増えるもの: 兵員の上限 +50%・始めた日に兵員 + 上限の 20%、自国の土地で守る部隊の守り +20%、郷土守備旅団、軍需工場 +20%
// - 代償: お金の入り −50% (税・民需工場)、研究 −50%、安定度 −0.2/日、人口 −0.05%/日 (終わったあと +0.02%/日で戻る)、
//   終わったあと 180 日 生産 −20%。緊張度 +1
import { mobilizeTable as M, plain, unitTypeByKey } from '@game/data';
import { SITE, chunkOf, distance } from './hex';
import type { Country, World } from './state';
import { c6Of } from './stage6state';
export { resistDefenseAdd, resistManpowerMul, resistResearchMul, stage6ProdMul } from './stage6mul';
import { siteHexesOwned } from './politics';
import { TICKS_PER_DAY, addLog, atWar, makeUnit } from './world';
import type { Changes } from './occupy';
import { personaOf } from './ai2b';
import { powerOf } from './ultimatum';

const K = 1000;
const m = (x: number) => Math.round(x * K);

const warKeysOf = (world: World, country: number): string[] =>
  world.wars.filter((w) => w.a === country || w.b === country).map((w) => `${w.a},${w.b},${w.startTick}`);

/** 首都から 10 マス以内に敵の陸の部隊がいるか */
function enemyNearCapital(world: World, c: Country): boolean {
  if (c.capital < 0) return false;
  for (const u of world.units.values())
    if (!u.atSea && atWar(world, u.country, c.id) && distance(world.map, u.hex, c.capital) <= M.capitalRange)
      return true;
  return false;
}

/** 総抵抗を始められないなら理由 */
export function cannotResist(world: World, country: number): string | null {
  const c = world.countries[country];
  if (!c || !c.alive || c.rebel) return '国がない';
  if (c.s6?.mob) return 'もう総抵抗の途中';
  const keys = warKeysOf(world, country);
  if (!keys.length) return '戦争中だけ';
  const used = c.s6?.mobUsed ?? [];
  if (keys.some((k) => used.includes(k))) return 'この戦争ではもう使った (1 つの戦争に 1 回)';
  if (enemyNearCapital(world, c)) return null;
  const sites = siteHexesOwned(world, country);
  const lost = sites.filter((h) => world.map.hex.controller[h] !== country).length;
  if (sites.length && lost * K >= sites.length * m(M.lostShare)) return null;
  // 首都を失って遷都した (首都陥落の混乱がこの戦争のあいだに始まった)
  const fellAt =
    c.chaosUntil !== undefined && c.chaosMul === undefined ? c.chaosUntil - 30 * TICKS_PER_DAY : -1;
  if (fellAt >= 0 && world.wars.some((w) => (w.a === country || w.b === country) && w.startTick <= fellAt))
    return null;
  return `首都から ${M.capitalRange} マス以内に敵がいる・都市と町の半分を失った・首都を失った、のどれかのときだけ`;
}

/** 総抵抗を始める */
export function startResistance(world: World, country: number, ch?: Changes): string | null {
  const why = cannotResist(world, country);
  if (why) return why;
  const c = world.countries[country];
  const s = c6Of(c);
  const keys = warKeysOf(world, country);
  s.mob = {
    start: world.tick,
    until: world.tick + M.days * TICKS_PER_DAY,
    wars: keys,
    stabFrac: 0,
    popLost: 0,
  };
  s.mobUsed = [...new Set([...(s.mobUsed ?? []), ...keys])];
  // 兵員: 上限が +50% になったぶんを含めて、上限の 20% を足す
  const cap = Math.floor((c.ledger.manpowerCap * (K + m(M.manpowerCap))) / K);
  c.stock.manpower = (c.stock.manpower ?? 0) + Math.floor(cap * M.manpowerNow * K);
  // 郷土守備旅団: 都市ごとに 1、町 2 つごとに 1 (歩兵の半分の強さ。自国の土地から出られない)
  const hx = world.map.hex;
  const mine = siteHexesOwned(world, country).filter((h) => hx.controller[h] === country);
  const cities = mine.filter((h) => hx.site[h] >= SITE.city);
  const towns = mine.filter((h) => hx.site[h] === SITE.town);
  const at = [
    ...cities,
    ...towns.filter((_, i) => i % M.guardPerTowns === 0).slice(0, Math.floor(towns.length / M.guardPerTowns)),
  ];
  const inf = unitTypeByKey[plain.reinforceUnitType] ?? unitTypeByKey.infantry;
  for (const h of at) {
    const u = makeUnit(world, country, inf.id, h);
    u.strength = Math.floor(100000 * M.guardStrength);
    u.homeGuard = true;
    world.units.set(u.id, u);
    ch?.chunks.add(chunkOf(h));
  }
  world.tension = Math.min(100 * K, world.tension + M.tension * K);
  addLog(
    world,
    'mobilize',
    [country],
    c.capital,
    `${c.name}、最後の総動員を宣言。国の全部の力を守りに回す。`,
  );
  return null;
}

/** 総抵抗を終える (cancel = 途中でやめる。安定度 −10) */
export function endResistance(world: World, country: number, cancel: boolean, ch?: Changes): string | null {
  const c = world.countries[country];
  const s = c?.s6;
  if (!s?.mob) return '総抵抗の途中ではない';
  s.popBack = (s.popBack ?? 0) + s.mob.popLost;
  delete s.mob;
  s.afterUntil = world.tick + M.afterDays * TICKS_PER_DAY;
  if (cancel) c.stability = Math.max(0, c.stability + M.cancelStab);
  for (const u of [...world.units.values()])
    if (u.country === country && u.homeGuard) {
      world.units.delete(u.id);
      ch?.removedUnits.push(u.id);
      ch?.chunks.add(chunkOf(u.hex));
    }
  addLog(world, 'mobilize', [country], c.capital, `${c.name}、総動員を解く。立て直しに入る。`);
  return null;
}

/** 国の 1 日 (帳簿のあと。daily.ts): 総抵抗の代償と終わり、立て直しの人口の戻り、コンピューターの判断 */
export function mobilizeDay(world: World, country: number, ch?: Changes): void {
  const c = world.countries[country];
  if (!c.isPlayer && !c.s6?.mob && c.atWarWith.length) aiResist(world, c, ch);
  const s = c.s6;
  if (!s) return;
  if (s.mob) {
    const keys = warKeysOf(world, country);
    if (!s.mob.wars.some((k) => keys.includes(k))) {
      endResistance(world, country, false, ch); // 講和で終わり
      return;
    }
    // お金の入り −50% (税・民需工場のお金。帳簿の入りから引く)
    const lose = Math.floor(((c.ledger.in.money ?? 0) * -m(M.tax)) / K);
    if (lose > 0) {
      c.stock.money -= lose;
      c.ledger.out.money = (c.ledger.out.money ?? 0) + lose;
    }
    // 安定度 −0.2/日 (小数を貯める)
    s.mob.stabFrac += -m(M.stabPerDay);
    const whole = Math.floor(s.mob.stabFrac / K);
    if (whole > 0) {
      c.stability = Math.max(0, c.stability - whole);
      s.mob.stabFrac -= whole * K;
    }
    // 人口 −0.05%/日 (ppm で popGrowth から引く)
    const ppm = Math.round(-M.popPerDay * 1_000_000);
    c.popGrowth -= ppm;
    s.mob.popLost += ppm;
    if (world.tick >= s.mob.until) endResistance(world, country, false, ch); // 180 日目の代償を払って終わり
    return;
  }
  if (s.popBack && s.popBack > 0) {
    const back = Math.min(s.popBack, Math.round(M.popBack * 1_000_000));
    c.popGrowth += back;
    s.popBack -= back;
  }
}

/** コンピューターの国: 条件を満たし、首都の近くに敵がいるか力が相手の 0.7 倍未満で、恨み深さ ≥ 5 か慎重さ ≤ 6 なら使う */
function aiResist(world: World, c: Country, ch?: Changes): void {
  if (cannotResist(world, c.id)) return;
  const p = personaOf(c);
  if (!(p.grudge >= 5 || p.caution <= 6)) return;
  let enemy = 0;
  for (const e of c.atWarWith) enemy += powerOf(world, e);
  if (enemyNearCapital(world, c) || powerOf(world, c.id) * 10 < enemy * 7) startResistance(world, c.id, ch);
}
