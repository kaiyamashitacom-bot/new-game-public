// 段階 3a: 目標へ進むの比 1.2・列が空のときの守りの補い (S3-08 の残り)・作戦の線 (S3-10)。サーバー部
import { describe, expect, it } from 'vitest';
// index を先に読む (読み込みの順で表が空になるのを防ぐ)
import {
  deserialize,
  hexAt,
  serialize,
  stateHash,
  step,
  type CommandEnvelope,
  type World,
} from '../src/index';
import { awayFill } from '../src/away/fill';
import { frontScan } from '../src/away/front';
import { unitTypeByKey as unitTypeByKeyForTest } from '@game/data';
import { distance } from '../src/hex';
import { addUnit, setWar, testWorld } from './helpers';
import { Occupancy } from '../src/world';

let seq = 1;
const cmd = (country: number, c: unknown, role?: 'server'): CommandEnvelope =>
  ({ country, seq: seq++, cmd: c, ...(role ? { role } : {}) }) as CommandEnvelope;
const run = (w: World, ticks: number, cmds: CommandEnvelope[] = []) => {
  const r = step(w, cmds);
  for (let i = 1; i < ticks; i++) step(w);
  return r;
};
const away = (n: number) => cmd(n, { kind: 'setAway', nation: n, on: true }, 'server');

describe('目標へ進む: 途中の敵は比 1.2 以上のときだけ (S3-08)', () => {
  it('強い敵の手前で待ち、敵がいなくなったら進む', () => {
    const w = testWorld();
    setWar(w, 1, 2);
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 46, 10));
    const goal = hexAt(w.map, 50, 10);
    const foes = [0, 1, 2, 3].map(() => addUnit(w, 2, 'infantry', goal));
    run(w, 1, [away(1), cmd(1, { kind: 'setAwayOrder', unit: u.id, order: { kind: 'advance', hex: goal } })]);
    run(w, 24 * 5);
    expect(distance(w.map, u.hex, goal)).toBe(1);
    expect(u.order.kind).toBe('hold');
    expect(w.stage3!.nations[1].report.some((r) => /待機/.test(r.text))).toBe(true);
    expect(w.battles).toHaveLength(0);
    for (const f of foes) w.units.delete(f.id);
    run(w, 24 * 3);
    expect(u.hex).toBe(goal);
  });
});

describe('列が空のときの守りの補い (S3-08、13 章)', () => {
  const rich = (w: World) => {
    const c = w.countries[1];
    c.stock.money = 10_000_000;
    c.stock.manpower = 1_000_000_000;
    c.stock.iron = 10_000_000;
    c.ledger.in.money = 100_000;
    c.ledger.powerRatio = 1000;
  };
  const scan = (w: World) => () => frontScan(w, new Occupancy(w), 1);

  it('歩兵・対戦車・砲兵をいまの割合で足す (研究はしない)', () => {
    const w = testWorld();
    rich(w);
    for (let k = 0; k < 4; k++) addUnit(w, 1, 'infantry', hexAt(w.map, 10, 10));
    addUnit(w, 1, 'antiTank', hexAt(w.map, 10, 11));
    w.countries[1].ledger.armyUpkeep = 0;
    awayFill(w, 1, scan(w));
    const keys = w.prodJobs.filter((j) => j.country === 1).map((j) => j.unitType);
    expect(keys).toHaveLength(3); // 守りの方針 = 3 つ
    const T = unitTypeByKeyForTest;
    expect(keys.every((t) => [T.infantry.id, T.antiTank.id, T.artillery.id].includes(t))).toBe(true);
    expect(keys).toContain(T.artillery.id); // まだない砲兵が先に足りない
  });

  it('お金が 30 日分の収入を切ったら足さない・列があれば足さない', () => {
    const w = testWorld();
    rich(w);
    w.countries[1].stock.money = 100_000 * 29;
    awayFill(w, 1, scan(w));
    expect(w.prodJobs).toHaveLength(0);
    rich(w);
    w.prodJobs.push({
      id: 99,
      country: 1,
      unitType: unitTypeByKeyForTest.infantry.id,
      count: 1,
      done: 0,
      progress: 0,
    });
    awayFill(w, 1, scan(w));
    expect(w.prodJobs).toHaveLength(1);
  });

  it('戦争中は前線に塹壕、電力が足りなければ発電所', () => {
    const w = testWorld();
    rich(w);
    setWar(w, 1, 2);
    w.countries[1].ledger.powerRatio = 600;
    addUnit(w, 2, 'infantry', hexAt(w.map, 50, 10));
    awayFill(w, 1, scan(w));
    const jobs = w.buildJobs.filter((j) => j.country === 1);
    expect(jobs.filter((j) => j.what === 'fort' && j.key === 'trench')).toHaveLength(2);
    expect(jobs.some((j) => j.what === 'building' && j.key.startsWith('power'))).toBe(true);
    // いちばん脅威の高い前線のマス (敵の部隊のとなり) が入っている
    const fortHexes = jobs.filter((j) => j.what === 'fort').map((j) => j.hex);
    expect(fortHexes.some((h) => distance(w.map, h, hexAt(w.map, 50, 10)) === 1)).toBe(true);
  });
});

describe('作戦の線 (S3-10)', () => {
  it('前線の線に並ぶ (留守でなくても)・同じ状態なら同じ並び', () => {
    const w = testWorld();
    const us = [0, 1, 2].map((k) => addUnit(w, 1, 'infantry', hexAt(w.map, 20, 10 + k)));
    const line = [5, 6, 7, 8, 9, 10, 11, 12].map((y) => hexAt(w.map, 26, y));
    run(w, 1, [
      cmd(1, { kind: 'setArmy', units: us.map((u) => u.id) }),
      cmd(1, { kind: 'setFrontLine', army: 1, line }),
    ]);
    const b = deserialize(serialize(w));
    run(w, 24 * 8);
    run(b, 24 * 8);
    expect(stateHash(b)).toBe(stateHash(w));
    const at = us.map((u) => u.hex);
    expect(at.every((h) => line.includes(h))).toBe(true);
    expect(new Set(at).size).toBe(3);
  });

  it('攻めの矢印: 段の目標を取ると次の段、全部取ったら線へ', () => {
    const w = testWorld();
    setWar(w, 1, 2);
    const us = [0, 1].map(() => addUnit(w, 1, 'infantry', hexAt(w.map, 47, 10)));
    const t1 = hexAt(w.map, 52, 10);
    const t2 = hexAt(w.map, 55, 10);
    run(w, 1, [
      cmd(1, { kind: 'setArmy', units: us.map((u) => u.id) }),
      cmd(1, { kind: 'setFrontLine', army: 1, line: [hexAt(w.map, 45, 10), hexAt(w.map, 45, 11)] }),
      cmd(1, {
        kind: 'setArrows',
        army: 1,
        stages: [
          { target: t1, stop: { supply: 0 } },
          { target: t2, stop: { supply: 0 } },
        ],
      }),
    ]);
    const a = w.stage3!.nations[1].armies[0];
    run(w, 24 * 12); // 試験の世界は補給 46% (補給の止まる条件は 0 にしてある)
    expect(w.map.hex.controller[t1]).toBe(1);
    expect(w.map.hex.controller[t2]).toBe(1);
    expect(a.arrows!.stage).toBe(2);
    run(w, 24 * 12);
    expect(us.every((u) => [hexAt(w.map, 45, 10), hexAt(w.map, 45, 11)].includes(u.hex))).toBe(true);
  });

  it('止まる条件 (兵力 40%) を切ったら攻めをやめる・始める刻みまでは待つ', () => {
    const w = testWorld();
    setWar(w, 1, 2);
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 47, 10));
    run(w, 1, [
      cmd(1, { kind: 'setArmy', units: [u.id] }),
      cmd(1, {
        kind: 'setArrows',
        army: 1,
        stages: [{ target: hexAt(w.map, 55, 10), startAt: 24 * 3, stop: { supply: 0 } }],
      }),
    ]);
    run(w, 24 * 2);
    expect(u.hex).toBe(hexAt(w.map, 47, 10));
    u.strength = 30_000;
    run(w, 24 * 2);
    const a = w.stage3!.nations[1].armies[0];
    expect(a.arrows!.stage).toBe(1);
    expect(w.stage3!.nations[1].report.some((r) => /止まる条件/.test(r.text))).toBe(true);
  });

  it('命令を断る: 4 段・線 61 マス・ない軍', () => {
    const w = testWorld();
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 10, 10));
    step(w, [cmd(1, { kind: 'setArmy', units: [u.id] })]);
    const h = hexAt(w.map, 20, 10);
    const r = step(w, [
      cmd(1, {
        kind: 'setArrows',
        army: 1,
        stages: [{ target: h }, { target: h }, { target: h }, { target: h }],
      }),
      cmd(1, {
        kind: 'setFrontLine',
        army: 1,
        line: Array.from({ length: 61 }, (_, i) => hexAt(w.map, i, 3)),
      }),
      cmd(1, { kind: 'setFrontLine', army: 9, line: [h] }),
    ]);
    expect(r.rejected.map((x) => x.reason)).toEqual(['矢印は 3 段まで', '線は 1〜60 マス', 'その軍はない']);
  });
});
