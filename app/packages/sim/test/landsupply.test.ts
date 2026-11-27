// 囲まれた飛び地への補給 (11/16 ユーザー「海のない飛び地にも本土から補給を」→「両方」):
// (1) 補給の道すじが同盟国・通行の許可をくれた国のマスを通る (2) 自国の空港どうしの空の道 (airlanes.ts)
import { describe, expect, it } from 'vitest';
import { stage2Tables, unitTypeByKey } from '@game/data';
import {
  SITE,
  airLaneMul,
  airLaneThreat,
  airLanesDay,
  airLanesView,
  airportHexes,
  b2,
  buildingId,
  chunkOf,
  computeSupply,
  deserialize,
  exclaveDay,
  serialize,
  signTreaty,
  stateHash,
  step,
  TICKS_PER_DAY,
  type AirMissionKind,
  type World,
} from '../src/index';
import { addUnit, country, hexAt, prepareWorld, setWar, testWorld } from './helpers';

/**
 * 国 1 = 列 0〜29 (首都 (2, 12))。国 3 = 行 20 の列 30〜39 の細い道 (首都 (30, 20))。
 * 国 4 = 列 30〜69 のほか (首都 (60, 40))。国 1 の飛び地 = 列 40〜44・行 18〜22 (25 マス。国 3 の道の先で、まわりは国 4)。国 2 = 列 70〜99
 */
function landWorld(): World {
  const w = testWorld();
  const hx = w.map.hex;
  for (let y = 0; y < w.map.height; y++)
    for (let x = 30; x < 70; x++) {
      const h = hexAt(w.map, x, y);
      const ex = x >= 40 && x <= 44 && y >= 18 && y <= 22;
      const road = y === 20 && x < 40;
      const o = ex ? 1 : road ? 3 : 4;
      hx.owner[h] = o;
      hx.controller[h] = o;
    }
  const c3 = hexAt(w.map, 30, 20);
  const c4 = hexAt(w.map, 60, 40);
  hx.site[c3] = SITE.capital;
  hx.site[c4] = SITE.capital;
  w.countries.push(country(3, c3), country(4, c4));
  return w;
}
const exHex = (w: World) => hexAt(w.map, 42, 20);
const roadHex = (w: World) => hexAt(w.map, 35, 20);

function airport(w: World, origin: number): number[] {
  const hs = airportHexes(w, origin, 0);
  for (const h of hs) w.map.hex.building[h] = buildingId('airport');
  w.bigBuildings.push({ key: 'airport', hex: origin, rot: 0 });
  w.bigBuildings.sort((a, b) => a.hex - b.hex);
  return hs;
}
const exAir = (w: World) => hexAt(w.map, 41, 20);
const mainAir = (w: World) => hexAt(w.map, 10, 10);

function wing(w: World, c: number, key: string, kind: AirMissionKind, hex: number, base = -1): void {
  const s = b2(w);
  s.wings.push({
    id: s.nextId++,
    country: c,
    type: unitTypeByKey[key].id,
    base,
    carrier: -1,
    strength: 100000,
    mission: { kind, zone: chunkOf(hex), hex },
    resting: false,
    exp: 100,
  });
}

const supplyAt = (w: World, h: number) => {
  computeSupply(w, 1);
  return w.supply[h];
};

describe('囲まれた飛び地: 同盟国・通行の許可の陸を通る補給', () => {
  it('はじめは囲まれた (25)。同盟を結ぶと国 3 の道を通って本土から届く。道の上の部隊にも届く', () => {
    const w = landWorld();
    expect(supplyAt(w, exHex(w))).toBe(25);
    signTreaty(w, 1, 3, 'alliance', [{ kind: 'alliance' }], -1, null, null);
    expect(supplyAt(w, exHex(w))).toBeGreaterThan(25);
    const u = addUnit(w, 1, 'infantry', roadHex(w));
    computeSupply(w, 1);
    expect(u.supplyFood).toBeGreaterThan(250);
    // 出発点は自国の物だけ (同盟国の首都からは出ない): 国 3 の首都のとなりでも、本土からの重さで決まる
    expect(w.supply[exHex(w)]).toBeLessThan(100);
    // 国 4 (同盟でない) のマスは通らない: 国 4 の土地にいる部隊は届かない
    const v = addUnit(w, 1, 'infantry', hexAt(w.map, 35, 30));
    computeSupply(w, 1);
    expect(v.supplyFood).toBe(250);
  });

  it('通行の許可をもらうと届き、許可が切れた刻みに止まる。こちらが許可を出しただけでは届かない', () => {
    const w = landWorld();
    signTreaty(w, 1, 3, 'passage', [{ kind: 'passage', grantor: 1 }], 30, null, null);
    expect(supplyAt(w, exHex(w))).toBe(25);
    const t = signTreaty(w, 1, 3, 'passage', [{ kind: 'passage', grantor: 3 }], 30, null, null);
    expect(supplyAt(w, exHex(w))).toBeGreaterThan(25);
    w.tick = t.end - 1;
    expect(supplyAt(w, exHex(w))).toBeGreaterThan(25);
    w.tick = t.end;
    expect(supplyAt(w, exHex(w))).toBe(25);
  });

  it('戦争している相手の陸の部隊がいるマスは通らない (戦争していない国の部隊は止めない)', () => {
    const w = landWorld();
    signTreaty(w, 1, 3, 'alliance', [{ kind: 'alliance' }], -1, null, null);
    addUnit(w, 4, 'infantry', roadHex(w));
    expect(supplyAt(w, exHex(w))).toBeGreaterThan(25);
    setWar(w, 1, 2);
    addUnit(w, 2, 'infantry', hexAt(w.map, 36, 20));
    expect(supplyAt(w, exHex(w))).toBe(25);
  });

  it('同盟国と戦争になると通らない', () => {
    const w = landWorld();
    signTreaty(w, 1, 3, 'alliance', [{ kind: 'alliance' }], -1, null, null);
    expect(supplyAt(w, exHex(w))).toBeGreaterThan(25);
    setWar(w, 1, 3);
    expect(supplyAt(w, exHex(w))).toBe(25);
  });

  it('飛び地のしるし (exclaveDay) は今のまま: 同盟国の陸でつながっても飛び地', () => {
    const w = landWorld();
    signTreaty(w, 1, 3, 'alliance', [{ kind: 'alliance' }], -1, null, null);
    exclaveDay(w, 1);
    expect(w.countries[1].exclave).toHaveLength(25);
  });

  it('運ぶ形の補給: 同盟国の道を通って飛び地の町の拠点へ運び、部隊に届く', () => {
    const run = (ally: boolean) => {
      const w = landWorld();
      w.logistics = true;
      w.map.hex.site[exHex(w)] = SITE.town;
      const s = w.countries[1].stock;
      for (const k of ['food', 'oil', 'ammo', 'money', 'iron', 'manpower']) s[k] = 1_000_000_000;
      if (ally) signTreaty(w, 1, 3, 'alliance', [{ kind: 'alliance' }], -1, null, null);
      prepareWorld(w);
      const u = addUnit(w, 1, 'infantry', hexAt(w.map, 43, 21), { order: { kind: 'hold' } });
      u.carry = { food: 0, fuel: 0, ammo: 0 };
      for (let t = 0; t < 5 * TICKS_PER_DAY; t++) step(w);
      return w.units.get(u.id)!;
    };
    const cut = run(false);
    expect(cut.supplyFood).toBe(0);
    const ok = run(true);
    expect(ok.supplyFood).toBe(1000);
    expect(ok.carry!.food).toBeGreaterThan(0);
  });
});

describe('城門は同盟国の補給を通す (GAME_RULES 6 章「城門」: 城門のマスは持ち主・同盟国の補給だけ通る)', () => {
  const fortId = (k: string) => stage2Tables.forts.find((f) => f.key === k)!.id;
  /** 国 3 の道 (35, 20) を城門 (gate = false なら防壁) にする。free = 無主地にして国 3 が建てた物にする */
  function gated(gate: boolean, free = false): World {
    const w = landWorld();
    const hx = w.map.hex;
    const h = roadHex(w);
    hx.fort[h] = fortId(gate ? 'gate' : 'wall');
    hx.fortHp[h] = 15000;
    if (free) {
      // 道の列 30〜39 を全部無主地にする (無主地は誰の補給も通る)。城門だけ国 3 の物
      for (let x = 30; x < 40; x++) {
        const j = hexAt(w.map, x, 20);
        hx.owner[j] = 0;
        hx.controller[j] = 0;
      }
      w.freeForts = { [h]: 3 };
    }
    return w;
  }

  it('同盟国の城門を通って届く。同じ所が防壁なら同盟国でも通らない', () => {
    const g = gated(true);
    expect(supplyAt(g, exHex(g))).toBe(25);
    signTreaty(g, 1, 3, 'alliance', [{ kind: 'alliance' }], -1, null, null);
    expect(supplyAt(g, exHex(g))).toBeGreaterThan(25);
    const wl = gated(false);
    signTreaty(wl, 1, 3, 'alliance', [{ kind: 'alliance' }], -1, null, null);
    expect(supplyAt(wl, exHex(wl))).toBe(25);
  });

  it('通行の許可をくれた国の城門も通る', () => {
    const w = gated(true);
    signTreaty(w, 1, 3, 'passage', [{ kind: 'passage', grantor: 3 }], 30, null, null);
    expect(supplyAt(w, exHex(w))).toBeGreaterThan(25);
  });

  it('無主地の城門: 建てた国の同盟国は通り、戦争の相手・何もない国は通らない。無主地の防壁は同盟国も通らない', () => {
    const none = gated(true, true);
    expect(supplyAt(none, exHex(none))).toBe(25);
    const war = gated(true, true);
    setWar(war, 1, 3);
    expect(supplyAt(war, exHex(war))).toBe(25);
    const ally = gated(true, true);
    signTreaty(ally, 1, 3, 'alliance', [{ kind: 'alliance' }], -1, null, null);
    expect(supplyAt(ally, exHex(ally))).toBeGreaterThan(25);
    const wl = gated(false, true);
    signTreaty(wl, 1, 3, 'alliance', [{ kind: 'alliance' }], -1, null, null);
    expect(supplyAt(wl, exHex(wl))).toBe(25);
  });

  it('運ぶ形の補給も同じ: 同盟国の城門を通って飛び地の拠点へ運ぶ。防壁なら届かない', () => {
    const run = (gate: boolean) => {
      const w = gated(gate);
      w.logistics = true;
      w.map.hex.site[exHex(w)] = SITE.town;
      const s = w.countries[1].stock;
      for (const k of ['food', 'oil', 'ammo', 'money', 'iron', 'manpower']) s[k] = 1_000_000_000;
      signTreaty(w, 1, 3, 'alliance', [{ kind: 'alliance' }], -1, null, null);
      prepareWorld(w);
      const u = addUnit(w, 1, 'infantry', hexAt(w.map, 43, 21), { order: { kind: 'hold' } });
      u.carry = { food: 0, fuel: 0, ammo: 0 };
      for (let t = 0; t < 5 * TICKS_PER_DAY; t++) step(w);
      return w.units.get(u.id)!;
    };
    expect(run(true).supplyFood).toBe(1000);
    expect(run(false).supplyFood).toBe(0);
  });
});

describe('空の道 (自国の空港どうし)', () => {
  it('本土と飛び地の両方に使える空港があると線ができ、補給が届く。壊れる・取られると切れる', () => {
    const w = landWorld();
    const exHs = airport(w, exAir(w));
    airLanesDay(w, 1);
    expect(w.countries[1].airLanes).toBeUndefined(); // 本土に空港がない
    airport(w, mainAir(w));
    airLanesDay(w, 1);
    expect(w.countries[1].airLanes).toEqual([{ from: exAir(w), to: mainAir(w) }]);
    const sup = supplyAt(w, exHex(w));
    expect(sup).toBeGreaterThan(25);
    expect(sup).toBeLessThanOrEqual(85); // 積み下ろし 20
    // 飛び地の空港が全部壊れた (線はまだあるが太さ 0)
    for (const h of exHs) w.map.hex.buildingDamage[h] = 100;
    expect(airLaneThreat(w, 1, w.countries[1].airLanes![0])).toMatchObject({ strength: 0, broken: true });
    expect(supplyAt(w, exHex(w))).toBe(25);
    airLanesDay(w, 1);
    expect(w.countries[1].airLanes).toBeUndefined();
    for (const h of exHs) w.map.hex.buildingDamage[h] = 0;
    airLanesDay(w, 1);
    expect(supplyAt(w, exHex(w))).toBeGreaterThan(25);
    // 本土の空港の 1 マスを敵が支配
    w.map.hex.controller[airportHexes(w, mainAir(w), 0)[1]] = 2;
    expect(supplyAt(w, exHex(w))).toBe(25);
  });

  it('敵の制空: 500 以上はふつう、300〜500 は細い、300 未満で切れる', () => {
    expect([
      airLaneMul(1000),
      airLaneMul(500),
      airLaneMul(400),
      airLaneMul(300),
      airLaneMul(299),
      airLaneMul(0),
    ]).toEqual([1000, 1000, 750, 500, 0, 0]);
    const w = landWorld();
    setWar(w, 1, 2);
    airport(w, exAir(w));
    airport(w, mainAir(w));
    airLanesDay(w, 1);
    const l = w.countries[1].airLanes![0];
    const full = supplyAt(w, exHex(w));
    expect(full).toBeGreaterThan(25);
    // 飛び地の空港の空域に敵の戦闘機 10
    for (let i = 0; i < 10; i++) wing(w, 2, 'fighter', 'superiority', exAir(w));
    expect(airLaneThreat(w, 1, l)).toMatchObject({ strength: 0, control: 0, broken: false });
    expect(supplyAt(w, exHex(w))).toBe(25);
    // 自国の戦闘機 14 (制空 400): 細いがつながる
    for (let i = 0; i < 14; i++) wing(w, 1, 'fighter', 'superiority', exAir(w));
    expect(airLaneThreat(w, 1, l)).toMatchObject({ strength: 750, control: 400 });
    const thin = supplyAt(w, exHex(w));
    expect(thin).toBeGreaterThan(25);
    expect(thin).toBeLessThanOrEqual(full);
    // 画面へ: 自国の線は制空も出す。ほかの国からは見えている空港の線だけ
    const v = airLanesView(w, 1);
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({
      owner: 1,
      from: exAir(w),
      to: mainAir(w),
      strength: 750,
      control: 400,
      broken: false,
    });
    expect(airLanesView(w, 2, () => false)).toEqual([]);
    expect(airLanesView(w, 2, () => true)[0].control).toBeUndefined();
  });

  it('運ぶ形の補給: 空港が拠点になり、線で運ぶ。敵の制空で切れると届かない', () => {
    const run = (enemyAir: boolean) => {
      const w = landWorld();
      w.logistics = true;
      setWar(w, 1, 2);
      const s = w.countries[1].stock;
      for (const k of ['food', 'oil', 'ammo', 'money', 'iron', 'manpower']) s[k] = 1_000_000_000;
      airport(w, exAir(w));
      airport(w, mainAir(w));
      if (enemyAir) {
        // 敵の戦闘機 5 (基地は国 2 の空港。燃料がないと飛べない日があるので燃料とお金を足す)
        const base = hexAt(w.map, 85, 12);
        airport(w, base);
        w.countries[2].stock.oil = 1_000_000_000;
        w.countries[2].stock.money = 1_000_000_000;
        for (let i = 0; i < 5; i++) wing(w, 2, 'fighter', 'superiority', exAir(w), base);
      }
      prepareWorld(w);
      const u = addUnit(w, 1, 'infantry', hexAt(w.map, 43, 21), { order: { kind: 'hold' } });
      u.carry = { food: 0, fuel: 0, ammo: 0 };
      for (let t = 0; t < 5 * TICKS_PER_DAY; t++) step(w);
      return { w, u: w.units.get(u.id)! };
    };
    const ok = run(false);
    expect(ok.w.countries[1].airLanes).toHaveLength(1);
    expect(ok.w.depots.some((d) => d.country === 1 && d.hex === exAir(ok.w))).toBe(true);
    expect(ok.u.supplyFood).toBe(1000);
    const cut = run(true);
    expect(cut.u.carry!.food).toBe(0);
  });
});

describe('指紋と保存', () => {
  it('止めた試験の世界の指紋は前と同じ。空の道のない世界は airLanes を持たない', () => {
    const w = testWorld();
    expect(stateHash(w)).toBe('15261519');
    prepareWorld(w);
    for (let t = 0; t < 2 * TICKS_PER_DAY; t++) step(w);
    expect(w.countries[1].airLanes).toBeUndefined();
  });

  it('同じ命令から同じ指紋。保存して読み直しても同じ線・同じ指紋で、続けても同じ', () => {
    const make = () => {
      const w = landWorld();
      setWar(w, 1, 2);
      signTreaty(w, 1, 3, 'alliance', [{ kind: 'alliance' }], -1, null, null);
      airport(w, exAir(w));
      airport(w, mainAir(w));
      prepareWorld(w);
      addUnit(w, 1, 'infantry', exHex(w), { order: { kind: 'hold' } });
      const base2 = hexAt(w.map, 85, 12);
      airport(w, base2);
      for (const c of [1, 2]) {
        w.countries[c].stock.oil = 1_000_000_000;
        w.countries[c].stock.money = 1_000_000_000;
      }
      for (let i = 0; i < 3; i++) wing(w, 2, 'fighter', 'superiority', exAir(w), base2);
      for (let i = 0; i < 4; i++) wing(w, 1, 'fighter', 'superiority', exAir(w), mainAir(w));
      return w;
    };
    const a = make();
    const b = make();
    for (let t = 0; t < 3 * TICKS_PER_DAY; t++) {
      step(a);
      step(b);
    }
    expect(a.countries[1].airLanes).toHaveLength(1);
    expect(b2(a).wings.filter((x) => x.strength > 0)).toHaveLength(7);
    expect(stateHash(a)).toBe(stateHash(b));
    const back = deserialize(serialize(a));
    expect(back.countries[1].airLanes).toEqual(a.countries[1].airLanes);
    expect(stateHash(back)).toBe(stateHash(a));
    for (let t = 0; t < 2 * TICKS_PER_DAY; t++) {
      step(a);
      step(back);
    }
    expect(stateHash(back)).toBe(stateHash(a));
  });
});
