// 海の道 (11/16 ユーザー「港と港を繋げる海の運送も海に線を描いて…切れると貿易が止まったり飛地への補給ができなくなったり」)
import { describe, expect, it } from 'vitest';
import { TERRAIN, diplomacyTable as D, unitTypeByKey } from '@game/data';
import {
  SITE,
  b2,
  buildingId,
  chunkOf,
  computeSupply,
  deserialize,
  distance,
  exclaveDay,
  laneStrength,
  laneThreat,
  lanePath,
  seaLanesDay,
  seaLanesView,
  serialize,
  signTreaty,
  stateHash,
  step,
  TICKS_PER_DAY,
  type Ship,
  type World,
} from '../src/index';
import { addUnit, country, hexAt, prepareWorld, setWar, testWorld } from './helpers';

/**
 * 列 30〜69 と 95〜99 が海 (東西の回り込みで国 1 と国 2 が陸でとなりにならないように)。
 * 国 1 の本土 = 列 0〜29 (港 (29, 12))、海の中の島 (列 48〜51・行 18〜22) も国 1 (港 (48, 20))。国 2 = 列 70〜94 (港 (70, 20))
 */
function laneWorld(): World {
  const w = testWorld();
  const hx = w.map.hex;
  for (let y = 0; y < w.map.height; y++)
    for (const x of [...range(30, 70), ...range(95, 100)]) {
      const h = hexAt(w.map, x, y);
      hx.terrain[h] = TERRAIN.deepSea;
      hx.owner[h] = 0;
      hx.controller[h] = 0;
    }
  for (let y = 18; y <= 22; y++)
    for (let x = 48; x <= 51; x++) {
      const h = hexAt(w.map, x, y);
      hx.terrain[h] = TERRAIN.plain;
      hx.owner[h] = 1;
      hx.controller[h] = 1;
    }
  for (const [x, y] of [
    [29, 12],
    [48, 20],
    [70, 20],
  ])
    hx.building[hexAt(w.map, x, y)] = buildingId('port');
  return w;
}
function range(a: number, b: number): number[] {
  return Array.from({ length: b - a }, (_, k) => a + k);
}
function ship(w: World, c: number, key: string, hex: number): Ship {
  const s = b2(w);
  const x: Ship = {
    id: s.nextId++,
    country: c,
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
const island = (w: World) => hexAt(w.map, 50, 20);
const mainPort = (w: World) => hexAt(w.map, 29, 12);
const islandPort = (w: World) => hexAt(w.map, 48, 20);
const mid = (w: World, l: { from: number; to: number }) => {
  const p = lanePath(w, l.from, l.to)!;
  return p[p.length >> 1];
};

/**
 * 制海 (S6-01) を 500 以上に保つ (線の太さを艦 1 隻ごとの決まりだけで見るため): 線のまん中の区画の、
 * 線から 3 マス以上はなれた海に国 c の戦艦 2 (20 点。相手の 10 点までなら制海 1000)
 */
function holdSea(w: World, c: number, l: { from: number; to: number }): void {
  const p = lanePath(w, l.from, l.to)!;
  const z = chunkOf(mid(w, l));
  for (let i = 0; i < 625; i++) {
    const h = (z << 10) + i;
    if (w.map.hex.terrain[h] !== TERRAIN.deepSea || p.some((x) => distance(w.map, x, h) < 3)) continue;
    ship(w, c, 'battleship', h);
    ship(w, c, 'battleship', h);
    return;
  }
  throw new Error('区画に海がない');
}

describe('海の道 (11/16)', () => {
  it('島の港から本土のいちばん近い港へ線ができる。線は海のマスだけ、同じ世界から同じ線', () => {
    const w = laneWorld();
    seaLanesDay(w, 1);
    expect(w.countries[1].seaLanes).toEqual([{ from: islandPort(w), to: mainPort(w), partner: 1 }]);
    const p = lanePath(w, islandPort(w), mainPort(w))!;
    expect(p.length).toBeGreaterThan(10);
    expect(p.every((h) => w.map.hex.terrain[h] === TERRAIN.deepSea)).toBe(true);
    // 港が 1 つ (本土だけ) なら線はない
    const v = laneWorld();
    v.map.hex.building[islandPort(v)] = 0;
    seaLanesDay(v, 1);
    expect(v.countries[1].seaLanes).toEqual([]);
    // 保存して読み直しても同じ線・同じ指紋
    const back = deserialize(serialize(w));
    expect(back.countries[1].seaLanes).toEqual(w.countries[1].seaLanes);
    expect(stateHash(back)).toBe(stateHash(w));
  });

  it('戦争している相手の軍艦で細る (1 隻 50%)・2 隻で切れる。自国の駆逐艦の護衛が 1 隻を打ち消す', () => {
    const w = laneWorld();
    setWar(w, 1, 2);
    seaLanesDay(w, 1);
    const l = w.countries[1].seaLanes![0];
    expect(laneStrength(w, 1, l)).toBe(1000);
    holdSea(w, 1, l);
    // 線から離れた敵の艦は数えない
    ship(w, 2, 'submarine', hexAt(w.map, 60, 45));
    expect(laneStrength(w, 1, l)).toBe(1000);
    ship(w, 2, 'submarine', mid(w, l));
    expect(laneStrength(w, 1, l)).toBe(500);
    const bb = ship(w, 2, 'battleship', mid(w, l));
    expect(laneStrength(w, 1, l)).toBe(0);
    expect(laneThreat(w, 1, l).threats.map((x) => x.id)).toEqual([4, bb.id]);
    // 退いている艦は数えない
    bb.retreating = true;
    expect(laneStrength(w, 1, l)).toBe(500);
    bb.retreating = false;
    // 護衛 (駆逐艦) が 1 隻を打ち消す
    ship(w, 1, 'destroyer', mid(w, l));
    expect(laneStrength(w, 1, l)).toBe(500);
    // 画面へ: 自国の線は細らせている艦も出す
    const view = seaLanesView(w, 1);
    expect(view).toHaveLength(1);
    expect(view[0].strength).toBe(500);
    expect(view[0].threats!.map((x) => x.unitKey)).toEqual(['submarine', 'battleship']);
    expect(view[0].escorts).toBe(1);
    // ほかの国からは見えている所を通る線だけ。細らせている艦は出さない
    expect(seaLanesView(w, 2, () => false)).toEqual([]);
    expect(seaLanesView(w, 2, () => true)[0].threats).toBeUndefined();
  });

  it('切れると島は飛び地にもどり、補給も海を渡らない。護衛で戻る', () => {
    const w = laneWorld();
    setWar(w, 1, 2);
    seaLanesDay(w, 1);
    exclaveDay(w, 1);
    expect(w.countries[1].exclave).toBeUndefined(); // 線で本土とつながる
    computeSupply(w, 1);
    expect(w.supply[island(w)]).toBeGreaterThan(25);
    const l = w.countries[1].seaLanes![0];
    holdSea(w, 1, l);
    ship(w, 2, 'submarine', mid(w, l));
    ship(w, 2, 'heavyCruiser', mid(w, l));
    exclaveDay(w, 1);
    expect(w.countries[1].exclave).toContain(island(w));
    expect(w.countries[1].exclave).toHaveLength(20);
    computeSupply(w, 1);
    expect(w.supply[island(w)]).toBe(25); // 囲まれた
    // 護衛が 1 隻を打ち消すと細いがつながる
    ship(w, 1, 'convoy', mid(w, l));
    exclaveDay(w, 1);
    expect(w.countries[1].exclave).toBeUndefined();
    computeSupply(w, 1);
    expect(w.supply[island(w)]).toBeGreaterThan(25);
  });

  it('運ぶ形の補給: 線が切れると島の部隊に届かない', () => {
    const run = (cut: boolean) => {
      const w = laneWorld();
      w.logistics = true;
      const s = w.countries[1].stock;
      for (const k of ['food', 'oil', 'ammo', 'money', 'iron', 'manpower']) s[k] = 1_000_000_000;
      setWar(w, 1, 2);
      // 首都を本土の港のマスへ (近い拠点が幹線の量を先に使い切らないように)
      w.map.hex.site[w.countries[1].capital] = SITE.none;
      w.countries[1].capital = mainPort(w);
      w.map.hex.site[mainPort(w)] = SITE.capital;
      prepareWorld(w);
      const u = addUnit(w, 1, 'infantry', island(w), { order: { kind: 'hold' } });
      u.carry = { food: 0, fuel: 0, ammo: 0 };
      if (cut) {
        seaLanesDay(w, 1);
        const l = w.countries[1].seaLanes![0];
        ship(w, 2, 'submarine', mid(w, l));
        ship(w, 2, 'submarine', mid(w, l));
      }
      for (let t = 0; t < 5 * TICKS_PER_DAY; t++) step(w);
      return w.units.get(u.id)!;
    };
    const ok = run(false);
    expect(ok.supplyFood).toBe(1000);
    expect(ok.carry!.food).toBeGreaterThan(0);
    const cut = run(true);
    expect(cut.supplyFood).toBe(0);
    expect(cut.carry!.food).toBe(0);
  });

  it('貿易の条項: 海でだけつながる相手とは線が切れると届かない。護衛で戻る', () => {
    const run = (enemies: string[], escort: boolean) => {
      const w = laneWorld();
      const hx = w.map.hex;
      // 国 3 (国 1 と戦争): 海の南の小さな島
      const cap3 = hexAt(w.map, 60, 45);
      for (let y = 44; y <= 46; y++)
        for (let x = 59; x <= 61; x++) {
          const h = hexAt(w.map, x, y);
          hx.terrain[h] = TERRAIN.plain;
          hx.owner[h] = 3;
          hx.controller[h] = 3;
        }
      w.countries.push(country(3, cap3));
      w.countries[1].atWarWith = [3];
      w.countries[3].atWarWith = [1];
      w.wars.push({ a: 1, b: 3, startTick: 0, checkTick: 0, aHexesAtCheck: 0, bHexesAtCheck: 0 });
      w.countries[1].stock.iron = 1_000_000;
      w.countries[2].stock.rubber = 1_000_000;
      w.countries[1].stock.rubber = 0;
      w.countries[2].stock.iron = 0;
      signTreaty(
        w,
        1,
        2,
        'trade',
        [{ kind: 'trade', from: 1, give: 'iron', giveAmt: 60_000, get: 'rubber', getAmt: 10_000 }],
        D.templates.trade.days,
        null,
        null,
      );
      seaLanesDay(w, 1);
      const l = w.countries[1].seaLanes!.find((x) => x.partner === 2)!;
      expect(l).toBeDefined();
      holdSea(w, 1, l);
      for (const k of enemies) ship(w, 3, k, mid(w, l));
      if (escort) ship(w, 2, 'destroyer', mid(w, l));
      for (let t = 0; t < 3 * TICKS_PER_DAY; t++) step(w);
      return w.countries[2].stock.iron;
    };
    expect(run([], false)).toBe(3 * 60_000);
    expect(run(['submarine'], false)).toBe(3 * 30_000); // 細った線は半分
    expect(run(['submarine', 'submarine'], false)).toBe(0); // 切れた
    expect(run(['submarine', 'submarine'], true)).toBe(3 * 30_000); // 相手の国の駆逐艦も護衛になる
  });

  it('陸の国境がある相手との貿易は線を作らない (陸で運ぶ)', () => {
    const w = testWorld();
    signTreaty(
      w,
      1,
      2,
      'trade',
      [{ kind: 'trade', from: 1, give: 'iron', giveAmt: 60_000, get: 'rubber', getAmt: 10_000 }],
      D.templates.trade.days,
      null,
      null,
    );
    seaLanesDay(w, 1);
    expect(w.countries[1].seaLanes).toEqual([]);
  });
});
