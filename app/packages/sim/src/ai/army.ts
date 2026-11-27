// コンピューターの国の軍の数 (PRD-06、GAME_RULES 14 章「持ちすぎない判断」22:34)。段階 1 のわく補充の代わり。
// - 部隊の維持のお金を 1 日の収入の 40% までに保つ: 生産の列に入れた分の維持も足して 40% に収まる間だけ、列に足す
// - 何を作るか (14 章「生産」): 目標の割合 歩兵 50%・戦車 20%・砲 15%・支援 15% に足りない分類から。材料が足りない型はとばす
// - 60% を超えたら、平和なあいだは戦場にいない兵力の低い部隊から 1 日 1 つ解散 (戦争中は解散しない)
import { resourcesTable, unitDefs, unitTypeByKey } from '@game/data';
import { disbandUnit } from '../daily';
import { unitUpkeepMoney } from '../economy';
import type { Changes } from '../occupy';
import { orderProduction } from '../production';
import type { Unit, World } from '../state';
import type { Occupancy } from '../world';

const AU = resourcesTable.armyUpkeep;

/** 分類と目標の割合 ‰、分類の中で作りたい順の型 */
const GROUPS: { key: string; share: number; types: string[]; members: string[] }[] = [
  {
    key: 'infantry',
    share: 500,
    types: ['infantry'],
    members: ['infantry', 'mountain', 'motorized', 'mechanized', 'cavalry', 'airborne'],
  },
  {
    key: 'tank',
    share: 200,
    types: ['mediumTank', 'lightTank'],
    members: ['lightTank', 'mediumTank', 'heavyTank'],
  },
  { key: 'artillery', share: 150, types: ['artillery'], members: ['artillery'] },
  {
    key: 'support',
    share: 150,
    types: ['antiTank', 'antiAir', 'engineer'],
    members: ['antiTank', 'antiAir', 'engineer'],
  },
];
const GROUP_OF: Record<number, number> = {};
GROUPS.forEach((g, i) => {
  for (const k of g.members) if (unitTypeByKey[k]) GROUP_OF[unitTypeByKey[k].id] = i;
});

/**
 * 目標の割合 ‰ を性格で変える (S2-10「性格で変える」): 攻めっ気 1 につき 戦車 +2%・歩兵 −2%、慎重さ 1 につき 支援 +1%・砲 −1% (5 が真ん中)
 */
function shareOf(c: { personality: { aggression: number; caution: number } }, i: number): number {
  const a = (c.personality.aggression - 5) * 20;
  const k = (c.personality.caution - 5) * 10;
  return GROUPS[i].share + [-a, a, -k, k][i];
}

/** 列に入れておく部隊の数 (1 日の生産点を余らせないため) */
const QUEUE_KEEP = 3;

/** コンピューターの国の 1 日 (countryDay のあと)。inBattle = 戦場にいる部隊 */
export function aiArmyDay(
  world: World,
  occ: Occupancy,
  country: number,
  inBattle: Set<number>,
  ch: Changes,
): void {
  const c = world.countries[country];
  const L = c.ledger;
  const income = L.in.money ?? 0;
  const mine: Unit[] = [];
  for (const u of world.units.values()) if (u.country === country) mine.push(u);

  // 60% を超えたら、平和なあいだだけ 1 日 1 つ解散。1 日の収支が赤字で お金が 30 日もたないときも (借金に張りつかない。AIE-02)
  const deficit = (L.out.money ?? 0) - income;
  if (
    c.atWarWith.length === 0 &&
    (L.armyUpkeep * 1000 > income * Math.round(AU.aiDisbandShareOfIncome * 1000) ||
      (deficit > 0 && L.armyUpkeep > 0 && (c.stock.money ?? 0) < deficit * 30))
  ) {
    let pick: Unit | undefined;
    for (const u of mine) {
      if (inBattle.has(u.id) || u.atSea) continue;
      if (!pick || u.strength < pick.strength || (u.strength === pick.strength && u.id > pick.id)) pick = u;
    }
    if (pick) {
      disbandUnit(world, occ, pick, ch, `${c.name}、軍を減らすため ${unitDefs[pick.type].name}を解散。`);
      return;
    }
  }

  // 40% まで (列に入れた分も数える)
  const jobs = world.prodJobs.filter((j) => j.country === country);
  let queued = 0;
  let upkeep = L.armyUpkeep;
  const count = GROUPS.map(() => 0);
  for (const u of mine) count[GROUP_OF[u.type] ?? 0]++;
  for (const j of jobs) {
    const n = j.count - j.done;
    queued += n;
    upkeep += unitUpkeepMoney(j.unitType) * n;
    count[GROUP_OF[j.unitType] ?? 0] += n;
  }
  const limit = Math.floor((income * Math.round(AU.aiMaxShareOfIncome * 1000)) / 1000);
  // 1 日の収支が赤字なら新しく作らない (借金をしない。S2-10)
  if (income - (L.out.money ?? 0) < 0) return;
  let total = mine.length + queued;
  while (queued < QUEUE_KEEP) {
    // 目標の割合にいちばん足りない分類 (同じなら表の順)
    let gi = 0;
    let worst = -Infinity;
    GROUPS.forEach((g, i) => {
      const lack = shareOf(c, i) * (total + 1) - count[i] * 1000;
      if (lack > worst) {
        worst = lack;
        gi = i;
      }
    });
    const key =
      GROUPS[gi].types.find((k) => {
        const d = unitTypeByKey[k];
        return d && Object.entries(d.cost).every(([r, v]) => (c.stock[r] ?? 0) >= v * 1000);
      }) ?? 'infantry';
    const def = unitTypeByKey[key];
    if (upkeep + unitUpkeepMoney(def.id) > limit) break;
    if ((c.stock.manpower ?? 0) < def.manpower * 1000 * (queued + 1)) break;
    if (orderProduction(world, country, key, 1) !== null) break;
    upkeep += unitUpkeepMoney(def.id);
    count[GROUP_OF[def.id] ?? 0]++;
    queued++;
    total++;
  }
}
