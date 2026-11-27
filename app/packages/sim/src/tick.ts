// 1 刻み (= ゲーム 1 時間) の処理。sim の入り口は step(world, commands) だけ (STAGE1 3 章)。
// 処理の順番は GAME_RULES 1 章のとおり固定する:
//  1. 命令の受け付け (国の番号順 → 受け付けた順)
//  2. 部隊の移動 (部隊の番号順)
//  3. 戦い (全戦場を計算してからまとめて反映) → 4. 占領
//  5. コンピューターの国の戦術 (結束の落ちた戦場から退く)
//  6. 国ごとの 1 日の処理: 国の番号 % 24 の時に 1 か国ずつ (補給・回復・補充・作戦・週に 1 回の戦略)
//  7. 世界の 1 日 (0 時): 緊張度
//  8. 掘り込み
import { aiOperations, aiStrategy, aiTactics, isAI, makePeace, peaceAllowed } from './ai/index';
import { aiArmyDay } from './ai/army';
import { aiEconomyDay } from './ai/economy';
import { invasionStep } from './ai/invasion';
import { awayDay, awayTactics } from './away/run';
import { applyCommands, type CommandEnvelope, type Rejection } from './commands';
import { resolveBattles, startBattle, unitsInBattles } from './combat';
import { aiWalkClaimDay } from './delegate';
import { countryDay, disbandUnit, entrench, worldDay } from './daily';
import { REBELS_OFF, removeRebels } from './rebels';
import { chunkOf } from './hex';
import { moveUnits } from './move';
import { wallBlocks } from './fort';
import { orgCap } from './veterancy';
import { techEffect } from './research';
import { govOrgCapBonus } from './politics';
import { colonize } from './found';
import { tick2b } from './tick2b';
import { strandedAtSea } from './landing';
import { fortFire } from './fortfire';
import { diploDay, type DiploHooks } from './diplomacy';
import { marketDay } from './market';
import { pruneLog } from './logprune';
import { councilDay } from './council';
import { aidDay } from './aid';
import { exerciseDay } from './exercise';
import { personaOf } from './ai2b';
import { declareWar, orderUnit, S6_HOOKS } from './commands';
import { stage6Day } from './stage6';
import { checkCapitals, newChanges, occupy, type Changes } from './occupy';
import type { LogEntry, World } from './state';
import { computeSupply } from './supply';
import { seaControlTick } from './seacontrol';
import { stage5dDay } from './stage5d';
import { Occupancy, TICKS_PER_DAY, atWar, sortUnits } from './world';
import { combat, plain } from '@game/data';

export type StepResult = {
  world: World;
  /** 捨てた命令と理由 */
  rejected: Rejection[];
  /** 持ち主・支配が変わったマス (画面の色を塗り直す) */
  changedHexes: number[];
  /** 部隊が動いた・増えた・消えた区画 (画面はこの区画の部隊を聞き直す) */
  changedChunks: number[];
  removedUnits: number[];
  /** 負けた国 */
  defeated: { country: number; by: number }[];
  /** この刻みに増えた世界の記録 */
  log: LogEntry[];
};

/** 世界を作った直後に 1 回呼ぶ: 全部の国の補給を測る */
export function prepareWorld(world: World): void {
  for (const c of world.countries) if (c && c.alive) computeSupply(world, c.id);
}

/** 国の 1 日の処理をする時 (0〜23) */
export function countryHour(country: number): number {
  return country % TICKS_PER_DAY;
}

/** コンピューターの作戦 (1 日 1 回) と戦略 (1 週に 1 回) */
function aiDay(world: World, occ: Occupancy, country: number, inBattle: Set<number>, day: number): void {
  const scan = aiOperations(world, occ, country, inBattle);
  invasionStep(world, country, inBattle); // 輸送船団の上陸を 1 歩 (NAV-05。計画がなければ何もしない)
  if (world.countries[country].rebel) return; // 反乱軍は攻めるだけ (宣戦・講和はしない)
  if (day % plain.daysPerWeek === country % plain.daysPerWeek) aiStrategy(world, occ, country, scan);
}

/** 外交の毎日 (diplomacy.ts) に渡す関数 (循環の import を避ける) */
const DIPLO_HOOKS: DiploHooks = {
  makePeace,
  peaceAllowed(world, a, b) {
    const w = world.wars.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
    return !!w && peaceAllowed(world, w);
  },
  persona: (c) => personaOf(c),
  disband: disbandUnit,
  declare: declareWar,
  orderMove(world, u, target) {
    orderUnit(world, u, 'move', target);
  },
};

export function step(world: World, commands: CommandEnvelope[] = []): StepResult {
  const ch: Changes = newChanges();
  const rejected: Rejection[] = [];
  const logStart = world.log.length;

  // 0. 部隊を番号の順にそろえる (DET-08)
  sortUnits(world);
  // 1. 命令
  if (commands.length) applyCommands(world, commands, rejected, undefined, ch);
  seaControlTick(world); // 制海 (S6-01): この刻みの区画ごとの海の力 (命令のあとの形で 1 回)

  // 2. 移動
  const occ = new Occupancy(world);
  const moved = new Set<number>();
  let inBattle = unitsInBattles(world, occ);
  moveUnits(world, occ, {
    entered(u, from, to) {
      moved.add(u.id);
      ch.chunks.add(chunkOf(from));
      ch.chunks.add(chunkOf(to));
      const c = world.map.hex.controller[to];
      if (c !== u.country && c !== 0 && atWar(world, u.country, c)) occupy(world, to, u.country, ch);
    },
    bump(u, target) {
      const side = occ
        .get(target)
        .map((id) => world.units.get(id)!)
        .find((v) => !v.atSea);
      if (side) startBattle(world, u, target, side.country);
      else if (wallBlocks(world, u.country, target))
        startBattle(world, u, target, world.map.hex.controller[target]);
    },
    inBattle(u) {
      return inBattle.has(u.id);
    },
  });

  // 3〜4. 戦い・占領・首都の陥落 (72 刻み)・歩いて開拓
  resolveBattles(world, occ, ch);
  strandedAtSea(world, occ, ch); // 上陸がうまくいかなかった部隊は船に戻る・自国の岸へ (11/16、landing.ts)
  fortFire(world, unitsInBattles(world, occ), ch); // 砲台・沿岸砲台の自動の射撃 (FRT-07)
  tick2b(world, ch); // 海・空・誘導弾 (2b)
  checkCapitals(world, ch);
  colonize(world, ch, inBattle); // 部隊で取る (11/13: 無主地は入った刻みに)

  // 5. 戦術
  aiTactics(world, occ, ch);
  awayTactics(world, occ, ch); // 段階 3a: 交代中の国の退く線・戦場から退く

  // 6. 国ごとの 1 日 (時間をずらす)
  const hour = world.tick % TICKS_PER_DAY;
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  inBattle = unitsInBattles(world, occ);
  for (const c of world.countries) {
    if (!c || !c.alive || countryHour(c.id) !== hour) continue;
    countryDay(world, occ, c.id, inBattle, ch);
    awayDay(world, occ, c.id, inBattle); // 段階 3a: 交代中の国の留守の指示と守り
    if (isAI(world, c.id) && !c.rebel) {
      aiArmyDay(world, occ, c.id, inBattle, ch); // 維持のお金で軍の数を決める (PRD-06)
      if (world.logistics) aiEconomyDay(world, c.id); // 建設・弾薬・鉄道の修理 (S2-10)
      // 運ぶ形の世界は、作戦の層を 12 時間ずらす (補給の計算と同じ刻みに重ねない。重さ PRF2-01・DQ29)
      if (!world.logistics) {
        aiDay(world, occ, c.id, inBattle, day);
        aiWalkClaimDay(world, c.id, inBattle); // 開拓の手伝い (11/13、部隊の 3 分の 1)
      }
    }
  }
  if (world.logistics)
    for (const c of world.countries)
      if (c && c.alive && isAI(world, c.id) && countryHour(c.id + TICKS_PER_DAY / 2) === hour) {
        aiDay(world, occ, c.id, inBattle, day);
        aiWalkClaimDay(world, c.id, inBattle); // 開拓の手伝い (11/13、部隊の 3 分の 1)
      }

  // 7. 世界の 1 日
  if (hour === 0) {
    if (REBELS_OFF) removeRebels(world, occ, ch); // 反乱軍はなくした (11/16)。今いる反乱軍も消す
    worldDay(world);
    pruneLog(world); // 古い世界の記録は大事な物 (崩壊など) だけ残す (11/19)
    diploDay(world, occ, ch, DIPLO_HOOKS); // 段階 4: 条約・関係・提案 (diplomacy.ts)
    stage6Day(world, S6_HOOKS, occ, ch); // 段階 6: 最後通牒・奇襲・従属国・合同 (stage6.ts)
    councilDay(world, personaOf); // 段階 4: 協約会議の会期 (council.ts)
    stage5dDay(world, ch); // 段階 5: 景気の波・世界の出来事・海峡の封鎖 (stage5d.ts)。株の前 (景気を見る)
    marketDay(world); // 段階 4: 株の市場・資源の相場 (market.ts)
    aidDay(world, occ, ch); // 段階 5: 物資の援助・義勇軍 (aid.ts)
    exerciseDay(world); // STAGE6: 共同軍事演習 (exercise.ts)
  }

  // 8. 掘り込み・結束の戻り (戦っていない部隊は毎刻み +1 × 糧食の足り具合)
  entrench(world, moved);
  inBattle = unitsInBattles(world, occ);
  for (const u of world.units.values()) {
    if (u.atSea || inBattle.has(u.id)) continue;
    const cap = orgCap(u) + govOrgCapBonus(world.countries[u.country]); // 結束の上限は段で 90〜110 (S2-18)、立憲君主制 +5
    if (world.logistics && u.supplyFood < 1000) continue; // 糧食が足りないと結束が戻らない (7-2)
    if (u.org < cap && (world.countries[u.country].ledger.armyPaid ?? 1000) >= 1000)
      // 維持が払えない国は結束も戻らない (22:34)
      // 結束の戻りは国の研究 orgRecovery だけ速い (無線・規律の訓練ほか。11/16 総合受付)
      u.org = Math.min(
        cap,
        u.org +
          Math.floor(
            (Math.floor((combat.orgRecoveryPerTick * u.supplyFood) / 1000) *
              (1000 + techEffect(world.countries[u.country], 'orgRecovery'))) /
              1000,
          ),
      );
  }

  world.tick++;
  return {
    world,
    rejected,
    changedHexes: [...ch.hexes].sort((a, b) => a - b),
    changedChunks: [...ch.chunks].sort((a, b) => a - b),
    removedUnits: ch.removedUnits,
    defeated: ch.defeated,
    log: world.log.slice(logStart),
  };
}

/** n 刻み進める (命令なし)。まとめて進めるとき用 */
export function advance(world: World, n: number): void {
  for (let i = 0; i < n; i++) step(world);
}

/**
 * 重さを測る道具 (11/19「軽くして」。サーバーの bench phase:名前 から、世界の写しの上で)。step の 1 段だけを n 回まわす。
 * 世界は写しなので結果は捨てる。名前が違えば何もしない
 */
export const BENCH_PHASES = [
  'sort',
  'sea',
  'occ',
  'move',
  'battles',
  'stranded',
  'fortFire',
  'tick2b',
  'capitals',
  'colonize',
  'tactics',
  'awayTactics',
  'country',
  'aiArmy',
  'aiEconomy',
  'aiDay',
  'worldDay',
  'diplo',
  'stage6',
  'council',
  'stage5d',
  'market',
  'aid',
  'exercise',
  'org',
] as const;
export function benchPhase(world: World, name: string, n: number): void {
  const ch: Changes = newChanges();
  const occ = new Occupancy(world);
  const inBattle = unitsInBattles(world, occ);
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  const alive = world.countries.filter((c) => c && c.alive);
  const ai = alive.filter((c) => isAI(world, c.id) && !c.rebel);
  for (let i = 0; i < n; i++) {
    switch (name) {
      case 'sort':
        sortUnits(world);
        break;
      case 'sea':
        seaControlTick(world);
        break;
      case 'occ':
        unitsInBattles(world, new Occupancy(world));
        break;
      case 'move':
        moveUnits(world, occ, { entered() {}, bump() {}, inBattle: (u) => inBattle.has(u.id) });
        break;
      case 'battles':
        resolveBattles(world, occ, ch);
        break;
      case 'stranded':
        strandedAtSea(world, occ, ch);
        break;
      case 'fortFire':
        fortFire(world, inBattle, ch);
        break;
      case 'tick2b':
        tick2b(world, ch);
        break;
      case 'capitals':
        checkCapitals(world, ch);
        break;
      case 'colonize':
        colonize(world, ch, inBattle);
        break;
      case 'tactics':
        aiTactics(world, occ, ch);
        break;
      case 'awayTactics':
        awayTactics(world, occ, ch);
        break;
      // 国ごとの 1 日は 24 刻みに分けて回すので、全部の国の分を 24 で割って見る
      case 'country':
        for (const c of alive) countryDay(world, occ, c.id, inBattle, ch);
        break;
      case 'aiArmy':
        for (const c of ai) aiArmyDay(world, occ, c.id, inBattle, ch);
        break;
      case 'aiEconomy':
        if (world.logistics) for (const c of ai) aiEconomyDay(world, c.id);
        break;
      case 'aiDay':
        for (const c of ai) {
          aiDay(world, occ, c.id, inBattle, day);
          aiWalkClaimDay(world, c.id, inBattle);
        }
        break;
      case 'worldDay':
        worldDay(world);
        break;
      case 'diplo':
        diploDay(world, occ, ch, DIPLO_HOOKS);
        break;
      case 'stage6':
        stage6Day(world, S6_HOOKS, occ, ch);
        break;
      case 'council':
        councilDay(world, personaOf);
        break;
      case 'stage5d':
        stage5dDay(world, ch);
        break;
      case 'market':
        marketDay(world);
        break;
      case 'aid':
        aidDay(world, occ, ch);
        break;
      case 'exercise':
        exerciseDay(world);
        break;
      case 'org':
        entrench(world, new Set());
        break;
    }
  }
}
