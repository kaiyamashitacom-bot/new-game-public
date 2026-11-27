// 編隊と空中戦の様子 (11/13 ユーザー「編隊を組んで飛ばしたい」「上空で戦闘」)。総合受付
import { describe, expect, it } from 'vitest';
import { unitTypeByKey } from '@game/data';
import { airFightsView, b2, buildingId, chunkOf, stateHash, step, wingsView, type Wing, type World } from '../src/index';
import { hexAt, setWar, testWorld } from './helpers';

function wing(w: World, country: number, key: string, base: number): Wing {
  const s = b2(w);
  const x: Wing = { id: s.nextId++, country, type: unitTypeByKey[key].id, base, carrier: -1, strength: 100000, mission: null, resting: false, exp: 100 };
  s.wings.push(x);
  return x;
}
function setup() {
  const w = testWorld();
  const a = hexAt(w.map, 42, 12), b = hexAt(w.map, 60, 12); // 国 1 は列 0〜49、国 2 は 50〜
  for (const [c, h] of [[1, a], [2, b]] as const) {
    w.map.hex.building[h] = buildingId('airport');
    w.bigBuildings.push({ key: 'airport', hex: h, rot: -1 });
    w.countries[c].stock.oil = 1e9;
    w.countries[c].stock.money = 1e9;
  }
  return { w, a, b };
}
const cmd = (country: number, c: object, seq = 1) => ({ country, seq, cmd: c as never });

describe('編隊', () => {
  it('組んで、爆撃の任務を 1 回で出すと、戦闘機は同じ空域の制空 (護衛) に付く', () => {
    const { w, a, b } = setup();
    const fi = wing(w, 1, 'fighter', a), bo = wing(w, 1, 'tacBomber', a);
    expect(step(w, [cmd(1, { kind: 'formFlight', name: '第一', wingIds: [fi.id, bo.id] })]).rejected).toEqual([]);
    const f = b2(w).formations![0];
    expect(f.name).toBe('第一');
    expect(wingsView(w).find((x) => x.id === fi.id)!.formation).toBe(f.id);
    setWar(w, 1, 2);
    const target = hexAt(w.map, 55, 12);
    const r = step(w, [cmd(1, { kind: 'flightMission', id: f.id, mission: 'strategic', hex: target })]);
    expect(r.rejected).toEqual([]);
    expect(bo.mission?.kind).toBe('strategic');
    expect(fi.mission?.kind).toBe('superiority');
    expect(fi.mission?.zone).toBe(chunkOf(target));
    void b;
  });

  it('1 団だけでは組めない・ほかの国の団は入れられない・解ける', () => {
    const { w, a, b } = setup();
    const x = wing(w, 1, 'fighter', a), y = wing(w, 1, 'fighter', a), z = wing(w, 2, 'fighter', b);
    expect(step(w, [cmd(1, { kind: 'formFlight', name: '', wingIds: [x.id] })]).rejected[0].reason).toBe('編隊は 2 団から');
    expect(step(w, [cmd(1, { kind: 'formFlight', name: '', wingIds: [x.id, z.id] })]).rejected[0].reason).toBe('自国の航空団ではない');
    step(w, [cmd(1, { kind: 'formFlight', name: '', wingIds: [x.id, y.id] })]);
    const id = b2(w).formations![0].id;
    expect(step(w, [cmd(1, { kind: 'disbandFlight', id })]).rejected).toEqual([]);
    expect(b2(w).formations).toEqual([]);
  });

  it('空中戦: 同じ空域に戦争の相手の任務中の団がいると、両方の側が出る。同じ命令で同じ指紋', () => {
    const run = () => {
      const { w, a, b } = setup();
      setWar(w, 1, 2);
      const t = hexAt(w.map, 55, 12);
      const x = wing(w, 1, 'fighter', a), y = wing(w, 2, 'fighter', b);
      step(w, [cmd(1, { kind: 'airMission', wingIds: [x.id], mission: 'superiority', hex: t }), cmd(2, { kind: 'airMission', wingIds: [y.id], mission: 'superiority', hex: t })]);
      for (let k = 0; k < 5; k++) step(w);
      return w;
    };
    const w = run();
    const f = airFightsView(w);
    expect(f.length).toBe(1);
    expect(f[0].sides.map((s) => s.country)).toEqual([1, 2]);
    expect(f[0].sides[0].strength).toBeLessThan(100);
    expect(stateHash(w)).toBe(stateHash(run()));
  });
});
