// まとめて建てる buildBatch・まとめて取り消す cancelBuildMany (11/13 ユーザー「建築メニューで一気に」)
// 最強のコードの建設 ×1000・研究 ×1 億 (11/13 00:2x)
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import {
  BATCH_MAX,
  TECH_NODES,
  TICKS_PER_DAY,
  hexAt,
  neighbor,
  planBuildBatch,
  researchOf,
  stateHash,
  step,
  type BatchItem,
  type CommandEnvelope,
  type World,
  setBuildDaysMul,
} from '../src/index';
import { testWorld } from './helpers';

let seq = 1;
const cmd = (c: number, x: CommandEnvelope['cmd'], role?: 'admin'): CommandEnvelope => ({
  country: c,
  seq: seq++,
  cmd: x,
  ...(role ? { role } : {}),
});
function days(w: World, n: number, first: CommandEnvelope[] = []) {
  const rej = [];
  for (let i = 0; i < n * TICKS_PER_DAY; i++) rej.push(...step(w, i === 0 ? first : []).rejected);
  return rej;
}
function rich(): World {
  const w = testWorld();
  for (const c of [1, 2]) {
    w.countries[c].stock.money = 100_000_000;
    w.countries[c].stock.iron = 10_000_000;
  }
  return w;
}

// 表の日数そのものを確かめるので、建設の日数の倍率 (11/13 ユーザー「1/20」) は 1 にして回す
beforeAll(() => setBuildDaysMul(1000));
afterAll(() => setBuildDaysMul());

describe('buildBatch まとめて建てる', () => {
  it('置ける物は列へ、置けない物は理由つきでとばす (番号 item)。同じ所が 2 回なら 2 つ目を断る', () => {
    const w = rich();
    const a = hexAt(w.map, 10, 10);
    const items: BatchItem[] = [
      { what: 'fort', key: 'trench', hex: hexAt(w.map, 10, 5) },
      { what: 'building', key: 'armsFactory', hex: hexAt(w.map, 12, 8) },
      { what: 'edge', key: 'rail', hex: a, hexB: neighbor(w.map, a, 0) },
      { what: 'fort', key: 'trench', hex: hexAt(w.map, 70, 5) }, // 国 2 の土地
      { what: 'fort', key: 'trench', hex: hexAt(w.map, 10, 5) }, // 同じ所
    ];
    const plan = planBuildBatch(w, 1, items);
    expect(plan.ok).toEqual([0, 1, 2]);
    expect(plan.refused.map((x) => x.item)).toEqual([3, 4]);
    const before = w.buildJobs.length;
    const rej = days(w, 1, [cmd(1, { kind: 'buildBatch', items })]);
    expect(rej.map((r) => r.item)).toEqual([3, 4]);
    expect(rej[0].reason).toBeTruthy();
    expect(w.buildJobs.length - before).toBe(3);
    const batch = w.buildJobs[w.buildJobs.length - 1].batch;
    expect(batch).toBeDefined();
    expect(new Set(w.buildJobs.slice(before).map((j) => j.batch))).toEqual(new Set([batch]));
  });

  it(`1 回 ${BATCH_MAX} まで。cancelBuildMany で束ごと / 番号で取り消す`, () => {
    const w = rich();
    const big = Array.from({ length: BATCH_MAX + 1 }, (_, i) => ({
      what: 'fort' as const,
      key: 'trench',
      hex: hexAt(w.map, 5 + (i % 30), 2 + Math.floor(i / 30)),
    }));
    const r = days(w, 1, [cmd(1, { kind: 'buildBatch', items: big })]);
    expect(r[0]).toMatchObject({ item: -1 });
    const items: BatchItem[] = [0, 1, 2].map((i) => ({
      what: 'fort',
      key: 'trench',
      hex: hexAt(w.map, 10 + i, 5),
    }));
    days(w, 1, [cmd(1, { kind: 'buildBatch', items })]);
    const mine = w.buildJobs.filter((j) => j.country === 1);
    expect(mine).toHaveLength(3);
    const r2 = days(w, 1, [cmd(1, { kind: 'cancelBuildMany', ids: [mine[0].id, 999999] })]);
    expect(r2).toEqual([expect.objectContaining({ jobId: 999999 })]);
    days(w, 1, [cmd(1, { kind: 'cancelBuildMany', batch: mine[1].batch })]);
    expect(w.buildJobs.filter((j) => j.country === 1)).toHaveLength(0);
  });
});

describe('安定のコード ANTEI (11/16)', () => {
  it('その国の安定度を 100・厭戦を 0 に。遊ぶ人の命令では入らない', () => {
    const w = rich();
    w.countries[1].stability = 12;
    w.countries[1].warWeariness = 40;
    w.countries[2].stability = 30;
    days(w, 1, [cmd(1, { kind: 'redeemGift', gift: 'admin', nation: 1, pack: 'antei' })]);
    expect(w.countries[1].stability).toBeLessThan(100);
    days(w, 1, [cmd(1, { kind: 'redeemGift', gift: 'admin', nation: 1, pack: 'antei' }, 'admin')]);
    expect(w.countries[1].stability).toBeGreaterThanOrEqual(99);
    expect(w.countries[1].warWeariness).toBeLessThanOrEqual(1);
    expect(w.countries[2].stability).toBeLessThan(100);
    expect(w.adminLog!.some((x) => x.code === 'antei' && x.result.includes('→ 100'))).toBe(true);
  });
});

describe('最強のコードの建設 ×1000・研究 ×1 億', () => {
  it('建設は次の日にできる (ほかの国は ふつう)。同じ状態なら同じ結果', () => {
    const run = () => {
      const w = rich();
      days(w, 1, [cmd(1, { kind: 'redeemGift', gift: 'admin', nation: 1, pack: 'kensetsu' }, 'admin')]);
      days(w, 1, [
        cmd(1, { kind: 'build', hex: hexAt(w.map, 12, 8), building: 'armsFactory' }),
        cmd(2, { kind: 'build', hex: hexAt(w.map, 80, 8), building: 'armsFactory' }),
      ]);
      days(w, 2);
      return w;
    };
    const w = run();
    expect(w.countries[1].boost).toEqual({ build: 1000 });
    expect(w.countries[2].boost).toBeUndefined();
    expect(w.map.hex.building[hexAt(w.map, 12, 8)]).not.toBe(0);
    expect(w.map.hex.building[hexAt(w.map, 80, 8)]).toBe(0);
    expect(w.adminLog!.some((x) => x.code === 'kensetsu' && x.result.includes('×1000'))).toBe(true);
    expect(stateHash(run())).toBe(stateHash(w));
  });

  it('研究は 1 日で終わる (桁があふれない)。最強 saikyo は両方', () => {
    const w = rich();
    days(w, 1, [cmd(1, { kind: 'redeemGift', gift: 'admin', nation: 1, pack: 'saikyo' }, 'admin')]);
    expect(w.countries[1].boost).toEqual({ build: 1000, research: 100_000_000 });
    // 研究を 1 つ戻して、あらためて研究する
    const r = researchOf(w.countries[1]);
    const k = TECH_NODES.find((n) => !n.start && !n.wmd && r.done.includes(n.key))!.key;
    r.done = r.done.filter((x) => x !== k);
    r.budget = 1000;
    w.countries[1].stock.money = 100_000_000;
    days(w, 1, [cmd(1, { kind: 'research', node: k })]);
    days(w, 2);
    expect(r.done).toContain(k);
    expect(Number.isSafeInteger(r.progress[k] ?? 0)).toBe(true);
  });

  it('切る (kaijo・kensetsuKaijo・kenkyuKaijo): 建てた物はそのまま、途中の物は ×1 で続く。また入れれば戻る。同じ手順なら同じ結果', () => {
    const run = () => {
      const w = rich();
      const g = (pack: string) => cmd(1, { kind: 'redeemGift', gift: 'admin', nation: 1, pack }, 'admin');
      days(w, 1, [g('saikyo')]);
      days(w, 1, [cmd(1, { kind: 'build', hex: hexAt(w.map, 12, 8), building: 'armsFactory' })]);
      days(w, 1, [g('kensetsuKaijo')]);
      const one = { ...w.countries[1].boost };
      days(w, 1, [g('kaijo')]);
      const none = w.countries[1].boost;
      days(w, 1, [cmd(1, { kind: 'build', hex: hexAt(w.map, 14, 8), building: 'armsFactory' })]);
      days(w, 3);
      const slow = w.map.hex.building[hexAt(w.map, 14, 8)];
      days(w, 1, [g('kensetsu')]);
      days(w, 2);
      return { w, one, none, slow };
    };
    const a = run();
    expect(a.one).toEqual({ research: 100_000_000 });
    expect(a.none).toBeUndefined();
    expect(a.w.map.hex.building[hexAt(a.w.map, 12, 8)]).not.toBe(0); // 切る前に建てた物はそのまま
    expect(a.slow).toBe(0); // 切ったあとは ×1
    expect(a.w.map.hex.building[hexAt(a.w.map, 14, 8)]).not.toBe(0); // また入れたら残りが 1 日で
    expect(a.w.countries[1].boost).toEqual({ build: 1000 });
    expect(a.w.adminLog!.filter((x) => x.result.includes('切った'))).toHaveLength(2);
    expect(stateHash(run().w)).toBe(stateHash(a.w));
  });
});
