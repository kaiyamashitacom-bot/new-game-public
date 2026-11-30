// 天焼弾 (11/20 ユーザー「水爆を追加する。(近未来の1番最後」、名前は B・運ぶ手段は B・安定度の低下は無し・コンピューターは使わない・管理するギフト追加)
// と、反乱軍を消すコード (11/20 ユーザー「反乱軍を消すギフト」「反乱に占領された土地も」)
import { describe, expect, it } from 'vitest';
import { unitTypeByKey, wmdTable } from '@game/data';
import {
  SITE,
  TECH_NODES,
  b2,
  buildingId,
  devCompleteResearch,
  REBELS_OFF,
  rebelCountry,
  stateHash,
  step,
  wasteShare,
  wmdDeters,
  wmdHeavyCount,
  wmdHeavyMax,
  wmdHeavyPublic,
  wmdOf,
  wmdProductionDay,
  orderBuildHeavy,
  type CommandEnvelope,
  type Wing,
  type World,
} from '../src/index';
import { GIFT_WMD } from '../src/gift';
import { addUnit, hexAt, setWar, testWorld } from './helpers';

const H = wmdTable.heavy;
const YEAR = 365 * 24;
let seq = 1;
const cmd = (c: number, x: CommandEnvelope['cmd'], role?: 'admin'): CommandEnvelope => ({
  country: c,
  seq: seq++,
  cmd: x,
  ...(role ? { role } : {}),
});

function armed(): World {
  const w = testWorld();
  setWar(w, 1, 2);
  for (const x of w.wars) x.startTick = -10 * YEAR;
  devCompleteResearch(w, 1);
  const c = w.countries[1];
  w.map.hex.building[hexAt(w.map, 4, 14)] = buildingId('specialLab');
  c.stock.lumen = 10_000_000;
  c.stock.money = 10_000_000_000;
  return w;
}

describe('天焼弾', () => {
  it('近未来の木のいちばん最後 (近未来の木の節を全部済ませてから)', () => {
    const n = TECH_NODES.find((x) => x.key === 'wmdHeavy')!;
    expect(n.name).toBe('天焼弾');
    expect(n.tree).toBe('nearFuture');
    expect(n.future).toBe(true);
    const last = TECH_NODES.filter((x) => x.tree === 'nearFuture' && x.key !== 'wmdHeavy');
    expect(Math.max(...last.map((x) => x.tier))).toBeLessThan(n.tier);
    expect(TECH_NODES.some((x) => x.req.includes('wmdHeavy'))).toBe(false);
    // 近未来の木の行き止まりの節 (ほかの節の前の研究になっていない物) を全部済ませてから
    const leaves = last.filter((x) => !last.some((y) => y.req.includes(x.key))).map((x) => x.key);
    expect([...n.req].sort()).toEqual(leaves.sort());
  });

  it('灰燼弾 1 発を材料に作る。540 日より早くはできない。上限は灰燼弾の半分', () => {
    const w = testWorld();
    expect(orderBuildHeavy(w, 1)).toContain('研究');
    const a = armed();
    expect(orderBuildHeavy(a, 1)).toContain('灰燼弾');
    wmdOf(a, 1).count = 3;
    expect(orderBuildHeavy(a, 1)).toBeNull();
    expect(wmdOf(a, 1).count).toBe(2);
    expect(orderBuildHeavy(a, 1)).toContain('作っている');
    let days = 0;
    while (wmdHeavyCount(a, 1) === 0 && days < 1000) {
      wmdProductionDay(a, 1, 1_000_000_000);
      a.tick += 24;
      days++;
    }
    expect(days).toBe(H.minDays);
    expect(a.log.some((e) => e.kind === 'wmd' && e.text.includes('天焼弾を保有'))).toBe(true);
    expect(wmdHeavyMax(a, 1)).toBe(5); // 灰燼弾 10 発の半分
    wmdOf(a, 1).heavy = 5;
    expect(orderBuildHeavy(a, 1)).toContain('5 発まで');
  });

  it('誘導弾旅団で落とすと芯 5 マスの部隊が消え、輪 10 マスは兵力 −95%・町も跡に、衝撃 20 マスは −30%。使った国の安定度は下がらない', () => {
    const run = () => {
      const w = armed();
      wmdOf(w, 1).heavy = 1;
      const t = hexAt(w.map, 70, 20);
      const town = hexAt(w.map, 78, 20);
      w.map.hex.site[town] = SITE.town;
      const core = addUnit(w, 2, 'infantry', hexAt(w.map, 74, 20));
      const ring = addUnit(w, 2, 'infantry', town);
      const shock = addUnit(w, 2, 'infantry', hexAt(w.map, 85, 20));
      const far = addUnit(w, 2, 'infantry', hexAt(w.map, 95, 20));
      const br = addUnit(w, 1, 'missileBrigade', hexAt(w.map, 48, 20));
      const st0 = w.countries[1].stability;
      const rj = step(w, [
        cmd(1, { kind: 'launchWmd', carrierId: br.id, targetHex: t, heavy: true }),
      ]).rejected;
      step(w);
      return { w, t, town, core, ring, shock, far, st0, rj };
    };
    const { w, t, town, core, ring, shock, far, st0, rj } = run();
    expect(rj).toEqual([]);
    expect(wmdHeavyCount(w, 1)).toBe(0);
    expect(w.units.has(core.id)).toBe(false);
    expect(ring.strength).toBe(5000);
    expect(w.map.hex.site[town]).toBe(SITE.none);
    expect(shock.strength).toBe(70000);
    expect(far.strength).toBe(100000);
    expect(w.countries[1].stability).toBe(st0);
    expect(w.log.some((e) => e.kind === 'wmd' && e.text.includes('天焼弾を使用'))).toBe(true);
    // 荒れ地 30 年 + 戻るまで 10 年
    const t0 = w.tick;
    expect(wasteShare(w, t)).toBe(0);
    w.tick = t0 + 30 * YEAR - 10;
    expect(wasteShare(w, t)).toBe(0);
    w.tick = t0 + 40 * YEAR;
    expect(wasteShare(w, t)).toBe(1000);
    expect(stateHash(run().w)).toBe(stateHash(run().w));
  });

  it('爆撃機でも運べる (運ぶ手段は B)', () => {
    const w = armed();
    wmdOf(w, 1).heavy = 1;
    const s = b2(w);
    const bomber: Wing = {
      id: s.nextId++,
      country: 1,
      type: unitTypeByKey.heavyBomber.id,
      base: hexAt(w.map, 40, 20),
      carrier: -1,
      strength: 100000,
      mission: null,
      resting: false,
      exp: 100,
    };
    s.wings.push(bomber);
    const t = hexAt(w.map, 70, 20);
    const u = addUnit(w, 2, 'infantry', t);
    expect(
      step(w, [cmd(1, { kind: 'launchWmd', carrierId: bomber.id, targetHex: t, heavy: true })]).rejected,
    ).toEqual([]);
    step(w);
    expect(w.units.has(u.id)).toBe(false);
  });

  it('持っていない天焼弾は使えない。灰燼弾だけ持っていても heavy の命令は断る', () => {
    const w = armed();
    wmdOf(w, 1).count = 1;
    const br = addUnit(w, 1, 'missileBrigade', hexAt(w.map, 48, 20));
    const rj = step(w, [
      cmd(1, { kind: 'launchWmd', carrierId: br.id, targetHex: hexAt(w.map, 70, 20), heavy: true }),
    ]).rejected;
    expect(rj).toHaveLength(1);
    expect(wmdOf(w, 1).count).toBe(1);
  });

  it('持っている国にはコンピューターが宣戦しない。数は上限まで見える', () => {
    const w = armed();
    expect(wmdDeters(w, 2, 1)).toBe(false);
    wmdOf(w, 1).heavy = 1;
    expect(wmdDeters(w, 2, 1)).toBe(true);
    wmdOf(w, 1).heavy = 50;
    expect(wmdHeavyPublic(w, 1)).toBe(5);
  });

  it('管理する人のコード「核」で天焼弾も 100 発', () => {
    const w = testWorld();
    step(w, [cmd(1, { kind: 'redeemGift', gift: 'admin', nation: 1, pack: 'kaku' }, 'admin')]);
    expect(wmdOf(w, 1).count).toBe(GIFT_WMD);
    expect(wmdHeavyCount(w, 1)).toBe(GIFT_WMD);
  });
});

// 反乱軍をなくしている間 (REBELS_OFF) は世界の 1 日のはじめに反乱軍が全部消えるので、コードを試す前にいなくなる
describe.skipIf(REBELS_OFF)('反乱軍を消すコード (hanran)', () => {
  function rebels() {
    const w = testWorld();
    const hx = w.map.hex;
    const mine = hexAt(w.map, 5, 12);
    const other = [...Array(hx.owner.length).keys()].find((h) => hx.owner[h] === 2)!;
    const r = rebelCountry(w);
    w.countries[r].alive = true;
    const a = addUnit(w, r, 'infantry', mine);
    const b = addUnit(w, r, 'infantry', other);
    hx.controller[mine] = r;
    hx.controller[other] = r;
    for (const n of [1, 2]) {
      w.countries[n].atWarWith.push(r);
      w.countries[r].atWarWith.push(n);
      w.wars.push({ a: r, b: n, startTick: w.tick, checkTick: w.tick, aHexesAtCheck: 0, bHexesAtCheck: 0 });
    }
    return { w, r, mine, other, a, b };
  }

  it('遊ぶ人の命令では何も変わらない', () => {
    const { w, a } = rebels();
    expect(
      step(w, [cmd(1, { kind: 'redeemGift', gift: 'admin', nation: 1, pack: 'hanran' })]).rejected,
    ).toHaveLength(1);
    expect(w.units.has(a.id)).toBe(true);
  });

  it('その国の土地の反乱軍が消え、押さえられた土地が戻る。ほかの国の反乱軍はそのまま', () => {
    const { w, r, mine, other, a, b } = rebels();
    expect(w.map.hex.owner[mine]).toBe(1);
    const rj = step(w, [
      cmd(1, { kind: 'redeemGift', gift: 'admin', nation: 1, pack: 'hanran' }, 'admin'),
    ]).rejected;
    expect(rj).toEqual([]);
    expect(w.units.has(a.id)).toBe(false);
    expect(w.map.hex.controller[mine]).toBe(1);
    expect(w.countries[1].atWarWith).not.toContain(r);
    expect(w.wars.some((x) => (x.a === r && x.b === 1) || (x.a === 1 && x.b === r))).toBe(false);
    expect(w.units.has(b.id)).toBe(true);
    expect(w.map.hex.controller[other]).toBe(r);
    expect(w.countries[2].atWarWith).toContain(r);
    expect(w.adminLog!.some((x) => x.code === 'hanran' && x.result.includes('取り戻した'))).toBe(true);
  });
});
