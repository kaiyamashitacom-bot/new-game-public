// 制海権 (S6-01、design/STAGE6_DIPLO_MILITARY.md 1 章) の済んだ形
import { describe, expect, it } from 'vitest';
import { TERRAIN, unitTypeByKey } from '@game/data';
import {
  b2,
  buildingId,
  chunkOf,
  computeSupply,
  deserialize,
  distance,
  exclaveDay,
  landingMul,
  laneStrength,
  laneThreat,
  lanePath,
  orderLand,
  orderShipMove,
  seaControl,
  seaLanesDay,
  seaPower,
  seaZonesView,
  serialize,
  shoreBombard,
  signTreaty,
  stateHash,
  step,
  FORTS,
  type Battle,
  type CommandEnvelope,
  type Ship,
  type Unit,
  type Wing,
  type World,
} from '../src/index';
import { addUnit, country, hexAt, prepareWorld, setWar, testWorld } from './helpers';

/**
 * 列 30〜68 が深い海、列 69 が浅い海 (国 2 の岸のとなり)。国 1 の本土 = 列 0〜29 (港 (29, 12))、
 * 海の中の島 (列 48〜51・行 18〜22) も国 1 (港 (48, 20))。国 2 = 列 70〜99 (港 (70, 20))
 */
function seaWorld(): World {
  const w = testWorld();
  const hx = w.map.hex;
  for (let y = 0; y < w.map.height; y++)
    for (let x = 30; x < 70; x++) {
      const h = hexAt(w.map, x, y);
      hx.terrain[h] = x === 69 ? TERRAIN.shallowSea : TERRAIN.deepSea;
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
  for (const c of [1, 2]) {
    w.countries[c].stock.money = 1_000_000_000;
    w.countries[c].stock.oil = 1_000_000_000;
  }
  return w;
}
function ship(w: World, c: number, key: string, hex: number, strength = 100000): Ship {
  const s = b2(w);
  const x: Ship = {
    id: s.nextId++,
    country: c,
    type: unitTypeByKey[key].id,
    hex,
    strength,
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
/** 輸送船団に部隊を載せる */
function load(s: Ship, us: Unit[]): void {
  for (const u of us) {
    u.hex = s.hex;
    u.atSea = true;
    s.cargo.push(u.id);
  }
}
const at = (w: World, x: number, y: number) => hexAt(w.map, x, y);
const zoneOf = (w: World, x: number, y: number) => chunkOf(at(w, x, y));

describe('制海権 (S6-01): 区画ごとの海の力と制海', () => {
  it('(1) 戦艦 2 (20 点) 対 駆逐艦 2 (6 点) → 戦艦の側 1000・駆逐艦の側 0。艦のない区画・戦争していない相手は 1000', () => {
    const w = seaWorld();
    setWar(w, 1, 2);
    ship(w, 1, 'battleship', at(w, 55, 5));
    ship(w, 1, 'battleship', at(w, 56, 5));
    ship(w, 2, 'destroyer', at(w, 60, 10));
    ship(w, 2, 'destroyer', at(w, 61, 10));
    const z = zoneOf(w, 55, 5);
    expect(seaControl(w, z, 1)).toBe(1000);
    expect(seaControl(w, z, 2)).toBe(0);
    expect(seaPower(w, z, 2)).toEqual({ mine: 6, theirs: 20, control: 0 });
    expect(seaPower(w, z, 1)).toEqual({ mine: 20, theirs: 6, control: 1000 });
    // 艦のいない区画
    expect(seaControl(w, zoneOf(w, 35, 40), 2)).toBe(1000);
    // 兵力の割合をかける: 戦艦 2 が 30% → 6 点 対 6 点 → 0
    for (const x of b2(w).ships) if (x.country === 1) x.strength = 30000;
    w.tick++;
    expect(seaPower(w, z, 1)).toEqual({ mine: 6, theirs: 6, control: 0 });
    // 退いている艦は数えない
    for (const x of b2(w).ships) if (x.country === 2) x.retreating = true;
    w.tick++;
    expect(seaControl(w, z, 1)).toBe(1000);
    // 戦争していない国の艦は数えない
    const v = seaWorld();
    ship(v, 2, 'battleship', at(v, 55, 5));
    expect(seaControl(v, zoneOf(v, 55, 5), 1)).toBe(1000);
  });

  it('(2) 潜水艦 4 だけの国は相手の制海を下げるが、自分の制海は 1000 まで行かない (自分には半分)', () => {
    const w = seaWorld();
    setWar(w, 1, 2);
    const z = zoneOf(w, 55, 5);
    ship(w, 1, 'destroyer', at(w, 55, 5)); // 3 点
    expect(seaControl(w, z, 1)).toBe(1000);
    for (let i = 0; i < 4; i++) ship(w, 2, 'submarine', at(w, 60, 10)); // 相手には 8 点、自分には 4 点
    expect(seaControl(w, z, 1)).toBe(0); // 3 ÷ 8
    expect(seaControl(w, z, 2)).toBe(333); // 4 ÷ 3 = 1.333 → 333
    expect(seaPower(w, z, 2)).toEqual({ mine: 4, theirs: 3, control: 333 });
    // 半分でなければ 8 ÷ 3 で 1000 になるところ
  });

  it('同じ敵と戦争している同盟国の力を足す。空 (任務の航空団 × 制空) と沿岸砲台も数える', () => {
    const w = seaWorld();
    const cap3 = at(w, 10, 40);
    w.map.hex.owner[cap3] = 3;
    w.map.hex.controller[cap3] = 3;
    w.countries.push(country(3, cap3));
    setWar(w, 1, 2);
    const z = zoneOf(w, 55, 5);
    ship(w, 1, 'destroyer', at(w, 55, 5)); // 3
    ship(w, 3, 'heavyCruiser', at(w, 57, 5)); // 6
    ship(w, 2, 'battleship', at(w, 60, 10)); // 10
    expect(seaControl(w, z, 1)).toBe(0);
    signTreaty(w, 1, 3, 'alliance', [{ kind: 'alliance' }], -1, null, null);
    w.tick++;
    expect(seaControl(w, z, 1)).toBe(0); // 同盟でも国 2 と戦争していなければ足さない
    w.countries[3].atWarWith = [2];
    w.countries[2].atWarWith = [1, 3];
    w.tick++;
    expect(seaPower(w, z, 1)).toEqual({ mine: 9, theirs: 10, control: 0 });
    // 戦術爆撃機 (3 点) が任務でこの区画に。相手の戦闘機がいないので制空 1000 → +3 → 12 ÷ 10 = 200
    const s = b2(w);
    const tb: Wing = {
      id: s.nextId++,
      country: 1,
      type: unitTypeByKey.tacBomber.id,
      base: at(w, 20, 12),
      carrier: -1,
      strength: 100000,
      mission: { kind: 'naval', zone: z, hex: at(w, 60, 10) },
      resting: false,
      exp: 100,
    };
    s.wings.push(tb);
    expect(seaPower(w, z, 1)).toEqual({ mine: 12, theirs: 10, control: 200 });
    // 沿岸砲台 (この区画の国 2 の海岸。2 点): 国 2 の側が 12 → 12 ÷ 12 = 0
    const coastal = at(w, 70, 6);
    const hx = w.map.hex;
    hx.fort[coastal] = FORTS.findIndex((f) => f?.key === 'coastal');
    hx.fortHp[coastal] = 1000;
    w.tick++;
    expect(seaPower(w, z, 1)).toEqual({ mine: 12, theirs: 12, control: 0 });
    expect(seaPower(w, z, 2)).toEqual({ mine: 12, theirs: 12, control: 0 });
  });

  it('画面へ: viewer の艦か力のある区画と、見えている相手の艦の区画 (区画の番号の順)', () => {
    const w = seaWorld();
    setWar(w, 1, 2);
    ship(w, 1, 'battleship', at(w, 55, 5));
    ship(w, 2, 'destroyer', at(w, 60, 10));
    ship(w, 2, 'submarine', at(w, 35, 40));
    expect(seaZonesView(w, 1)).toEqual(
      [
        { zone: zoneOf(w, 55, 5), mine: 10, theirs: 3, control: 1000 },
        { zone: zoneOf(w, 35, 40), mine: 0, theirs: 2, control: 0 },
      ].sort((a, b) => a.zone - b.zone),
    );
    // 霧: 見えていない相手の艦の区画は出さない
    expect(seaZonesView(w, 1, (x) => x.hex !== at(w, 35, 40))).toEqual([
      { zone: zoneOf(w, 55, 5), mine: 10, theirs: 3, control: 1000 },
    ]);
  });
});

describe('制海権 (S6-01): 効き目', () => {
  it('(3) 制海 0 の区画を通る海の道は切れ、補給が届かない。制海 250 なら半分。自国の艦で戻る', () => {
    const w = seaWorld();
    setWar(w, 1, 2);
    seaLanesDay(w, 1);
    exclaveDay(w, 1);
    expect(w.countries[1].exclave).toBeUndefined();
    const island = at(w, 50, 20);
    computeSupply(w, 1);
    expect(w.supply[island]).toBeGreaterThan(25);
    const l = w.countries[1].seaLanes!.find((x) => x.partner === 1)!;
    const path = lanePath(w, l.from, l.to)!;
    // 線の通る区画の、線から 3 マス以上はなれた海に相手の戦艦 (線の 1 マス以内の艦の決まりでは細らない)
    const z = chunkOf(path[path.length >> 1]);
    let far = -1;
    for (let i = 0; i < 625 && far < 0; i++) {
      const h = (z << 10) + i;
      if (w.map.hex.terrain[h] === TERRAIN.deepSea && path.every((x) => distance(w.map, x, h) >= 3)) far = h;
    }
    expect(far).toBeGreaterThan(0);
    ship(w, 2, 'battleship', far);
    const t = laneThreat(w, 1, l);
    expect(t.threats).toEqual([]);
    expect(t.control).toBe(0);
    expect(t.strength).toBe(0);
    exclaveDay(w, 1);
    expect(w.countries[1].exclave).toContain(island);
    computeSupply(w, 1);
    expect(w.supply[island]).toBe(25); // 届かない
    // 自国の戦艦 (10 点) + 兵力 83% の駆逐艦 (2.5 点) = 12.5 点 対 10 点 → 制海 250 → 太さ × 500 ÷ 1000
    ship(w, 1, 'battleship', far);
    ship(w, 1, 'destroyer', far, 83334); // 2.5 点 (切り捨て 2500)
    expect(seaControl(w, z, 1)).toBe(250);
    expect(laneStrength(w, 1, l)).toBe(500);
    // 戦艦をもう 1 隻: 制海 1000 → 細らない
    ship(w, 1, 'battleship', far);
    expect(laneStrength(w, 1, l)).toBe(1000);
    exclaveDay(w, 1);
    expect(w.countries[1].exclave).toBeUndefined();
  });

  it('(3) 運ぶ形の補給: 制海 0 の区画を通る線では島の部隊に届かない', () => {
    const run = (cut: boolean) => {
      const w = seaWorld();
      w.logistics = true;
      const s = w.countries[1].stock;
      for (const k of ['food', 'oil', 'ammo', 'money', 'iron', 'manpower']) s[k] = 1_000_000_000;
      setWar(w, 1, 2);
      w.map.hex.site[w.countries[1].capital] = 0;
      w.countries[1].capital = at(w, 29, 12);
      w.map.hex.site[at(w, 29, 12)] = 3;
      prepareWorld(w);
      const u = addUnit(w, 1, 'infantry', at(w, 50, 20), { order: { kind: 'hold' } });
      u.carry = { food: 0, fuel: 0, ammo: 0 };
      if (cut) {
        seaLanesDay(w, 1);
        const l = w.countries[1].seaLanes!.find((x) => x.partner === 1)!;
        const path = lanePath(w, l.from, l.to)!;
        const z = chunkOf(path[0]);
        for (let i = 0; i < 625; i++) {
          const h = (z << 10) + i;
          if (w.map.hex.terrain[h] === TERRAIN.deepSea && path.every((x) => distance(w.map, x, h) >= 3)) {
            ship(w, 2, 'destroyer', h);
            break;
          }
        }
      }
      for (let t = 0; t < 5 * 24; t++) step(w);
      return w.units.get(u.id)!;
    };
    expect(run(false).supplyFood).toBe(1000);
    const cut = run(true);
    expect(cut.supplyFood).toBe(0);
    expect(cut.carry!.food).toBe(0);
  });

  it('(4) 制海 250 の浅い海からの上陸の命令は断られる。300 以上なら通る', () => {
    const w = seaWorld();
    setWar(w, 1, 2);
    prepareWorld(w);
    const spot = at(w, 69, 12);
    const target = at(w, 70, 12);
    const cv = ship(w, 1, 'convoy', spot);
    load(cv, [addUnit(w, 1, 'infantry', spot)]);
    ship(w, 1, 'battleship', at(w, 60, 5)); // 10 点
    const cr = ship(w, 2, 'carrier', at(w, 55, 20)); // 8 点 → 10 ÷ 8 = 1.25 → 250
    expect(seaControl(w, chunkOf(spot), 1)).toBe(250);
    expect(orderLand(w, 1, cv.id, target)).toMatch(/制海 250/);
    expect(w.units.get(cv.cargo[0])!.order.kind).toBe('idle');
    // 命令の形 (landShip) でも断られる
    const r = step(w, [
      { country: 1, seq: 1, cmd: { kind: 'landShip', shipId: cv.id, target } } as CommandEnvelope,
    ]);
    expect(r.rejected.length).toBe(1);
    // 相手の空母が退くと 1000 → 通る
    cr.retreating = true;
    expect(orderLand(w, 1, cv.id, target)).toBeNull();
  });

  it('上陸の攻めの倍率: 制海 300 で 0.4・500 で 0.5・1000 で 0.75 (その間はまっすぐ、300 未満は 0.4)', () => {
    expect([0, 299, 300, 400, 500, 750, 1000].map(landingMul)).toEqual([400, 400, 400, 450, 500, 625, 750]);
  });

  it('艦砲射撃: 戦艦 20・重巡洋艦 10・軽巡洋艦 5。制海 500 以上で全部、300〜499 で半分、300 未満で 0', () => {
    const run = (enemy: string[], mine = 'battleship') => {
      const w = seaWorld();
      setWar(w, 1, 2);
      const b: Battle = {
        id: 1,
        hex: at(w, 70, 12),
        attacker: 1,
        defender: 2,
        startTick: 0,
        amphibious: false,
      };
      ship(w, 1, mine, at(w, 69, 12));
      for (const k of enemy) ship(w, 2, k, at(w, 55, 20));
      return shoreBombard(w, b, 1, 0);
    };
    expect(run([])).toBe(20_000);
    expect(run([], 'heavyCruiser')).toBe(10_000);
    expect(run([], 'lightCruiser')).toBe(5_000);
    expect(run(['destroyer', 'destroyer'])).toBe(20_000); // 10 ÷ 6 → 666
    expect(run(['destroyer', 'lightCruiser'])).toBe(10_000); // 10 ÷ 7 → 428 → 半分
    expect(run(['carrier'])).toBe(0); // 10 ÷ 8 → 250
  });

  it('輸送: 部隊を載せた船団は制海 200 未満の区画へ動けない (空の船団は通れるが速さ半分)。入っている区画で下がったら港へ戻る', () => {
    const w = seaWorld();
    setWar(w, 1, 2);
    prepareWorld(w);
    const from = at(w, 31, 12);
    const to = at(w, 60, 12);
    const cv = ship(w, 1, 'convoy', from);
    load(cv, [addUnit(w, 1, 'infantry', from)]);
    ship(w, 2, 'submarine', at(w, 62, 3)); // 区画 (2, 0) の制海 0
    const r = orderShipMove(w, 1, [cv.id], to);
    expect(r).toHaveLength(1);
    expect(r[0].reason).toMatch(/制海 200 未満/);
    // 空の船団は通れる
    const empty = ship(w, 1, 'convoy', from);
    expect(orderShipMove(w, 1, [empty.id], to)).toEqual([]);
    // 空の船団の速さ: 制海 0 の区画では半分
    const speedIn = (inLow: boolean) => {
      const v = seaWorld();
      setWar(v, 1, 2);
      prepareWorld(v);
      const h0 = at(v, 58, 12);
      const e = ship(v, 1, 'convoy', h0);
      if (inLow) ship(v, 2, 'submarine', at(v, 62, 3));
      orderShipMove(v, 1, [e.id], at(v, 31, 12));
      const n = e.path.length;
      step(v);
      return (n - e.path.length) * 1000 + e.moveProgress; // 1 刻みの進み ×1000 マス
    };
    expect(speedIn(false)).toBe(7500); // 速さ 30 × 6 ÷ 24 (11/19 倍率 3 → 6)
    expect(speedIn(true)).toBe(3750);
    // 載せた船団がいる区画に相手の潜水艦が来た → いちばん近い自国の港へ
    const v = seaWorld();
    setWar(v, 1, 2);
    prepareWorld(v);
    const c2 = ship(v, 1, 'convoy', at(v, 45, 12));
    load(c2, [addUnit(v, 1, 'infantry', at(v, 45, 12))]);
    step(v);
    expect(c2.order.kind).toBe('idle');
    ship(v, 2, 'submarine', at(v, 40, 3));
    step(v);
    expect(c2.order.kind).toBe('port');
  });
});

describe('制海権 (S6-01): 同じ命令から同じ指紋 (制海は保存に入れない)', () => {
  const scenario = () => {
    const w = seaWorld();
    setWar(w, 1, 2);
    prepareWorld(w);
    ship(w, 1, 'battleship', at(w, 60, 8));
    ship(w, 1, 'heavyCruiser', at(w, 66, 12));
    const cv = ship(w, 1, 'convoy', at(w, 69, 12));
    load(cv, [addUnit(w, 1, 'infantry', at(w, 69, 12)), addUnit(w, 1, 'infantry', at(w, 69, 12))]);
    ship(w, 2, 'destroyer', at(w, 40, 40));
    ship(w, 2, 'submarine', at(w, 45, 30));
    addUnit(w, 2, 'infantry', at(w, 70, 12));
    seaLanesDay(w, 1);
    const cmds: CommandEnvelope[] = [
      { country: 1, seq: 1, cmd: { kind: 'landShip', shipId: cv.id, target: at(w, 70, 12) } },
      { country: 2, seq: 1, cmd: { kind: 'shipMove', shipIds: [4], target: at(w, 58, 10) } },
    ] as CommandEnvelope[];
    return { w, cmds };
  };
  it('同じ世界と命令 → 同じ指紋。途中で保存して読み直しても同じ', () => {
    const a = scenario();
    const b = scenario();
    for (let t = 0; t < 72; t++) {
      step(a.w, t === 0 ? a.cmds : []);
      step(b.w, t === 0 ? b.cmds : []);
      // 画面の呼び出し (刻みのあいだ) は結果を変えない
      seaZonesView(b.w, 1);
      if (t === 30) b.w = deserialize(serialize(b.w));
    }
    expect(a.w.battles.length + a.w.log.filter((e) => e.kind === 'landing').length).toBeGreaterThan(0);
    expect(stateHash(b.w)).toBe(stateHash(a.w));
  });
});
