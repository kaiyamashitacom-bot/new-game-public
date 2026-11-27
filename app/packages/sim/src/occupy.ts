// 占領・首都陥落 (STAGE1 S1-09、GAME_RULES 6 章)。
// - 敵のいないマスに入ると占領 (持ち主は変わらず、支配が移る)
// - 首都が占領されたら、その国は負け (段階 1): 部隊は消え、その国のマスは占領した国のものになる
import { damageOnCapture, jobsOnCapture } from './build';
import { politicsTable, rules, stage1 } from '@game/data';
import { SITE, chunkOf } from './hex';
import type { World } from './state';
import { TICKS_PER_DAY, addLog, atWar, countryName, touchControl } from './world';
import { siteHexesOwned } from './politics';
import { creditCity } from './diplomacy';

export type Changes = {
  /** 持ち主・支配が変わったマス */
  hexes: Set<number>;
  /** 部隊が動いた・変わった区画 */
  chunks: Set<number>;
  /** 消えた部隊 */
  removedUnits: number[];
  /** 負けた国 */
  defeated: { country: number; by: number }[];
};

export function newChanges(): Changes {
  return { hexes: new Set(), chunks: new Set(), removedUnits: [], defeated: [] };
}

/** マスの支配を country に移す。首都なら国が負ける */
export function occupy(world: World, h: number, country: number, ch: Changes): void {
  const hx = world.map.hex;
  const prev = hx.controller[h];
  if (prev === country) return;
  hx.controller[h] = country;
  touchControl(world);
  ch.hexes.add(h);
  if (prev !== 0) damageOnCapture(world, h); // 占領した時点で建物の壊れ度 +50 (RC-20)
  if (prev !== 0) jobsOnCapture(world, h); // 工事はなくなる (23:09)
  const site = hx.site[h];
  if (prev !== 0 && site >= SITE.city) {
    // 首都の陥落は tick.ts の checkCapitals (72 刻み続けて支配されたら)
    if (atWar(world, country, prev)) {
      creditCity(world, country, prev, false); // 都市を取る 20 点 (S4-05)
      addLog(
        world,
        'cityCaptured',
        [country, prev],
        h,
        `${countryName(world, country)}軍、${countryName(world, prev)}の都市を占領。`,
      );
    }
  }
}

/**
 * 首都が陥落した (段階 2 の運ぶ形の世界、12 章「首都を取られたら」): はじめの都市・町の 3 分の 2 以上を失っていたら降伏 → 滅亡。
 * そうでなければ 残った一番大きい都市・町 (都市 → 町、同じなら番号の小さい方) に遷都 (安定度 −25、30 日 生産 −30%)
 */
export function capitalFallen(world: World, loserId: number, winnerId: number, ch: Changes): void {
  creditCity(world, winnerId, loserId, true); // 首都の陥落 50 点 (S4-05)
  // 11/20 ユーザー「首都は占領したら完全にこっちの領土に統合しよう」「この国が陥落したら、その領地を全部手に入れる」
  // 「遷都はしてもいいけど、完全に陥落したら」: 遷都のときは取られた旧首都が取った国の領土に、降伏して滅ぶときは
  // 持っていた土地が全部 首都を取った国のものになる。反乱軍が取ったときは今までどおり (旧首都は占領のまま、降伏は分ける)
  const annex = !world.countries[winnerId]?.rebel;
  const c = world.countries[loserId];
  const hx = world.map.hex;
  const CF = politicsTable.capitalFall;
  const held = siteHexesOwned(world, loserId).filter((h) => h !== c.capital && hx.controller[h] === loserId);
  const start = Math.max(1, c.startSites ?? held.length + 1);
  // 失った数 (陥落した首都も数える) が はじめの 3 分の 2 以上なら降伏 (整数で比べる)
  if (held.length === 0 || (start - held.length) * 3 >= start * 2)
    return defeatCountry(world, loserId, winnerId, ch, !annex, annex);
  const next = [...held].sort((a, b) => hx.site[b] - hx.site[a] || a - b)[0];
  if (hx.site[c.capital] === SITE.capital) hx.site[c.capital] = SITE.city;
  const oldTaken = annex && hx.controller[c.capital] === winnerId;
  if (oldTaken) {
    hx.owner[c.capital] = winnerId;
    touchControl(world);
  }
  hx.site[next] = SITE.capital;
  ch.hexes.add(c.capital);
  ch.hexes.add(next);
  c.capital = next;
  c.capitalHeldSince = -1;
  c.stability = Math.max(0, c.stability + CF.stability);
  c.chaosUntil = world.tick + CF.chaosDays * TICKS_PER_DAY;
  delete c.chaosMul; // 首都陥落の −30% (自分で遷都の −10% の途中でも)
  addLog(
    world,
    'capitalMoved',
    [loserId, winnerId],
    next,
    oldTaken
      ? `首都陥落。旧首都は${countryName(world, winnerId)}の領土に。${c.name}政府は遷都し、なお抗戦を続ける。`
      : `首都陥落。${c.name}政府は遷都し、なお抗戦を続ける。`,
  );
}

/** 国が負ける (段階 1 の簡単な扱い。split = 段階 2: 陥落させた国が占領していたマスはその国へ、残りは無主地へ) */
export function defeatCountry(
  world: World,
  loserId: number,
  winnerId: number,
  ch: Changes,
  split = false,
  annex = false,
): void {
  const loser = world.countries[loserId];
  if (!loser.alive) return;
  loser.alive = false;
  addLog(
    world,
    'capitalFallen',
    [winnerId, loserId],
    loser.capital,
    `首都陥落。${loser.name}政府は降伏した。`,
  );
  addLog(
    world,
    'countryDefeated',
    [loserId, winnerId],
    loser.capital,
    annex
      ? `${loser.name}、${countryName(world, winnerId)}に屈し、その領土はすべて${countryName(world, winnerId)}に併合される。`
      : `${loser.name}、${countryName(world, winnerId)}に屈し、地図から消える。`,
  );
  // 部隊は消える
  for (const u of [...world.units.values()]) {
    if (u.country !== loserId) continue;
    world.units.delete(u.id);
    ch.removedUnits.push(u.id);
    ch.chunks.add(chunkOf(u.hex));
  }
  // マスは勝った国のものに (持ち主か支配のどちらかが負けた国)
  const hx = world.map.hex;
  for (const id of [...world.map.chunks.keys()].sort((a, b) => a - b)) {
    const base = id << 10;
    for (let i = 0; i < 625; i++) {
      const h = base + i;
      if (hx.owner[h] !== loserId && hx.controller[h] !== loserId) continue;
      ch.hexes.add(h);
      if (annex) {
        // 併合 (11/20): 負けた国の土地は全部 勝った国へ。ほかの国が占領しているマスは、勝った国と戦争中ならそのまま。
        // 負けた国が占領していたほかの国のマスは持ち主へ
        if (hx.owner[h] !== loserId) hx.controller[h] = hx.owner[h];
        else {
          hx.owner[h] = winnerId;
          const ctl = hx.controller[h];
          if (ctl === loserId || ctl === 0 || !atWar(world, ctl, winnerId)) hx.controller[h] = winnerId;
        }
      } else if (!split) {
        hx.owner[h] = winnerId;
        hx.controller[h] = winnerId;
      } else if (hx.owner[h] !== loserId)
        hx.controller[h] = hx.owner[h]; // 負けた国が占領していたほかの国のマスは持ち主へ
      else if (hx.controller[h] !== loserId && hx.controller[h] !== 0)
        hx.owner[h] = hx.controller[h]; // 占領していた国へ
      else {
        hx.owner[h] = 0;
        hx.controller[h] = 0;
      }
    }
  }
  touchControl(world);
  if (hx.site[loser.capital] === SITE.capital) hx.site[loser.capital] = SITE.city;
  // 戦争を終わらせる
  for (const c of world.countries) {
    if (!c) continue;
    c.atWarWith = c.atWarWith.filter((x) => x !== loserId);
  }
  loser.atWarWith = [];
  world.wars = world.wars.filter((w) => w.a !== loserId && w.b !== loserId);
  world.peaceOffers = world.peaceOffers.filter((o) => o.from !== loserId && o.to !== loserId);
  world.battles = world.battles.filter((b) => b.attacker !== loserId && b.defender !== loserId);
  world.tension = Math.min(rules.tension.max, world.tension + rules.tension.perCountryDestroyed);
  ch.defeated.push({ country: loserId, by: winnerId });
}

/** 首都が敵に 72 刻み続けて支配されたら陥落 (取り返されたら数え直し)。毎刻み呼ぶ */
export function checkCapitals(world: World, ch: Changes): void {
  const hx = world.map.hex;
  for (const c of world.countries) {
    if (!c || !c.alive || c.capital < 0) continue;
    const ctl = hx.controller[c.capital];
    if (ctl === c.id || ctl === 0) {
      c.capitalHeldSince = -1;
      continue;
    }
    if (c.capitalHeldSince < 0) c.capitalHeldSince = world.tick;
    if (world.tick - c.capitalHeldSince + 1 >= stage1.capitalFallTicks) {
      if (world.logistics)
        capitalFallen(world, c.id, ctl, ch); // 段階 2: 遷都か降伏 (S2-09)
      else defeatCountry(world, c.id, ctl, ch);
    }
  }
}
