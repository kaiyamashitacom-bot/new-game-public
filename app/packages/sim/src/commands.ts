// 命令 (画面 → sim) の型と確かめ (STAGE1 3 章)。
// 命令は「どの国から」「受け付けた順の番号」を付けて step に渡す。
// sim が「その国の部隊か」「できる行動か」を確かめ、だめなら捨てて理由を返す。
import { found, plain, rules } from '@game/data';
import { canFoundAt, checkFoundLook, foundCountry, takeOverCandidates } from './found';
import { afterNewCountry, foundBlock, nearNew, restartBlock } from './away/restart';
import {
  orderBuild,
  orderBuildMany,
  orderRushBuild,
  orderBuildEdge,
  orderBuildFort,
  orderCancelBuild,
  orderColonize,
  orderDemolish,
  orderRepair,
  orderConvertGate,
  orderRailWork,
  orderConvertWall,
  orderBuildBatch,
  orderCancelBuildMany,
  type BatchItem,
} from './build';
import { editProduction, orderProduction, setAmmoShare, setSpawn } from './production';
import { orderTrain } from './veterancy';
import { apply2b, type Command2b } from './commands2b';
import { applyGift, type GiftCommand } from './gift';
import { prioritizeDepot } from './logistics';
import { govWarTension, orderChangeGov } from './politics';
import { policyOnDeclareWar } from './policy';
import { makePeace, peaceAllowed } from './ai/index';
import { newChanges, type Changes } from './occupy';
import { STAGE3_COMMANDS, applyStage3, type Stage3Command } from './away/state';
import {
  STAGE4_COMMANDS,
  answerProposal,
  propose,
  answerAllyCall,
  breakTreaty,
  leaveAlliance,
  mayPass,
  requestSample,
  noteWarStart,
  seize,
  treatyBlock,
  withdrawProposal,
  type ProposeCommand,
  type Stage4Command,
} from './diplomacy';
import { MARKET_COMMANDS, applyMarket, type MarketCommand } from './market';
import { COUNCIL_COMMANDS, applyCouncil, type CouncilCommand } from './council';
import { REALM_COMMANDS, applyRealm, type RealmCommand } from './realm';
import { AID_COMMANDS, applyAid, type AidCommand } from './aid';
import { COLONY_COMMANDS, applyColony, type ColonyCommand } from './colony';
import { EXERCISE_COMMANDS, applyExercise, type ExerciseCommand } from './exercise';
import { STAGE6_COMMANDS, applyStage6, type Stage6Command } from './stage6';
import { vassalWarBlock, vassalsOnWar, type VassalHooks } from './vassal';
import { cannotSurprise, surpriseWar } from './surprise';
import { declareAsJoin } from './diplomacy';
import { STAGE5D_COMMANDS, applyStage5d, type Stage5dCommand } from './stage5d';
import { planPath } from './move';
import type { BuildPace, Unit, World } from './state';
import { Occupancy, addLog, atWar, countryName, isLandHex, sortUnits, warsCount } from './world';

export type Command =
  | { kind: 'move'; unitIds: number[]; target: number }
  | { kind: 'attack'; unitIds: number[]; target: number }
  | { kind: 'hold'; unitIds: number[] }
  /** surprise = 奇襲 (段階 6 S6-08。猶予なし / 人の国へは 3 日) */
  | { kind: 'declareWar'; target: number; surprise?: boolean }
  | { kind: 'renameCountry'; name: string; color: number }
  /** 段階 1: 遊ぶ人の国を決める (コンピューターが動かさなくなる) */
  | { kind: 'setPlayer'; isPlayer: boolean }
  /** 建国 (S1-16)。envelope の country は 0 (まだ国がない) か、負けた国 */
  | {
      kind: 'foundCountry';
      capitalHex: number;
      name: string;
      color: number;
      capitalName: string;
      /** 段階 2 (S2-07・S2-15): 政治・旗・指導者。なければ民主制・旗なし */
      gov?: string;
      flag?: { shape: number; colors: number[]; emblem: number };
      leader?: { name: string; face: number[] };
    }
  /** 負けたあと、小さめのコンピューターの国を引き継ぐ (envelope の country は 0 か負けた国) */
  | { kind: 'takeOverCountry'; country: number }
  /** 講和の申し入れ (条件を満たすときだけ。コンピューターは必ず受ける) */
  | { kind: 'proposePeace'; target: number }
  /** コンピューターからの講和の申し入れに答える */
  | { kind: 'answerPeace'; from: number; accept: boolean }
  // ---- 段階 2 (S2-03) ----
  /** 建物を建てる (key は buildings.json の key) */
  | {
      kind: 'build';
      hex: number;
      building: string;
      rot?: number;
      /** 前の名前 (rot と同じ) */ dir?: number;
      pace?: BuildPace;
    }
  /** 道路・鉄道を 1 辺 (Q1 = B) */
  | { kind: 'buildEdge'; hexA: number; hexB: number; edge: 'road' | 'rail'; pace?: BuildPace }
  /** 壊れた建物を直す (費用 30%) */
  | { kind: 'repair'; hex: number; pace?: BuildPace }
  | { kind: 'buildMany'; fort: string; hexes: number[]; pace?: BuildPace; replace?: boolean }
  | { kind: 'rushBuild'; jobId: number }
  /** 自分で建物を壊す (防御物は S2-05 で what: 'fort') */
  | { kind: 'demolish'; hex: number; what: 'building' | 'fort' }
  /** 防御物を置く (S2-05。fort は fortifications.json の key。1 マス 1 つ) */
  | {
      kind: 'buildFort';
      hex: number;
      fort: string;
      /** 大要塞の向き (shapeCells) */ rot?: number;
      pace?: BuildPace;
    }
  /** 防壁を城門に作りかえる (23:1x。建設中の壁ならその工事を城門に) */
  | { kind: 'convertGate'; hex: number; pace?: BuildPace }
  /** 城門を防壁に戻す (費用なし・5 日) */
  | { kind: 'convertWall'; hex: number }
  /** 補給 (S2-06): 拠点の「優先」・自分の鉄道を壊す (1 辺 1 日)・壊れた鉄道を直す (1 辺 1 日、工兵がいれば 3 辺) */
  | { kind: 'prioritizeDepot'; hex: number; on: boolean }
  | { kind: 'destroyEdge'; hexA: number; hexB: number }
  | { kind: 'repairEdge'; hexA: number; hexB: number }
  /** 開拓 (S2-07、RC-31): お金を払って 5 日で自国に */
  | { kind: 'colonize'; hex: number }
  /** 訓練 (S2-18): 平和な間だけ、訓練場・自国の都市・町で正規の終わりまで */
  | { kind: 'train'; unitIds: number[] }
  /** 政変 (S2-09): 90 日で次の政治へ */
  | { kind: 'changeGov'; gov: string }
  | { kind: 'stopTrain'; unitIds: number[] }
  /** 建設の列から取り消す */
  | { kind: 'cancelBuild'; jobId: number }
  // ---- 段階 2 (S2-04) ----
  /** 生産の列に足す (unitType は units.json の key) */
  | {
      kind: 'queueProduction';
      unitType: string;
      count: number;
      /** 型 (研究の節の key か 'd' + 設計の番号。2b) */ model?: string;
      /** 部隊の援助 (S5-02): できた部隊を送る相手の国 */ deliverTo?: number;
    }
  /** 生産の列の取り消し・並べ替え */
  | { kind: 'editProduction'; jobId: number; op: 'remove' | 'up' | 'down' }
  | { kind: 'setSpawn'; item: number | 'default'; hex: number }
  /** 軍需工場ごとの弾薬の割合 (‰) */
  | { kind: 'setAmmoShare'; hex: number; permille: number }
  /** ギフトコード (S2-38、gift.ts)。封の role で効くかが決まる */
  | GiftCommand
  // ---- 段階 2b (commands2b.ts) ----
  | Command2b
  // ---- 段階 3a (away/state.ts、サーバー部) ----
  | Stage3Command
  // ---- 段階 4 (diplomacy.ts): 提案・答え・取り下げ。market.ts: 株の売り買い・資本の封鎖 ----
  | Stage4Command
  /** まとめて建てる・まとめて取り消す (11/13、build.ts) */
  | { kind: 'buildBatch'; items: BatchItem[]; pace?: BuildPace }
  | { kind: 'cancelBuildMany'; ids?: number[]; batch?: number }
  | MarketCommand
  | Stage5dCommand
  | CouncilCommand
  /** 11/16: 首都名・都市の名前・自分で遷都・部隊の解散・生産の型の自動の切り替え (realm.ts) */
  | RealmCommand
  /** 段階 5: 物資の援助・貸す・義勇軍 (aid.ts、S5-02・S5-03) */
  | AidCommand
  | ColonyCommand
  | ExerciseCommand
  /** 段階 6: 最後通牒・総動員・従属国・合同 (stage6.ts) */
  | Stage6Command;

export type CommandEnvelope = {
  /** 命令を出した国 */
  country: number;
  /** 受け付けた順の番号 (同じ国の中で小さい順に処理) */
  seq: number;
  cmd: Command;
  /** 段階 3: だれが出したか (サーバーが付ける。遊ぶ人の命令はなし = player)。setAway・ギフトで見る */
  role?: 'player' | 'server' | 'admin';
};

export type Rejection = {
  country: number;
  seq: number;
  kind: Command['kind'];
  reason: string;
  unitId?: number;
  /** 条約の断る条項で断ったとき: どの条約のどの条項か (S4-03) */
  treaty?: number;
  /** buildBatch で断った物の番号 (items の何番目か。-1 = まとめ全体) / cancelBuildMany で断った工事の番号は jobId */
  item?: number;
  jobId?: number;
  clause?: string;
};

/** 命令を国の番号 → 受け付けた順で並べて処理する */
export function applyCommands(
  world: World,
  list: CommandEnvelope[],
  out: Rejection[],
  occ?: Occupancy,
  ch?: Changes,
): void {
  const sorted = [...list].sort((a, b) => a.country - b.country || a.seq - b.seq);
  for (const e of sorted) {
    if (e.cmd.kind === 'foundCountry' || e.cmd.kind === 'takeOverCountry')
      applyNewCountry(world, e, out, occ ?? new Occupancy(world), ch ?? newChanges());
    else applyOne(world, e, out, ch);
  }
}

/** 色が近すぎるか (生きている国の色と、RGB の差の合計が小さい) */
export function colorTaken(world: World, color: number, except = 0): boolean {
  for (const c of world.countries) {
    if (!c || !c.alive || c.id === except) continue;
    const d =
      Math.abs(((c.color >> 16) & 255) - ((color >> 16) & 255)) +
      Math.abs(((c.color >> 8) & 255) - ((color >> 8) & 255)) +
      Math.abs((c.color & 255) - (color & 255));
    if (d < found.colorMinDiff) return true;
  }
  return false;
}

function applyNewCountry(
  world: World,
  e: CommandEnvelope,
  out: Rejection[],
  occ: Occupancy,
  ch: Changes,
): void {
  const me = world.countries[e.country];
  if (me && me.alive) return reject(out, e, 'すでに国がある');
  const wait = restartBlock(world, e.country); // 段階 3a: 滅んでから 12 か月 (S3-12)
  if (wait) return reject(out, e, wait);
  const cmd = e.cmd;
  if (cmd.kind === 'foundCountry') {
    const name = String(cmd.name).trim();
    const cap = String(cmd.capitalName).trim();
    if ([...name].length < found.nameMin || [...name].length > found.nameMax)
      return reject(out, e, `国名は ${found.nameMin}〜${found.nameMax} 字`);
    if ([...cap].length < found.capitalNameMin || [...cap].length > found.capitalNameMax)
      return reject(out, e, `首都の名前は ${found.capitalNameMin}〜${found.capitalNameMax} 字`);
    if (colorTaken(world, cmd.color & 0xffffff)) return reject(out, e, 'ほかの国と同じか、似すぎた色');
    const look = { gov: cmd.gov, flag: cmd.flag, leader: cmd.leader };
    const bad = checkFoundLook(look);
    if (bad) return reject(out, e, bad);
    const chk = canFoundAt(world, cmd.capitalHex);
    if (!chk.ok) return reject(out, e, nearNew(world, cmd.capitalHex) ?? chk.reason); // 同じ刻みの 2 人 (S3-09)
    const why = foundBlock(world, cmd.capitalHex); // 保護中の国の国境から 10 マス (S3-09)
    if (why) return reject(out, e, why);
    const nc = foundCountry(world, occ, cmd.capitalHex, name, cmd.color & 0xffffff, cap, ch, look);
    afterNewCountry(world, e.country, nc.id, true); // 研究の半分・図面の持ち越し、追いつきの手当て
    return;
  }
  if (cmd.kind === 'takeOverCountry') {
    if (!takeOverCandidates(world).includes(cmd.country))
      return reject(out, e, '引き継げる国ではない (コンピューターの国のうち小さい方の半分)');
    const t = world.countries[cmd.country];
    t.isPlayer = true;
    afterNewCountry(world, e.country, t.id, false);
    addLog(world, 'takeOver', [t.id], t.capital, `${t.name}、新たな指導者のもとで再出発。`);
  }
}

function reject(out: Rejection[], e: CommandEnvelope, reason: string, unitId?: number): void {
  out.push({ country: e.country, seq: e.seq, kind: e.cmd.kind, reason, unitId });
}

function applyOne(world: World, e: CommandEnvelope, out: Rejection[], ch?: Changes): void {
  const c = world.countries[e.country];
  if (!c || !c.alive) return reject(out, e, 'その国はもうない');
  const cmd = e.cmd;
  if (STAGE3_COMMANDS.has(cmd.kind)) return applyStage3(world, e, out);
  // 条約の断る条項 (S4-03): 非武装の帯・軍の数の上限・不可侵の期間。理由にどの条約のどの条項かを付ける
  const tb = treatyBlock(world, e.country, cmd);
  if (tb) {
    out.push({
      country: e.country,
      seq: e.seq,
      kind: cmd.kind,
      reason: tb.reason,
      treaty: tb.treaty,
      clause: tb.clause,
    });
    return;
  }
  if (cmd.kind === 'buildBatch') {
    const r = orderBuildBatch(world, e.country, cmd.items, cmd.pace);
    for (const x of r.refused)
      out.push({ country: e.country, seq: e.seq, kind: cmd.kind, reason: x.reason, item: x.item });
    return;
  }
  if (cmd.kind === 'cancelBuildMany') {
    for (const x of orderCancelBuildMany(world, e.country, cmd.ids, cmd.batch))
      out.push({ country: e.country, seq: e.seq, kind: cmd.kind, reason: x.reason, jobId: x.id });
    return;
  }
  if (STAGE6_COMMANDS.has(cmd.kind)) {
    const why = applyStage6(world, e.country, cmd as Stage6Command, S6_HOOKS, ch);
    if (why) reject(out, e, why);
    return;
  }
  if (REALM_COMMANDS.has(cmd.kind)) {
    applyRealm(world, e.country, cmd as RealmCommand, (r, id) => reject(out, e, r, id), ch);
    return;
  }
  if (AID_COMMANDS.has(cmd.kind)) {
    const why = applyAid(world, e.country, cmd as AidCommand, undefined, ch);
    if (why) reject(out, e, why);
    return;
  }
  if (STAGE5D_COMMANDS.has(cmd.kind)) {
    const why = applyStage5d(world, e.country, cmd as Stage5dCommand, ch);
    if (why) reject(out, e, why);
    return;
  }
  if (COUNCIL_COMMANDS.has(cmd.kind)) {
    const why = applyCouncil(world, e.country, cmd as CouncilCommand);
    if (why) reject(out, e, why);
    return;
  }
  // STAGE6: 植民地 (colony.ts)・共同軍事演習 (exercise.ts)
  if (COLONY_COMMANDS.has(cmd.kind)) {
    const why = applyColony(world, e.country, cmd as ColonyCommand);
    if (why) reject(out, e, why);
    return;
  }
  if (EXERCISE_COMMANDS.has(cmd.kind)) {
    const why = applyExercise(world, e.country, cmd as ExerciseCommand);
    if (why) reject(out, e, why);
    return;
  }
  if (MARKET_COMMANDS.has(cmd.kind)) {
    const why = applyMarket(world, e.country, cmd as MarketCommand);
    if (why) reject(out, e, why);
    return;
  }
  if (STAGE4_COMMANDS.has(cmd.kind)) {
    const x = cmd as Stage4Command;
    const why =
      x.kind === 'propose'
        ? propose(world, e.country, x as ProposeCommand)
        : x.kind === 'answerProposal'
          ? answerProposal(
              world,
              e.country,
              Math.floor(Number(x.id)),
              !!x.accept,
              null,
              ch ?? null,
              makePeace,
            )
          : x.kind === 'withdrawProposal'
            ? withdrawProposal(world, e.country, Math.floor(Number(x.id)))
            : x.kind === 'breakTreaty'
              ? breakTreaty(world, e.country, Math.floor(Number(x.id)))
              : x.kind === 'seize'
                ? seize(world, e.country, Math.floor(Number(x.id)))
                : x.kind === 'answerAllyCall'
                  ? answerAllyCall(world, e.country, Math.floor(Number(x.enemy)), !!x.join, declareWar)
                  : x.kind === 'leaveAlliance'
                    ? leaveAlliance(world, e.country, Math.floor(Number(x.id)))
                    : requestSample(world, e.country, Math.floor(Number(x.design)));
    if (why) reject(out, e, why);
    return;
  }
  switch (cmd.kind) {
    case 'move':
    case 'attack':
    case 'hold': {
      const ids = [...new Set(cmd.unitIds)].sort((a, b) => a - b);
      for (const id of ids) {
        const u = world.units.get(id);
        if (!u || u.country !== e.country) {
          reject(out, e, 'その国の部隊ではない', id);
          continue;
        }
        const why = orderUnit(world, u, cmd.kind, cmd.kind === 'hold' ? -1 : cmd.target);
        if (why) reject(out, e, why, id);
      }
      return;
    }
    case 'declareWar': {
      const why = cannotDeclareWar(world, e.country, cmd.target);
      if (why) return reject(out, e, why);
      // 遊ぶ人から宣戦すると、自分の建国の保護は消える
      c.protectedUntilTick = 0;
      if (cmd.surprise) {
        const sw = cannotSurprise(world, e.country);
        if (sw) return reject(out, e, sw);
        policyOnDeclareWar(world, e.country); // 国の歩み: 中立の誓いを破る (S5-01)
        surpriseWar(world, e.country, cmd.target, declareWar);
      } else {
        policyOnDeclareWar(world, e.country); // 国の歩み: 中立の誓いを破る (S5-01)
        declareWar(world, e.country, cmd.target);
      }
      return;
    }
    case 'renameCountry': {
      const name = String(cmd.name).trim();
      if ([...name].length < found.nameMin || [...name].length > found.nameMax)
        return reject(out, e, `国名は ${found.nameMin}〜${found.nameMax} 字`);
      if (colorTaken(world, cmd.color & 0xffffff, c.id))
        return reject(out, e, 'ほかの国と同じか、似すぎた色');
      c.name = name;
      c.color = cmd.color & 0xffffff;
      return;
    }
    case 'proposePeace': {
      const w = world.wars.find(
        (x) => (x.a === e.country && x.b === cmd.target) || (x.b === e.country && x.a === cmd.target),
      );
      if (!w) return reject(out, e, '戦争していない');
      if (!peaceAllowed(world, w))
        return reject(out, e, '講和の条件を満たしていない (1 年前線が動かない・都市の 30% を失う)');
      world.peaceOffers = world.peaceOffers.filter((o) => !(o.from === cmd.target && o.to === e.country));
      makePeace(world, e.country, cmd.target);
      return;
    }
    case 'answerPeace': {
      const o = world.peaceOffers.find((x) => x.from === cmd.from && x.to === e.country);
      if (!o) return reject(out, e, '講和の申し入れがない');
      world.peaceOffers = world.peaceOffers.filter((x) => x !== o);
      if (cmd.accept && atWar(world, e.country, cmd.from)) makePeace(world, e.country, cmd.from);
      return;
    }
    case 'setPlayer': {
      c.isPlayer = !!cmd.isPlayer;
      return;
    }
    case 'build': {
      const why = orderBuild(world, e.country, cmd.hex, cmd.building, cmd.rot ?? cmd.dir ?? 0, cmd.pace);
      if (why) reject(out, e, why);
      return;
    }
    case 'buildEdge': {
      const why = orderBuildEdge(
        world,
        e.country,
        cmd.hexA,
        cmd.hexB,
        cmd.edge === 'rail' ? 'rail' : 'road',
        cmd.pace,
      );
      if (why) reject(out, e, why);
      return;
    }
    case 'repair': {
      const why = orderRepair(world, e.country, cmd.hex, cmd.pace);
      if (why) reject(out, e, why);
      return;
    }
    case 'buildMany': {
      const why = orderBuildMany(
        world,
        e.country,
        cmd.fort,
        Array.isArray(cmd.hexes) ? cmd.hexes : [],
        cmd.pace,
        !!cmd.replace,
      );
      if (why) reject(out, e, why);
      return;
    }
    case 'rushBuild': {
      const why = orderRushBuild(world, e.country, cmd.jobId);
      if (why) reject(out, e, why);
      return;
    }
    case 'demolish': {
      const why = orderDemolish(world, e.country, cmd.hex, cmd.what === 'fort' ? 'fort' : 'building');
      if (why) reject(out, e, why);
      return;
    }
    case 'queueProduction': {
      const why = orderProduction(world, e.country, cmd.unitType, cmd.count, cmd.model, cmd.deliverTo);
      if (why) reject(out, e, why);
      return;
    }
    case 'setSpawn': {
      const why = setSpawn(world, e.country, cmd.item === 'default' ? 'default' : Number(cmd.item), cmd.hex);
      if (why) reject(out, e, why);
      return;
    }
    case 'editProduction': {
      const op = cmd.op === 'up' || cmd.op === 'down' ? cmd.op : 'remove';
      const why = editProduction(world, e.country, cmd.jobId, op);
      if (why) reject(out, e, why);
      return;
    }
    case 'setAmmoShare': {
      const why = setAmmoShare(world, e.country, cmd.hex, cmd.permille);
      if (why) reject(out, e, why);
      return;
    }
    case 'changeGov': {
      const why = orderChangeGov(world, e.country, cmd.gov);
      if (why) reject(out, e, why);
      return;
    }
    case 'train':
    case 'stopTrain': {
      for (const r of orderTrain(world, e.country, cmd.unitIds, cmd.kind === 'train'))
        reject(out, e, r.reason, r.id);
      return;
    }
    case 'colonize': {
      const why = orderColonize(world, e.country, cmd.hex);
      if (why) reject(out, e, why);
      return;
    }
    case 'buildFort': {
      const why = orderBuildFort(world, e.country, cmd.hex, cmd.fort, cmd.rot ?? 0, cmd.pace);
      if (why) reject(out, e, why);
      return;
    }
    case 'convertGate': {
      const why = orderConvertGate(world, e.country, cmd.hex, cmd.pace);
      if (why) reject(out, e, why);
      return;
    }
    case 'convertWall': {
      const why = orderConvertWall(world, e.country, cmd.hex);
      if (why) reject(out, e, why);
      return;
    }
    case 'prioritizeDepot': {
      const why = prioritizeDepot(world, e.country, cmd.hex, !!cmd.on);
      if (why) reject(out, e, why);
      return;
    }
    case 'destroyEdge':
    case 'repairEdge': {
      const why = orderRailWork(world, e.country, cmd.hexA, cmd.hexB, cmd.kind === 'repairEdge');
      if (why) reject(out, e, why);
      return;
    }
    case 'cancelBuild': {
      const why = orderCancelBuild(world, e.country, cmd.jobId);
      if (why) reject(out, e, why);
      return;
    }
    case 'redeemGift': {
      const why = applyGift(world, e.country, cmd, e.role, ch);
      if (why) reject(out, e, why);
      return;
    }
    default:
      apply2b(world, e.country, cmd as Command2b, (r, id) => reject(out, e, r, id), e.role, ch); // 段階 2b
  }
}

/** 遊ぶ人が宣戦できないなら理由 (できるなら null)。画面のボタンもこれを使う (STAGE1 S1-11、qa Q5 = B) */
export function cannotDeclareWar(world: World, from: number, target: number): string | null {
  const t = world.countries[target];
  if (!t || !t.alive || t.rebel || target === from) return '宣戦できない相手';
  if (atWar(world, from, target)) return 'すでに戦争中';
  const vb = vassalWarBlock(world, from, target); // 従属国・合同の準備中 (段階 6)
  if (vb) return vb;
  if (t.protectedUntilTick > world.tick) return '相手は建国の保護の間';
  if ((world.countries[from].noWarUntil[target] ?? 0) > world.tick) return '講和から 1 年たっていない';
  const tb = treatyBlock(world, from, { kind: 'declareWar', target } as { kind: string });
  if (tb) return tb.reason;
  // 段階 2: 宣戦できる緊張度は政治で決まる (民主制 50・立憲君主制 30・評議会制 40・独裁制 いつでも。S2-09)
  const line = govWarTension(world.countries[from]);
  if (world.tension < line) return `世界の緊張度が ${line / 1000} に達していない`;
  if (warsCount(world, t) >= plain.maxWarsDefender)
    return `相手はすでに ${plain.maxWarsDefender} か国と戦争中`;
  if (warsCount(world, world.countries[from]) >= found.maxWars)
    return `同時に戦争できるのは ${found.maxWars} か国まで`;
  if (warsStartedThisWeek(world) >= plain.maxNewWarsPerWeek)
    return `今週はすでに世界で ${plain.maxNewWarsPerWeek} つの戦争が始まった (次の週から)`;
  return null;
}

const weekOf = (tick: number) => Math.floor(tick / (plain.ticksPerDay * plain.daysPerWeek));

/** この週に世界で始まった戦争の数 (DQ16) */
export function warsStartedThisWeek(world: World): number {
  const s = world.warStarts;
  return s && s.week === weekOf(world.tick) ? s.count : 0;
}

/** 宣戦 (遊ぶ人の命令とコンピューターの判断の両方から使う) */
export function declareWar(world: World, a: number, b: number): void {
  const A = world.countries[a];
  const B = world.countries[b];
  A.atWarWith = [...A.atWarWith, b].sort((x, y) => x - y);
  B.atWarWith = [...B.atWarWith, a].sort((x, y) => x - y);
  A.warStartTick[b] = world.tick;
  B.warStartTick[a] = world.tick;
  const counts = controlledCounts(world);
  world.wars.push({
    a,
    b,
    startTick: world.tick,
    checkTick: world.tick,
    aHexesAtCheck: counts.get(a) ?? 0,
    bHexesAtCheck: counts.get(b) ?? 0,
  });
  world.tension = Math.min(rules.tension.max, world.tension + rules.tension.perWarDeclared);
  world.warStarts = { week: weekOf(world.tick), count: warsStartedThisWeek(world) + 1 };
  noteWarStart(world, a, b); // 関係 −50 (S4-01、DQ34)・破棄された側なら猶予なし (S4-04)
  addLog(world, 'war', [a, b], -1, `${A.name}、${countryName(world, b)}に宣戦を布告。`);
  vassalsOnWar(world, a, b, S6_HOOKS.join); // 本国と従属国を同じ戦争に (段階 6)
}

/** 段階 6 の宣戦・参戦・講和の差し口 (循環を避けるためここで作る) */
export const S6_HOOKS: VassalHooks = {
  declare: (world, a, b) => declareWar(world, a, b),
  join: (world, a, b) => declareAsJoin(world, a, b, declareWar),
  makePeace: (world, a, b) => makePeace(world, a, b),
};

/** 国ごとの支配するマスの数 */
export function controlledCounts(world: World): Map<number, number> {
  const m = new Map<number, number>();
  const hx = world.map.hex.controller;
  for (const cid of world.map.chunks.keys()) {
    const base = cid << 10;
    for (let i = 0; i < 625; i++) {
      const c = hx[base + i];
      if (c) m.set(c, (m.get(c) ?? 0) + 1);
    }
  }
  return m;
}

/**
 * 止めている間に命令をすぐ受け付ける (道さがし・確かめをいま行い、理由を返す)。時間は進めない。
 * 次の step の命令の列に入れたのと同じ結果になる (step はまず命令を処理するため)。
 * 記録を残すときは「次の刻みに受け付けた命令」として記録する
 */
export function acceptCommands(world: World, list: CommandEnvelope[]): Rejection[] {
  sortUnits(world);
  const out: Rejection[] = [];
  applyCommands(world, list, out);
  return out;
}

export type OrderKind = 'move' | 'attack' | 'hold';

/**
 * 部隊に命令を出す。遊ぶ人の命令もコンピューターの判断も、必ずここを通す (同じ決まりで確かめる。検証部 N5)。
 * できなければ理由を返し、部隊は変えない。path を渡すと道さがしを省く (呼ぶ側が planPath で同じ決まりで探した道)。
 */
export function orderUnit(
  world: World,
  u: Unit,
  kind: OrderKind,
  target: number,
  opts: { path?: number[]; maxNodes?: number } = {},
): string | null {
  if (u.atSea) return '海の上の部隊には命令できない';
  if (kind === 'attack' && u.regroupUntil > world.tick) return '退いたあとの立て直し中';
  if (kind === 'hold') {
    u.order = { kind: 'hold' };
    u.path = [];
    u.moveProgress = 0;
    return null;
  }
  if (!world.map.chunks.has(target >> 10) || (target & 1023) >= 625) return '地図の外';
  if (!isLandHex(world, target)) return '陸ではない (海・氷原)';
  const tc = world.map.hex.controller[target];
  const attack = kind === 'attack';
  if (u.homeGuard && world.map.hex.owner[target] !== u.country) return '郷土守備旅団は自国の土地から出られない';
  if (attack && !atWar(world, u.country, tc)) return '戦争している相手のマスではない';
  if (!attack && tc !== 0 && tc !== u.country && !mayPass(world, u.country, tc))
    return atWar(world, u.country, tc) ? '敵のマスへは攻撃の命令で' : 'よその国の土地には入れない';
  const p = opts.path ?? planPath(world, u, target, attack, opts.maxNodes);
  if (!p) return '行けない場所';
  u.order = attack ? { kind: 'attack', target } : { kind: 'move', target };
  u.path = p;
  u.moveProgress = 0;
  return null;
}
