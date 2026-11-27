// 部隊のレベル (S2-18、GAME_RULES 16 章): 経験 0〜1000 → 段 (新兵・正規・熟練・精鋭)。
// 経験の倍率は戦いの打撃 S と受け止め T の両方に、結束の上限は段で変わる。
// 経験は前の列の刻みごと +1、戦いの終わりに勝ち +20 / 負け +5。補充で新兵の経験 100 と兵力で重みをつけて平均。
// 訓練は自国が戦争していない間だけ、正規の終わり (499) まで。
import { veterancyTable as V } from '@game/data';
import { SITE } from './hex';
import type { Unit, World } from './state';
import { addLog, unitDef } from './world';
import { buildingId } from './economy';
import { techEffect } from './research';

const RANK_MUL = V.ranks.map((r) => Math.round(r.mul * 1000));
const RANK_ORG = V.ranks.map((r) => r.orgCap * 1000);

/** 段 (0 新兵・1 正規・2 熟練・3 精鋭) */
export function rankOf(exp: number): number {
  let r = 0;
  for (let k = 0; k < V.ranks.length; k++) if (exp >= V.ranks[k].from) r = k;
  return r;
}
/** 経験の倍率 ×1000 (S と T に) */
export const rankMul = (u: Unit): number => RANK_MUL[rankOf(u.exp)];
/** 結束の上限 ×1000 */
export const orgCap = (u: Unit): number => RANK_ORG[rankOf(u.exp)];

/** 経験を足す (上限 1000)。段が上がったら遊ぶ人の部隊だけ記録に出す */
export function addExp(world: World, u: Unit, n: number): void {
  const before = rankOf(u.exp);
  u.exp = Math.min(V.max, u.exp + n);
  const after = rankOf(u.exp);
  if (after > before && world.countries[u.country]?.isPlayer)
    addLog(
      world,
      'rankUp',
      [u.country],
      u.hex,
      `第 ${u.id} ${unitDef(u).name}、${V.ranks[after].name}の域に達す。`,
    );
}

/** 補充で薄まる: 兵力が delta (×1000 %) 戻るとき、新しい兵は経験 100 とみなして兵力で重みをつけた平均 (切り捨て) */
export function replenishExp(u: Unit, strengthBefore: number, delta: number): void {
  if (delta <= 0) return;
  u.exp = Math.floor((u.exp * strengthBefore + V.replenishExp * delta) / (strengthBefore + delta));
}

const TRAIN_GROUND = () => buildingId('trainingGround');

/** そのマスで 1 日に増える訓練の経験 (0 = 訓練できる場所ではない) */
function trainRate(world: World, country: number, h: number): number {
  const hx = world.map.hex;
  if (hx.owner[h] !== country || hx.controller[h] !== country) return 0;
  if (hx.building[h] === TRAIN_GROUND())
    return Math.floor(
      (V.train.trainingGround * (1000 + techEffect(world.countries[country], 'training'))) / 1000,
    ); // 訓練場の効率 +25% (2b)
  if (hx.site[h] !== SITE.none) return V.train.cityTown;
  return 0;
}

/** マスで訓練している部隊と枠 (画面 P5) */
export function trainingAt(world: World, hex: number): { unitIds: number[]; cap: number; used: number } {
  const ids: number[] = [];
  let used = 0;
  for (const u of world.units.values())
    if (u.training && u.hex === hex) {
      ids.push(u.id);
      used += unitDef(u).width;
    }
  return { unitIds: ids.sort((a, b) => a - b), cap: V.train.width, used };
}

/** 訓練できない理由 (できるなら null) */
export function cannotTrain(world: World, u: Unit): string | null {
  const c = world.countries[u.country];
  if (c.atWarWith.length > 0) return '戦争中は訓練できない';
  if (u.atSea) return '海の上では訓練できない';
  if (u.exp >= V.train.maxExp) return '訓練で上げられるのは正規の終わりまで';
  if (!trainRate(world, u.country, u.hex)) return '訓練場か自国の都市・町にいない';
  const at = trainingAt(world, u.hex);
  if (!u.training && at.used + unitDef(u).width > at.cap) return `このマスで訓練できるのは幅 ${at.cap} まで`;
  return null;
}

/** 命令 train / stopTrain (部隊ごとに理由を返す) */
export function orderTrain(
  world: World,
  country: number,
  unitIds: number[],
  on: boolean,
): { id: number; reason: string }[] {
  const out: { id: number; reason: string }[] = [];
  for (const id of [...new Set(unitIds)].sort((a, b) => a - b)) {
    const u = world.units.get(id);
    if (!u || u.country !== country) {
      out.push({ id, reason: 'その国の部隊ではない' });
      continue;
    }
    if (!on) {
      u.training = false;
      continue;
    }
    const why = cannotTrain(world, u);
    if (why) out.push({ id, reason: why });
    else u.training = true;
  }
  return out;
}

/** 国の 1 日の訓練 (戦争が始まったら止まる。費用 お金 3・弾薬 1 /日、払えなければ止まる) */
export function trainingDay(world: World, country: number): void {
  const c = world.countries[country];
  const cost = V.train.costPerDay;
  for (const u of [...world.units.values()].sort((a, b) => a.id - b.id)) {
    if (u.country !== country || !u.training) continue;
    const rate = trainRate(world, country, u.hex);
    if (
      c.atWarWith.length > 0 ||
      !rate ||
      u.exp >= V.train.maxExp ||
      (u.order.kind !== 'idle' && u.order.kind !== 'hold')
    ) {
      u.training = false;
      continue;
    }
    if (c.stock.money < cost.money * 1000 || c.stock.ammo < cost.ammo * 1000) {
      u.training = false;
      continue;
    }
    c.stock.money -= cost.money * 1000;
    c.stock.ammo -= cost.ammo * 1000;
    const before = rankOf(u.exp);
    u.exp = Math.min(V.train.maxExp, u.exp + rate);
    if (rankOf(u.exp) > before && c.isPlayer)
      addLog(
        world,
        'rankUp',
        [country],
        u.hex,
        `第 ${u.id} ${unitDef(u).name}、${V.ranks[rankOf(u.exp)].name}の域に達す。`,
      );
    if (u.exp >= V.train.maxExp) u.training = false;
  }
}
