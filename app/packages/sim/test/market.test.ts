// S4-11 株の市場と資源の相場 (GAME_RULES 18 章)。ゲームの中のお金だけ
import { describe, expect, it } from 'vitest';
import {
  TICKS_PER_DAY,
  buildingId,
  cannotBuy,
  deserialize,
  hexAt,
  marketIndicators,
  marketOf,
  marketView,
  relationOf,
  serialize,
  stateHash,
  step,
  type CommandEnvelope,
  type World,
} from '../src/index';
import { setWar, testWorld } from './helpers';

let seq = 1;
const cmd = (country: number, c: CommandEnvelope['cmd']): CommandEnvelope => ({
  country,
  seq: seq++,
  cmd: c,
});
function days(w: World, n: number, first: CommandEnvelope[] = []) {
  const rej = [];
  for (let i = 0; i < n * TICKS_PER_DAY; i++) rej.push(...step(w, i === 0 ? first : []).rejected);
  return rej;
}
/** 国 1 に火力 2・軍需工場 6 (生産点 60)。お金と石炭はたっぷり */
function factoryWorld(): { w: World; factories: number[] } {
  const w = testWorld();
  const put = (x: number, y: number, key: string) => {
    const h = hexAt(w.map, x, y);
    w.map.hex.building[h] = buildingId(key);
    return h;
  };
  put(5, 1, 'powerThermal');
  put(6, 1, 'powerThermal');
  const factories = [0, 1, 2, 3, 4, 5].map((i) => put(5 + i, 3, 'armsFactory'));
  for (const c of [1, 2]) {
    w.countries[c].stock.money = 100_000_000;
    w.countries[c].stock.coal = 10_000_000;
  }
  return { w, factories };
}
const HEAVY = (c: number) => c * 4;
const expectOk = (r: unknown[]) => expect(r).toEqual([]);

describe('S4-11 株の市場', () => {
  it('国ごとに 4 銘柄 (1,000 口: 国 600 / 市場 400)、1 口 100。同じ状態から同じ値段', () => {
    const run = () => {
      const { w } = factoryWorld();
      days(w, 20);
      return w;
    };
    const w = run();
    const m = marketOf(w);
    expect(m.shares.map((s) => s.id)).toEqual([4, 5, 6, 7, 8, 9, 10, 11]);
    const v = marketView(w, 2);
    expect(v.shares[0].name).toBe('国1重工業');
    expect(v.shares[0].inMarket).toBe(400);
    expect(m.shares[0].holders).toEqual({ 1: 600 });
    expect(stateHash(run())).toBe(stateHash(w));
    expect(deserialize(serialize(w)).market).toEqual(w.market);
    expect(marketIndicators(w)[0].idxBase).toBe(60_000);
  });

  it('工場が壊されると重工業の値が毎日下がっていく', () => {
    const { w, factories } = factoryWorld();
    days(w, 10);
    const s = marketOf(w).shares.find((x) => x.id === HEAVY(1))!;
    for (const h of factories) w.map.hex.buildingDamage[h] = 100;
    days(w, 2);
    const seen: number[] = [];
    for (let d = 0; d < 10; d++) {
      days(w, 1);
      seen.push(s.price);
    }
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeLessThan(seen[i - 1]);
    expect(s.target).toBeLessThan(30_000);
  });

  it('買う・売る (手数料 2%)。1 国 250 口まで・自国の持ち分は売れない', () => {
    const { w } = factoryWorld();
    days(w, 2);
    const s = marketOf(w).shares.find((x) => x.id === HEAVY(1))!;
    const money = w.countries[2].stock.money;
    const price = s.price;
    expect(days(w, 1, [cmd(2, { kind: 'buyShares', share: s.id, count: 200 })])).toHaveLength(0);
    expect(s.holders[2]).toBe(200);
    expect(money - w.countries[2].stock.money).toBeGreaterThanOrEqual(price * 200 - 1_000_000); // 1 日の税・維持の差
    const r = days(w, 1, [
      cmd(2, { kind: 'buyShares', share: s.id, count: 51 }),
      cmd(1, { kind: 'sellShares', share: s.id, count: 1 }),
    ]);
    expect(r.map((x) => x.reason)).toEqual([
      expect.stringContaining('自国の持ち分は売れない'),
      expect.stringContaining('250 口'),
    ]);
    const before = w.countries[2].stock.money;
    const p2 = s.price;
    step(w, [cmd(2, { kind: 'sellShares', share: s.id, count: 100 })]);
    expect(w.countries[2].stock.money - before).toBe(Math.floor((p2 * 100 * 980) / 1000));
    expect(s.holders[2]).toBe(100);
  });

  it('戦争の相手の銘柄は買えない・凍る (売れない・配当なし)。講和で戻る', () => {
    const { w } = factoryWorld();
    days(w, 2);
    expectOk(days(w, 1, [cmd(2, { kind: 'buyShares', share: HEAVY(1), count: 100 })]));
    setWar(w, 1, 2);
    const r = days(w, 1, [
      cmd(2, { kind: 'buyShares', share: HEAVY(1), count: 1 }),
      cmd(2, { kind: 'sellShares', share: HEAVY(1), count: 1 }),
    ]);
    expect(r.map((x) => x.reason)).toEqual([
      expect.stringContaining('戦争している相手の銘柄は買えない'),
      expect.stringContaining('凍っている'),
    ]);
    days(w, 14);
    expect(marketOf(w).divTotal[2] ?? 0).toBe(0);
    expect(marketView(w, 2).shares[0].frozen).toBe(true);
  });

  it('配当は 1 週ごとに銘柄の国のお金から (国の持ち分にはなし)', () => {
    const { w } = factoryWorld();
    days(w, 2);
    expectOk(days(w, 1, [cmd(2, { kind: 'buyShares', share: HEAVY(1), count: 250 })]));
    days(w, 14);
    const got = marketOf(w).divTotal[2] ?? 0;
    expect(got).toBeGreaterThan(0);
    expect(marketOf(w).divTotal[1] ?? 0).toBe(0);
    const s = marketOf(w).shares.find((x) => x.id === HEAVY(1))!;
    // 1 口 = 値段 × 0.0015 × 業績 (0.5〜1.5)
    expect(s.lastDiv).toBeGreaterThanOrEqual(Math.floor((s.price * 15) / 10000 / 2) - 1);
  });

  it('資本の封鎖: 外国は新しく買えない (持っている口はそのまま)、持っている国との関係 −10', () => {
    const { w } = factoryWorld();
    days(w, 2);
    expectOk(days(w, 1, [cmd(2, { kind: 'buyShares', share: HEAVY(1), count: 10 })]));
    const rel = relationOf(w, 1, 2);
    days(w, 1, [cmd(1, { kind: 'setCapitalBlock', on: true })]);
    expect(relationOf(w, 1, 2)).toBeLessThanOrEqual(rel - 10_000);
    expect(cannotBuy(w, 2, HEAVY(1), 1)).toContain('資本の封鎖');
    expect(marketOf(w).shares[0].holders[2]).toBe(10);
    // 自国の銘柄の買い戻しはできる
    expect(cannotBuy(w, 1, HEAVY(1), 1)).toBeNull();
  });

  it('国が滅ぶと銘柄は消える (持っていた口も)', () => {
    const { w } = factoryWorld();
    days(w, 2);
    expectOk(days(w, 1, [cmd(2, { kind: 'buyShares', share: HEAVY(1), count: 10 })]));
    w.countries[1].alive = false;
    days(w, 1);
    expect(marketOf(w).shares.every((s) => s.country !== 1)).toBe(true);
  });

  it('コンピューターの国 (経済好き 7 以上) はお金の 10% まで配当の割合の高い銘柄を買う', () => {
    const { w } = factoryWorld();
    w.countries[2].key = 'zarenz'; // 経済好き 10
    w.countries[2].isPlayer = false;
    w.countries[2].stock.money = 10_000_000;
    days(w, 16);
    const held = marketOf(w)
      .shares.filter((s) => s.country === 1)
      .reduce((a, s) => a + (s.holders[2] ?? 0), 0);
    expect(held).toBeGreaterThan(0);
  });

  it('資源の相場: 資源ごとに値段があり、運なしで動く', () => {
    const { w } = factoryWorld();
    days(w, 5);
    const r = marketOf(w).res;
    expect(Object.keys(r)).toContain('coal');
    expect(r.coal.price).toBeGreaterThan(0);
  });
});
