// ミサイル発射炉・軍事衛星・大陸間弾道ミサイル・衛星落とし (S2-39、GAME_RULES 6 章、Q30〜Q32 = A)。
// どれもゲームの決まりとしてだけ扱う (実在の兵器・ロケットの名前・数値・しくみには触れない)。数は data の wmd.json・units.json・buildings.json。
// - 打ち上げ `launch { site, payload, ... }`: ミサイル発射炉 1 基地 1 日 1 回、働き 50% 以上、在庫から直接
// - 衛星: 24 刻み後に軌道で働き始める。空域 1 つを見張る (霧は fog.ts の satVisionZones)。維持 お金 15/日、払えない日は働かない
// - 大陸間弾道ミサイル: 12 刻み後に落ちる。40 マスより遠くは自国の衛星が的の空域を見張ること。壊れ方はふつうの誘導弾の 2 倍。
//   止め方 = ふつうの誘導弾を先に止めた残りの防空誘導弾旅団 2 つで 1 発 (止める国が「軌道の守り」済み + その国か同盟国の衛星の見張り)
// - 衛星落とし: 戦争の相手 (猶予中でない) の軌道の衛星を次の刻みに落とす (止められない)
// 同じ刻みの打ち上げ・着弾は 撃った刻み → 国の番号 → 命令の番号 の順。1000 倍の整数、運なし
import { unitDefs, wmdTable } from '@game/data';
import type { BigBuilding, World } from './state';
import { b2, type OrbitStock, type Satellite } from './state2b';
import { SITE, chunkOf, distance } from './hex';
import { addLog, atWar, chunksControlledBy, countryName, TICKS_PER_DAY } from './world';
import { inGrace } from './ai/index';
import { bigAt, bigCells, bigWork } from './shape';
import { buildingId } from './economy';
import { hasTech } from './research';
import { hitMissile } from './missile';
import { detonate, wmdOf } from './wmd';
import { ownSatZones, satVisionZones, satelliteWorking } from './fog';
import { orbitStockMaxOf, orbitStockOf, orbitStockRoom } from './orbit_stock';
import { canBuildAt, orderBuild } from './build';
import { orderProduction } from './production';
import type { Changes } from './occupy';

export { ORBIT_STOCK_MAX, orbitStockMaxOf, orbitStockOf, orbitStockRoom } from './orbit_stock';

const SAT = wmdTable.satellite;
const IC = wmdTable.icbm;
const LS = wmdTable.launchSite;
const W = wmdTable;
const DAY = TICKS_PER_DAY;
const dayOf = (world: World) => Math.floor(world.tick / DAY);

export type LaunchPayload = 'satellite' | 'icbm' | 'asat';
/** 打ち上げの命令の中身 (commands2b の launch から kind を除いた物) */
export type LaunchOrder = {
  /** ミサイル発射炉のマス (2 マスのどちらでもよい) */
  site: number;
  payload: LaunchPayload;
  /** 衛星: 見張る空域 (区画の番号) */
  zone?: number;
  /** 大陸間弾道ミサイル: 的のマス・鉄道の辺の向き (建物なら なし)・灰燼弾を積む */
  target?: number;
  edgeDir?: number;
  wmd?: boolean;
  /** 天焼弾を積む (11/20。wmd より先に見る) */
  heavy?: boolean;
  /** 衛星落とし: 落とす衛星の番号 */
  sat?: number;
};

const EMPTY: OrbitStock = { sat: 0, icbm: 0, asat: 0 };
/** 在庫を読む (作らない。確かめるだけの所で状態を変えないため) */
function stockRead(world: World, country: number): OrbitStock {
  return world.b2?.orbitStock?.[country] ?? EMPTY;
}

/** マス h を含むミサイル発射炉 */
export function launchSiteAt(world: World, h: number): BigBuilding | undefined {
  const b = bigAt(world, h);
  return b?.key === 'launchSite' ? b : undefined;
}

/**
 * 打ち上げに使う働き ‰ = 2 マスのうち悪い方の (100 − 壊れ度) × 電力の足り具合。1 マスでも country が支配していなければ 0。
 * (GAME_RULES は「2 マスの平均」だが、同じ節の「1 マスに誘導弾 2 発で 50% 未満」・S2-39 (7) と合うように悪い方のマスで数える。報告に書いた)
 */
export function launchWork(world: World, b: BigBuilding, country: number): number {
  const hx = world.map.hex;
  const hs = bigCells(world, b);
  if (hs.some((h) => h < 0 || hx.controller[h] !== country)) return 0;
  let worst = 1000;
  for (const h of hs) worst = Math.min(worst, (100 - hx.buildingDamage[h]) * 10);
  const pr = world.countries[country].ledger.powerRatio ?? 1000;
  return Math.floor((worst * pr) / 1000);
}

/** 基地が打ち上げに使えない理由 (積み荷に関係なく。null = 使える) */
export function cannotLaunchSite(world: World, country: number, site: number): string | null {
  const c = world.countries[country];
  if (!c || !c.alive) return 'その国はない';
  if (!hasTech(c, 'orbit')) return '研究「軌道への打ち上げ」が要る';
  const b = launchSiteAt(world, site);
  if (!b) return 'ミサイル発射炉がない';
  const hx = world.map.hex;
  if (bigCells(world, b).some((h) => h < 0 || hx.controller[h] !== country))
    return '2 マスとも自国が支配するミサイル発射炉だけ';
  if ((world.b2?.siteFired?.[b.hex] ?? -1) === dayOf(world)) return '1 基地 1 日に 1 回まで';
  if (c.ledger.overDebt) return '維持が払えない (借金が上限を超えている)';
  if (launchWork(world, b, country) < LS.minWork * 10) return `働きが ${LS.minWork}% 未満 (壊れ度・電力)`;
  return null;
}

/** 打ち上げられない理由 (null = 打ち上げられる)。画面はこれで「撃てない理由」を出す */
export function cannotLaunch(world: World, country: number, o: LaunchOrder): string | null {
  const why = cannotLaunchSite(world, country, Number(o.site));
  if (why) return why;
  const c = world.countries[country];
  const st = stockRead(world, country);
  switch (o.payload) {
    case 'satellite': {
      if (st.sat <= 0) return '軍事衛星の在庫がない';
      const z = Number(o.zone);
      if (!Number.isInteger(z) || !world.map.chunks.has(z)) return 'その空域はない';
      const n = (world.b2?.satellites ?? []).filter((x) => x.country === country).length;
      if (n >= SAT.orbitMax) return `軌道の衛星は 1 国 ${SAT.orbitMax} 機まで`;
      return null;
    }
    case 'icbm':
      return cannotIcbm(world, country, launchSiteAt(world, Number(o.site))!, o);
    case 'asat': {
      if (!hasTech(c, 'orbitDefense')) return '研究「軌道の守り」が要る';
      if (st.asat <= 0) return '衛星落としの在庫がない';
      const x = (world.b2?.satellites ?? []).find((y) => y.id === Number(o.sat));
      if (!x) return 'その衛星はない';
      if (x.country === country) return '自国の衛星は落とせない';
      if (!atWar(world, country, x.country)) return '戦争している国の衛星だけ';
      if (inGrace(world, country, x.country) || inGrace(world, x.country, country))
        return '宣戦の猶予中は撃てない';
      if (x.readyTick > world.tick) return 'まだ軌道に着いていない衛星';
      if ((world.b2?.asatShots ?? []).some((y) => y.sat === x.id)) return 'その衛星にはもう撃った';
      return null;
    }
    default:
      return '打ち上げる物がちがう (satellite / icbm / asat)';
  }
}

function cannotIcbm(world: World, country: number, b: BigBuilding, o: LaunchOrder): string | null {
  const c = world.countries[country];
  if (!hasTech(c, 'icbm')) return '研究「大陸間弾道ミサイル」が要る';
  if (stockRead(world, country).icbm <= 0) return '大陸間弾道ミサイルの在庫がない';
  const target = Number(o.target);
  if (!Number.isInteger(target) || target < 0 || !world.map.chunks.has(target >> 10)) return 'そのマスはない';
  const hx = world.map.hex;
  const owner = hx.controller[target];
  if (!owner || !atWar(world, country, owner)) return '戦争している国の物だけ';
  if (inGrace(world, country, owner) || inGrace(world, owner, country)) return '宣戦の猶予中は撃てない';
  if (o.heavy) {
    // 天焼弾を積む (11/20): 灰燼弾と同じく都市も狙える
    if (!hasTech(c, 'wmdHeavy')) return '研究「天焼弾」が要る';
    if ((world.b2?.wmd[country]?.heavy ?? 0) <= 0) return '天焼弾を持っていない';
    if (world.countries[owner].protectedUntilTick > world.tick) return '建国の保護中の国には使えない';
  } else if (o.wmd) {
    // 灰燼弾を積む (Q30 = A): 8 章の灰燼弾の決まりのまま (都市も狙える)
    if (!IC.canCarryWmd) return '灰燼弾は積めない';
    if (!hasTech(c, 'wmd')) return '研究「灰燼弾」が要る';
    const w = world.b2?.wmd[country];
    if (!w || w.count <= 0) return '灰燼弾を持っていない';
    if (W.useEveryYears > 0 && w.lastUse >= 0 && world.tick - w.lastUse < W.useEveryYears * 365 * DAY)
      return `${W.useEveryYears} 年に 1 発まで`;
    if (world.countries[owner].protectedUntilTick > world.tick) return '建国の保護中の国には使えない';
  } else {
    if (hx.site[target] !== SITE.none) return '都市・町・首都のマスは狙えない';
    const edge = o.edgeDir ?? -1;
    if (edge >= 0) {
      if (!(Number.isInteger(edge) && edge < 6) || !(hx.rails[target] & (1 << edge)))
        return 'その辺に鉄道がない';
    } else {
      const building = hx.building[target] && hx.building[target] !== buildingId('road');
      const job = world.buildJobs.some((j) => j.hex === target && j.paid);
      if (!building && !hx.fort[target] && !job) return '建物・防御物・建設途中の物がない';
    }
  }
  if (
    distance(world.map, b.hex, target) > IC.rangeNoSat &&
    !ownSatZones(world, country).includes(chunkOf(target))
  )
    return `${IC.rangeNoSat} マスより遠くは、自国の衛星が狙う空域を見張っていること`;
  return null;
}

/** 打ち上げる (launch)。衛星は 24 刻み後に働き始め、大陸間弾道ミサイルは 12 刻み後に、衛星落としは次の刻みに当たる */
export function orderLaunch(world: World, country: number, o: LaunchOrder): string | null {
  const why = cannotLaunch(world, country, o);
  if (why) return why;
  const s = b2(world);
  const b = launchSiteAt(world, Number(o.site))!;
  const st = orbitStockOf(world, country);
  const c = world.countries[country];
  s.siteFired ??= {};
  s.siteFired[b.hex] = dayOf(world);
  if (o.payload === 'satellite') {
    st.sat--;
    s.satellites ??= [];
    s.satellites.push({
      id: s.nextId++,
      country,
      zone: Number(o.zone),
      readyTick: world.tick + SAT.readyTicks,
    });
    addLog(world, 'orbit', [country], b.hex, `${c.name}、軍事衛星を打ち上げ。`);
  } else if (o.payload === 'icbm') {
    st.icbm--;
    const target = Number(o.target);
    const bomb = !!(o.wmd || o.heavy);
    if (o.heavy) {
      const w = wmdOf(world, country);
      w.heavy = (w.heavy ?? 0) - 1;
      w.lastUse = world.tick;
    } else if (o.wmd) {
      const w = wmdOf(world, country);
      w.count--;
      w.lastUse = world.tick;
    }
    s.icbms ??= [];
    s.icbms.push({
      id: s.nextId++,
      country,
      site: b.hex,
      target,
      edgeB: bomb ? -1 : (o.edgeDir ?? -1),
      tick: world.tick,
      land: world.tick + IC.flightTicks,
      victim: world.map.hex.controller[target],
      ...(bomb ? { wmd: true } : {}),
      ...(o.heavy ? { heavy: true } : {}),
    });
  } else {
    st.asat--;
    s.asatShots ??= [];
    s.asatShots.push({ country, sat: Number(o.sat), tick: world.tick });
  }
  return null;
}

/** 見張る空域を変える (satWatch): ゲーム 1 日に 1 回、新しい空域は次の 1 日の区切りから */
export function orderSatWatch(world: World, country: number, sat: number, zone: number): string | null {
  const x = world.b2?.satellites?.find((y) => y.id === sat);
  if (!x || x.country !== country) return '自国の衛星ではない';
  if (!Number.isInteger(zone) || !world.map.chunks.has(zone)) return 'その空域はない';
  if (zone === (x.nextZone ?? x.zone)) return 'もうその空域を見張っている';
  const d = dayOf(world);
  if (x.watchDay === d) return '見張る空域を変えるのは 1 日に 1 回まで';
  if (zone === x.zone) delete x.nextZone;
  else x.nextZone = zone;
  x.watchDay = d;
  return null;
}

/** 衛星を外す (satRetire): 何も戻らない (在庫・軌道の上限をあけるため) */
export function orderSatRetire(world: World, country: number, sat: number): string | null {
  const s = world.b2;
  const k = s?.satellites?.findIndex((y) => y.id === sat) ?? -1;
  if (!s || k < 0 || s.satellites![k].country !== country) return '自国の衛星ではない';
  s.satellites!.splice(k, 1);
  return null;
}

// ---------------------------------------------------------------- 刻み・1 日
/**
 * 毎刻み (誘導弾が落ちたあと): 滅んだ国の衛星を消す・1 日の区切りで見張る空域を差しかえる・衛星落とし・大陸間弾道ミサイルの着弾。
 * samUsed = この刻みにふつうの誘導弾を止めた防空誘導弾旅団の数 (空域ごと、strikesTick の答え)
 */
export function orbitTick(world: World, ch: Changes, samUsed: Map<number, number> = new Map()): void {
  const s = world.b2;
  if (!s) return;
  if (s.satellites?.length) {
    if (s.satellites.some((x) => !world.countries[x.country]?.alive))
      s.satellites = s.satellites.filter((x) => world.countries[x.country]?.alive);
    if (world.tick % DAY === 0)
      for (const x of s.satellites)
        if (x.nextZone !== undefined && (x.watchDay ?? -1) < dayOf(world)) {
          // 変えた日の次の 1 日の区切りから (区切りの刻みに変えたときは、その次の区切り)
          x.zone = x.nextZone;
          delete x.nextZone;
        }
  }
  // 衛星落とし (撃った次の刻み)
  if (s.asatShots?.length) {
    const due = s.asatShots.filter((x) => x.tick < world.tick);
    if (due.length) {
      s.asatShots = s.asatShots.filter((x) => x.tick >= world.tick);
      for (const x of due) {
        const k = s.satellites?.findIndex((y) => y.id === x.sat) ?? -1;
        if (k < 0) continue;
        const sat = s.satellites![k];
        s.satellites!.splice(k, 1);
        addLog(
          world,
          'orbit',
          [x.country, sat.country],
          -1,
          `${countryName(world, x.country)}、${countryName(world, sat.country)}の軍事衛星を撃墜。`,
        );
      }
    }
  }
  // 大陸間弾道ミサイル (撃って 12 刻み後の刻みの始め)
  if (s.icbms?.length) {
    const due = s.icbms
      .filter((x) => x.land <= world.tick)
      .sort((a, b) => a.tick - b.tick || a.country - b.country || a.id - b.id);
    if (!due.length) return;
    s.icbms = s.icbms.filter((x) => x.land > world.tick);
    const icbmUsed = new Map<number, number>();
    for (const x of due) {
      if (!world.countries[x.country]?.alive || !atWar(world, x.country, x.victim)) continue; // 戦争でなくなった: 何も起きない
      const z = chunkOf(x.target);
      if (icbmStops(world, x.country, z, samUsed, icbmUsed, x.heavy ? wmdTable.heavy.samPerIcbm : IC.samPerIcbm)) {
        addLog(
          world,
          'orbit',
          [x.country, x.victim],
          x.target,
          `${countryName(world, x.country)}の大陸間弾道ミサイル、上層で迎撃され失われる。`,
        );
        continue;
      }
      if (x.wmd) {
        detonate(world, x.country, x.target, ch, !!x.heavy);
        continue;
      }
      const owner = world.map.hex.controller[x.target];
      hitMissile(
        world,
        x.country,
        x.target,
        x.edgeB,
        ch,
        IC,
        `${countryName(world, x.country)}の大陸間弾道ミサイル、${countryName(world, owner)}の施設に着弾。`,
      );
    }
  }
}

/**
 * 上層の迎え撃ち (Q32 = A): 空域 z の、attacker と戦争している国の防空誘導弾旅団のうち、止める国が「軌道の守り」を済ませ
 * その国か同盟国の衛星が z を見張っている物。ふつうの誘導弾に働いた旅団 (samUsed) を除いた残りの 2 つで 1 発止める
 */
export function icbmStops(
  world: World,
  attacker: number,
  z: number,
  samUsed: Map<number, number>,
  icbmUsed: Map<number, number>,
  need = IC.samPerIcbm,
): boolean {
  let all = 0;
  let ok = 0;
  const can = new Map<number, boolean>();
  for (const u of world.units.values()) {
    if (!unitDefs[u.type].sam || chunkOf(u.hex) !== z || !atWar(world, u.country, attacker)) continue;
    all++;
    let v = can.get(u.country);
    if (v === undefined) {
      v =
        hasTech(world.countries[u.country], 'orbitDefense') &&
        (!IC.needSatToIntercept || satVisionZones(world, u.country).includes(z));
      can.set(u.country, v);
    }
    if (v) ok++;
  }
  const k = icbmUsed.get(z) ?? 0;
  const free = Math.min(ok, all - (samUsed.get(z) ?? 0)) - k;
  if (free < need) return false; // 天焼弾は 6 つで 1 発 (11/20)
  icbmUsed.set(z, k + need);
  return true;
}

/** 国の 1 日: 衛星の維持 (1 機 お金 15)。払えない日はその衛星は働かない (落ちない) */
export function orbitDay(world: World, country: number): void {
  const list = world.b2?.satellites;
  if (!list?.length) return;
  const c = world.countries[country];
  const cost = SAT.upkeepMoney * 1000;
  for (const x of list) {
    if (x.country !== country) continue;
    if (!c.ledger.overDebt && (c.stock.money ?? 0) + (c.ledger.debtCap ?? 0) >= cost) {
      c.stock.money -= cost;
      c.ledger.out.money = (c.ledger.out.money ?? 0) + cost;
      if (x.unpaid) delete x.unpaid;
    } else x.unpaid = true;
  }
}

// ---------------------------------------------------------------- 画面へ (読むだけ)
export type OrbitSiteView = {
  /** 起点のマス (launch の site に渡す) と向き・2 マス */
  hex: number;
  rot: number;
  cells: number[];
  /** 働き % (2 マスの平均) と、打ち上げに使う働き % (悪い方のマス × 電力。50 未満は打ち上げ不可) */
  work: number;
  launchWork: number;
  /** きょう打ち上げたか (1 基地 1 日 1 回) */
  firedToday: boolean;
  /** 基地が使えない理由 (積み荷に関係なく。null = 使える) */
  reason: string | null;
};
export type SatelliteView = {
  id: number;
  zone: number;
  /** 次の 1 日の区切りから見張る空域 (なければ null) */
  nextZone: number | null;
  /** 働いている (軌道に着いていて、維持を払えた) */
  working: boolean;
  /** 軌道に着く刻み */
  readyTick: number;
  unpaid: boolean;
  /** きょう見張る空域を変えたか (1 日 1 回) */
  watchChangedToday: boolean;
};
export type OrbitView = {
  stock: OrbitStock;
  stockMax: OrbitStock;
  orbitMax: number;
  satellites: SatelliteView[];
  sites: OrbitSiteView[];
};

/** 自国の在庫・衛星・ミサイル発射炉 (画面の「軌道」の窓。自分の国だけ送る) */
export function orbitView(world: World, country: number): OrbitView {
  const d = dayOf(world);
  const hx = world.map.hex;
  const sites: OrbitSiteView[] = [];
  for (const b of world.bigBuildings) {
    if (b.key !== 'launchSite') continue;
    const cells = bigCells(world, b);
    if (hx.owner[b.hex] !== country && !cells.every((h) => h >= 0 && hx.controller[h] === country)) continue;
    sites.push({
      hex: b.hex,
      rot: b.rot,
      cells,
      work: Math.floor(bigWork(world, b, country) / 10),
      launchWork: Math.floor(launchWork(world, b, country) / 10),
      firedToday: (world.b2?.siteFired?.[b.hex] ?? -1) === d,
      reason: cannotLaunchSite(world, country, b.hex),
    });
  }
  const satellites = (world.b2?.satellites ?? [])
    .filter((x) => x.country === country)
    .map((x) => ({
      id: x.id,
      zone: x.zone,
      nextZone: x.nextZone ?? null,
      working: satelliteWorking(world, x),
      readyTick: x.readyTick,
      unpaid: !!x.unpaid,
      watchChangedToday: x.watchDay === d,
    }));
  return {
    stock: { ...stockRead(world, country) },
    stockMax: orbitStockMaxOf(world, country),
    orbitMax: SAT.orbitMax,
    satellites,
    sites,
  };
}

/** 全員に公開: 国ごとの軌道にある衛星の数と、見張る空域 (衛星の番号つき。衛星落としで選ぶため)。国の番号の順 */
export function satellitesPublic(
  world: World,
): { country: number; count: number; sats: { id: number; zone: number }[] }[] {
  const by = new Map<number, { id: number; zone: number }[]>();
  for (const x of world.b2?.satellites ?? []) {
    if (x.readyTick > world.tick) continue; // まだ軌道に着いていない
    const l = by.get(x.country) ?? [];
    l.push({ id: x.id, zone: x.zone });
    by.set(x.country, l);
  }
  return [...by.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([country, sats]) => ({ country, count: sats.length, sats: sats.sort((a, b) => a.id - b.id) }));
}

/** 飛んでいる大陸間弾道ミサイル: 自国が撃った物と自国が狙われた物 (積み荷は出さない)。落ちる刻みの順 */
export function icbmsInFlight(
  world: World,
  country: number,
): { id: number; from: number; target: number; land: number; mine: boolean; site: number; launched: number; wmd?: boolean }[] {
  // site・launched は飛ぶ様子の動き (画面の弧) のため。積み荷 (wmd) は撃った国にだけ出す
  return (world.b2?.icbms ?? [])
    .filter((x) => x.country === country || x.victim === country)
    .map((x) => ({
      id: x.id,
      from: x.country,
      target: x.target,
      land: x.land,
      mine: x.country === country,
      site: x.site,
      launched: x.tick,
      ...(x.country === country && x.wmd ? { wmd: true } : {}),
    }))
    .sort((a, b) => a.land - b.land || a.id - b.id);
}

// ---------------------------------------------------------------- コンピューターの国 (GAME_RULES 6 章の節の終わり)
/**
 * コンピューターの 1 日: ミサイル発射炉 1 つ (首都から遠い順 → 番号の小さい順、週に 1 回探す)・衛星 2 機
 * (平和 = 近い国の首都の空域、戦争 = いちばん大きな戦場の空域と相手のミサイル発射炉の空域)・
 * 大陸間弾道ミサイルは戦争中に 40 マスより遠い的だけ (1 日に発射炉の数まで、軍需工場 → 発電所 → 研究所)・
 * 衛星落としは自国の首都かミサイル発射炉の空域を見張る相手の衛星
 */
export function aiOrbitDay(world: World, country: number): void {
  const c = world.countries[country];
  if (!hasTech(c, 'orbit') || c.ledger.overDebt) return;
  const mySites = world.bigBuildings.filter(
    (b) => b.key === 'launchSite' && world.map.hex.owner[b.hex] === country,
  );
  const day = dayOf(world);
  if (
    !mySites.length &&
    day % 7 === country % 7 &&
    !world.buildJobs.some((j) => j.country === country && j.key === 'launchSite')
  )
    aiPlaceLaunchSite(world, country);
  const queued = (key: string) =>
    world.prodJobs.some((j) => j.country === country && unitDefs[j.unitType].key === key);
  const own = (world.b2?.satellites ?? []).filter((x) => x.country === country);
  const st = stockRead(world, country);
  if (
    own.length + st.sat < 2 &&
    !queued('satellite') &&
    (orbitStockRoom(world, country, 'satellite')?.room ?? 0) > 0
  )
    orderProduction(world, country, 'satellite', 1);
  const war = c.atWarWith.length > 0;
  if (war && hasTech(c, 'icbm') && st.icbm < 2 && !queued('icbmAmmo'))
    orderProduction(world, country, 'icbmAmmo', 1);
  if (war && hasTech(c, 'orbitDefense') && st.asat < 1 && !queued('asatAmmo'))
    orderProduction(world, country, 'asatAmmo', 1);
  const want = aiSatZones(world, country);
  const sites = mySites.filter((b) => !cannotLaunchSite(world, country, b.hex));
  // 見張る空域を合わせる
  const used = new Set<number>();
  for (const x of own.sort((a, b) => a.id - b.id)) {
    const z = want.find((v) => !used.has(v));
    if (z === undefined) break;
    used.add(z);
    if ((x.nextZone ?? x.zone) !== z) orderSatWatch(world, country, x.id, z);
  }
  // 打ち上げ: 衛星落とし → 衛星 → 大陸間弾道ミサイル (1 基地 1 日 1 回)
  for (const b of sites) {
    const shot = war && hasTech(c, 'orbitDefense') && st.asat > 0 ? aiAsatTarget(world, country) : -1;
    if (shot >= 0 && orderLaunch(world, country, { site: b.hex, payload: 'asat', sat: shot }) === null)
      continue;
    if (
      stockRead(world, country).sat > 0 &&
      (world.b2?.satellites ?? []).filter((x) => x.country === country).length < 2
    ) {
      const z = want.find((v) => !used.has(v)) ?? want[0] ?? chunkOf(c.capital);
      used.add(z);
      if (orderLaunch(world, country, { site: b.hex, payload: 'satellite', zone: z }) === null) continue;
    }
    if (war && stockRead(world, country).icbm > 0) {
      const t = aiIcbmTarget(world, country, b);
      if (t >= 0) orderLaunch(world, country, { site: b.hex, payload: 'icbm', target: t });
    }
  }
}

/** ミサイル発射炉を置く所 (本土の置ける所を首都から遠い順 → 番号の小さい順。向きは 0 → 2) */
function aiPlaceLaunchSite(world: World, country: number): void {
  const c = world.countries[country];
  const hx = world.map.hex;
  const first = canBuildAt(world, country, c.capital, 'launchSite', 0);
  if (Object.entries(first.cost).some(([k, v]) => (c.stock[k] ?? 0) < v * 1000)) return; // 費用が足りない
  const ex = new Set(c.exclave ?? []);
  const cands: number[] = [];
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.owner[h] !== country || hx.controller[h] !== country || ex.has(h)) continue;
      if (hx.building[h] || hx.site[h] !== SITE.none) continue;
      const t = hx.terrain[h];
      if (t !== 2 && t !== 7 && t !== 8) continue; // 平地・砂漠・凍土
      cands.push(h);
    }
  cands.sort((a, b) => distance(world.map, c.capital, b) - distance(world.map, c.capital, a) || a - b);
  for (const h of cands.slice(0, 200))
    for (let rot = 0; rot < 3; rot++) if (orderBuild(world, country, h, 'launchSite', rot) === null) return;
}

/** コンピューターの衛星の見張る空域 (多くて 2 つ、重なりなし) */
function aiSatZones(world: World, country: number): number[] {
  const c = world.countries[country];
  const out: number[] = [];
  const add = (z: number) => {
    if (z >= 0 && world.map.chunks.has(z) && !out.includes(z)) out.push(z);
  };
  if (c.atWarWith.length) {
    // いちばん大きな戦場 = 自国の戦場がいちばん多い空域 (同じなら番号の小さい空域)
    const n = new Map<number, number>();
    for (const b of world.battles)
      if (b.attacker === country || b.defender === country)
        n.set(chunkOf(b.hex), (n.get(chunkOf(b.hex)) ?? 0) + 1);
    const front = [...n.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
    if (front) add(front[0]);
    // 相手のミサイル発射炉 (首都に近い順)
    const enemy = world.bigBuildings
      .filter((b) => b.key === 'launchSite' && c.atWarWith.includes(world.map.hex.controller[b.hex]))
      .sort(
        (a, b) =>
          distance(world.map, c.capital, a.hex) - distance(world.map, c.capital, b.hex) || a.hex - b.hex,
      );
    for (const b of enemy) add(chunkOf(b.hex));
    for (const e of [...c.atWarWith].sort((a, b) => a - b)) add(chunkOf(world.countries[e].capital));
  }
  // 平和なうち (と、足りない分) は近い国の首都の空域 (近い順)
  const others = world.countries
    .filter((x) => x && x.alive && x.id !== country && !x.rebel)
    .sort(
      (a, b) =>
        distance(world.map, c.capital, a.capital) - distance(world.map, c.capital, b.capital) || a.id - b.id,
    );
  for (const o of others) add(chunkOf(o.capital));
  return out.slice(0, 2);
}

/** 落とす衛星: 自国の首都かミサイル発射炉の空域を見張る、戦争の相手の衛星 (番号の小さい順) */
function aiAsatTarget(world: World, country: number): number {
  const c = world.countries[country];
  const mine = new Set<number>([chunkOf(c.capital)]);
  for (const b of world.bigBuildings)
    if (b.key === 'launchSite' && world.map.hex.owner[b.hex] === country) mine.add(chunkOf(b.hex));
  const x = (world.b2?.satellites ?? [])
    .filter((y) => y.country !== country && mine.has(y.zone) && y.readyTick <= world.tick)
    .filter(
      (y) =>
        atWar(world, country, y.country) &&
        !inGrace(world, country, y.country) &&
        !inGrace(world, y.country, country),
    )
    .filter((y) => !(world.b2?.asatShots ?? []).some((a) => a.sat === y.id))
    .sort((a, b) => a.id - b.id)[0];
  return x ? x.id : -1;
}

/** 大陸間弾道ミサイルの的: 40 マスより遠い相手の軍需工場 → 発電所 → 研究所 (近い順・番号の小さい順)。撃てる物だけ */
function aiIcbmTarget(world: World, country: number, b: BigBuilding): number {
  const c = world.countries[country];
  const hx = world.map.hex;
  const order = [
    [buildingId('armsFactory'), buildingId('bigArmsFactory')],
    ['powerThermal', 'powerHydro', 'bigHydro', 'powerWind', 'powerSolar', 'powerNuclear'].map(buildingId),
    [buildingId('lab')],
  ];
  const zones = new Set(ownSatZones(world, country));
  for (const ids of order) {
    const set = new Set(ids);
    const list: number[] = [];
    for (const z of zones)
      for (let i = 0; i < 625; i++) {
        const h = (z << 10) + i;
        if (!set.has(hx.building[h]) || hx.buildingDamage[h] >= 80) continue;
        const o = hx.controller[h];
        if (!o || !c.atWarWith.includes(o)) continue;
        if (distance(world.map, b.hex, h) <= IC.rangeNoSat) continue; // 近ければふつうの誘導弾の役
        list.push(h);
      }
    list.sort((x, y) => distance(world.map, b.hex, x) - distance(world.map, b.hex, y) || x - y);
    for (const h of list)
      if (!cannotIcbm(world, country, b, { site: b.hex, payload: 'icbm', target: h })) return h;
  }
  return -1;
}

/** 衛星 1 機の見張る空域のマス (Q31 = A: 空域 1 つの 625 マス)。B・C に決まったらここを差しかえる */
export function satVision(world: World, sat: Satellite): number[] {
  if (!world.map.chunks.has(sat.zone)) return [];
  return Array.from({ length: 625 }, (_, i) => (sat.zone << 10) + i);
}
