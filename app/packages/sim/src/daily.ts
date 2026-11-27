// ゲーム 1 日ごとの処理 (国の番号で時間をずらす): 補給・回復・補充・維持が払えないときの解散。
// 世界全体のもの: 緊張度。毎刻み: 掘り込み。
import { mobilizeDay } from './mobilize';
import {
  TERRAIN,
  combat,
  plain,
  politicsTable,
  resourcesTable,
  rules,
  supplyRules,
  unitDefs,
} from '@game/data';
import { exclaveDay } from './found';
import { seaLanesDay } from './sealanes';
import { airLanesDay } from './airlanes';
import { chunkOf } from './hex';
import type { Changes } from './occupy';
import type { Unit, World } from './state';
import { computeSupply } from './supply';
import { economyDay, unitUpkeepMoney } from './economy';
import { researchDay, techEffect } from './research';
import { day2b } from './tick2b';
import { buildDay } from './build';
import { productionDay } from './production';
import { replenishExp, trainingDay } from './veterancy';
import { politicsDay } from './politics';
import { heritageDay } from './heritage';
import { colonyDay } from './colony';
import { logisticsDay } from './logistics';
import { rebelCleanup } from './rebels';
import { stage5dCountryDay } from './stage5d';
import { Occupancy, TICKS_PER_DAY, addLog, chunksControlledBy } from './world';

const R = rules.recovery;

/** 国 country の 1 日ぶん: 帳簿・建設・生産・補給を測り、部隊を回復し、維持が払えなければ解散する */
export function countryDay(
  world: World,
  occ: Occupancy,
  country: number,
  inBattle: Set<number>,
  ch: Changes,
): void {
  const c = world.countries[country];
  if (!c || !c.alive) return;
  seaLanesDay(world, country); // 海の道の線を作り直す (11/16。飛び地・補給が使う)
  airLanesDay(world, country); // 空の道 (空港どうしの線) を作り直す (11/16。補給が使う。線がなければ持たない)
  exclaveDay(world, country); // 飛び地を決める (11/13。帳簿・上限が半分で数える)
  if (c.rebel) {
    // 反乱軍は帳簿・建設・生産を持たない。補給 (携行を使うだけ) と解散の決まりだけ
    logisticsDay(world, country, inBattle);
    return;
  }
  politicsDay(world, country); // 政変が終わったら政治を変える (S2-09)
  economyDay(world, country); // 段階 2 の帳簿 (S2-02)
  colonyDay(world, country, ch); // 植民地 (STAGE6 S6-05): 税・兵員・資源・満足・独立
  mobilizeDay(world, country, ch); // 最後の総動員の代償と終わり (段階 6)
  stage5dCountryDay(world, country); // 段階 5: 一時の効き目・景気の記録と安定度 (stage5d.ts)
  researchDay(world, country); // 研究 (2b、S2-20)
  day2b(world, country, inBattle); // 海・空・灰燼弾の 1 日、コンピューターの研究 (2b)
  buildDay(world, country, ch); // 建設 (S2-03)
  productionDay(world, occ, country, ch); // 生産 (S2-04)
  trainingDay(world, country); // 訓練 (S2-18)
  // 運ぶ形の世界は logisticsDay が world.supply と部隊の足り具合を書くので、段階 1 の距離の補給は測らない (重さ PRF2-01)
  if (!world.logistics) computeSupply(world, country);
  const paidShort = c.ledger.armyPaid < 1000;
  if (world.logistics) {
    // 運ぶ形の補給と補充 (S2-06・S2-08)。段階 1 の「囲まれた」「+2%」は使わない
    logisticsDay(world, country, inBattle);
    armyDisbandDay(world, occ, country, ch);
    return;
  }
  for (const u of world.units.values()) {
    if (u.country !== country || u.atSea) continue;
    // 囲まれた (糧食が届かない) かは部隊の足り具合で見る (無主地の開拓に出た部隊は「遠い」で、囲まれない。N3)
    const cut = u.supplyFood <= supplyRules.cutPercent / 100;
    if (cut) {
      u.org = Math.max(0, u.org + R.encircledOrgPerDay);
      continue;
    }
    if (inBattle.has(u.id)) continue;
    if (paidShort) continue; // 維持が払えない日は補充が止まる (22:34)
    // 兵力は糧食の足り具合に応じて 1 日最大 +2% (結束の戻りは毎刻み。tick.ts)
    const before = u.strength;
    u.strength = Math.min(100000, u.strength + Math.floor((R.strengthPerDay * 100 * u.supplyFood) / 1000));
    replenishExp(u, before, u.strength - before); // 補充で経験が薄まる (S2-18)
  }
  armyDisbandDay(world, occ, country, ch); // 段階 1 のわく補充と部隊の上限はやめた (PRD-06)
}

/**
 * 部隊の維持が払えない日が続いたときの解散 (22:34、GAME_RULES 5 章)。economyDay のあと。
 * 払えた割合が 50% 未満の日が 30 日続くと、1 日 1 つ: 兵力の低い → 維持の高い → 番号の大きい部隊から。兵員の半分が戻る。
 * 50% 以上に戻ったら数え直し。
 */
export function armyDisbandDay(world: World, occ: Occupancy, country: number, ch: Changes): void {
  const c = world.countries[country];
  const AU = resourcesTable.armyUpkeep;
  if (c.ledger.armyPaid >= Math.round(AU.disbandBelow * 1000)) {
    c.armyLowDays = 0;
    return;
  }
  c.armyLowDays = (c.armyLowDays ?? 0) + 1;
  if (c.armyLowDays < AU.disbandAfterDays) return;
  let pick: Unit | undefined;
  for (const u of world.units.values()) {
    if (u.country !== country) continue;
    if (
      !pick ||
      u.strength < pick.strength ||
      (u.strength === pick.strength &&
        (unitUpkeepMoney(u.type) > unitUpkeepMoney(pick.type) ||
          (unitUpkeepMoney(u.type) === unitUpkeepMoney(pick.type) && u.id > pick.id)))
    )
      pick = u;
  }
  if (pick)
    disbandUnit(world, occ, pick, ch, `${c.name}、維持のお金が払えず ${unitDefs[pick.type].name}を解散。`);
}

/** 部隊を解散する (兵員の半分が戻る)。記録を残す */
export function disbandUnit(world: World, occ: Occupancy, u: Unit, ch: Changes, text: string): void {
  const c = world.countries[u.country];
  const back = Math.floor(unitDefs[u.type].manpower * resourcesTable.armyUpkeep.disbandManpowerBack * 1000);
  c.stock.manpower = (c.stock.manpower ?? 0) + back;
  world.units.delete(u.id);
  occ.remove(u.hex, u.id);
  ch.removedUnits.push(u.id);
  ch.chunks.add(chunkOf(u.hex));
  addLog(world, 'disband', [u.country], u.hex, text);
}

/** 世界の 1 日: 緊張度 */
export function worldDay(world: World): void {
  heritageDay(world); // 世界遺産の持ち主の移り (S5-08。数には効かない)
  if (world.logistics) {
    rebelCleanup(world); // 反乱軍が全部消えたら そのマスは無主地に (S2-09)
    armyGrowthTension(world);
  }
  // 反乱軍との戦争は数えない (反乱がずっと続くと緊張度が上がらなくなるため)
  if (!world.wars.some((w) => !world.countries[w.a]?.rebel && !world.countries[w.b]?.rebel))
    world.tension = Math.min(rules.tension.max, world.tension + rules.tension.perDayAtPeace);
}

/** 毎刻み: 動かなかった部隊の掘り込み (1 日ごとに +2%、最大 +20%) */
export function entrench(world: World, movedOrNew: Set<number>): void {
  const C = combat;
  for (const u of world.units.values()) {
    if (movedOrNew.has(u.id) || u.atSea) continue;
    u.stillTicks++;
    if (u.stillTicks % TICKS_PER_DAY === 0) {
      // 上限は国の研究 entrenchCap だけ上がる (縦深防御・粘り強い守り 0.05 → +5%。11/16 総合受付)
      const c = world.countries[u.country];
      const cap = C.entrenchMax + (c ? techEffect(c, 'entrenchCap') : 0);
      u.entrench = Math.min(cap, u.entrench + C.entrenchPerDay);
    }
  }
}

/**
 * @deprecated 段階 2 では部隊の数の上限はない (PRD-06・22:34)。画面が ledger().army に移るまでの間だけ残す。
 * cap は部隊の数と同じ (「上限を超えている」と出ないように)
 */
export function unitCapOf(world: World, country: number): { cap: number; territory: number; units: number } {
  const hx = world.map.hex;
  let territory = 0;
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] === country && hx.terrain[h] !== TERRAIN.highMountain) territory++; // 高山は数えない (22:01)
    }
  let units = 0;
  for (const u of world.units.values()) if (u.country === country) units++;
  return { cap: units, territory, units };
}

/** 暦の 1 年の日数 (rules.json の月の日数の合計) */
const YEAR_DAYS = plain.calendar.monthDays.reduce((a: number, b: number) => a + b, 0);
/**
 * 軍備の拡大で緊張度が上がる (DQ33、S2-09): 暦の 1 年ごと (1 月 1 日) に世界の部隊の数を 1 年前と比べ、
 * 10% 増えるごとに +1 (1 年に +5 まで)。減った年は下げない。はじめの日に数を覚える
 */
function armyGrowthTension(world: World): void {
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  if (day % YEAR_DAYS !== 0) return;
  // 陸の師団・艦の戦隊・航空団をどれも 1 と数える (11 章)
  const now = world.units.size + (world.b2 ? world.b2.ships.length + world.b2.wings.length : 0);
  const last = world.armyYearAgo;
  world.armyYearAgo = now;
  if (last === undefined || last <= 0 || now <= last) return;
  const G = politicsTable.armyGrowthTension;
  // floor((N − N₀) × 10 ÷ max(N₀, 600)) (11/13 N₀ の下限 600)
  const steps = Math.min(
    Math.floor(G.maxPerYear / G.perStep),
    Math.floor(((now - last) * 100) / (Math.max(last, G.minBase) * G.stepPercent)),
  );
  if (steps > 0) world.tension = Math.min(rules.tension.max, world.tension + steps * G.perStep * 1000);
}
