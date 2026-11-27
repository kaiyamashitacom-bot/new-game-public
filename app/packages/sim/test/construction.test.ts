// S2-32 作業所・工期・一括の建設・攻撃された工事 (23:05・23:09 JST、GAME_RULES 4 章「建設の進め方」)
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { stage2Tables } from '@game/data';
import {
  SITE,
  buildingId,
  cancelRefund,
  rushExtra,
  economyDay,
  hexAt,
  jobsUnderAttack,
  labMulOf,
  occupy,
  newChanges,
  planBuildMany,
  stateHash,
  step,
  workshopMulOf,
  type World,
  setBuildDaysMul,
} from '../src/index';
import { addUnit, testWorld } from './helpers';

const rich = () => {
  const w = testWorld();
  w.countries[1].stock.money = 100_000_000;
  w.countries[1].stock.iron = 10_000_000;
  w.countries[1].stock.coal = 10_000_000;
  w.map.hex.site[hexAt(w.map, 4, 4)] = SITE.city; // 建設力 首都 2 + 都市 2 = 4
  return w;
};
const put = (w: World, x: number, y: number, key: string) => {
  w.map.hex.building[hexAt(w.map, x, y)] = buildingId(key);
};
/** 建つまでの日数 (日の区切りで数える) */
const daysUntil = (w: World, h: number, key: string, cmds: Parameters<typeof step>[1]) => {
  step(w, cmds);
  for (let t = 1; t < 24 * 400; t++) {
    if (w.map.hex.building[h] === buildingId(key)) return Math.round(t / 24);
    step(w);
  }
  return -1;
};
const fortId = (k: string) => stage2Tables.forts.find((f) => f.key === k)!.id;

// 表の日数そのものを確かめるので、建設の日数の倍率 (11/13 ユーザー「1/20」) は 1 にして回す
beforeAll(() => setBuildDaysMul(1000));
afterAll(() => setBuildDaysMul());

describe('S2-32 作業所 (1 つごとに ×1.2・上限なし、維持は数が増えるほど重い)', () => {
  it('作業所 0 / 1 / 5 / 10 で、民需工場 (100 日) の日数が 100 / 84 / 41 / 17 日 (×1 / 0.834 / 0.402 / 0.162)', () => {
    expect([0, 1, 5, 10].map(workshopMulOf)).toEqual([1000, 1200, 2487, 6186]);
    expect([0, 1, 5, 10].map(labMulOf)).toEqual([1000, 1200, 2487, 6186]); // 研究所と同じ形
    const got: number[] = [];
    for (const n of [0, 1, 5, 10]) {
      const w = rich();
      for (let i = 0; i < 5; i++) put(w, 10 + i, 1, 'powerThermal'); // 電力 300 (作業所 10 で 275)
      for (let i = 0; i < n; i++) put(w, 3 + i, 14, 'workshop');
      const L = economyDay(w, 1);
      expect(L.workshops).toBe(n);
      expect(L.workshopCount).toBe(n);
      expect((L.out.money ?? 0) / 1000).toBe(10 * n * Math.max(0, n - 1)); // 維持 お金 0 / 0 / 200 / 900 (1 つ目は無料。11/13 Q34 = A)
      const h = hexAt(w.map, 6, 6);
      got.push(
        daysUntil(w, h, 'civFactory', [
          { country: 1, seq: 1, cmd: { kind: 'build', hex: h, building: 'civFactory' } },
        ]),
      );
    }
    // 日の区切りの位置で ±1 日
    [100, 84, 41, 17].forEach((d, k) => expect(Math.abs(got[k] - d), `${got}`).toBeLessThanOrEqual(1));
  });

  it('作業所は都市・町から 3 マス以内の平地・丘・森・砂漠。費用 800・鉄 80・90 日', () => {
    const w = rich();
    const r = step(w, [
      { country: 1, seq: 1, cmd: { kind: 'build', hex: hexAt(w.map, 3, 12), building: 'workshop' } },
    ]);
    expect(r.rejected).toEqual([]);
    expect(w.buildJobs[0]).toMatchObject({ key: 'workshop', daysTotal: 90, cost: { money: 800, iron: 80 } });
    const far = step(w, [
      { country: 1, seq: 2, cmd: { kind: 'build', hex: hexAt(w.map, 30, 30), building: 'workshop' } },
    ]);
    expect(far.rejected[0].reason).toMatch(/3 マス以内/);
  });
});

describe('S2-32 工期 (急ぎ ×0.6 日・費用 ×1.6 / ゆっくり ×1.5 日・費用 ×0.8・枠 0.5)', () => {
  it('急ぎは 60 日・費用 1.6 倍、ゆっくりは 150 日・0.8 倍 (民需工場 100 日)', () => {
    const w = rich();
    const a = hexAt(w.map, 6, 6);
    const b = hexAt(w.map, 8, 6);
    const m0 = w.countries[1].stock.iron;
    step(w, [
      { country: 1, seq: 1, cmd: { kind: 'build', hex: a, building: 'civFactory', pace: 'rush' } },
      { country: 1, seq: 2, cmd: { kind: 'build', hex: b, building: 'civFactory', pace: 'slow' } },
    ]);
    expect(m0 - w.countries[1].stock.iron).toBe((96 + 48) * 1000); // 鉄 60 × 1.6 + 60 × 0.8
    let ta = -1;
    let tb = -1;
    for (let t = 1; t < 24 * 200 && tb < 0; t++) {
      step(w);
      if (ta < 0 && w.map.hex.building[a]) ta = Math.round(t / 24);
      if (tb < 0 && w.map.hex.building[b]) tb = Math.round(t / 24);
    }
    expect(Math.abs(ta - 60)).toBeLessThanOrEqual(1);
    expect(Math.abs(tb - 150)).toBeLessThanOrEqual(1);
  });

  it('ゆっくりは 1 枠で 2 つ進む (建設力 4 で 8 つ同時)。急ぎに上げると残りの割合 × 費用の差を払う', () => {
    const w = rich();
    const cmds = [...Array(9).keys()].map((k) => ({
      country: 1,
      seq: k,
      cmd: {
        kind: 'build' as const,
        hex: hexAt(w.map, 6 + k, 8),
        building: 'trainingGround',
        pace: 'slow' as const,
      },
    }));
    step(w, cmds);
    expect(w.buildJobs.filter((j) => j.paid)).toHaveLength(8);
    expect(w.buildJobs.filter((j) => !j.paid)).toHaveLength(1); // 9 つ目は順番待ち (費用はまだ払わない)
    const j = w.buildJobs[0];
    for (let t = 1; t < 24 * 45; t++) step(w); // 90 日のうち 45 日 → 進み 半分
    const iron0 = w.countries[1].stock.iron;
    const est = rushExtra(w, j.id)!; // 画面の見積もり (命令と同じ数)
    const r = step(w, [{ country: 1, seq: 20, cmd: { kind: 'rushBuild', jobId: j.id } }]);
    expect(Math.abs(est.iron - 12)).toBeLessThanOrEqual(1);
    expect(r.rejected).toEqual([]);
    expect(j.pace).toBe('rush');
    // 訓練場 鉄 30: ゆっくり 24 → 急ぎ 48、差 24 × 残り 半分 = 12 (切り上げ)
    expect(Math.abs((iron0 - w.countries[1].stock.iron) / 1000 - 12)).toBeLessThanOrEqual(1);
    expect(
      step(w, [{ country: 1, seq: 21, cmd: { kind: 'rushBuild', jobId: j.id } }]).rejected[0].reason,
    ).toMatch(/もう急ぎ/);
  });
});

describe('S2-32 一括の建設 (buildMany)', () => {
  it('置けないマスはとばして理由の一覧。置けるマスは並び順に列へ、費用は始める日に払う', () => {
    const w = rich();
    const hexes = [6, 7, 8, 9, 10, 11].map((x) => hexAt(w.map, x, 10));
    w.map.hex.fort[hexes[1]] = fortId('wall');
    w.map.hex.fortHp[hexes[1]] = 15000;
    w.map.hex.fort[hexes[2]] = fortId('trench');
    w.map.hex.fortHp[hexes[2]] = 1000;
    const far = hexAt(w.map, 80, 10); // 国 2
    const plan = planBuildMany(w, 1, 'wall', [...hexes, far]);
    expect(plan.hexes).toEqual([hexes[0], hexes[3], hexes[4], hexes[5]]);
    expect(plan.skipped.map((s) => s.reason)).toEqual([
      'すでに同じ物がある',
      expect.stringMatching(/もう防御物/),
      expect.stringMatching(/自国/),
    ]);
    expect(planBuildMany(w, 1, 'wall', hexes, 'normal', true).hexes).toHaveLength(5); // replace で塹壕を置きかえ
    expect(planBuildMany(w, 1, 'fortress', hexes).reason).toMatch(/1 マスの防御物/);
    expect(
      planBuildMany(
        w,
        1,
        'wall',
        [...Array(61).keys()].map((x) => hexAt(w.map, x, 30)),
      ).reason,
    ).toMatch(/60/);
    // 枠は 4 つ: 4 つが始まり (払う)、残りは順番待ち
    const one = stage2Tables.forts.find((f) => f.key === 'wall')!.cost;
    w.countries[1].stock.money = one.money * 1000 * 3; // 3 つ分だけ
    w.countries[1].stock.iron = (one.iron ?? 0) * 1000 * 10;
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'buildMany', fort: 'wall', hexes, pace: 'normal' } }]);
    const jobs = w.buildJobs.filter((j) => j.what === 'fort');
    expect(jobs.map((j) => j.hex)).toEqual(plan.hexes);
    expect(jobs.every((j) => j.batch === jobs[0].batch)).toBe(true);
    expect(jobs.filter((j) => j.paid).length).toBeLessThanOrEqual(4);
    expect(jobs.filter((j) => !j.paid).length).toBeGreaterThanOrEqual(1);
  });
});

describe('S2-32 攻撃された工事 (23:09)', () => {
  it('戦場の防御物の工事は、建設中の耐久 (できあがり × 進み × 0.5) が削れて進みが下がり、0 でなくなる。建物は −1%/刻み', () => {
    const w = rich();
    const h = hexAt(w.map, 6, 6);
    step(w, [
      { country: 1, seq: 1, cmd: { kind: 'buildFort', hex: h, fort: 'trench' } },
      { country: 1, seq: 2, cmd: { kind: 'build', hex: hexAt(w.map, 7, 6), building: 'civFactory' } },
    ]);
    const fort = w.buildJobs.find((j) => j.what === 'fort')!;
    const fac = w.buildJobs.find((j) => j.what === 'building')!;
    fort.progress = Math.floor((fort.daysTotal * 1000) / 2); // 半分
    fac.progress = 50_000;
    // 塹壕 100: 建設中の耐久 = 100 × 0.5 × 0.5 = 25。歩兵 12 の打撃 S ≒ 72 → 1 刻みに 72 × 0.02 = 1.44
    jobsUnderAttack(w, h, 72_000, false);
    const after = fort.progress / (fort.daysTotal * 1000);
    expect(after).toBeLessThan(0.5);
    expect(after).toBeGreaterThan(0.4);
    jobsUnderAttack(w, hexAt(w.map, 7, 6), 72_000, false);
    expect(fac.progress).toBe(50_000 - 1_000); // 100 日 × 1000 の 1%
    for (let k = 0; k < 40; k++) jobsUnderAttack(w, h, 72_000, false);
    expect(w.buildJobs.includes(fort)).toBe(false); // 進み 0 でなくなる
  });

  it('占領で工事はなくなる (費用は戻らない)。自分で取りやめると 払った × (1 − 進み) × 0.5 が戻る', () => {
    const w = rich();
    const a = hexAt(w.map, 6, 6);
    const b = hexAt(w.map, 8, 6);
    step(w, [
      { country: 1, seq: 1, cmd: { kind: 'build', hex: a, building: 'civFactory' } },
      { country: 1, seq: 2, cmd: { kind: 'build', hex: b, building: 'civFactory' } },
    ]);
    const ja = w.buildJobs.find((j) => j.hex === a)!;
    const jb = w.buildJobs.find((j) => j.hex === b)!;
    occupy(w, a, 2, newChanges());
    expect(w.buildJobs.includes(ja)).toBe(false);
    jb.progress = 25_000; // 100 日のうち 25 日
    const iron0 = w.countries[1].stock.iron;
    expect(cancelRefund(w, jb.id)!.iron).toBe(22); // 画面の見積もり (資源の単位、切り捨て)
    step(w, [{ country: 1, seq: 3, cmd: { kind: 'cancelBuild', jobId: jb.id } }]);
    expect(w.countries[1].stock.iron - iron0).toBe(Math.floor(60_000 * 0.75 * 0.5)); // 22.5
  });

  it('工兵旅団がそのマスかとなりにいる防御物の工事は人手 +1.0 (2 倍の速さ)。同じ命令で同じ指紋', () => {
    const run = (eng: boolean) => {
      const w = rich();
      const h = hexAt(w.map, 6, 6);
      if (eng) addUnit(w, 1, 'engineer', hexAt(w.map, 7, 6));
      step(w, [{ country: 1, seq: 1, cmd: { kind: 'buildFort', hex: h, fort: 'trench' } }]);
      for (let t = 1; t < 24 * 10; t++) step(w);
      return { p: w.buildJobs[0]?.progress ?? -1, hash: stateHash(w) };
    };
    const a = run(false);
    const b = run(true);
    expect(b.p).toBeGreaterThanOrEqual(a.p * 2 - 1000);
    expect(run(true).hash).toBe(b.hash);
  });
});
