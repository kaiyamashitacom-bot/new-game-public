// 段階 2 の生産 (S2-04、GAME_RULES 4・5 章)。
// - 軍需工場の生産点 (電力の足り具合をかけたもの。economyDay の ledger.production) のうち、
//   工場ごとの割合 (はじめ 30%) を弾薬に、残りを国の生産の列 (国に 1 本) に前から使う
// - 材料は生産点を使う日に、使った点の割合だけ少しずつ使う。足りないとその部隊で列が止まり、足りると続きから
// - 1 部隊分の点がたまったら、兵員を使って首都に出す (結束 100・兵力 100%)。兵員が足りないと待つ
// - 弾薬: 生産点 1 → 弾薬 2、鉄 0.2 (鉄が足りないだけ減る)
// - 借金が上限を超えている間は、生産の列は止まる (弾薬も作らない。RC-30)
import { resourcesTable, unitDefs, unitTypeByKey, plain, veterancyTable } from '@game/data';
import { orgCap } from './veterancy';
import { SITE, chunkOf, distance, neighbors } from './hex';
import type { Changes } from './occupy';
import type { World } from './state';
import { addLog, makeUnit, widthAt, type Occupancy } from './world';
import { buildingId } from './economy';
import { techEffect } from './research';
import { policyCount } from './policy';
import { productionLock } from './models';
import { treatyBlock } from './diplomacy';
import { endJobModel, jobDef, refitDay, setJobModel, setUnitModel, spawn2b } from './production2b';
import { orbitStockRoom } from './orbit_stock';
import { aidUnitBlock, shipAidUnit } from './aid';

const R = resourcesTable;
const AMMO_PER_POINT = Math.round(R.ammoPerProductionPoint * 1000);
const IRON_PER_POINT = Math.round(R.ironPerProductionPoint * 1000);

/** 生産の列に足す (理由を返す。null = 受け付けた) */
export function orderProduction(
  world: World,
  country: number,
  unitKey: string,
  count: number,
  model?: string,
  deliverTo?: number,
): string | null {
  const def = unitTypeByKey[unitKey];
  if (!def || !def.production) return '作れない部隊の種類';
  const lock = productionLock(world, country, unitKey, model); // 研究・型・新時代の上限 (2b)
  if (lock) return lock;
  const n = Math.floor(count);
  if (!(n >= 1 && n <= 99)) return '数は 1〜99';
  const cap = orbitStockRoom(world, country, unitKey); // 衛星・大陸間弾道ミサイル・衛星落としの在庫の上限 (S2-39)
  if (cap !== null && n > cap.room) return `在庫は ${cap.max} まで (持っている分と列の分を数える)`;
  const tb = treatyBlock(world, country, { kind: 'queueProduction', unitType: unitKey, count: n } as {
    kind: string;
  });
  if (tb) return tb.reason; // 軍の数の上限 (S4-03。コンピューターもここで止まる)
  // 部隊の援助 (S5-02): できた部隊を相手へ送る行
  const to = deliverTo === undefined || deliverTo === null ? undefined : Math.floor(Number(deliverTo));
  if (to !== undefined) {
    const why = aidUnitBlock(world, country, to, unitKey, n);
    if (why) return why;
  }
  const id = world.nextJobId++;
  world.prodJobs.push({ id, country, unitType: def.id, count: n, done: 0, progress: 0, ...(to !== undefined ? { deliverTo: to } : {}) });
  if (model) setJobModel(world, id, model);
  return null;
}

/** 列の取り消し・並べ替え (国の中の順で上・下) */
export function editProduction(
  world: World,
  country: number,
  jobId: number,
  op: 'remove' | 'up' | 'down',
): string | null {
  const mine = world.prodJobs.filter((j) => j.country === country);
  const k = mine.findIndex((j) => j.id === jobId);
  if (k < 0) return 'その生産はない';
  if (op === 'remove') {
    world.prodJobs.splice(world.prodJobs.indexOf(mine[k]), 1);
    return null;
  }
  const other = mine[op === 'up' ? k - 1 : k + 1];
  if (!other) return op === 'up' ? 'もう先頭' : 'もう最後';
  const a = world.prodJobs.indexOf(mine[k]);
  const b = world.prodJobs.indexOf(other);
  [world.prodJobs[a], world.prodJobs[b]] = [world.prodJobs[b], world.prodJobs[a]];
  return null;
}

/** 工場ごとの弾薬の割合 ‰ (0〜1000) */
export function setAmmoShare(world: World, country: number, hex: number, permille: number): string | null {
  const hx = world.map.hex;
  if (hx.controller[hex] !== country) return '自分が支配するマスではない';
  if (hx.building[hex] !== buildingId('armsFactory')) return '軍需工場がない';
  const p = Math.floor(permille);
  if (!(p >= 0 && p <= 1000)) return '割合は 0〜1000';
  world.countries[country].ammoShare[hex] = p;
  return null;
}

/** 記録の場所の呼び方 (地名は画面がマスから引く) */
function siteName(world: World, h: number): string {
  const s = world.map.hex.site[h];
  return s === SITE.capital ? '首都' : s === SITE.city ? '都市' : s === SITE.town ? '町' : '首都のそば';
}

/** country の部隊を出せる都市・町か (自国が持ち・支配し、戦場でない。23:19) */
function spawnSiteOk(world: World, country: number, h: number): boolean {
  const hx = world.map.hex;
  return (
    h >= 0 &&
    hx.site[h] !== SITE.none &&
    hx.owner[h] === country &&
    hx.controller[h] === country &&
    !world.battles.some((b) => b.hex === h)
  );
}

/** 出す場所を選ぶ命令 `setSpawn { item, hex }` (item = 生産の列の jobId か 'default')。陸は自国の都市・町 */
export function setSpawn(
  world: World,
  country: number,
  item: number | 'default',
  hex: number,
): string | null {
  if (!spawnSiteOk(world, country, hex)) return '出す場所は自国の都市・町だけ (戦場は不可)';
  if (item === 'default') {
    world.countries[country].defaultSpawn = hex;
    return null;
  }
  const j = world.prodJobs.find((x) => x.id === item && x.country === country);
  if (!j) return 'その生産はない';
  j.spawnAt = hex;
  return null;
}

/**
 * 部隊を出すマス (23:19、GAME_RULES 5 章「作った部隊の出る場所」): 選んだ都市・町 → 首都 → 首都にいちばん近い自国の都市・町
 * (近さはマスの数、同じなら番号の小さい方)。幅 12 がいっぱいなら、となりの自国のマスへ番号の小さい順。どこにも出せなければ -1
 */
export function spawnHex(
  world: World,
  occ: Occupancy,
  country: number,
  width: number,
  want?: number,
): number {
  const c = world.countries[country];
  const hx = world.map.hex;
  const fits = (h: number) =>
    h >= 0 && hx.controller[h] === country && widthAt(world, occ, h) + width <= plain.maxWidthPerHex;
  const tryAt = (s: number) => {
    if (fits(s)) return s;
    const nb = new Int32Array(6);
    neighbors(world.map, s, nb);
    for (const h of [...nb].filter((x) => x >= 0).sort((a, b) => a - b)) if (fits(h)) return h;
    return -1;
  };
  let site = -1;
  if (want !== undefined && spawnSiteOk(world, country, want)) site = want;
  else if (spawnSiteOk(world, country, c.capital)) site = c.capital;
  else {
    let best = Infinity;
    for (const cid of [...world.map.chunks.keys()].sort((a, b) => a - b))
      for (let i = 0; i < 625; i++) {
        const h = (cid << 10) + i;
        if (hx.site[h] === SITE.none || !spawnSiteOk(world, country, h)) continue;
        const d = distance(world.map, c.capital, h);
        if (d < best) {
          best = d;
          site = h;
        }
      }
  }
  return site < 0 ? -1 : tryAt(site);
}

/** 国 country の 1 日の生産 (economyDay のあと) */
export function productionDay(world: World, occ: Occupancy, country: number, ch: Changes): void {
  const c = world.countries[country];
  const L = c.ledger;
  if (L.overDebt) return;
  const stock = c.stock;
  // 弾薬
  if (L.ammoPoints > 0) {
    let pts = L.ammoPoints;
    const iron = Math.floor((pts * IRON_PER_POINT) / 1000);
    if (iron > stock.iron) pts = Math.floor((stock.iron * 1000) / IRON_PER_POINT);
    stock.iron -= Math.floor((pts * IRON_PER_POINT) / 1000);
    const before = stock.ammo;
    // 化学の改良: 生産点 1 で弾薬 2 → 2.5 (2b)
    stock.ammo += Math.floor(
      (pts * Math.floor((AMMO_PER_POINT * (1000 + techEffect(c, 'ammo'))) / 1000)) / 1000,
    );
    if (L.storeCap > 0) stock.ammo = Math.min(stock.ammo, Math.max(before, L.storeCap)); // 倉庫の上限 (DQ18)
  }
  // 部隊: 陸・空は軍需工場の生産点、海は造船所の生産点 (2b)。改装 (2b) が先に軍需工場の点を使う
  const pool = { land: refitDay(world, country, L.production - L.ammoPoints), sea: L.shipProduction };
  const blocked = { land: false, sea: false };
  for (const job of world.prodJobs.filter((j) => j.country === country)) {
    const def = jobDef(world, job);
    const pk = def.domain === 'sea' ? 'sea' : 'land';
    if (blocked[pk]) continue;
    const full = def.production * 1000;
    let pts = pool[pk];
    while (pts > 0 || job.progress >= full) {
      let use = Math.min(pts, full - job.progress);
      // 材料は使う点の割合だけ (たまった点までの合計で数え、1 部隊でちょうど表の量。足りなければ足りる所まで)
      const matAt = (v: number, p: number) => Math.floor((v * p) / def.production);
      for (const [k, v] of Object.entries(def.cost)) {
        const have = stock[k] ?? 0;
        if (matAt(v, job.progress + use) - matAt(v, job.progress) > have)
          use = Math.min(
            use,
            Math.max(0, Math.floor(((matAt(v, job.progress) + have) * def.production) / v) - job.progress),
          );
      }
      if (use > 0) {
        for (const [k, v] of Object.entries(def.cost))
          stock[k] -= matAt(v, job.progress + use) - matAt(v, job.progress);
        job.progress += use;
        pts -= use;
      }
      if (job.progress < full) {
        if (use === 0) blocked[pk] = true; // 材料が足りない: この列 (陸・空 / 海) はここで止まる
        break;
      }
      // 部隊の援助 (S5-02): できた部隊は相手へ送る (兵員は相手が着いた日に払う。地図には着くまで出ない)
      if (job.deliverTo !== undefined) shipAidUnit(world, country, job.deliverTo, def.id, world.b2?.jobModels[job.id]);
      // 1 部隊分たまった: 兵員と出す場所
      else if ((stock.manpower ?? 0) < def.manpower * 1000) {
        blocked[pk] = true;
        break;
      }
      const want = job.spawnAt ?? c.defaultSpawn;
      if (job.deliverTo !== undefined) {
        // 送った (上)
      } else if (def.domain !== 'land') {
        // 船は造船所の港、飛行機は空港へ (2b)
        if (!spawn2b(world, country, def, job, ch)) {
          blocked[pk] = true;
          break;
        }
        stock.manpower -= def.manpower * 1000;
      } else {
        const h = spawnHex(world, occ, country, def.width, want);
        if (h < 0) {
          blocked[pk] = true;
          break;
        }
        stock.manpower -= def.manpower * 1000;
        const u = makeUnit(world, country, def.id, h);
        u.exp = veterancyTable.producedExp + policyCount(c, 'newUnitExp'); // 作った部隊は新兵 (S2-18)。国の歩み「士官の学校」+10
        setUnitModel(world, u, job); // 型 (2b)
        u.org = Math.min(u.org, orgCap(u));
        world.units.set(u.id, u);
        occ.add(h, u.id);
        ch.chunks.add(chunkOf(h));
        if (c.isPlayer) {
          const why =
            want !== undefined && !spawnSiteOk(world, country, want) ? ' (選んだ場所が使えないため)' : '';
          addLog(world, 'produced', [country], h, `${def.name}、${siteName(world, h)}にて編成完了。${why}`);
        }
      }
      job.progress = 0;
      job.done++;
      if (job.done >= job.count) {
        world.prodJobs.splice(world.prodJobs.indexOf(job), 1);
        endJobModel(world, job);
        break;
      }
    }
    pool[pk] = pts;
    if (pool.land <= 0 && pool.sea <= 0) return;
  }
}

/** 生産の列 (画面へ。自分の国だけ送る) */
export function productionQueue(world: World, country: number) {
  return world.prodJobs
    .filter((j) => j.country === country)
    .map((j) => ({
      ...j,
      unitKey: unitDefs[j.unitType].key,
      model: world.b2?.jobModels[j.id],
      permille: Math.floor(j.progress / jobDef(world, j).production),
    }));
}

/** 1 部隊にかかる日数の見積もり (いまの生産点のまま) */
export function productionEstimate(world: World, country: number, unitKey: string) {
  const def = unitTypeByKey[unitKey];
  const L = world.countries[country].ledger;
  const per = L.production - L.ammoPoints;
  return {
    days: per > 0 ? Math.ceil((def.production * 1000) / per) : -1,
    cost: def.cost,
    manpower: def.manpower,
    production: def.production,
  };
}
