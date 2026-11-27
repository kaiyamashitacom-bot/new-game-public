// 城門 (23:1x ユーザーの決定、GAME_RULES 6 章「城門」、TO_DEV_SIM 23:13。検証部 FRT-12)
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { stage2Tables } from '@game/data';
import {
  SITE,
  canBuildFort,
  computeSupply,
  hexAt,
  planBuildMany,
  planPath,
  stateHash,
  step,
  type World,
  setBuildDaysMul,
} from '../src/index';
import { addUnit, prepareWorld, setWar, testWorld } from './helpers';

const fortId = (k: string) => stage2Tables.forts.find((f) => f.key === k)!.id;
const HP = 15000; // 耐久 1,500 × 10
const WALL_X = 30;
const GATE_Y = 22; // 首都 (2, 12) の行から離して、城門まで回る道を長くする

/** 国 1 の中の列 30 を上から下まで防壁にし、(30, 22) を城門にする (gate = false なら全部壁) */
function walled(gate = true): World {
  const w = testWorld();
  const hx = w.map.hex;
  for (let y = 0; y < w.map.height; y++) {
    const h = hexAt(w.map, WALL_X, y);
    hx.fort[h] = fortId(gate && y === GATE_Y ? 'gate' : 'wall');
    hx.fortHp[h] = HP;
  }
  w.countries[1].stock.money = 1_000_000_000;
  w.countries[1].stock.iron = 100_000_000;
  prepareWorld(w);
  return w;
}
const runDays = (w: World, n: number) => {
  for (let t = 0; t < 24 * n; t++) step(w);
};
const col = (w: World, h: number) => {
  // hexAt の逆 (列)。testWorld は区画 4 × 2 なので、マスの番号から列を探す
  for (let y = 0; y < w.map.height; y++)
    for (let x = 0; x < w.map.width; x++) if (hexAt(w.map, x, y) === h) return { x, y };
  return { x: -1, y: -1 };
};

// 表の日数そのものを確かめるので、建設の日数の倍率 (11/13 ユーザー「1/20」) は 1 にして回す
beforeAll(() => setBuildDaysMul(1000));
afterAll(() => setBuildDaysMul());

describe('城門 (FRT-12)', () => {
  it('(1) 持ち主の部隊は壁の線を城門からしか越えない。壁のマスに入ったら、出られるのは入ってきたマスと となりの城門だけ', () => {
    const w = walled();
    const from = hexAt(w.map, 27, 4);
    const to = hexAt(w.map, 34, 4);
    const u = addUnit(w, 1, 'infantry', from);
    const p = planPath(w, u, to, false)!;
    const onWall = p.filter((h) => col(w, h).x === WALL_X);
    expect(onWall).toEqual([hexAt(w.map, WALL_X, GATE_Y)]);
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'move', unitIds: [u.id], target: to } }]);
    const seen = new Set<number>();
    for (let t = 0; t < 24 * 40 && u.hex !== to; t++) {
      step(w);
      seen.add(u.hex);
    }
    expect(u.hex).toBe(to);
    expect([...seen].filter((h) => col(w, h).x === WALL_X)).toEqual([hexAt(w.map, WALL_X, GATE_Y)]);

    // 壁のマス (30, 4) に入った部隊: 向こう側 (31, 4) へは出られず、入ってきた (29, 4) へ戻る道になる
    const v = addUnit(w, 1, 'infantry', hexAt(w.map, 29, 4));
    const wallHex = hexAt(w.map, WALL_X, 4);
    step(w, [{ country: 1, seq: 2, cmd: { kind: 'move', unitIds: [v.id], target: wallHex } }]);
    for (let t = 0; t < 24 * 5 && v.hex !== wallHex; t++) step(w);
    expect(v.hex).toBe(wallHex);
    expect(v.wallEntry).toBe(hexAt(w.map, 29, 4));
    const out = planPath(w, v, hexAt(w.map, 31, 4), false)!;
    expect(out[0]).toBe(hexAt(w.map, 29, 4));
    // 道を無理に渡しても、壁から向こうへは出ない
    v.order = { kind: 'move', target: hexAt(w.map, 31, 4) };
    v.path = [hexAt(w.map, 31, 4)];
    runDays(w, 2);
    expect(v.hex).toBe(wallHex);
    expect(v.order.kind).toBe('idle');
  });

  it('(2) 敵は城門の耐久が 0 になるまで入れない (攻撃の命令なら門を削る)。壊れた城門は誰でも通れる穴', () => {
    // 列 49 (国 1 の東の端) を壁にし、(49, 12) を城門に。国 2 と戦争
    const w = testWorld();
    const hx = w.map.hex;
    for (let y = 0; y < w.map.height; y++) {
      const h = hexAt(w.map, 49, y);
      hx.fort[h] = fortId(y === GATE_Y ? 'gate' : 'wall');
      hx.fortHp[h] = HP;
    }
    for (const c of [w.countries[1], w.countries[2]]) c.stock.money = 1_000_000_000;
    setWar(w, 1, 2);
    prepareWorld(w);
    const gate = hexAt(w.map, 49, GATE_Y);
    const e = addUnit(w, 2, 'infantry', hexAt(w.map, 50, GATE_Y));
    step(w, [{ country: 2, seq: 1, cmd: { kind: 'move', unitIds: [e.id], target: gate } }]);
    runDays(w, 2);
    expect(e.hex).toBe(hexAt(w.map, 50, GATE_Y));
    // 攻撃: 門の耐久が削れる (守る部隊がいなくても入れない)
    const atk = [0, 1, 2, 3, 4, 5].map(() => addUnit(w, 2, 'infantry', hexAt(w.map, 50, GATE_Y)));
    step(w, [{ country: 2, seq: 2, cmd: { kind: 'attack', unitIds: atk.map((u) => u.id), target: gate } }]);
    runDays(w, 1);
    expect(hx.fortHp[gate]).toBeLessThan(HP);
    expect(hx.controller[gate]).toBe(1);
    // 耐久 0 で穴になり、入って占領できる
    hx.fortHp[gate] = 1;
    runDays(w, 3);
    expect(hx.fort[gate]).toBe(0);
    expect(hx.controller[gate]).toBe(2);
  });

  it('(3) 補給: 壁は自国の補給も通さない (壁のマスには届く)。城門は味方の補給だけ通す。城門を取られると内側への補給の道が切れる', () => {
    const at = (w: World) => {
      computeSupply(w, 1);
      return w.supply[hexAt(w.map, 36, 4)];
    };
    const withGate = walled(true);
    const noGate = walled(false);
    const ref = testWorld();
    prepareWorld(ref);
    expect(at(withGate)).toBeGreaterThan(at(noGate));
    expect(at(withGate)).toBeLessThan(at(ref)); // 城門まで回る分だけ遠い
    // 壁のマス (30, 4) の守りには届く
    expect(withGate.supply[hexAt(withGate.map, WALL_X, 4)]).toBeGreaterThan(at(noGate));
    // 城門を国 2 に取られると (支配が国 2)、内側は全部壁と同じに切れる
    withGate.map.hex.controller[hexAt(withGate.map, WALL_X, GATE_Y)] = 2;
    expect(at(withGate)).toBe(at(noGate));
  });

  it('(4) 建設中の壁を城門にしても進みが残る (日数 +10・差の費用 お金 150・鉄 50 をそのとき払う)', () => {
    const w = testWorld();
    const c = w.countries[1];
    c.stock.money = 100_000_000;
    c.stock.iron = 10_000_000;
    w.map.hex.site[hexAt(w.map, 4, 4)] = SITE.city;
    const h = hexAt(w.map, 20, 20);
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'buildFort', hex: h, fort: 'wall' } }]);
    runDays(w, 20);
    const j = w.buildJobs[0];
    const prog = j.progress;
    expect(prog).toBeGreaterThan(0);
    const i0 = c.stock.iron;
    const base0 = { ...j.base };
    const r = step(w, [{ country: 1, seq: 2, cmd: { kind: 'convertGate', hex: h } }]);
    expect(r.rejected).toEqual([]);
    expect(j.key).toBe('gate');
    expect(j.daysTotal).toBe(70);
    expect(j.progress).toBeGreaterThanOrEqual(prog);
    expect(j.base).toEqual({ money: base0.money + 150, iron: base0.iron + 50 });
    expect(i0 - c.stock.iron).toBe(50_000); // 始まっている工事なので、差の費用はそのとき払う
    runDays(w, 60);
    expect(w.map.hex.fort[h]).toBe(fortId('gate'));
    expect(w.map.hex.fortHp[h]).toBe(HP);
  });

  it('(5) 建て終わった壁の作りかえ: 10 日のあいだは壁のまま、できると そのときの耐久のまま城門。convertWall で 5 日で壁に戻る', () => {
    const w = walled(false);
    w.map.hex.site[hexAt(w.map, 4, 4)] = SITE.city;
    const h = hexAt(w.map, WALL_X, 4);
    w.map.hex.fortHp[h] = 9000;
    const r = step(w, [{ country: 1, seq: 1, cmd: { kind: 'convertGate', hex: h } }]);
    expect(r.rejected).toEqual([]);
    expect(w.buildJobs[0].what).toBe('convert');
    runDays(w, 8);
    expect(w.map.hex.fort[h]).toBe(fortId('wall'));
    runDays(w, 4);
    expect(w.map.hex.fort[h]).toBe(fortId('gate'));
    expect(w.map.hex.fortHp[h]).toBe(9000);
    step(w, [{ country: 1, seq: 2, cmd: { kind: 'convertWall', hex: h } }]);
    runDays(w, 3);
    expect(w.map.hex.fort[h]).toBe(fortId('gate'));
    runDays(w, 4);
    expect(w.map.hex.fort[h]).toBe(fortId('wall'));
    // 壁でないマス・城門のマスは作りかえられない。城門はふつうの建設・一括には入らない
    expect(
      step(w, [{ country: 1, seq: 3, cmd: { kind: 'convertGate', hex: hexAt(w.map, 10, 4) } }]).rejected[0]
        .reason,
    ).toMatch(/防壁/);
    expect(canBuildFort(w, 1, hexAt(w.map, 10, 4), 'gate').ok).toBe(false);
    expect(planBuildMany(w, 1, 'gate', [hexAt(w.map, 10, 4)]).reason).toMatch(/城門/);
  });

  it('(5b) 作りかえ中に壁が壊れたら、作りかえの工事もなくなる', () => {
    const w = walled(false);
    const h = hexAt(w.map, WALL_X, 4);
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'convertGate', hex: h } }]);
    expect(w.buildJobs).toHaveLength(1);
    w.map.hex.fort[h] = 0;
    w.map.hex.fortHp[h] = 0;
    runDays(w, 2);
    expect(w.buildJobs).toHaveLength(0);
  });

  it('(6) 同じ命令で同じ指紋', () => {
    const run = () => {
      const w = walled(true);
      const u = addUnit(w, 1, 'infantry', hexAt(w.map, 27, 4));
      step(w, [
        { country: 1, seq: 1, cmd: { kind: 'move', unitIds: [u.id], target: hexAt(w.map, 34, 4) } },
        { country: 1, seq: 2, cmd: { kind: 'convertGate', hex: hexAt(w.map, WALL_X, 2) } },
      ]);
      runDays(w, 20);
      return stateHash(w);
    };
    expect(run()).toBe(run());
  });
});
