// 研究の効き目を sim につないだ (11/16 総合受付、tech.json の節 68 = 8c05db6)。どれも「1 + 効き目」をかける。研究ありとなしで差が出る
import { describe, expect, it } from 'vitest';
import { unitTypeByKey } from '@game/data';
import {
  Occupancy,
  TICKS_PER_DAY,
  b2,
  battleNumbers,
  computeSupply,
  economyDay,
  entrench,
  navalTick,
  newChanges,
  researchOf,
  step,
  techEffect,
  type Battle,
  type Ship,
  type World,
} from '../src/index';
import { addUnit, hexAt, setWar, testWorld } from './helpers';

/** 国 c に研究の節 keys を済みにする */
const learn = (w: World, c: number, ...keys: string[]) => researchOf(w.countries[c]).done.push(...keys);

/** 国 1 の部隊 (kind) が (39, 20) から (40, 20) の国 2 の歩兵を攻める戦いの数字 */
function landFight(kind: string, tech1: string[] = [], tech2: string[] = []) {
  const w = testWorld({ split: 40 });
  setWar(w, 1, 2);
  learn(w, 1, ...tech1);
  learn(w, 2, ...tech2);
  const target = hexAt(w.map, 40, 20);
  addUnit(w, 1, kind, hexAt(w.map, 39, 20), { order: { kind: 'attack', target } });
  addUnit(w, 2, 'infantry', target);
  const b: Battle = { id: 1, hex: target, attacker: 1, defender: 2, startTick: 0, amphibious: false };
  w.battles.push(b);
  return battleNumbers(w, new Occupancy(w), b);
}

describe('陸の戦い', () => {
  it('armorAttack は車両の打撃だけ、infAttack は車両でない部隊の打撃だけ (守る側が打つときも)', () => {
    const tank = landFight('mediumTank');
    const tankT = landFight('mediumTank', ['maneuver']); // armorAttack +0.1
    expect(tankT.attackS).toBeGreaterThan(tank.attackS);
    expect(landFight('mediumTank', ['infTactics']).attackS).toBe(tank.attackS);
    const inf = landFight('infantry');
    expect(landFight('infantry', ['infTactics']).attackS).toBeGreaterThan(inf.attackS); // infAttack +0.05
    expect(landFight('infantry', ['maneuver']).attackS).toBe(inf.attackS);
    // 守る側の歩兵が打ち返す打撃にも infAttack
    expect(landFight('infantry', [], ['infTactics']).defendS).toBeGreaterThan(inf.defendS);
  });

  it('landDefense は守る側の受け止めだけ (攻める側の受け止めは変わらない)', () => {
    const a = landFight('infantry');
    const b = landFight('infantry', ['hold'], ['hold']); // landDefense +0.1
    expect(b.defendT).toBeGreaterThan(a.defendT);
    expect(b.attackT).toBe(a.attackT);
  });

  it('entrenchCap: 掘り込みの上限が +5% 上がる', () => {
    const w = testWorld();
    learn(w, 1, 'deepDef');
    const a = addUnit(w, 1, 'infantry', hexAt(w.map, 10, 10));
    const b = addUnit(w, 2, 'infantry', hexAt(w.map, 80, 10));
    for (let t = 0; t < TICKS_PER_DAY * 30; t++) entrench(w, new Set());
    expect(b.entrench).toBe(200); // 上限 0.2
    expect(a.entrench).toBe(200 + techEffect(w.countries[1], 'entrenchCap'));
    expect(a.entrench).toBe(250);
  });

  it('orgRecovery: 結束の戻りが速い', () => {
    const run = (tech: string[]) => {
      const w = testWorld();
      learn(w, 1, ...tech);
      const u = addUnit(w, 1, 'infantry', hexAt(w.map, 10, 10), { org: 20000 });
      for (let t = 0; t < 10; t++) step(w);
      return u.org;
    };
    expect(run(['radio'])).toBeGreaterThan(run([])); // orgRecovery +0.1
  });
});

describe('海の戦い', () => {
  function seaFight(attacker: string, target: string, tech: string[]) {
    const w = testWorld();
    for (let y = 0; y < w.map.height; y++)
      for (let x = 30; x < 70; x++) w.map.hex.terrain[hexAt(w.map, x, y)] = 0;
    setWar(w, 1, 2);
    learn(w, 1, ...tech);
    const s = b2(w);
    const mk = (country: number, key: string, x: number): Ship => {
      const sh: Ship = {
        id: s.nextId++,
        country,
        type: unitTypeByKey[key].id,
        hex: hexAt(w.map, x, 20),
        strength: 100000,
        order: { kind: 'idle' },
        path: [],
        moveProgress: 0,
        retreating: false,
        chasedUntil: -1,
        cargo: [],
        exp: 100,
      };
      s.ships.push(sh);
      return sh;
    };
    mk(1, attacker, 49);
    const t = mk(2, target, 50);
    navalTick(w, newChanges());
    return 100000 - t.strength;
  }
  it('surfaceAttack は水上艦の打撃、subAttack は潜水艦の打撃', () => {
    const d0 = seaFight('destroyer', 'convoy', []);
    expect(seaFight('destroyer', 'convoy', ['fireCtl'])).toBeGreaterThan(d0); // surfaceAttack +0.1
    expect(seaFight('destroyer', 'convoy', ['wolfpack'])).toBe(d0);
    const s0 = seaFight('submarine', 'convoy', []);
    expect(s0).toBeGreaterThan(0);
    expect(seaFight('submarine', 'convoy', ['wolfpack'])).toBeGreaterThan(s0); // subAttack +0.15
    expect(seaFight('submarine', 'convoy', ['fireCtl'])).toBe(s0);
  });
});

describe('国の経済', () => {
  const day = (tech: string[]) => {
    const w = testWorld();
    learn(w, 1, ...tech);
    const h = hexAt(w.map, 3, 3);
    w.map.hex.population[h] = 100;
    w.map.hex.food[h] = 3;
    w.countries[1].stock.food = 1_000_000;
    const before = w.countries[1].popGrowth;
    const L = economyDay(w, 1);
    return { L, grow: w.countries[1].popGrowth - before };
  };
  it('food・tax・manpower・popGrowth', () => {
    const a = day([]);
    expect(a.L.in.food).toBeGreaterThan(0);
    const f = day(['agri1']).L; // food +0.1
    expect(f.in.food).toBe(Math.floor((a.L.in.food! * 1100) / 1000));
    const t = day(['tax1']).L; // tax +0.1
    expect(t.in.money).toBeGreaterThan(a.L.in.money!);
    const m = day(['reserves']).L; // manpower +0.05
    expect(m.manpowerCap).toBe(Math.floor((a.L.manpowerCap * 1050) / 1000));
    expect(day(['medicine']).grow).toBeGreaterThan(a.grow); // popGrowth +0.3
  });
});

describe('補給', () => {
  it('supply: 重さを縮めて遠くまで届く (首都の近くは 100% のまま)', () => {
    const run = (tech: string[]) => {
      const w = testWorld();
      learn(w, 1, ...tech);
      computeSupply(w, 1);
      return [w.supply[hexAt(w.map, 2, 12)], w.supply[hexAt(w.map, 32, 12)]];
    };
    const [near0, far0] = run([]);
    const [near1, far1] = run(['truckNet']); // supply +0.15
    expect(near1).toBe(near0);
    expect(far1).toBeGreaterThan(far0);
  });
});
