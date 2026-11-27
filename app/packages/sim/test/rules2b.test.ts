// 検証部 B3 (qa/REPORT_STAGE2): 試験の名前で見つからなかった 2b の決まり 6 つ
// 産業の木の 4 枝の効き・原子力 (光鉱・1 国 3 つ・事故)・湖と港・艦砲の 3 隻・装甲の 1 点 −10%・誘導弾が道路と部隊を狙えない所
import { describe, expect, it } from 'vitest';
import { TERRAIN, unitTypeByKey } from '@game/data';
import {
  Occupancy,
  b2,
  buildPower,
  buildingId,
  cannotMissile,
  checkReactorAccident,
  devCompleteResearch,
  estimateAttack,
  lumenDepositOk,
  neighbor,
  orderReactor,
  politicsDay,
  researchOf,
  seaPath,
  shoreBombard,
  step,
  techBuildCheck,
  wasteShare,
  wasteland,
  type Battle,
  type Ship,
  type World,
} from '../src/index';
import { addUnit, hexAt, setWar, testWorld } from './helpers';

const YEAR = 365 * 24;
function oldWar(w: World): void {
  setWar(w, 1, 2);
  for (const x of w.wars) x.startTick = -10 * YEAR;
}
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

describe('B3 産業の木の 4 枝と本線の効き (GAME_RULES 8 章の表)', () => {
  /** 軍需工場・民需工場・火力・合成燃料工場を 1 つずつ置いて 1 日動かす */
  function day(done: string[]) {
    const w = testWorld();
    const c = w.countries[1];
    researchOf(c).done.push(...done);
    const hx = w.map.hex;
    hx.building[hexAt(w.map, 3, 3)] = buildingId('armsFactory');
    hx.building[hexAt(w.map, 3, 5)] = buildingId('civFactory');
    hx.building[hexAt(w.map, 3, 7)] = buildingId('powerThermal');
    hx.building[hexAt(w.map, 3, 9)] = buildingId('synthFuelPlant');
    c.stock.coal = 1_000_000;
    c.stock.money = 1_000_000_000;
    c.stock.iron = 1_000_000;
    const ammo0 = c.stock.ammo;
    const oil0 = c.stock.oil;
    for (let t = 0; t < 24; t++) step(w);
    const L = c.ledger;
    return {
      prod: L.production,
      civ: L.in.money,
      ammo: c.stock.ammo - ammo0,
      oil: c.stock.oil - oil0,
      power: L.powerMade,
      bp: buildPower(w, 1),
    };
  }
  const base = day([]);

  it('重工業: 軍需工場 +15%・民需工場 −10%', () => {
    const r = day(['heavy1']);
    expect(r.prod).toBe(Math.floor((base.prod * 115) / 100));
    expect(base.civ - r.civ).toBe(4000); // 民需工場のお金 40 × 10% (11/13 Q34 = A)
  });
  it('軽工業・民需: 民需工場のお金 +20%・軍需工場 −5%', () => {
    const r = day(['light1']);
    expect(r.civ - base.civ).toBe(8000);
    expect(r.prod).toBe(Math.floor((base.prod * 95) / 100));
  });
  it('合成・化学: 化学の改良で弾薬は生産点 1 で 2 → 2.5、合成燃料工場 +25% (石油 4 → 5)', () => {
    const r = day(['chem1']);
    expect(r.ammo * 2).toBe(base.ammo * 2.5);
    expect(base.oil).toBe(4000);
    expect(r.oil).toBe(5000);
  });
  it('電力: 発電の改良で発電所 +25%', () => {
    const r = day(['power1']);
    expect(r.power).toBe(Math.floor((base.power * 125) / 100));
  });
  it('本線: 建設の改良で建設力 +1', () => {
    expect(day(['construct1']).bp).toBe(base.bp + 1);
  });
  it('消費財の生産: 安定度の基準 +5 (70 → 75)、厭戦の上がり −20%', () => {
    const run = (done: string[]) => {
      const w = testWorld();
      w.logistics = true;
      const c = w.countries[1];
      c.stock.food = 1_000_000_000;
      c.stock.money = 1_000_000;
      researchOf(c).done.push(...done);
      c.stability = 40;
      for (let k = 0; k < 400; k++) {
        politicsDay(w, 1);
        w.tick += 24;
      }
      return c.stability;
    };
    const base = run([]); // 基準 (政治で 70〜80) まで戻る
    expect(run(['consumer'])).toBe(base + 5);
  });
});

describe('B3 原子力 (GAME_RULES 4 章「発電所の種類」)', () => {
  function nuclearWorld(): World {
    const w = testWorld();
    const r = researchOf(w.countries[1]);
    r.done.push('power1', 'power2', 'power3', 'power4', 'atomic');
    return w;
  }
  it('光鉱の産地の鉱山は「原子の研究」のあとだけ建てられる', () => {
    const w = testWorld();
    const h = hexAt(w.map, 5, 5);
    w.map.hex.deposit[h] = 6 | (1 << 3);
    expect(lumenDepositOk(w, 1, h)).toBe(false);
    researchOf(w.countries[1]).done.push('atomic');
    expect(lumenDepositOk(w, 1, h)).toBe(true);
  });
  it('海・湖・川に接する平地・丘だけ、1 国 3 つまで', () => {
    const w = nuclearWorld();
    const hx = w.map.hex;
    const dry = hexAt(w.map, 10, 10);
    expect(techBuildCheck(w, 1, dry, 'powerNuclear')).toContain('海・湖・川');
    const wet = hexAt(w.map, 10, 12);
    hx.terrain[neighbor(w.map, wet, 0)] = TERRAIN.shallowSea;
    expect(techBuildCheck(w, 1, wet, 'powerNuclear')).toBeNull();
    for (const y of [2, 4, 6]) {
      const h = hexAt(w.map, 20, y);
      hx.building[h] = buildingId('powerNuclear');
      hx.owner[h] = 1;
    }
    expect(techBuildCheck(w, 1, wet, 'powerNuclear')).toBe('1 国 3 つまで');
  });
  it('燃料は光鉱 0.5/日。光鉱がなければ電力 0、あれば 400 (発電の改良 +25% で 500)', () => {
    const run = (lumen: number) => {
      const w = nuclearWorld();
      const c = w.countries[1];
      w.map.hex.building[hexAt(w.map, 3, 3)] = buildingId('powerNuclear');
      c.stock.lumen = lumen;
      c.stock.money = 1_000_000_000;
      for (let t = 0; t < 24; t++) step(w);
      return { power: c.ledger.powerMade, lumen: c.stock.lumen };
    };
    expect(run(0).power).toBe(0);
    const r = run(10_000);
    expect(r.power).toBe(500_000);
    expect(r.lumen).toBe(9_500);
  });
  it('壊れ度 100 で事故 (荒れ地 5 年・人口 −50%・緊張度 +10・安定度 −15)。安全停止して 30 日たてば事故にならない', () => {
    const w = nuclearWorld();
    const hx = w.map.hex;
    const h = hexAt(w.map, 10, 10);
    hx.building[h] = buildingId('powerNuclear');
    hx.owner[h] = 1;
    const ring = neighbor(w.map, h, 1);
    hx.population[ring] = 200; // 人口の段 (Uint8)
    const c = w.countries[1];
    const stab = c.stability;
    const tension = w.tension;
    hx.buildingDamage[h] = 100;
    checkReactorAccident(w, h, (x, y) => wasteland(w, x, y));
    expect(hx.building[h]).toBe(0);
    expect(wasteShare(w, h)).toBe(0); // 荒れ地のあいだ働き 0
    expect(wasteShare(w, ring)).toBe(0);
    w.tick += 5 * YEAR - 1;
    expect(wasteShare(w, h)).toBe(0);
    w.tick += 1 + 5 * YEAR;
    expect(wasteShare(w, h)).toBe(1000); // 5 年 + 戻りの 5 年で元どおり
    expect(hx.population[ring]).toBe(100);
    expect(c.stability).toBe(stab - 15);
    expect(w.tension).toBe(tension + 10_000);
    // 安全停止 30 日
    const w2 = nuclearWorld();
    const h2 = hexAt(w2.map, 10, 10);
    w2.map.hex.building[h2] = buildingId('powerNuclear');
    w2.map.hex.owner[h2] = 1;
    expect(orderReactor(w2, 1, h2, false)).toBeNull();
    w2.tick += 30 * 24;
    w2.map.hex.buildingDamage[h2] = 100;
    checkReactorAccident(w2, h2, (x, y) => wasteland(w2, x, y));
    expect(w2.map.hex.building[h2]).toBe(buildingId('powerNuclear'));
    expect(wasteShare(w2, h2)).toBe(1000);
  });
});

describe('B3 湖と港 (GAME_RULES 2 章: 湖の船は湖の中だけ)', () => {
  it('湖 (浅い海 + 湖の印) と外の海は、となり合っていても船で行き来できない', () => {
    const w = testWorld();
    const hx = w.map.hex;
    for (let y = 8; y < 16; y++) {
      for (let x = 20; x < 25; x++) {
        const h = hexAt(w.map, x, y);
        hx.terrain[h] = TERRAIN.shallowSea;
        hx.flags[h] |= 4;
      }
      for (let x = 25; x < 35; x++) hx.terrain[hexAt(w.map, x, y)] = TERRAIN.deepSea;
    }
    const lakeA = hexAt(w.map, 20, 9);
    const lakeB = hexAt(w.map, 24, 14);
    const sea = hexAt(w.map, 30, 12);
    expect(seaPath(w, lakeA, lakeB)).not.toBeNull();
    expect(seaPath(w, lakeA, sea)).toBeNull();
    expect(seaPath(w, sea, lakeA)).toBeNull();
    expect(seaPath(w, sea, hexAt(w.map, 34, 8))).not.toBeNull();
  });
});

describe('B3 艦砲射撃 (STAGE2 S2-22、RC-23)', () => {
  it('1 つの戦場に加われる戦艦・巡洋艦は 3 隻まで (5 隻いても 3 隻ぶん)', () => {
    const w = testWorld();
    oldWar(w);
    const t = hexAt(w.map, 50, 20);
    const water = [0, 1, 2, 3, 4, 5].map((d) => neighbor(w.map, t, d)).filter((h) => h >= 0);
    for (const h of water) w.map.hex.terrain[h] = TERRAIN.shallowSea;
    const b: Battle = { id: 1, hex: t, attacker: 1, defender: 2, startTick: 0, amphibious: false };
    ship(w, 1, 'battleship', water[0]);
    const one = shoreBombard(w, b, 1, 0);
    expect(one).toBeGreaterThan(0);
    ship(w, 1, 'battleship', water[1]);
    ship(w, 1, 'battleship', water[2]);
    expect(shoreBombard(w, b, 1, 0)).toBe(one * 3);
    ship(w, 1, 'battleship', water[3]);
    ship(w, 1, 'battleship', water[4]);
    expect(shoreBombard(w, b, 1, 0)).toBe(one * 3);
  });
});

describe('B3 装甲と貫通 (GAME_RULES 5 章: 1 点足りないごとに −10%、最大 −50%)', () => {
  it('貫通が装甲より 1 点低いと打撃 ×0.9、2 点で ×0.8、何点足りなくても ×0.5 まで (設計した型の数で)', () => {
    const ratio = (piercing: number) => {
      const w = testWorld();
      oldWar(w);
      const t = hexAt(w.map, 50, 20);
      addUnit(w, 2, 'infantry', t, { stats: { armor: 8000 } }); // 数は ×1000
      const me = addUnit(w, 1, 'mediumTank', neighbor(w.map, t, 3), { stats: { piercing: piercing * 1000 } });
      return estimateAttack(w, new Occupancy(w), [me], t);
    };
    const full = ratio(8);
    expect(ratio(9)).toBe(full); // 上回っても増えない
    expect(full).toBe(10000);
    expect(ratio(7)).toBe(9000);
    expect(ratio(6)).toBe(8000);
    expect(ratio(3)).toBe(5000);
    expect(ratio(0)).toBe(5000);
  });
});

describe('B3 誘導弾で狙えない所 (GAME_RULES 6 章「誘導弾で建物を撃つ」)', () => {
  it('道路だけのマス・道路の辺・部隊だけのマス・都市は狙えず、建物と鉄道の辺は狙える', () => {
    const w = testWorld();
    oldWar(w);
    devCompleteResearch(w, 1);
    b2(w).missiles[1] = 5;
    const br = addUnit(w, 1, 'missileBrigade', hexAt(w.map, 48, 20));
    const hx = w.map.hex;
    const road = hexAt(w.map, 70, 20);
    hx.roads[road] = 1;
    expect(cannotMissile(w, 1, br.id, road, -1)).toContain('建物');
    expect(cannotMissile(w, 1, br.id, road, 0)).toBe('その辺に鉄道がない');
    hx.rails[road] = 1;
    expect(cannotMissile(w, 1, br.id, road, 0)).toBeNull();
    const troops = hexAt(w.map, 72, 20);
    addUnit(w, 2, 'infantry', troops);
    expect(cannotMissile(w, 1, br.id, troops, -1)).toContain('建物');
    const town = hexAt(w.map, 76, 20);
    hx.site[town] = 1;
    hx.building[town] = buildingId('armsFactory');
    expect(cannotMissile(w, 1, br.id, town, -1)).toContain('都市');
    const f = hexAt(w.map, 74, 20);
    hx.building[f] = buildingId('armsFactory');
    expect(cannotMissile(w, 1, br.id, f, -1)).toBeNull();
  });
});
