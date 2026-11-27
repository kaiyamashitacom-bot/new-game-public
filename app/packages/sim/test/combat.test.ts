import { describe, expect, it } from 'vitest';
import { TERRAIN } from '@game/data';
import { SITE, neighbor, stateHash, step, type CommandEnvelope, type World } from '../src/index';
import { addUnit, hexAt, prepareWorld, setWar, testWorld } from './helpers';

const cmd = (country: number, c: CommandEnvelope['cmd'], seq = 1): CommandEnvelope => ({
  country,
  seq,
  cmd: c,
});

/** 戦場 = 国 2 の西の端 (列 50、偶数の行)。西・北西・南西 (列 49) は国 1。両方の首都を近くに置いて補給 100% */
function setup(defTerrain: number = TERRAIN.plain): { w: World; target: number } {
  const w = testWorld();
  const target = hexAt(w.map, 50, 20);
  w.map.hex.terrain[target] = defTerrain;
  for (const c of [w.countries[1].capital, w.countries[2].capital]) w.map.hex.site[c] = SITE.none;
  w.countries[1].capital = hexAt(w.map, 45, 20);
  w.countries[2].capital = hexAt(w.map, 55, 20);
  w.map.hex.site[w.countries[1].capital] = SITE.capital;
  w.map.hex.site[w.countries[2].capital] = SITE.capital;
  setWar(w, 1, 2);
  for (const c of [w.countries[1], w.countries[2]]) c.stock.money = 1_000_000_000_000; // 部隊の維持を払える (PRD-06)
  prepareWorld(w);
  return { w, target };
}

function fight(w: World, limit = 24 * 40): number {
  for (let t = 1; t <= limit; t++) {
    step(w);
    if (w.battles.length === 0) return t;
  }
  return -1;
}

describe('S1-09 戦い・退き方・占領', () => {
  it('(1) 同じ状態から 2 回計算して指紋が同じ', () => {
    const make = () => {
      const { w, target } = setup(TERRAIN.forest);
      addUnit(w, 2, 'infantry', target);
      addUnit(w, 2, 'antiTank', target);
      const ids = [3, 2].flatMap((d) => [
        addUnit(w, 1, 'mediumTank', neighbor(w.map, target, d)).id,
        addUnit(w, 1, 'infantry', neighbor(w.map, target, d)).id,
      ]);
      step(w, [cmd(1, { kind: 'attack', unitIds: ids, target })]);
      fight(w);
      for (let t = 0; t < 48; t++) step(w);
      return stateHash(w);
    };
    expect(make()).toBe(make());
  });

  it('(3) 掘り込みあり・なしで決着の日数が変わる', () => {
    const run = (entrenched: boolean) => {
      const { w, target } = setup();
      for (let k = 0; k < 6; k++)
        addUnit(w, 2, 'infantry', target, {
          entrench: entrenched ? 200 : 0,
          stillTicks: entrenched ? 240 : 0,
        });
      const ids: number[] = [];
      for (const d of [3, 2])
        for (let k = 0; k < 6; k++) ids.push(addUnit(w, 1, 'infantry', neighbor(w.map, target, d)).id);
      step(w, [cmd(1, { kind: 'attack', unitIds: ids, target })]);
      return fight(w);
    };
    const a = run(false);
    const b = run(true);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
  });

  it('(4) 囲まれて退く先のない部隊は降伏する', () => {
    const { w, target } = setup();
    const d = addUnit(w, 2, 'infantry', target);
    const ids: number[] = [];
    for (let k = 0; k < 6; k++) {
      const h = neighbor(w.map, target, k);
      w.map.hex.owner[h] = 1;
      w.map.hex.controller[h] = 1;
      ids.push(addUnit(w, 1, 'infantry', h).id);
    }
    prepareWorld(w);
    step(w, [cmd(1, { kind: 'attack', unitIds: ids.slice(0, 3), target })]);
    fight(w);
    expect(w.units.has(d.id)).toBe(false);
    expect(w.map.hex.controller[target]).toBe(1);
    expect(w.log.some((e) => e.kind === 'surrender')).toBe(true);
  });

  it('負けて退いた部隊は 24 刻みのあいだ攻める命令を受けない', () => {
    const { w, target } = setup();
    const d = addUnit(w, 2, 'infantry', target, { org: 15000 });
    const ids = [3, 2, 4].map((k) => addUnit(w, 1, 'mediumTank', neighbor(w.map, target, k)).id);
    step(w, [cmd(1, { kind: 'attack', unitIds: ids, target })]);
    fight(w);
    const u = w.units.get(d.id)!;
    expect(u.hex).not.toBe(target);
    const r = step(w, [cmd(2, { kind: 'attack', unitIds: [d.id], target })]);
    expect(r.rejected[0]?.reason).toBe('退いたあとの立て直し中');
  });

  it('(5) 首都に入って 719 刻みで取り返されると陥落しない。720 刻み続くと陥落する (22:52)', () => {
    const run = (holdTicks: number) => {
      const { w } = setup();
      const cap2 = w.countries[2].capital;
      // 国 1 の部隊を首都のとなりに置き、空の首都に入らせる
      const west = neighbor(w.map, cap2, 3);
      w.map.hex.controller[west] = 1;
      const a = addUnit(w, 1, 'motorized', west);
      step(w, [cmd(1, { kind: 'attack', unitIds: [a.id], target: cap2 })]);
      let t = 0;
      while (w.map.hex.controller[cap2] !== 1 && t++ < 48) step(w);
      expect(w.map.hex.controller[cap2]).toBe(1);
      // holdTicks 刻み支配させたら、取り返したことにする (部隊を消して支配を戻す)
      for (let k = 1; k < holdTicks; k++) step(w);
      if (w.countries[2].alive) {
        w.units.delete(a.id);
        w.map.hex.controller[cap2] = 2;
      }
      for (let k = 0; k < 100; k++) step(w);
      return w.countries[2].alive;
    };
    expect(run(719)).toBe(true);
    expect(run(721)).toBe(false);
  });
});

describe('講和の申し入れ (S1-11)', () => {
  it('条件を満たさないと断り、1 年前線が動かなければ申し入れでき、コンピューターは受ける', () => {
    const { w } = setup();
    w.countries[2].isPlayer = false;
    w.wars[0].checkTick = 0;
    w.wars[0].aHexesAtCheck = 2500;
    const r1 = step(w, [cmd(1, { kind: 'proposePeace', target: 2 })]);
    expect(r1.rejected[0].reason).toContain('条件');
    w.tick = 24 * 366;
    const r2 = step(w, [cmd(1, { kind: 'proposePeace', target: 2 })]);
    expect(r2.rejected).toEqual([]);
    expect(w.wars.length).toBe(0);
    expect(w.log.some((e) => e.kind === 'peace')).toBe(true);
  });

  it('講和から 1 年はおたがいに宣戦できない。講和で緊張度 −4 (DQ12)', () => {
    const { w } = setup();
    w.tension = 50000;
    w.peaceOffers.push({ from: 2, to: 1, tick: 0 });
    step(w, [cmd(1, { kind: 'answerPeace', from: 2, accept: true })]);
    expect(w.tension - 46000).toBeLessThanOrEqual(30); // 同じ刻みの「平和なら +0.03」を含む
    const r = step(w, [cmd(1, { kind: 'declareWar', target: 2 })]);
    expect(r.rejected[0].reason).toContain('1 年');
    w.tick += 24 * 365;
    expect(step(w, [cmd(1, { kind: 'declareWar', target: 2 })]).rejected).toEqual([]);
  });

  it('コンピューターからの申し入れに答える', () => {
    const { w } = setup();
    w.peaceOffers.push({ from: 2, to: 1, tick: 0 });
    const r = step(w, [cmd(1, { kind: 'answerPeace', from: 2, accept: true })]);
    expect(r.rejected).toEqual([]);
    expect(w.countries[1].atWarWith).toEqual([]);
    expect(w.peaceOffers).toEqual([]);
    expect(step(w, [cmd(1, { kind: 'answerPeace', from: 2, accept: true })]).rejected[0].reason).toContain(
      '申し入れがない',
    );
  });
});
