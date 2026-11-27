// S2-28 隠しの時代・誘導弾、S2-29 灰燼弾の済んだ形
import { describe, expect, it } from 'vitest';
import { unitTypeByKey } from '@game/data';
import {
  SITE,
  TECH_NODES,
  aiWmdDay,
  b2,
  buildingId,
  chunkOf,
  devCompleteResearch,
  labMulOf,
  orderBuildWmd,
  orderLaunchWmd,
  researchDay,
  researchOf,
  researchView,
  stateHash,
  step,
  variantStats,
  wasteShare,
  wmdDeters,
  wmdOf,
  wmdMax,
  wmdProductionDay,
  type Wing,
  type World,
} from '../src/index';
import { addUnit, hexAt, setWar, testWorld } from './helpers';
import { battle } from './battle2b';

const YEAR = 365 * 24;
/** 宣戦の猶予 (2 か月) を過ぎた戦争にする */
function oldWar(w: World): void {
  setWar(w, 1, 2);
  for (const x of w.wars) x.startTick = -10 * YEAR;
}
function wing(w: World, country: number, key: string, base: number): Wing {
  const s = b2(w);
  const x: Wing = {
    id: s.nextId++,
    country,
    type: unitTypeByKey[key].id,
    base,
    carrier: -1,
    strength: 100000,
    mission: null,
    resting: false,
    exp: 100,
  };
  s.wings.push(x);
  return x;
}

describe('S2-28 隠しの時代', () => {
  it('(1)(2) 全部を研究し終える 1 つ前は新時代の木を返さず、終えると現れて世界の記録に知らせ', () => {
    const w = testWorld();
    const c = w.countries[1];
    c.gov = 'council';
    c.ledger.people = 44_000_000;
    c.ledger.labMul = labMulOf(5);
    const r = researchOf(c);
    for (const n of TECH_NODES)
      if (!n.hidden && n.key !== 'radio' && !r.done.includes(n.key)) r.done.push(n.key);
    expect(researchView(w, 1).nodes.some((n) => n.tree === 'newEra')).toBe(false);
    expect(
      step(w, [{ country: 1, seq: 1, cmd: { kind: 'research', node: 'mbt1' } }]).rejected[0]?.reason,
    ).toBe('その研究はない');
    r.queue.push('radio');
    // 2,880 日目より前は全部を終えても開かない (DQB4)
    for (let d = 0; d < 100; d++) researchDay(w, 1);
    expect(r.done).toContain('radio');
    expect(r.newEra).toBe(false);
    expect(researchView(w, 1).waiting).toBe(true);
    expect(researchView(w, 1).nodes.some((n) => n.tree === 'newEra')).toBe(false);
    w.tick = 2880 * 24;
    researchDay(w, 1);
    expect(r.newEra).toBe(true);
    expect(researchView(w, 1).nodes.some((n) => n.tree === 'newEra')).toBe(true);
    expect(w.log.some((e) => e.kind === 'newEra' && e.text.includes('新時代'))).toBe(true);
  });

  it('最初の国が開けたあと、まだの国の残りの研究は −20%', () => {
    const w = testWorld();
    devCompleteResearch(w, 1);
    const c2 = w.countries[2];
    expect(researchView(w, 2).nodes.find((n) => n.key === 'inf2')!.days).toBe(Math.ceil(135 * 0.8));
    void c2;
  });

  it('(3) 新時代の部隊は部隊の数の 20% まで', () => {
    const w = testWorld();
    devCompleteResearch(w, 1);
    for (let i = 0; i < 4; i++) addUnit(w, 1, 'infantry', w.countries[1].capital);
    const q = () =>
      step(w, [{ country: 1, seq: 1, cmd: { kind: 'queueProduction', unitType: 'mbt', count: 1 } }]).rejected;
    expect(q()).toEqual([]);
    expect(q()[0]?.reason).toContain('20%');
  });

  it('(4) 主力戦車の計算 3 つ: 10.9 日・11.8 日・7.5 日 (±0.5、DQB3)', async () => {
    const ht2 = variantStats('ht2')!;
    const a = battle([['mbt', 6]], [['heavyTank', 6, ht2]], 1);
    const b = battle([['heavyTank', 6, ht2]], [['heavyTank', 6, ht2]], 1);
    const c = battle([['heavyTank', 12, ht2]], [['mbt', 6]], 2);
    if (process.env.DBG)
      (await import('node:fs')).writeFileSync(process.env.DBG, JSON.stringify({ a, b, c }));
    expect(a.attWin).toBe(true);
    expect(b.attWin).toBe(true);
    expect(c.attWin).toBe(true);
    expect(Math.abs(a.days - 10.9)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(b.days - 11.8)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(c.days - 7.5)).toBeLessThanOrEqual(0.5);
  });

  it('誘導弾: 防空誘導弾 2 旅団の空域に 3 発撃つと 2 発止まって 1 発当たり、壊れ度 +40。戦闘機がいても落ちない。首都は断る', () => {
    const w = testWorld();
    oldWar(w);
    devCompleteResearch(w, 1);
    const f = hexAt(w.map, 80, 20);
    w.map.hex.building[f] = buildingId('armsFactory');
    b2(w).missiles[1] = 5;
    const br = [0, 1, 2].map((i) => addUnit(w, 1, 'missileBrigade', hexAt(w.map, 48, 18 + i)));
    addUnit(w, 2, 'samBrigade', hexAt(w.map, 80, 21));
    addUnit(w, 2, 'samBrigade', hexAt(w.map, 81, 21));
    expect(chunkOf(hexAt(w.map, 80, 21))).toBe(chunkOf(f));
    wing(w, 2, 'fighter', hexAt(w.map, 90, 20)).mission = { kind: 'intercept', zone: chunkOf(f), hex: f };
    const r = step(
      w,
      br.map((u, i) => ({
        country: 1,
        seq: i + 1,
        cmd: { kind: 'missileStrike' as const, brigade: u.id, target: f },
      })),
    ).rejected;
    expect(r).toEqual([]);
    step(w);
    expect(w.map.hex.buildingDamage[f]).toBe(40);
    expect(b2(w).missiles[1]).toBe(2);
    const cap = w.countries[2].capital;
    const r2 = step(w, [
      { country: 1, seq: 1, cmd: { kind: 'missileStrike', brigade: br[0].id, target: cap } },
    ]).rejected;
    expect(r2[0]?.reason).toBeTruthy();
  });
});

describe('S2-29 灰燼弾', () => {
  function armed(): World {
    const w = testWorld();
    oldWar(w);
    devCompleteResearch(w, 1);
    const c = w.countries[1];
    w.map.hex.building[hexAt(w.map, 4, 14)] = buildingId('specialLab');
    c.stock.lumen = 1_000_000;
    c.stock.money = 1_000_000_000;
    return w;
  }
  it('(1) 光鉱・特殊研究所・研究がないと作れない', () => {
    const w = testWorld();
    expect(orderBuildWmd(w, 1)).toContain('研究');
    devCompleteResearch(w, 1);
    expect(orderBuildWmd(w, 1)).toContain('特殊研究所');
    w.map.hex.building[hexAt(w.map, 4, 14)] = buildingId('specialLab');
    expect(orderBuildWmd(w, 1)).toContain('光鉱');
  });

  it('(2) 1 発に最低 360 日、3 発目は作れない、2 年のうちに 2 発目は使えない', () => {
    const w = armed();
    expect(orderBuildWmd(w, 1)).toBeNull();
    let days = 0;
    while (wmdOf(w, 1).count === 0 && days < 1000) {
      wmdProductionDay(w, 1, 1_000_000_000);
      w.tick += 24;
      days++;
    }
    expect(days).toBe(360);
    expect(w.log.some((e) => e.kind === 'wmd' && e.text.includes('保有'))).toBe(true);
    // 研究を全部済ませた国は 灰燼弾の貯蔵庫・その 2・近未来の大貯蔵庫 (11/19) で 2 × (1 + 1 + 1 + 2) = 10 発まで
    const max = wmdMax(w, 1);
    expect(max).toBe(10);
    wmdOf(w, 1).count = max;
    expect(orderBuildWmd(w, 1)).toContain(`${max} 発まで`);
    const br = addUnit(w, 1, 'missileBrigade', hexAt(w.map, 48, 20));
    expect(orderLaunchWmd(w, 1, br.id, hexAt(w.map, 70, 20))).toBeNull();
    // 11/19 ユーザー「二年に核爆弾一発の制限解除」: 続けて使える
    expect(orderLaunchWmd(w, 1, br.id, hexAt(w.map, 70, 20))).toBeNull();
  });

  it("(3') 平地の前線に落とすと、まん中 7 マスの部隊が消え、まわり 30 マスは兵力 30%。都市は町の跡に", () => {
    const w = armed();
    wmdOf(w, 1).count = 1;
    const t = hexAt(w.map, 70, 20);
    w.map.hex.site[t] = SITE.city;
    const core = addUnit(w, 2, 'infantry', t);
    const ring = addUnit(w, 2, 'infantry', hexAt(w.map, 72, 20));
    const br = addUnit(w, 1, 'missileBrigade', hexAt(w.map, 48, 20));
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'launchWmd', carrierId: br.id, targetHex: t } }]);
    step(w);
    expect(w.units.has(core.id)).toBe(false);
    expect(ring.strength).toBe(30000);
    expect(ring.org).toBeLessThanOrEqual(1000); // 0 になったあと、刻みの終わりの戻りの分だけ
    expect(w.map.hex.site[t]).toBe(SITE.none);
    expect(w.log.some((e) => e.kind === 'wmd' && e.text.includes('灰燼'))).toBe(true);
  });

  it('(3) 制空 c が 0.5 以上の空域では爆撃機の灰燼弾が落とされ、防空誘導弾 2 旅団の空域では誘導弾 2 発目まで止まる', () => {
    const w = armed();
    const t = hexAt(w.map, 70, 20);
    wmdOf(w, 1).count = 1;
    const bomber = wing(w, 1, 'heavyBomber', hexAt(w.map, 40, 20));
    wing(w, 2, 'fighter', hexAt(w.map, 90, 20)).mission = { kind: 'intercept', zone: chunkOf(t), hex: t };
    const rj = step(w, [
      { country: 1, seq: 1, cmd: { kind: 'launchWmd', carrierId: bomber.id, targetHex: t } },
    ]).rejected;
    expect(rj).toEqual([]);
    const u = addUnit(w, 2, 'infantry', t);
    step(w);
    expect(w.units.has(u.id)).toBe(true);
    expect(w.log.some((e) => e.text.includes('迎撃'))).toBe(true);
    // 誘導弾: 防空誘導弾 2 で 2 発止まる (3 国から同じ刻みに 1 発ずつ撃ったことにする)
    const w2 = armed();
    addUnit(w2, 2, 'samBrigade', hexAt(w2.map, 71, 21));
    addUnit(w2, 2, 'samBrigade', hexAt(w2.map, 72, 21));
    const s = b2(w2);
    for (let i = 0; i < 3; i++)
      s.strikes.push({ country: 1, brigade: 0, target: t, edgeB: -3, tick: w2.tick - 1 });
    const v = addUnit(w2, 2, 'infantry', t);
    step(w2);
    expect(w2.units.has(v.id)).toBe(false);
    expect(w2.log.filter((e) => e.text.includes('迎撃')).length).toBe(2);
  });

  it('(4) 荒れ地が 10 年続き、そのあと 5 年で戻る', () => {
    const w = armed();
    wmdOf(w, 1).count = 1;
    const t = hexAt(w.map, 70, 20);
    const br = addUnit(w, 1, 'missileBrigade', hexAt(w.map, 48, 20));
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'launchWmd', carrierId: br.id, targetHex: t } }]);
    step(w);
    const t0 = w.tick;
    expect(wasteShare(w, t)).toBe(0);
    w.tick = t0 + 10 * YEAR - 10;
    expect(wasteShare(w, t)).toBe(0);
    w.tick = t0 + 12 * YEAR;
    expect(wasteShare(w, t)).toBeGreaterThan(350);
    expect(wasteShare(w, t)).toBeLessThan(450);
    w.tick = t0 + 15 * YEAR;
    expect(wasteShare(w, t)).toBe(1000);
  });

  it("(4') 使ったあと 3 年、コンピューターの国が使った国に宣戦しうる (1 週 2 つまで)", () => {
    const w = armed();
    const c2 = w.countries[2];
    c2.isPlayer = false;
    w.wars = [];
    w.countries[1].atWarWith = [];
    c2.atWarWith = [];
    b2(w).hostility[1] = w.tick + 3 * YEAR;
    for (let d = 0; d < 7; d++) {
      aiWmdDay(w, 2);
      w.tick += 24;
    }
    expect(c2.atWarWith).toContain(1);
  });

  it('(5) コンピューターの国は持っている国に宣戦せず、先には使わない', () => {
    const w = armed();
    wmdOf(w, 1).count = 1;
    expect(wmdDeters(w, 2, 1)).toBe(true);
    expect(wmdDeters(w, 1, 2)).toBe(false);
    const c1 = w.countries[1];
    c1.isPlayer = false;
    addUnit(w, 1, 'missileBrigade', hexAt(w.map, 48, 20));
    addUnit(w, 2, 'infantry', hexAt(w.map, 70, 20));
    aiWmdDay(w, 1);
    expect(b2(w).strikes).toEqual([]);
  });

  it('(6) 同じ命令で同じ指紋', () => {
    const run = () => {
      const w = armed();
      wmdOf(w, 1).count = 1;
      const br = addUnit(w, 1, 'missileBrigade', hexAt(w.map, 48, 20));
      addUnit(w, 2, 'infantry', hexAt(w.map, 71, 20));
      step(w, [
        { country: 1, seq: 1, cmd: { kind: 'launchWmd', carrierId: br.id, targetHex: hexAt(w.map, 70, 20) } },
      ]);
      for (let t = 0; t < 48; t++) step(w);
      return stateHash(w);
    };
    expect(run()).toBe(run());
  });
});
