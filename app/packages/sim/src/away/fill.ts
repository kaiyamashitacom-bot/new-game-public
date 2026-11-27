// 段階 3a S3-08: ログアウト中 (交代中) の国の生産・建設の列が空になったときの「守りの補い」(GAME_RULES 13 章)。サーバー部。
// - 生産: いまの歩兵・対戦車・砲兵の割合を保つように 1 つずつ足す。維持のお金はコンピューターの国と同じ 1 日の収入の 40% まで
// - 建設: 電力が足りなければ発電所 (火力 → 風力)。戦争中なら脅威の高い前線のマスに塹壕
// - 研究: 何もしない (国の道をコンピューターが選ばないように)
// - お金が 30 日分の収入を切ったら、新しい生産・建設を止める (借金をしない)
// - 方針 (policy) の重み: 守り = 生産の列 3・塹壕 2 / 広げる = 生産 2・塹壕 1 / 経済 = 生産 1・塹壕 1、電力の不足がなくても発電所 1 つ
import { resourcesTable, unitTypeByKey } from '@game/data';
import { orderBuild, orderBuildFort } from '../build';
import { distance } from '../hex';
import { unitUpkeepMoney } from '../economy';
import { orderProduction } from '../production';
import type { World } from '../state';
import { chunksControlledBy } from '../world';
import type { FrontScan } from './front';
import { addReport, nationAway, type AwayPolicy } from './state';

const AU = resourcesTable.armyUpkeep;
const RESERVE_DAYS = 30;
const DEF_TYPES = ['infantry', 'antiTank', 'artillery'] as const;
/** はじめの割合 (歩兵・対戦車・砲兵。どれもまだないとき) */
const DEF_BASE = [3, 1, 1];
const POWER_KEYS = ['powerThermal', 'powerWind'];
/** 発電所の場所を探すのは首都に近い自国のマスからこれだけ */
const SITE_TRIES = 80;

const KEEP: Record<AwayPolicy, { prod: number; forts: number }> = {
  defend: { prod: 3, forts: 2 },
  expand: { prod: 2, forts: 1 },
  economy: { prod: 1, forts: 1 },
};

/** 交代中の国の 1 日の補い。scan は前線 (戦争していなければ空) */
export function awayFill(world: World, country: number, scan: () => FrontScan): void {
  const c = world.countries[country];
  const L = c.ledger;
  const income = L.in.money ?? 0;
  if (L.overDebt || (c.stock.money ?? 0) < income * RESERVE_DAYS) return;
  const keep = KEEP[nationAway(world, country).policy] ?? KEEP.defend;
  if (!world.prodJobs.some((j) => j.country === country)) fillProduction(world, country, keep.prod);
  if (!world.buildJobs.some((j) => j.country === country)) fillBuild(world, country, keep.forts, scan);
}

function fillProduction(world: World, country: number, keep: number): void {
  const c = world.countries[country];
  const ids = DEF_TYPES.map((k) => unitTypeByKey[k]?.id ?? -1);
  const have = DEF_TYPES.map(() => 0);
  let upkeep = c.ledger.armyUpkeep;
  for (const u of world.units.values())
    if (u.country === country) {
      const k = ids.indexOf(u.type);
      if (k >= 0) have[k]++;
    }
  const base = have.some((x) => x > 0) ? have.map((x) => Math.max(1, x)) : DEF_BASE;
  const sum = base.reduce((s, x) => s + x, 0);
  const limit = Math.floor(((c.ledger.in.money ?? 0) * Math.round(AU.aiMaxShareOfIncome * 1000)) / 1000);
  const made: string[] = [];
  for (let q = 0; q < keep; q++) {
    const total = have.reduce((s, x) => s + x, 0) + 1;
    // いちばん足りない種類 (同じなら 歩兵 → 対戦車 → 砲兵)
    let k = 0;
    let worst = -Infinity;
    for (let i = 0; i < DEF_TYPES.length; i++) {
      const lack = base[i] * total - have[i] * sum;
      if (lack > worst) {
        worst = lack;
        k = i;
      }
    }
    const def = unitTypeByKey[DEF_TYPES[k]];
    if (!def || upkeep + unitUpkeepMoney(def.id) > limit) break;
    if ((c.stock.manpower ?? 0) < def.manpower * 1000 * (q + 1)) break;
    if (orderProduction(world, country, def.key, 1) !== null) break;
    upkeep += unitUpkeepMoney(def.id);
    have[k]++;
    made.push(def.name);
  }
  if (made.length) addReport(world, country, `生産の列を補った (${made.join('・')})。`);
}

function fillBuild(world: World, country: number, forts: number, scan: () => FrontScan): void {
  const c = world.countries[country];
  const policy = nationAway(world, country).policy;
  // 電力
  if (c.ledger.powerRatio < 1000 || policy === 'economy') {
    const hx = world.map.hex;
    const cap = c.capital;
    const own: number[] = [];
    for (const cid of chunksControlledBy(world, country))
      for (let i = 0; i < 625; i++) {
        const h = (cid << 10) + i;
        if (hx.owner[h] === country && hx.controller[h] === country) own.push(h);
      }
    if (cap >= 0) own.sort((a, b) => distance(world.map, cap, a) - distance(world.map, cap, b) || a - b);
    done: for (const key of POWER_KEYS)
      for (const h of own.slice(0, SITE_TRIES))
        if (orderBuild(world, country, h, key) === null) {
          addReport(world, country, `電力の不足に発電所を着工。`);
          break done;
        }
  }
  // 前線の塹壕
  const front = [...scan().front.entries()]
    .filter(([h]) => !world.map.hex.fort[h])
    .sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  let n = 0;
  for (const [h] of front) {
    if (n >= forts) break;
    if (orderBuildFort(world, country, h, 'trench') === null) n++;
  }
  if (n) addReport(world, country, `前線に塹壕を ${n} つ着工。`);
}
