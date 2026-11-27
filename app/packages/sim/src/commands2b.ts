// 段階 2b の命令 (研究・設計・改装・海・空・誘導弾・灰燼弾)。commands.ts の applyOne の default から呼ぶ。
import type { World } from './state';
import { orderResearch, setResearchBudget } from './research';
import { orderReactor } from './tech_buildings';
import { orderDeleteDesign, orderDesign } from './design';
import { orderRefit } from './production2b';
import { orderLand, orderLoad, orderShipMove } from './naval';
import { orderAirBase, orderAirMission, orderParadrop } from './air';
import type { AirMissionKind } from './state2b';
import { orderMissile } from './missile';
import {
  orderBuildHeavy,
  orderBuildWmd,
  orderDismantleHeavy,
  orderDismantleWmd,
  orderLaunchWmd,
} from './wmd';
import { orderAnnounceSpeed, orderAnnounceUpdate } from './upgrade';
import { orderSetAutoColonize, type AutoPolicy } from './autocolonize';
import { orderDelegate, type DelegateKind } from './delegate';
import { unitsInBattles } from './combat';
import { Occupancy } from './world';
import { orderSellResource } from './sell';
import { orderDisbandFlight, orderFlightMission, orderFormFlight } from './formation';
import { orderMergeShips, orderMergeUnits } from './merge';
import type { Changes } from './occupy';
import { orderLaunch, orderSatRetire, orderSatWatch } from './orbit';
import { orderCancelPolicy, orderRepickPolicy, orderStartPolicy } from './policy';

export type Command2b =
  /** 研究の列 (S2-20): add = 足す / remove = 外す / up・down・front = 並べ替え */
  | { kind: 'research'; node: string; op?: 'add' | 'remove' | 'up' | 'down' | 'front' }
  /** 研究予算 (お金/日) */
  | { kind: 'setResearchBudget'; money: number }
  /** 原子力の安全停止・動かす (21:47) */
  | { kind: 'shutdownReactor'; hex: number }
  | { kind: 'startReactor'; hex: number }
  /** 自分だけの兵器の設計 (S2-21): node = 研究し終えた兵器の木の節、alloc = 項目ごとの段 */
  | { kind: 'designWeapon'; node: string; name: string; alloc: Record<string, number> }
  | { kind: 'deleteDesign'; id: number }
  /** 改装 (S2-21): to = 部隊の種類の key・研究の節の key・'d' + 設計の番号 */
  | { kind: 'refit'; unitIds: number[]; to: string }
  /** 艦を動かす (S2-22) */
  | { kind: 'shipMove'; shipIds: number[]; target: number }
  /** 輸送船団に積む / 浅い海から上陸 */
  | { kind: 'loadShip'; shipId: number; unitIds: number[] }
  | { kind: 'landShip'; shipId: number; target: number }
  /** 空の任務 (S2-23): kind = superiority / intercept / support / strategic / naval / transport / recon / none (やめる)。hex = 目標 */
  | {
      kind: 'airMission';
      wingIds: number[];
      mission: AirMissionKind | 'none';
      hex: number;
      supplyUnit?: number;
    }
  /** 航空団の基地を移す (空港のマス / 空母の艦の番号) */
  | { kind: 'airBase'; wingIds: number[]; hex: number; carrier?: number }
  /** 空挺の降下 */
  | { kind: 'paradrop'; unitIds: number[]; wingId: number; target: number }
  /** 誘導弾で建物・鉄道の辺を撃つ (S2-28)。edgeDir = 鉄道の辺の向き (建物なら なし) */
  | { kind: 'missileStrike'; brigade: number; target: number; edgeDir?: number }
  /** 灰燼弾 (S2-29): 作る・使う (確認 2 回は画面)・解体 */
  | { kind: 'buildWmd'; heavy?: boolean }
  | { kind: 'launchWmd'; carrierId: number; targetHex: number; heavy?: boolean }
  | { kind: 'dismantleWmd'; heavy?: boolean }
  /**
   * ミサイル発射炉から打ち上げる (S2-39、1 基地 1 日 1 回)。payload = satellite (zone = 見張る空域) /
   * icbm (target = 的のマス、edgeDir = 鉄道の辺、wmd = 灰燼弾を積む。確認は画面) / asat (sat = 落とす衛星の番号)
   */
  | {
      kind: 'launch';
      site: number;
      payload: 'satellite' | 'icbm' | 'asat';
      zone?: number;
      target?: number;
      edgeDir?: number;
      sat?: number;
      wmd?: boolean;
      /** 天焼弾を積む (11/20) */
      heavy?: boolean;
    }
  /** 衛星の見張る空域を変える (1 日 1 回、次の 1 日の区切りから) / 衛星を外す (何も戻らない) */
  | { kind: 'satWatch'; sat: number; zone: number }
  | { kind: 'satRetire'; sat: number }
  /** 更新の日の予告 (S3-14。role が admin か server のときだけ) */
  | { kind: 'announceUpdate'; at: number; note?: string }
  /** 世界の速さを変えた知らせ (サーバーの setSpeed。role が admin か server のときだけ。速さそのものはサーバーの時計) */
  | { kind: 'announceSpeed'; speed: number }
  /** 国の歩み (S5-01): 節を始める / やめる (進みは捨てる) / 政変のあいだだけ その幹の葉を選び直す */
  | { kind: 'startPolicy'; key: string }
  | { kind: 'cancelPolicy' }
  | { kind: 'repickPolicy'; trunk: string }
  /** 部隊を合わせる (11/14): 同じマスの同じ種類の部隊を 100% まで詰める */
  | { kind: 'mergeUnits'; unitIds: number[] }
  /** 艦を合わせる (11/14): 同じマスの同じ種類の艦を 100% まで詰める */
  | { kind: 'mergeShips'; shipIds: number[] }
  /** 編隊 (11/13): 組む・解く・まとめて任務 (任務のできない戦闘機は同じ空域の制空 = 護衛) */
  | { kind: 'formFlight'; name: string; wingIds: number[] }
  | { kind: 'disbandFlight'; id: number }
  | { kind: 'flightMission'; id: number; mission: AirMissionKind | 'none'; hex: number }
  /** 資源を売る (11/13 Q34 = A): kind = 資源の key、amount = 画面の単位。1 日に倉庫の上限の 10% まで */
  | { kind: 'sellResource'; res: string; amount: number }
  /** 部隊を任せる (S2-36): target = 部隊の番号の列、on = false でやめる。mission = hold / push / advance / colonize */
  | {
      kind: 'setDelegate';
      target: number[];
      on: boolean;
      mission?: DelegateKind;
      hex?: number;
      boldness?: number;
      retreat?: { strength?: number; cohesion?: number; supply?: number };
    }
  /** 自動の開拓 (S2-34): { on, policy: round | resource | toward, mark (目印のマス、-1 なし), reserve: { kind: days30 | days60 | fixed, money? }, slots } */
  | {
      kind: 'setAutoColonize';
      on?: boolean;
      policy?: AutoPolicy;
      mark?: number;
      reserve?: { kind: 'days30' | 'days60' | 'fixed'; money?: number };
      slots?: number;
    };

export const COMMANDS_2B: readonly Command2b['kind'][] = [
  'research',
  'setResearchBudget',
  'shutdownReactor',
  'startReactor',
  'designWeapon',
  'deleteDesign',
  'refit',
  'shipMove',
  'loadShip',
  'landShip',
  'airMission',
  'airBase',
  'paradrop',
  'missileStrike',
  'buildWmd',
  'launchWmd',
  'dismantleWmd',
  'launch',
  'satWatch',
  'satRetire',
  'announceUpdate',
  'announceSpeed',
  'setAutoColonize',
  'setDelegate',
  'sellResource',
  'mergeUnits',
  'mergeShips',
  'formFlight',
  'disbandFlight',
  'flightMission',
  'startPolicy',
  'cancelPolicy',
  'repickPolicy',
];

/** 2b の命令を 1 つ処理する。だめなら reject(理由, 部隊の番号) */
export function apply2b(
  world: World,
  country: number,
  cmd: Command2b,
  reject: (reason: string, id?: number) => void,
  role?: string,
  ch?: Changes,
): void {
  let why: string | null;
  switch (cmd.kind) {
    case 'research':
      why = orderResearch(world, country, String(cmd.node), cmd.op ?? 'add');
      break;
    case 'setResearchBudget':
      why = setResearchBudget(world, country, Number(cmd.money));
      break;
    case 'shutdownReactor':
    case 'startReactor':
      why = orderReactor(world, country, cmd.hex, cmd.kind === 'startReactor');
      break;
    case 'designWeapon':
      why = orderDesign(world, country, String(cmd.node), String(cmd.name ?? ''), { ...(cmd.alloc ?? {}) });
      break;
    case 'deleteDesign':
      why = orderDeleteDesign(world, country, Number(cmd.id));
      break;
    case 'refit': {
      const inBattle = unitsInBattles(world, new Occupancy(world));
      for (const r of orderRefit(world, country, cmd.unitIds ?? [], String(cmd.to), inBattle))
        reject(r.reason, r.id);
      return;
    }
    case 'shipMove':
      for (const r of orderShipMove(world, country, cmd.shipIds ?? [], Number(cmd.target)))
        reject(r.reason, r.id);
      return;
    case 'loadShip':
      why = orderLoad(
        world,
        country,
        Number(cmd.shipId),
        cmd.unitIds ?? [],
        unitsInBattles(world, new Occupancy(world)),
      );
      break;
    case 'landShip':
      why = orderLand(world, country, Number(cmd.shipId), Number(cmd.target));
      break;
    case 'airMission':
      for (const r of orderAirMission(
        world,
        country,
        cmd.wingIds ?? [],
        cmd.mission,
        Number(cmd.hex),
        cmd.supplyUnit,
      ))
        reject(r.reason, r.id);
      return;
    case 'airBase':
      why = orderAirBase(world, country, cmd.wingIds ?? [], Number(cmd.hex), cmd.carrier ?? -1);
      break;
    case 'paradrop':
      why = orderParadrop(world, country, cmd.unitIds ?? [], Number(cmd.wingId), Number(cmd.target));
      break;
    case 'missileStrike':
      why = orderMissile(world, country, Number(cmd.brigade), Number(cmd.target), cmd.edgeDir ?? -1);
      break;
    case 'buildWmd':
      why = cmd.heavy === true ? orderBuildHeavy(world, country) : orderBuildWmd(world, country);
      break;
    case 'launchWmd':
      why = orderLaunchWmd(world, country, Number(cmd.carrierId), Number(cmd.targetHex), cmd.heavy === true);
      break;
    case 'dismantleWmd':
      why = cmd.heavy === true ? orderDismantleHeavy(world, country) : orderDismantleWmd(world, country);
      break;
    case 'launch': {
      const { kind: _k, ...o } = cmd;
      void _k;
      why = orderLaunch(world, country, { ...o, wmd: o.wmd === true, heavy: o.heavy === true });
      break;
    }
    case 'satWatch':
      why = orderSatWatch(world, country, Number(cmd.sat), Number(cmd.zone));
      break;
    case 'satRetire':
      why = orderSatRetire(world, country, Number(cmd.sat));
      break;
    case 'announceUpdate':
      why = orderAnnounceUpdate(world, role, Number(cmd.at), cmd.note);
      break;
    case 'announceSpeed':
      why = orderAnnounceSpeed(world, role, Number(cmd.speed));
      break;
    case 'setAutoColonize': {
      const { kind: _k, ...rest } = cmd;
      void _k;
      why = orderSetAutoColonize(world, country, rest);
      break;
    }
    case 'mergeUnits':
      why = orderMergeUnits(world, country, cmd.unitIds ?? [], ch);
      break;
    case 'mergeShips':
      why = orderMergeShips(world, country, cmd.shipIds ?? []);
      break;
    case 'formFlight':
      why = orderFormFlight(world, country, String(cmd.name ?? ''), cmd.wingIds ?? []);
      break;
    case 'disbandFlight':
      why = orderDisbandFlight(world, country, Number(cmd.id));
      break;
    case 'flightMission':
      for (const r of orderFlightMission(world, country, Number(cmd.id), cmd.mission, Number(cmd.hex)))
        reject(r.reason, r.id >= 0 ? r.id : undefined);
      return;
    case 'startPolicy':
      why = orderStartPolicy(world, country, String(cmd.key));
      break;
    case 'cancelPolicy':
      why = orderCancelPolicy(world, country);
      break;
    case 'repickPolicy':
      why = orderRepickPolicy(world, country, String(cmd.trunk));
      break;
    case 'sellResource':
      why = orderSellResource(world, country, String(cmd.res), Number(cmd.amount));
      break;
    case 'setDelegate':
      for (const r of orderDelegate(world, country, { ...cmd, kind: cmd.mission }))
        reject(r.reason, r.id >= 0 ? r.id : undefined);
      return;
    default:
      why = '知らない命令';
  }
  if (why) reject(why);
}
