// 段階 3a S3-10 作戦の線 (GAME_RULES 19 章 ①・13 章「3 つの優先の順」の 1)。サーバー部。
// 軍ごとの前線の線と攻めの矢印 (3 段まで) を、ゲーム 1 日に 1 回 (国の 1 日の時) 動かす。留守かどうかによらず動く。
// - 矢印の段: 始める刻みになったら、軍の部隊みんなで段の目標へ進む (途中の敵のマスは描いたとおりに攻める)。
//   目標のマスを自国が支配したら次の段。止まる条件 (兵力・補給の平均 %) を切ったら、残りの段をやめて線へ戻る
// - 前線の線: 矢印の段が動いていない間、線の上に 14 章の守りの点数 (脅威) の順に並ぶ
import { orderUnit } from '../commands';
import type { Unit, World } from '../state';
import { Occupancy, atWar } from '../world';
import { PATH_NODES, advanceStep, lineSlots, type FrontScan } from './front';
import { STOP_STRENGTH, STOP_SUPPLY, addReport, type Army } from './state';

/** 1 国 1 日に道をさがし直す部隊の数 (作戦の線の分) */
const MAX_OPS_REPLANS = 30;
/** 矢印の攻めは描いたとおり (比を見ない。止まる条件で守る) */
const ARROW_RATIO = 0;

export function strengthPct(units: Unit[]): number {
  return units.length ? Math.floor(units.reduce((s, u) => s + u.strength, 0) / units.length / 1000) : 0;
}

export function supplyPct(units: Unit[]): number {
  return units.length
    ? Math.floor(units.reduce((s, u) => s + Math.min(u.supplyAmmo, u.supplyFood), 0) / units.length / 10)
    : 0;
}

/** 作戦の線のある軍か (前線の線があるか、まだ終わっていない矢印がある) */
export function hasOperation(a: Army): boolean {
  return !!a.front?.length || (!!a.arrows && a.arrows.stage < a.arrows.stages.length);
}

/** 国の 1 日の作戦の線。作戦で動かした (作戦のある軍の) 部隊の番号を返す */
export function operationsDay(
  world: World,
  occ: Occupancy,
  country: number,
  inBattle: Set<number>,
  scan: () => FrontScan,
): Set<number> {
  const managed = new Set<number>();
  const n = world.stage3?.nations[country];
  if (!n) return managed;
  let replans = 0;
  const order = (u: Unit, kind: 'move' | 'attack' | 'hold', to: number, path?: number[]): boolean => {
    if (kind === 'hold') {
      orderUnit(world, u, 'hold', -1);
      return true;
    }
    if (u.order.kind === kind && u.order.target === to) return true;
    if (replans >= MAX_OPS_REPLANS) return false;
    replans++;
    return orderUnit(world, u, kind, to, path ? { path } : { maxNodes: PATH_NODES }) === null;
  };
  for (const a of [...n.armies].sort((x, y) => x.id - y.id)) {
    if (!hasOperation(a)) continue;
    const units = a.units
      .map((id) => world.units.get(id))
      .filter((u): u is Unit => !!u && u.country === country && !u.atSea);
    for (const u of units) managed.add(u.id);
    const free = units.filter((u) => !inBattle.has(u.id));
    // 矢印の段
    const ar = a.arrows;
    let attacking = false;
    while (ar && ar.stage < ar.stages.length) {
      const st = ar.stages[ar.stage];
      if (st.startAt !== undefined && st.startAt > world.tick) break;
      if (world.map.hex.controller[st.target] === country) {
        ar.stage++;
        addReport(world, country, `${a.name}、攻めの矢印の ${ar.stage} 段目の目標を確保。`);
        continue;
      }
      const sp = strengthPct(units);
      const su = supplyPct(units);
      if (sp < (st.stop?.strength ?? STOP_STRENGTH) || su < (st.stop?.supply ?? STOP_SUPPLY)) {
        addReport(
          world,
          country,
          `${a.name}、止まる条件 (兵力 ${sp}%・補給 ${su}%) で攻めをやめ${a.front?.length ? '、前線の線へ戻る' : 'た'}。`,
        );
        ar.stage = ar.stages.length;
        break;
      }
      attacking = true;
      for (const u of free) advanceStep(world, occ, u, st.target, free, ARROW_RATIO, order);
      break;
    }
    if (attacking || !a.front?.length) continue;
    // 前線の線に並ぶ
    const slots = lineSlots(world, free, a.front, scan().front);
    for (const u of free) {
      const to = slots.get(u.id)!;
      if (to === u.hex) {
        if (u.order.kind !== 'hold') order(u, 'hold', -1);
        continue;
      }
      const o = world.map.hex.controller[to];
      order(u, o !== 0 && o !== country && atWar(world, country, o) ? 'attack' : 'move', to);
    }
  }
  return managed;
}
