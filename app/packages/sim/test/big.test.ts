// 大きな建物 (22:48 JST ユーザーの決定、GAME_RULES 4 章「大きな建物」): 形と向き・造船所 2 マス・大要塞 4 マス
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { SHAPES, SHAPE_ROTS, TERRAIN, stage2Tables } from '@game/data';
import {
  bigCells,
  bigWork,
  buildingId,
  canBuildAt,
  canBuildFort,
  economyDay,
  fortAt,
  hexAt,
  neighbors,
  sameFortress,
  shapeCells,
  step,
  stateHash,
  setBuildDaysMul,
} from '../src/index';
import { testWorld } from './helpers';

const rich = () => {
  const w = testWorld();
  w.countries[1].stock.money = 100_000_000;
  w.countries[1].stock.iron = 10_000_000;
  w.countries[1].stock.coal = 10_000_000;
  return w;
};
const days = (w: ReturnType<typeof testWorld>, n: number) => {
  for (let t = 0; t < 24 * n; t++) step(w);
};

// 表の日数そのものを確かめるので、建設の日数の倍率 (11/13 ユーザー「1/20」) は 1 にして回す
beforeAll(() => setBuildDaysMul(1000));
afterAll(() => setBuildDaysMul());

describe('大きな建物の形 (shapeCells)', () => {
  it('形と向きどおりのマス: どの形も、全部のマスがちがい、つながっている (三角はおたがいにとなり)', () => {
    const w = testWorld();
    const c = hexAt(w.map, 20, 11);
    const nb = new Int32Array(6);
    const adj = (a: number, b: number) => {
      neighbors(w.map, a, nb);
      return nb.includes(b);
    };
    const size = { single: 1, pair: 2, tri: 3, line3: 3, diamond4: 4 };
    for (const shape of SHAPES)
      for (let rot = 0; rot < SHAPE_ROTS[shape]; rot++) {
        const hs = shapeCells(w.map, c, shape, rot);
        expect(hs, `${shape} ${rot}`).toHaveLength(size[shape]);
        expect(new Set(hs).size).toBe(hs.length);
        expect(hs[0] === c || hs[1] === c).toBe(true);
        // つながり: どのマスも、ほかのどれかのとなり
        for (const h of hs) if (hs.length > 1) expect(hs.some((x) => x !== h && adj(x, h))).toBe(true);
        if (shape === 'tri') expect(adj(hs[0], hs[1]) && adj(hs[1], hs[2]) && adj(hs[0], hs[2])).toBe(true);
        if (shape === 'diamond4') {
          // 2 つ並び (0, 1) の両わき (2, 3) は、どちらにもとなり。わきどうしはとなりでない
          for (const x of [hs[2], hs[3]]) expect(adj(x, hs[0]) && adj(x, hs[1])).toBe(true);
          expect(adj(hs[2], hs[3])).toBe(false);
        }
      }
    expect(shapeCells(w.map, c, 'pair', 3)).toEqual([]); // 向きの外
    expect(shapeCells(w.map, c, 'tri', 2)).toEqual([]);
  });
});

describe('造船所 (2 つ並び)', () => {
  /** 自国の平地 2 マス (c と東) で、c の西を海にする */
  const coastWorld = () => {
    const w = rich();
    const c = hexAt(w.map, 20, 11);
    const sea = hexAt(w.map, 19, 11);
    w.map.hex.terrain[sea] = TERRAIN.shallowSea;
    w.map.hex.building[hexAt(w.map, 25, 11)] = buildingId('powerThermal'); // 電力 60 (造船所 14)
    return { w, c };
  };

  it('2 マスとも空いた自国の平地・丘・砂漠・森で、1 マス以上が海に面する。1 マスでも置けなければ断る', () => {
    const { w, c } = coastWorld();
    expect(canBuildAt(w, 1, c, 'shipyard', 0)).toMatchObject({
      ok: true,
      cost: { money: 1300, iron: 200 },
      days: 150,
    });
    const [, b] = shapeCells(w.map, c, 'pair', 0);
    w.map.hex.terrain[b] = TERRAIN.mountain;
    expect(canBuildAt(w, 1, c, 'shipyard', 0).reason).toMatch(/平地・丘・砂漠・森/);
    w.map.hex.terrain[b] = TERRAIN.plain;
    w.map.hex.building[b] = buildingId('civFactory');
    expect(canBuildAt(w, 1, c, 'shipyard', 0).reason).toMatch(/もう建物/);
    // 海から離れた所は不可
    expect(canBuildAt(w, 1, hexAt(w.map, 30, 11), 'shipyard', 0).reason).toMatch(/海に面して/);
    // 小さな造船所は命令では建てられない
    expect(canBuildAt(w, 1, c, 'smallShipyard').reason).toMatch(/新しく建てられない/);
  });

  it('建つと 2 マスとも造船所で生産点 (船) +15。1 マスでも敵が支配すると止まる (維持もなし)', () => {
    const { w, c } = coastWorld();
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'build', hex: c, building: 'shipyard', rot: 0 } }]);
    days(w, 151);
    const hs = shapeCells(w.map, c, 'pair', 0);
    expect(hs.every((h) => w.map.hex.building[h] === buildingId('shipyard'))).toBe(true);
    const big = w.bigBuildings.find((b) => b.key === 'shipyard')!;
    expect(big).toEqual({ key: 'shipyard', hex: c, rot: 0 });
    expect(bigCells(w, big)).toEqual(hs);
    expect(w.map.hex.roads[hs[0]] & 1).toBe(1); // 中の辺は道路 (4 章の 6)
    const before = economyDay(w, 1);
    expect(before.shipProduction).toBe(15_000);
    w.map.hex.controller[hs[1]] = 2;
    expect(bigWork(w, big, 1)).toBe(0);
    expect(bigWork(w, big, 2)).toBe(0); // 占領した国も 1 マスだけでは使えない
    const after = economyDay(w, 1);
    expect(after.shipProduction).toBe(0);
    expect((before.out.money ?? 0) - (after.out.money ?? 0)).toBe(10_000);
    // 直すのはマスごと: 費用は 30% × 壊れ度 ÷ マス数
    w.map.hex.controller[hs[1]] = 1;
    w.map.hex.buildingDamage[hs[0]] = 100;
    const iron0 = w.countries[1].stock.iron;
    step(w, [{ country: 1, seq: 2, cmd: { kind: 'repair', hex: hs[0] } }]);
    expect(iron0 - w.countries[1].stock.iron).toBe(30_000); // 鉄 200 × 0.3 ÷ 2
    // 壊すと 2 マスまとめて消える
    step(w, [{ country: 1, seq: 3, cmd: { kind: 'demolish', hex: hs[1], what: 'building' } }]);
    expect(hs.every((h) => w.map.hex.building[h] === 0)).toBe(true);
    expect(w.bigBuildings).toEqual([]);
  });
});

describe('大要塞 (ひし形 4 マス、防御物の枠)', () => {
  const fortressId = stage2Tables.forts.find((f) => f.key === 'fortress')!.id;

  it('4 マスとも自国で防御物の枠が空き。費用は 4 マス分で 1 つ (10,000・鉄 4,000・240 日)。建物の枠は空いたまま', () => {
    const w = rich();
    const c = hexAt(w.map, 20, 11);
    expect(canBuildFort(w, 1, c, 'fortress', 0)).toMatchObject({
      ok: true,
      cost: { money: 10000, iron: 4000 },
      days: 240,
    });
    const hs = shapeCells(w.map, c, 'diamond4', 1);
    w.map.hex.fort[hs[3]] = stage2Tables.forts.find((f) => f.key === 'trench')!.id;
    w.map.hex.fortHp[hs[3]] = 1000;
    expect(canBuildFort(w, 1, c, 'fortress', 1).reason).toMatch(/もう防御物/);
    expect(canBuildFort(w, 1, hexAt(w.map, 49, 11), 'fortress', 0).reason).toMatch(/自国/);
    w.map.hex.fort[hs[3]] = 0;
    w.map.hex.building[c] = buildingId('civFactory'); // 建物の枠は使わない
    expect(canBuildFort(w, 1, c, 'fortress', 0).ok).toBe(true);
  });

  it('建つと 4 マスとも大要塞 (耐久 3,000 ずつ)。1 マス占領されても残り 3 マスは守り続け、占領したマスは誰の役にも立たない', () => {
    const w = rich();
    const c = hexAt(w.map, 20, 11);
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'buildFort', hex: c, fort: 'fortress', rot: 0 } }]);
    days(w, 241);
    const hs = shapeCells(w.map, c, 'diamond4', 0);
    const hx = w.map.hex;
    expect(hs.every((h) => hx.fort[h] === fortressId && hx.fortHp[h] === 30000)).toBe(true);
    expect(w.bigBuildings).toEqual([{ key: 'fortress', hex: c, rot: 0 }]);
    hx.controller[hs[2]] = 2;
    expect(fortAt(w, hs[2])).toBeUndefined(); // 占領した国の役に立たない
    for (const h of [hs[0], hs[1], hs[3]]) expect(fortAt(w, h)?.key).toBe('fortress');
    // 4 マスとも支配した国は使える
    for (const h of hs) hx.controller[h] = 2;
    expect(fortAt(w, hs[2])?.key).toBe('fortress');
    // 4 マスの中の移動は掘り込みを消さない。外へ出ると消える
    for (const h of hs) hx.controller[h] = 1;
    expect(sameFortress(w, hs[0], hs[1])).toBe(true);
    expect(sameFortress(w, hs[2], hs[3])).toBe(true);
    expect(sameFortress(w, hs[0], hexAt(w.map, 25, 11))).toBe(false);
    // 壊すと 4 マスまとめて
    const h0 = stateHash(w);
    step(w, [{ country: 1, seq: 2, cmd: { kind: 'demolish', hex: hs[3], what: 'fort' } }]);
    expect(hs.every((h) => hx.fort[h] === 0)).toBe(true);
    expect(w.bigBuildings).toEqual([]);
    expect(stateHash(w)).not.toBe(h0);
  });
});
