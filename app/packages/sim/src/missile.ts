// 誘導弾で建物を撃つ (S2-28、GAME_RULES 6 章「誘導弾で建物を撃つ」) と、撃った物 (誘導弾・灰燼弾) が次の刻みに落ちる処理。
// - 地対地誘導弾旅団が国の誘導弾の在庫から 1 日 1 発、40 マス先の建物・鉄道の辺・防御物・建設途中の物を撃つ
// - 戦闘機・高射砲では落ちない。狙ったマスの空域の防空誘導弾旅団 1 つにつき 1 発止まる (来た順)
// - 都市・町・首都のマス、道路、部隊、戦争していない国 (猶予中も) は狙えない
import { unitDefs, wmdTable } from '@game/data';
import type { World } from './state';
import { b2 } from './state2b';
import { SITE, chunkOf, distance, neighbor } from './hex';
import { addLog, atWar, countryName, TICKS_PER_DAY } from './world';
import { inGrace } from './ai/index';
import { bigAt } from './shape';
import { buildingId } from './economy';
import { checkReactorAccident } from './tech_buildings';
import { detonate, samStops, wasteland, wmdIntercepted } from './wmd';
import type { Changes } from './occupy';
import { satVisionZones } from './fog';

const M = wmdTable.missile;
/** 1 発で壊れる量 (ふつうの誘導弾。大陸間弾道ミサイルは wmd.json の icbm で 2 倍) */
export type StrikeDamage = { building: number; nuclear: number; fortHp: number; progressLoss: number };

/** 誘導弾の届く距離: 狙うマスの空域を自国か同盟国の衛星が見張っていれば 40 → 60 (S2-39) */
export function missileRange(world: World, country: number, target: number): number {
  return satVisionZones(world, country).includes(chunkOf(target)) ? M.rangeWithSat : M.range;
}

/** 撃てない理由 (null = 撃てる)。edgeDir = 鉄道の辺を狙うときの向き (0〜5、建物なら -1) */
export function cannotMissile(
  world: World,
  country: number,
  brigade: number,
  target: number,
  edgeDir: number,
): string | null {
  const u = world.units.get(brigade);
  if (!u || u.country !== country || !unitDefs[u.type].missile) return '自国の地対地誘導弾旅団ではない';
  if (!world.map.chunks.has(target >> 10)) return 'そのマスはない';
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  if (
    b2(world).strikes.some((s) => s.brigade === brigade && Math.floor(s.tick / TICKS_PER_DAY) === day) ||
    u.firedDay === day
  )
    return '1 日に 1 発まで';
  if ((b2(world).missiles[country] ?? 0) <= 0) return '誘導弾の在庫がない';
  const range = missileRange(world, country, target);
  if (distance(world.map, u.hex, target) > range) return `${range} マスの外`;
  const hx = world.map.hex;
  const owner = hx.controller[target];
  if (!owner || !atWar(world, country, owner)) return '戦争している国の物だけ';
  if (inGrace(world, country, owner) || inGrace(world, owner, country)) return '宣戦の猶予中は撃てない';
  if (hx.site[target] !== SITE.none) return '都市・町・首都のマスは狙えない';
  if (edgeDir >= 0) {
    if (!(hx.rails[target] & (1 << edgeDir))) return 'その辺に鉄道がない';
    return null;
  }
  const building = hx.building[target] && hx.building[target] !== buildingId('road');
  const job = world.buildJobs.some((j) => j.hex === target && j.paid);
  if (!building && !hx.fort[target] && !job) return '建物・防御物・建設途中の物がない';
  return null;
}

/** 誘導弾を撃つ (missileStrike)。次の刻みに当たる */
export function orderMissile(
  world: World,
  country: number,
  brigade: number,
  target: number,
  edgeDir = -1,
): string | null {
  const why = cannotMissile(world, country, brigade, target, edgeDir);
  if (why) return why;
  const s = b2(world);
  s.missiles[country] -= 1;
  s.strikes.push({ country, brigade, target, edgeB: edgeDir, tick: world.tick });
  const u = world.units.get(brigade)!;
  u.firedDay = Math.floor(world.tick / TICKS_PER_DAY);
  return null;
}

/**
 * 前の刻みに撃った物が落ちる (来た順。誘導弾は防空誘導弾に、灰燼弾は制空と防空誘導弾に止められうる)。
 * 返す used = 空域 → この刻みに働いた防空誘導弾旅団の数 (大陸間弾道ミサイルはこの残りで止める、S2-39)
 */
export function strikesTick(world: World, ch: Changes): Map<number, number> {
  const used = new Map<number, number>();
  const s = world.b2;
  if (!s || !s.strikes.length) return used;
  const due = s.strikes.filter((x) => x.tick < world.tick);
  if (!due.length) return used;
  s.strikes = s.strikes.filter((x) => x.tick >= world.tick);
  for (const x of due) {
    if (x.edgeB <= -2) {
      // 灰燼弾 (-2 = 爆撃機、-3 = 誘導弾)・天焼弾 (11/20、-4 = 爆撃機、-5 = 誘導弾)
      const heavy = x.edgeB <= -4;
      if (wmdIntercepted(world, x.country, x.target, x.edgeB === -2 || x.edgeB === -4, used)) {
        addLog(
          world,
          'wmd',
          [x.country],
          x.target,
          `${countryName(world, x.country)}の${heavy ? '天焼弾' : '灰燼弾'}、迎撃され失われる。`,
        );
        continue;
      }
      detonate(world, x.country, x.target, ch, heavy);
      continue;
    }
    if (samStops(world, x.country, chunkOf(x.target), used)) continue;
    hitMissile(world, x.country, x.target, x.edgeB, ch);
  }
  return used;
}

/**
 * 誘導弾・大陸間弾道ミサイルが当たる: 建物は狙った 1 マスだけ (原子力は nuclear)、鉄道の辺は壊れ、防御物は耐久 −fortHp、
 * 建設途中の物は進み −progressLoss ‰。text = 世界の記録の 1 行 (なければふつうの誘導弾の文)
 */
export function hitMissile(
  world: World,
  country: number,
  h: number,
  edgeDir: number,
  ch: Changes,
  D: StrikeDamage = M,
  text?: string,
): void {
  const hx = world.map.hex;
  const owner = hx.controller[h];
  if (edgeDir >= 0) {
    hx.railDamage[h] |= 1 << edgeDir;
    const n = neighbor(world.map, h, edgeDir);
    if (n >= 0) hx.railDamage[n] |= 1 << ((edgeDir + 3) % 6);
  } else if (hx.building[h]) {
    // 大きな建物は狙った 1 マスだけ。原子力は +20
    const add = hx.building[h] === buildingId('powerNuclear') ? D.nuclear : D.building;
    void bigAt(world, h);
    hx.buildingDamage[h] = Math.min(100, hx.buildingDamage[h] + add);
    checkReactorAccident(world, h, (x, y) => wasteland(world, x, y));
  }
  if (edgeDir < 0 && hx.fort[h]) hx.fortHp[h] = Math.max(0, hx.fortHp[h] - D.fortHp * 10);
  if (edgeDir < 0)
    for (const j of world.buildJobs)
      if (j.hex === h && j.paid) j.progress = Math.floor((j.progress * (1000 - D.progressLoss)) / 1000);
  ch.hexes.add(h);
  addLog(
    world,
    'missile',
    [country, owner],
    h,
    text ?? `${countryName(world, owner)}の施設、敵の誘導弾により損壊。`,
  );
}
