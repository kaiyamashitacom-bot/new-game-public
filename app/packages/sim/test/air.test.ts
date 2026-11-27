// S2-23 空の部隊と空域の済んだ形
import { describe, expect, it } from 'vitest';
import { unitTypeByKey } from '@game/data';
import {
  airControl,
  airDay,
  airSupportMul,
  airTick,
  b2,
  buildingId,
  chunkOf,
  economyDay,
  newChanges,
  step,
  zoneCenter,
  type AirMissionKind,
  type Wing,
  type World,
} from '../src/index';
import { addUnit, hexAt, setWar, testWorld } from './helpers';

function wing(
  w: World,
  country: number,
  key: string,
  base: number,
  kind: AirMissionKind | null,
  hex = -1,
): Wing {
  const s = b2(w);
  const x: Wing = {
    id: s.nextId++,
    country,
    type: unitTypeByKey[key].id,
    base,
    carrier: -1,
    strength: 100000,
    mission: kind ? { kind, zone: chunkOf(hex), hex } : null,
    resting: false,
    exp: 100,
  };
  s.wings.push(x);
  return x;
}
function airport(w: World, country: number, h: number): void {
  w.map.hex.building[h] = buildingId('airport');
  w.bigBuildings.push({ key: 'airport', hex: h, rot: -1 });
  w.countries[country].stock.oil = 1_000_000_000;
  w.countries[country].stock.money = 1_000_000_000;
}
const ticks = (w: World, n: number) => {
  for (let t = 0; t < n; t++) {
    airTick(w, newChanges());
    w.tick++;
  }
};

describe('S2-23 空の戦い', () => {
  it('制空の度合い: 戦闘機の比 1.0 で c = 0、2.0 で c = 1、相手がいなければ 1', () => {
    const w = testWorld();
    setWar(w, 1, 2);
    const z = hexAt(w.map, 50, 12);
    expect(airControl(w, chunkOf(z), 1)).toBe(1000);
    for (let i = 0; i < 10; i++) wing(w, 1, 'fighter', hexAt(w.map, 10, 12), 'superiority', z);
    for (let i = 0; i < 10; i++) wing(w, 2, 'fighter', hexAt(w.map, 90, 12), 'superiority', z);
    expect(airControl(w, chunkOf(z), 1)).toBe(0);
    for (let i = 0; i < 10; i++) wing(w, 1, 'fighter', hexAt(w.map, 10, 12), 'superiority', z);
    w.tick++;
    expect(airControl(w, chunkOf(z), 1)).toBe(1000);
    expect(airControl(w, chunkOf(z), 2)).toBe(0);
  });

  it('戦闘機 10 対 10 は 1 日 約 3.4%、20 対 10 は少ない側が 約 7% 減る', () => {
    const run = (a: number, b: number) => {
      const w = testWorld();
      setWar(w, 1, 2);
      const z = hexAt(w.map, 50, 12);
      const A = Array.from({ length: a }, () =>
        wing(w, 1, 'fighter', hexAt(w.map, 10, 12), 'superiority', z),
      );
      const B = Array.from({ length: b }, () =>
        wing(w, 2, 'fighter', hexAt(w.map, 90, 12), 'superiority', z),
      );
      ticks(w, 24);
      return [100 - A[0].strength / 1000, 100 - B[0].strength / 1000];
    };
    const [x, y] = run(10, 10);
    expect(Math.abs(x - 3.4)).toBeLessThanOrEqual(0.15);
    expect(Math.abs(y - 3.4)).toBeLessThanOrEqual(0.15);
    const [, s] = run(20, 10);
    expect(Math.abs(s - 7)).toBeLessThanOrEqual(0.3);
  });

  it('爆撃で工場の働きと鉄道の量が下がる (重爆 1 団で 1 日 壊れ度 +24)', () => {
    const w = testWorld();
    setWar(w, 1, 2);
    const f = hexAt(w.map, 80, 20);
    w.map.hex.building[f] = buildingId('armsFactory');
    w.map.hex.rails[f] = 0b1;
    w.map.hex.building[hexAt(w.map, 85, 20)] = buildingId('powerThermal');
    w.countries[2].stock.coal = 1_000_000;
    const before = economyDay(w, 2).production;
    expect(before).toBeGreaterThan(0);
    wing(w, 1, 'heavyBomber', hexAt(w.map, 30, 20), 'strategic', f);
    ticks(w, 24);
    expect(w.map.hex.buildingDamage[f]).toBe(24);
    w.countries[2].stock.coal = 1_000_000;
    expect(economyDay(w, 2).production).toBeLessThan(before);
    ticks(w, 24 * 2);
    expect(w.map.hex.railDamage[f] & 1).toBe(1);
  });

  it('相手の戦闘機が制空を取ると爆撃が効かない (c = 0)、護衛の戦闘機で効き目が戻る', () => {
    const w = testWorld();
    setWar(w, 1, 2);
    const f = hexAt(w.map, 80, 20);
    w.map.hex.building[f] = buildingId('armsFactory');
    wing(w, 1, 'heavyBomber', hexAt(w.map, 30, 20), 'strategic', f);
    wing(w, 2, 'fighter', hexAt(w.map, 90, 20), 'intercept', f);
    ticks(w, 24);
    expect(w.map.hex.buildingDamage[f]).toBe(0);
    wing(w, 1, 'fighter', hexAt(w.map, 30, 20), 'superiority', f);
    wing(w, 1, 'fighter', hexAt(w.map, 30, 20), 'superiority', f);
    ticks(w, 24);
    expect(w.map.hex.buildingDamage[f]).toBeGreaterThan(0);
  });

  it('地上支援は 1 航空団 +5% (最大 +30%)', () => {
    const w = testWorld();
    setWar(w, 1, 2);
    const h = hexAt(w.map, 50, 12);
    const b = { id: 1, hex: h, attacker: 1, defender: 2, startTick: 0, amphibious: false };
    expect(airSupportMul(w, b, 1)).toBe(1000);
    wing(w, 1, 'tacBomber', hexAt(w.map, 30, 12), 'support', h);
    expect(airSupportMul(w, b, 1)).toBe(1050);
    for (let i = 0; i < 9; i++) wing(w, 1, 'tacBomber', hexAt(w.map, 30, 12), 'support', h);
    w.tick++;
    expect(airSupportMul(w, b, 1)).toBe(1300);
  });

  it('輸送機で囲まれた部隊に物資が届く', () => {
    const w = testWorld();
    const ap = hexAt(w.map, 10, 12);
    airport(w, 1, ap);
    const u = addUnit(w, 1, 'mediumTank', hexAt(w.map, 30, 12), { carry: { food: 0, fuel: 0, ammo: 0 } });
    const t = wing(w, 1, 'transportAir', ap, null);
    expect(
      step(w, [
        {
          country: 1,
          seq: 1,
          cmd: { kind: 'airMission', wingIds: [t.id], mission: 'transport', hex: u.hex, supplyUnit: u.id },
        },
      ]).rejected,
    ).toEqual([]);
    airDay(w, 1);
    expect(u.carry!.fuel).toBeGreaterThan(0);
    expect(u.carry!.food).toBeGreaterThan(0);
  });

  it('航続はない (11/13「飛行機の範囲無限化」): 遠い所にも任務を出せる。迎え撃ちは自国の空域だけ', () => {
    const w = testWorld();
    const ap = hexAt(w.map, 10, 12);
    airport(w, 1, ap);
    const fi = wing(w, 1, 'fighter', ap, null);
    const far = hexAt(w.map, 90, 40);
    const r = step(w, [
      { country: 1, seq: 1, cmd: { kind: 'airMission', wingIds: [fi.id], mission: 'superiority', hex: far } },
    ]).rejected;
    expect(r).toEqual([]);
    expect(fi.mission?.hex).toBe(far);
    const r2 = step(w, [
      {
        country: 1,
        seq: 1,
        cmd: {
          kind: 'airMission',
          wingIds: [fi.id],
          mission: 'intercept',
          hex: zoneCenter(chunkOf(hexAt(w.map, 60, 12))),
        },
      },
    ]).rejected;
    expect(r2[0]?.reason).toContain('自国の空域');
  });

  it('空挺は輸送機の基地から 20 マスより遠くへも降り (11/14 制限なし)、結束 −30', () => {
    const w = testWorld();
    setWar(w, 1, 2);
    const ap = hexAt(w.map, 40, 12);
    airport(w, 1, ap);
    const t = wing(w, 1, 'transportAir', ap, null);
    const p = addUnit(w, 1, 'airborne', ap);
    const target = hexAt(w.map, 90, 12); // 50 マス先
    expect(
      step(w, [{ country: 1, seq: 1, cmd: { kind: 'paradrop', unitIds: [p.id], wingId: t.id, target } }])
        .rejected,
    ).toEqual([]);
    step(w);
    expect(p.hex).toBe(target);
    expect(w.map.hex.controller[target]).toBe(1);
    expect(p.org).toBeLessThanOrEqual(71000);
  });
});
