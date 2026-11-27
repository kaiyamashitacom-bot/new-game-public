// S2-39 ミサイル発射炉・軍事衛星・大陸間弾道ミサイルの済んだ形 (1)〜(8)
import { describe, expect, it } from 'vitest';
import { TERRAIN, unitTypeByKey } from '@game/data';
import {
  SITE,
  addBig,
  aiOrbitDay,
  b2,
  buildDay,
  buildingId,
  canBuildAt,
  cannotLaunch,
  cannotLaunchSite,
  chunkOf,
  deserialize,
  devCompleteResearch,
  icbmsInFlight,
  newChanges,
  nodeDays,
  orbitStockOf,
  orbitView,
  orderBuild,
  researchOf,
  satVisionZones,
  satellitesPublic,
  serialize,
  shapeCells,
  stateHash,
  step,
  unitVisibleTo,
  visibleHexes,
  visibleShips,
  type Command2b,
  type Ship,
  type World,
} from '../src/index';
import { addUnit, hexAt, setWar, testWorld } from './helpers';

const YEAR = 365 * 24;
/** 宣戦の猶予を過ぎた戦争にする */
function oldWar(w: World): void {
  setWar(w, 1, 2);
  for (const x of w.wars) x.startTick = -10 * YEAR;
}
/** 建て終わったミサイル発射炉を置く (2 マス) */
function placeSite(w: World, hex: number, rot = 0): number[] {
  const cells = shapeCells(w.map, hex, 'pair', rot);
  for (const h of cells) {
    w.map.hex.building[h] = buildingId('launchSite');
    w.map.hex.buildingDamage[h] = 0;
  }
  addBig(w, { key: 'launchSite', hex, rot });
  return cells;
}
/** お金・材料と、発射炉の電力 (水力 2 つ) */
function rich(w: World, c: number, x: number): void {
  const s = w.countries[c].stock;
  for (const k of ['money', 'iron', 'aluminium', 'oil', 'coal', 'rubber']) s[k] = 100_000_000;
  w.map.hex.building[hexAt(w.map, x, 45)] = buildingId('powerHydro');
  w.map.hex.building[hexAt(w.map, x + 2, 45)] = buildingId('powerHydro');
}
/** 働いている衛星を直接置く (試験の下ごしらえ) */
function putSat(w: World, country: number, zone: number): number {
  const s = b2(w);
  s.satellites ??= [];
  const id = s.nextId++;
  s.satellites.push({ id, country, zone, readyTick: 0 });
  return id;
}
const cmd = (country: number, seq: number, c: Command2b) => ({ country, seq, cmd: c });
function ship(w: World, country: number, key: string, hex: number): Ship {
  const s = b2(w);
  const x: Ship = {
    id: s.nextId++,
    country,
    type: unitTypeByKey[key].id,
    hex,
    strength: 100000,
    order: { kind: 'idle' },
    path: [],
    moveProgress: 0,
    retreating: false,
    chasedUntil: -1,
    cargo: [],
    exp: 100,
  };
  s.ships.push(x);
  return x;
}

describe('S2-39 ミサイル発射炉・軍事衛星・大陸間弾道ミサイル', () => {
  it('(1) 研究がないとミサイル発射炉・衛星・弾を作れない。在庫の上限を超える分は列に入れられない。軌道の守りは空の守りの道で 9 か月', () => {
    const w = testWorld();
    rich(w, 1, 5);
    const h = hexAt(w.map, 20, 20);
    expect(canBuildAt(w, 1, h, 'launchSite', 0).reason).toBe('研究「軌道への打ち上げ」が要る');
    const q = (unitType: string, count = 1) =>
      step(w, [{ country: 1, seq: 1, cmd: { kind: 'queueProduction', unitType, count } }]).rejected[0]
        ?.reason;
    expect(q('satellite')).toBe('研究「軌道への打ち上げ」が要る');
    expect(q('icbmAmmo')).toBe('研究「大陸間弾道ミサイル」が要る');
    expect(q('asatAmmo')).toBe('研究「軌道の守り」が要る');
    placeSite(w, hexAt(w.map, 10, 30));
    expect(cannotLaunch(w, 1, { site: hexAt(w.map, 10, 30), payload: 'satellite', zone: 0 })).toBe(
      '研究「軌道への打ち上げ」が要る',
    );
    devCompleteResearch(w, 1);
    expect(canBuildAt(w, 1, h, 'launchSite', 0).ok).toBe(true);
    expect(q('satellite', 3)).toBe('在庫は 2 まで (持っている分と列の分を数える)');
    expect(q('satellite', 2)).toBeUndefined();
    expect(q('satellite', 1)).toBe('在庫は 2 まで (持っている分と列の分を数える)');
    expect(q('icbmAmmo', 8)).toBeUndefined();
    expect(q('asatAmmo', 5)).toContain('在庫は 4 まで');
    // 作ったら国の在庫へ
    orbitStockOf(w, 1).asat = 3;
    expect(q('asatAmmo', 2)).toContain('在庫は 4 まで');
    expect(q('asatAmmo', 1)).toBeUndefined();
    // 研究の日数: 12 か月、空の守りの道は 9 か月
    const c = w.countries[1];
    const r = researchOf(c);
    r.done = r.done.filter((k) => k !== 'orbitDefense');
    r.branch.defense = 'wall';
    expect(nodeDays(w, c, 'orbitDefense')).toBe(360);
    r.branch.defense = 'air';
    expect(nodeDays(w, c, 'orbitDefense')).toBe(270);
  });

  it('(2) ミサイル発射炉は平地・砂漠・凍土の本土だけ、都市・町・首都は不可、4 つ目は断る。完成は世界の記録に', () => {
    const w = testWorld();
    rich(w, 1, 5);
    devCompleteResearch(w, 1);
    const hx = w.map.hex;
    const at = (x: number, y: number) => hexAt(w.map, x, y);
    hx.terrain[at(21, 20)] = TERRAIN.forest;
    expect(canBuildAt(w, 1, at(20, 20), 'launchSite', 0).reason).toContain('平地・砂漠・凍土にだけ');
    hx.terrain[at(20, 22)] = TERRAIN.desert;
    hx.terrain[at(21, 22)] = TERRAIN.tundra;
    expect(canBuildAt(w, 1, at(20, 22), 'launchSite', 0).ok).toBe(true);
    hx.terrain[at(20, 24)] = TERRAIN.hill;
    expect(canBuildAt(w, 1, at(20, 24), 'launchSite', 0).ok).toBe(false);
    hx.site[at(31, 20)] = SITE.town;
    expect(canBuildAt(w, 1, at(30, 20), 'launchSite', 0).ok).toBe(false);
    w.countries[1].exclave = [at(36, 20)];
    expect(canBuildAt(w, 1, at(35, 20), 'launchSite', 0).reason).toContain('飛び地');
    expect(canBuildAt(w, 1, at(60, 20), 'launchSite', 0).ok).toBe(false); // ほかの国の土地
    // 建てると完成の 1 行
    expect(orderBuild(w, 1, at(20, 22), 'launchSite', 0)).toBeNull();
    for (let d = 0; d < 60 && !w.bigBuildings.some((b) => b.key === 'launchSite'); d++)
      buildDay(w, 1, newChanges());
    expect(w.bigBuildings.filter((b) => b.key === 'launchSite')).toHaveLength(1);
    expect(w.log.some((e) => e.kind === 'orbit' && e.text === '国1、ミサイル発射炉を完成。')).toBe(true);
    // 建設中も数える: 2 つ目は列、3 つ目を置くと 4 つ目は断る
    expect(orderBuild(w, 1, at(10, 30), 'launchSite', 0)).toBeNull();
    placeSite(w, at(10, 34));
    expect(canBuildAt(w, 1, at(10, 38), 'launchSite', 0).reason).toBe('1 国 3 つまで');
  });

  it('(3) 衛星を打ち上げると 24 刻み後に空域 1 つの部隊が森・山の中も見え、潜水艦は見えない', () => {
    const w = testWorld({ cols: 8 });
    rich(w, 1, 5);
    devCompleteResearch(w, 1);
    const hx = w.map.hex;
    const site = placeSite(w, hexAt(w.map, 10, 30))[0];
    orbitStockOf(w, 1).sat = 1;
    const fh = hexAt(w.map, 110, 30);
    const mh = hexAt(w.map, 112, 32);
    hx.terrain[fh] = TERRAIN.forest;
    hx.terrain[mh] = TERRAIN.mountain;
    const a = addUnit(w, 2, 'infantry', fh);
    const m = addUnit(w, 2, 'infantry', mh);
    const sea1 = hexAt(w.map, 115, 35);
    const sea2 = hexAt(w.map, 116, 35);
    hx.terrain[sea1] = TERRAIN.shallowSea;
    hx.terrain[sea2] = TERRAIN.shallowSea;
    const sub = ship(w, 2, 'submarine', sea1);
    const dd = ship(w, 2, 'destroyer', sea2);
    const z = chunkOf(fh);
    expect(chunkOf(sea1)).toBe(z);
    const seen = () => {
      const mask = visibleHexes(w, 1);
      return [unitVisibleTo(w, 1, a, mask), unitVisibleTo(w, 1, m, mask)];
    };
    expect(seen()).toEqual([false, false]);
    expect(step(w, [cmd(1, 1, { kind: 'launch', site, payload: 'satellite', zone: z })]).rejected).toEqual(
      [],
    );
    expect(w.log.some((e) => e.kind === 'orbit' && e.text === '国1、軍事衛星を打ち上げ。')).toBe(true);
    expect(orbitStockOf(w, 1).sat).toBe(0);
    // 同じ基地は 1 日 1 回
    expect(orbitView(w, 1).sites[0].firedToday).toBe(true);
    expect(cannotLaunchSite(w, 1, site)).toBe('1 基地 1 日に 1 回まで');
    for (let i = 0; i < 22; i++) step(w);
    expect(seen()).toEqual([false, false]);
    expect(satellitesPublic(w)).toEqual([]);
    step(w);
    expect(seen()).toEqual([true, true]);
    expect(satVisionZones(w, 1)).toEqual([z]);
    expect(visibleShips(w, 1)).toEqual([dd.id]); // 潜水艦は衛星では見えない
    expect(visibleShips(w, 1)).not.toContain(sub.id);
    expect(satellitesPublic(w)).toEqual([
      { country: 1, count: 1, sats: [{ id: b2(w).satellites![0].id, zone: z }] },
    ]);
    const v = orbitView(w, 1);
    expect(v.satellites[0]).toMatchObject({ zone: z, nextZone: null, working: true });
    // 見張る空域を変える: 1 日 1 回、次の 1 日の区切りから
    const sid = v.satellites[0].id;
    expect(step(w, [cmd(1, 1, { kind: 'satWatch', sat: sid, zone: 0 })]).rejected).toEqual([]);
    expect(step(w, [cmd(1, 1, { kind: 'satWatch', sat: sid, zone: 1 })]).rejected[0]?.reason).toBe(
      '見張る空域を変えるのは 1 日に 1 回まで',
    );
    expect(satVisionZones(w, 1)).toEqual([z]);
    while (w.tick % 24 !== 1) step(w);
    expect(satVisionZones(w, 1)).toEqual([0]);
    expect(seen()).toEqual([false, false]);
  });

  it('(4) 衛星なしで 41 マス先は断り、衛星があれば撃てて 12 刻み後に壊れ度 +80', () => {
    const w = testWorld({ cols: 8 });
    oldWar(w);
    rich(w, 1, 5);
    devCompleteResearch(w, 1);
    const site = placeSite(w, hexAt(w.map, 10, 30))[0];
    orbitStockOf(w, 1).icbm = 2;
    const f = hexAt(w.map, 110, 30);
    w.map.hex.building[f] = buildingId('armsFactory');
    const L = (target: number) => cmd(1, 1, { kind: 'launch', site, payload: 'icbm', target });
    expect(step(w, [L(f)]).rejected[0]?.reason).toBe(
      '40 マスより遠くは、自国の衛星が狙う空域を見張っていること',
    );
    // 都市・町・首都は狙えない (灰燼弾を積むとき以外)
    expect(cannotLaunch(w, 1, { site, payload: 'icbm', target: w.countries[2].capital })).toBe(
      '都市・町・首都のマスは狙えない',
    );
    putSat(w, 1, chunkOf(f));
    expect(step(w, [L(f)]).rejected).toEqual([]);
    expect(orbitStockOf(w, 1).icbm).toBe(1);
    const land = w.tick - 1 + 12;
    const fl = b2(w).icbms![0];
    expect(icbmsInFlight(w, 1)).toEqual([{ id: fl.id, from: 1, target: f, land, mine: true, site: fl.site, launched: fl.tick }]);
    expect(icbmsInFlight(w, 2)).toEqual([{ id: fl.id, from: 1, target: f, land, mine: false, site: fl.site, launched: fl.tick }]);
    while (w.tick < land) step(w);
    expect(w.map.hex.buildingDamage[f]).toBe(0);
    step(w);
    expect(w.map.hex.buildingDamage[f]).toBe(80);
    expect(icbmsInFlight(w, 2)).toEqual([]);
    expect(
      w.log.some((e) => e.kind === 'missile' && e.text.includes('大陸間弾道ミサイル、国2の施設に着弾')),
    ).toBe(true);
    // 40 マス以内は衛星なしで撃てる
    b2(w).satellites = [];
    const near = hexAt(w.map, 48, 30);
    w.map.hex.owner[near] = 2;
    w.map.hex.controller[near] = 2;
    w.map.hex.building[near] = buildingId('armsFactory');
    w.tick += 24;
    expect(cannotLaunch(w, 1, { site, payload: 'icbm', target: near })).toBeNull();
  });

  it('(5) 止める側の衛星 + 防空誘導弾 4 旅団で 3 発のうち 2 発止まる。衛星がなければ止まらない。ふつうの誘導弾を先に止める', () => {
    const run = (guardSat: boolean) => {
      const w = testWorld({ cols: 8 });
      oldWar(w);
      rich(w, 1, 5);
      rich(w, 2, 150);
      devCompleteResearch(w, 1);
      devCompleteResearch(w, 2);
      const sites = [30, 33, 36].map((y) => placeSite(w, hexAt(w.map, 10, y))[0]);
      orbitStockOf(w, 1).icbm = 3;
      const f = hexAt(w.map, 110, 30);
      w.map.hex.building[f] = buildingId('armsFactory');
      const z = chunkOf(f);
      putSat(w, 1, z);
      if (guardSat) putSat(w, 2, z);
      for (let i = 0; i < 4; i++) addUnit(w, 2, 'samBrigade', hexAt(w.map, 106 + i, 32));
      const r = step(
        w,
        sites.map((site, i) => cmd(1, i + 1, { kind: 'launch', site, payload: 'icbm', target: f })),
      ).rejected;
      expect(r).toEqual([]);
      for (let i = 0; i < 12; i++) step(w);
      return {
        dmg: w.map.hex.buildingDamage[f],
        stopped: w.log.filter((e) => e.kind === 'orbit' && e.text.includes('迎撃')).length,
        hit: w.log.filter((e) => e.text.includes('着弾')).length,
      };
    };
    expect(run(true)).toEqual({ dmg: 80, stopped: 2, hit: 1 });
    expect(run(false)).toEqual({ dmg: 100, stopped: 0, hit: 3 });

    // 同じ刻みに来たふつうの誘導弾を先に止める: 2 旅団のうち 1 つが誘導弾を止め、残り 1 つでは大陸間弾道ミサイルを止められない
    const w = testWorld({ cols: 8 });
    oldWar(w);
    rich(w, 1, 5);
    rich(w, 2, 150);
    devCompleteResearch(w, 1);
    devCompleteResearch(w, 2);
    const site = placeSite(w, hexAt(w.map, 10, 30))[0];
    orbitStockOf(w, 1).icbm = 1;
    b2(w).missiles[1] = 1;
    const f = hexAt(w.map, 110, 30);
    w.map.hex.building[f] = buildingId('armsFactory');
    const z = chunkOf(f);
    putSat(w, 1, z);
    putSat(w, 2, z);
    addUnit(w, 2, 'samBrigade', hexAt(w.map, 106, 32));
    addUnit(w, 2, 'samBrigade', hexAt(w.map, 107, 32));
    const br = addUnit(w, 1, 'missileBrigade', hexAt(w.map, 80, 30));
    expect(step(w, [cmd(1, 1, { kind: 'launch', site, payload: 'icbm', target: f })]).rejected).toEqual([]);
    for (let i = 0; i < 10; i++) step(w);
    expect(step(w, [cmd(1, 1, { kind: 'missileStrike', brigade: br.id, target: f })]).rejected).toEqual([]);
    step(w);
    expect(w.map.hex.buildingDamage[f]).toBe(80); // 誘導弾は止まり (+40 なし)、大陸間弾道ミサイルは当たった
    expect(w.log.filter((e) => e.text.includes('迎撃')).length).toBe(0);
  });

  it('(6) 衛星落としで衛星が落ち、その空域の霧が戻り、40 マスより遠い大陸間弾道ミサイルは撃てなくなる', () => {
    const w = testWorld({ cols: 8 });
    oldWar(w);
    rich(w, 1, 5);
    rich(w, 2, 150);
    devCompleteResearch(w, 1);
    devCompleteResearch(w, 2);
    const hx = w.map.hex;
    const site1 = placeSite(w, hexAt(w.map, 10, 30))[0];
    const site2 = placeSite(w, hexAt(w.map, 120, 20))[0];
    orbitStockOf(w, 1).asat = 1;
    orbitStockOf(w, 2).icbm = 1;
    // 国 2 の衛星が国 1 の工場の空域を見張る
    const f = hexAt(w.map, 40, 5);
    hx.building[f] = buildingId('armsFactory');
    const fh = hexAt(w.map, 42, 6);
    hx.terrain[fh] = TERRAIN.forest;
    const u = addUnit(w, 1, 'infantry', fh);
    const z = chunkOf(f);
    const sat = putSat(w, 2, z);
    expect(unitVisibleTo(w, 2, u, visibleHexes(w, 2))).toBe(true);
    expect(cannotLaunch(w, 2, { site: site2, payload: 'icbm', target: f })).toBeNull();
    // 宣戦の猶予中は落とせない
    for (const x of w.wars) x.startTick = w.tick;
    expect(cannotLaunch(w, 1, { site: site1, payload: 'asat', sat })).toBe('宣戦の猶予中は撃てない');
    for (const x of w.wars) x.startTick = -10 * YEAR;
    expect(step(w, [cmd(1, 1, { kind: 'launch', site: site1, payload: 'asat', sat })]).rejected).toEqual([]);
    expect(orbitStockOf(w, 1).asat).toBe(0);
    step(w);
    expect(b2(w).satellites).toEqual([]);
    expect(w.log.some((e) => e.kind === 'orbit' && e.text === '国1、国2の軍事衛星を撃墜。')).toBe(true);
    expect(unitVisibleTo(w, 2, u, visibleHexes(w, 2))).toBe(false);
    expect(cannotLaunch(w, 2, { site: site2, payload: 'icbm', target: f })).toBe(
      '40 マスより遠くは、自国の衛星が狙う空域を見張っていること',
    );
    // 自国の衛星は落とせない・戦争していない国の衛星は落とせない
    const own = putSat(w, 1, 0);
    orbitStockOf(w, 1).asat = 1;
    w.tick += 24;
    expect(cannotLaunch(w, 1, { site: site1, payload: 'asat', sat: own })).toBe('自国の衛星は落とせない');
  });

  it('(7) ミサイル発射炉の 1 マスに誘導弾 2 発で打ち上げられなくなる (1 発ではまだ打ち上げられる)', () => {
    const w = testWorld({ cols: 8 });
    oldWar(w);
    rich(w, 1, 5);
    devCompleteResearch(w, 1);
    devCompleteResearch(w, 2);
    const [site, other] = placeSite(w, hexAt(w.map, 30, 30));
    orbitStockOf(w, 1).sat = 1;
    b2(w).missiles[2] = 2;
    const a = addUnit(w, 2, 'missileBrigade', hexAt(w.map, 55, 30));
    const b = addUnit(w, 2, 'missileBrigade', hexAt(w.map, 55, 31));
    step(w, [cmd(2, 1, { kind: 'missileStrike', brigade: a.id, target: other })]);
    step(w, [cmd(2, 1, { kind: 'missileStrike', brigade: b.id, target: other })]);
    expect(w.map.hex.buildingDamage[other]).toBe(40);
    expect(cannotLaunchSite(w, 1, site)).toBeNull();
    expect(orbitView(w, 1).sites[0]).toMatchObject({ work: 80, launchWork: 60 });
    step(w);
    expect(w.map.hex.buildingDamage[other]).toBe(80);
    expect(cannotLaunchSite(w, 1, site)).toBe('働きが 50% 未満 (壊れ度・電力)');
    expect(
      step(w, [cmd(1, 1, { kind: 'launch', site, payload: 'satellite', zone: 0 })]).rejected[0]?.reason,
    ).toBe('働きが 50% 未満 (壊れ度・電力)');
    // 1 マスでも敵に支配されたら誰も使えない
    w.map.hex.buildingDamage[other] = 0;
    w.map.hex.controller[other] = 2;
    expect(cannotLaunchSite(w, 1, site)).toBe('2 マスとも自国が支配するミサイル発射炉だけ');
  });

  it('(8) 同じ命令で同じ指紋。保存して読んでも軌道の状態と指紋が同じ。指紋は軌道の状態を含む', () => {
    const run = () => {
      const w = testWorld({ cols: 8 });
      oldWar(w);
      rich(w, 1, 5);
      rich(w, 2, 150);
      devCompleteResearch(w, 1);
      devCompleteResearch(w, 2);
      const s1 = placeSite(w, hexAt(w.map, 10, 30))[0];
      const s2 = placeSite(w, hexAt(w.map, 10, 33))[0];
      const f = hexAt(w.map, 110, 30);
      w.map.hex.building[f] = buildingId('armsFactory');
      orbitStockOf(w, 1).sat = 1;
      orbitStockOf(w, 1).icbm = 1;
      putSat(w, 1, chunkOf(f));
      putSat(w, 2, chunkOf(f));
      for (let i = 0; i < 2; i++) addUnit(w, 2, 'samBrigade', hexAt(w.map, 106 + i, 32));
      step(w, [
        cmd(1, 1, { kind: 'launch', site: s1, payload: 'satellite', zone: 0 }),
        cmd(1, 2, { kind: 'launch', site: s2, payload: 'icbm', target: f }),
      ]);
      const mid = serialize(w);
      for (let i = 0; i < 30; i++) step(w);
      return { w, mid, hash: stateHash(w) };
    };
    const a = run();
    const b = run();
    expect(a.hash).toBe(b.hash);
    expect(a.w.log.some((e) => e.text.includes('迎撃'))).toBe(true);
    // 保存して読み、続きを同じに進める
    const copy = deserialize(structuredClone(a.mid));
    expect(copy.b2?.satellites).toHaveLength(3);
    expect(copy.b2?.icbms).toHaveLength(1);
    expect(copy.b2?.orbitStock?.[1]).toEqual({ sat: 0, icbm: 0, asat: 0 });
    for (let i = 0; i < 30; i++) step(copy);
    expect(stateHash(copy)).toBe(a.hash);
    // 指紋は衛星の見張る空域を含む
    const h0 = stateHash(copy);
    copy.b2!.satellites![0].zone = 1;
    expect(stateHash(copy)).not.toBe(h0);
  });

  it('コンピューターの国: 発射炉 1 つを本土の首都から遠い所に、衛星 2 機を作って打ち上げ、近い国の首都の空域を見張る', () => {
    const w = testWorld({ cols: 8 });
    rich(w, 1, 5);
    devCompleteResearch(w, 1);
    w.countries[1].isPlayer = false;
    w.tick = 24; // 国 1 の週の日 (day % 7 === 1) にする
    aiOrbitDay(w, 1);
    const job = w.buildJobs.find((j) => j.key === 'launchSite');
    expect(job?.country).toBe(1);
    expect(
      w.prodJobs.filter((j) => j.country === 1 && j.unitType === unitTypeByKey.satellite.id),
    ).toHaveLength(1);
    // 建った・在庫があるとして: 打ち上げは近い国 (国 2) の首都の空域
    w.buildJobs = [];
    const site = placeSite(w, hexAt(w.map, 10, 30))[0];
    orbitStockOf(w, 1).sat = 2;
    aiOrbitDay(w, 1);
    expect(b2(w).satellites?.map((x) => x.zone)).toEqual([chunkOf(w.countries[2].capital)]);
    expect(cannotLaunchSite(w, 1, site)).toBe('1 基地 1 日に 1 回まで');
  });
});
