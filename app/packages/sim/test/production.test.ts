// S2-04 生産
import { describe, expect, it } from 'vitest';
import { SITE, buildingId, hexAt, step } from '../src/index';
import { testWorld } from './helpers';

function factoryWorld(share = 0) {
  const w = testWorld();
  const c = w.countries[1];
  c.stock.coal = 10_000_000;
  c.stock.iron = 1_000_000;
  c.stock.money = 10_000_000;
  c.stock.manpower = 100_000_000;
  w.map.hex.building[hexAt(w.map, 5, 5)] = buildingId('powerThermal');
  const f = hexAt(w.map, 6, 6);
  w.map.hex.building[f] = buildingId('armsFactory');
  if (share >= 0) c.ammoShare[f] = share;
  c.isPlayer = true;
  return { w, f };
}
// 段階 1 の補充 (首都に 20 日ごと) でも部隊がわくので、生産でできた数は記録で数える
const unitsOf = (w: ReturnType<typeof testWorld>) => w.log.filter((e) => e.kind === 'produced').length;
const lastMade = (w: ReturnType<typeof testWorld>) => w.log.filter((e) => e.kind === 'produced').at(-1)!;
const runDays = (w: ReturnType<typeof testWorld>, n: number) => {
  for (let t = 0; t < 24 * n; t++) step(w);
};

describe('S2-04 生産', () => {
  it('歩兵 1 師団が軍需工場 1 つで 30 日 (弾薬 0%)。材料 鉄 20・兵員 1 万を使う', () => {
    const { w } = factoryWorld(0);
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'queueProduction', unitType: 'infantry', count: 1 } }]);
    const iron0 = w.countries[1].stock.iron;
    runDays(w, 29);
    expect(unitsOf(w)).toBe(0);
    runDays(w, 1);
    expect(unitsOf(w)).toBe(1);
    const u = [...w.units.values()].at(-1)!;
    expect(u.hex).toBe(w.countries[1].capital);
    expect(u.strength).toBe(100_000);
    expect(iron0 - w.countries[1].stock.iron).toBe(20_000);
    expect(w.countries[1].stock.manpower).toBeLessThanOrEqual(100_000_000 - 10_000_000 + 1_000_000);
    expect(w.prodJobs).toHaveLength(0);
  });

  it('材料が足りないと止まり、足りると続きから。兵員が足りないと待つ', () => {
    const { w } = factoryWorld(0);
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'queueProduction', unitType: 'infantry', count: 1 } }]);
    runDays(w, 10);
    const p10 = w.prodJobs[0].progress;
    w.countries[1].stock.iron = 0;
    runDays(w, 10);
    expect(w.prodJobs[0].progress).toBe(p10);
    w.countries[1].stock.iron = 1_000_000;
    w.countries[1].stock.manpower = 0;
    w.map.hex.population.fill(0); // 兵員の戻りもなし
    runDays(w, 25);
    expect(w.prodJobs[0].progress).toBe(300_000);
    expect(unitsOf(w)).toBe(0);
    w.countries[1].stock.manpower = 20_000_000;
    runDays(w, 1);
    expect(unitsOf(w)).toBe(1);
  });

  it('弾薬の割合どおりに弾薬が増える (はじめ 30%: 生産点 3/日 → 弾薬 6、鉄 0.6)', () => {
    const { w } = factoryWorld(-1);
    const a0 = w.countries[1].stock.ammo;
    runDays(w, 10);
    expect(w.countries[1].stock.ammo - a0).toBe(60_000);
    const { w: w2, f } = factoryWorld(-1);
    step(w2, [{ country: 1, seq: 1, cmd: { kind: 'setAmmoShare', hex: f, permille: 1000 } }]);
    runDays(w2, 10);
    expect(w2.countries[1].stock.ammo).toBeGreaterThanOrEqual(190_000);
  });

  it('列の並べ替え・取り消し', () => {
    const { w } = factoryWorld(0);
    step(w, [
      { country: 1, seq: 1, cmd: { kind: 'queueProduction', unitType: 'infantry', count: 2 } },
      { country: 1, seq: 2, cmd: { kind: 'queueProduction', unitType: 'artillery', count: 1 } },
    ]);
    const [a, b] = w.prodJobs;
    step(w, [{ country: 1, seq: 3, cmd: { kind: 'editProduction', jobId: b.id, op: 'up' } }]);
    expect(w.prodJobs.map((j) => j.id)).toEqual([b.id, a.id]);
    const r = step(w, [{ country: 1, seq: 4, cmd: { kind: 'editProduction', jobId: b.id, op: 'up' } }]);
    expect(r.rejected[0]?.reason).toMatch(/先頭/);
    step(w, [{ country: 1, seq: 5, cmd: { kind: 'editProduction', jobId: b.id, op: 'remove' } }]);
    expect(w.prodJobs.map((j) => j.id)).toEqual([a.id]);
  });

  it('出す場所 (23:19): 選んだ都市・町に出る。使えなければ首都 (理由つき)', () => {
    const run = (broken: boolean) => {
      const { w } = factoryWorld(0);
      const town = hexAt(w.map, 8, 8);
      const far = hexAt(w.map, 20, 8);
      w.map.hex.site[town] = SITE.town;
      w.map.hex.site[far] = SITE.town;
      step(w, [{ country: 1, seq: 1, cmd: { kind: 'queueProduction', unitType: 'infantry', count: 1 } }]);
      const job = w.prodJobs[0];
      const bad = step(w, [
        { country: 1, seq: 2, cmd: { kind: 'setSpawn', item: job.id, hex: hexAt(w.map, 9, 9) } },
      ]);
      expect(bad.rejected[0].reason).toMatch(/都市・町/);
      step(w, [{ country: 1, seq: 3, cmd: { kind: 'setSpawn', item: job.id, hex: town } }]);
      if (broken) {
        // 選んだ町が使えない (印を外す。敵に支配させても、いる部隊ですぐ取り返すため)
        w.map.hex.site[town] = SITE.none;
      }
      runDays(w, 31);
      return { made: lastMade(w), town, far, capital: w.countries[1].capital };
    };
    const ok = run(false);
    expect(ok.made.hex).toBe(ok.town);
    expect(ok.made.text).toMatch(/町にて編成完了/);
    const ng = run(true);
    expect(ng.made.hex).toBe(ng.capital);
    expect(ng.made.text).toMatch(/使えないため/);
  });
});
