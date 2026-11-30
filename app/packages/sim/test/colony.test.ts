// STAGE6 S6-05 植民地。design/STAGE6_DIPLO_MILITARY.md 5 章の済んだ形
import { describe, expect, it } from 'vitest';
import { TERRAIN, colonyTable as K } from '@game/data';
import {
  SITE,
  TICKS_PER_DAY,
  atWar,
  buildingId,
  coloniesOf,
  colonyView,
  economyDay,
  colonyDay,
  exclaveDay,
  hexAt,
  newChanges,
  relationOf,
  stateHash,
  step,
  type CommandEnvelope,
  type World,
} from '../src/index';
import { testWorld } from './helpers';

let seq = 1;
const cmd = (c: number, x: CommandEnvelope['cmd']): CommandEnvelope => ({ country: c, seq: seq++, cmd: x });
// 古い記録は消える (11/19 logprune) ので、刻みごとの記録を集めておく
const seenLog = new WeakMap<World, World['log']>();
function days(w: World, n: number, first: CommandEnvelope[] = []) {
  const rej = [];
  const seen = seenLog.get(w) ?? [];
  seenLog.set(w, seen);
  for (let i = 0; i < n * TICKS_PER_DAY; i++) {
    const r = step(w, i === 0 ? first : []);
    rej.push(...r.rejected);
    seen.push(...r.log);
  }
  return rej;
}

/**
 * 地図は東西でつながる (環)。国 1: 本土 0〜14 列 (首都 (2,12))、国 2: 15〜19 列、20〜109 列と 140〜249 列は海、
 * 110〜139 列は国 1 の島 (町 (125,12)。首都から 100 マス以上)
 */
function islandWorld(): { w: World; isle: number; home: number } {
  const w = testWorld({ cols: 10 });
  for (let y = 0; y < w.map.height; y++)
    for (let x = 0; x < w.map.width; x++) {
      const h = hexAt(w.map, x, y);
      const sea = (x >= 20 && x < 110) || x >= 140;
      w.map.hex.terrain[h] = sea ? TERRAIN.deepSea : TERRAIN.plain;
      const o = sea ? 0 : x < 15 ? 1 : x < 20 ? 2 : 1;
      w.map.hex.owner[h] = o;
      w.map.hex.controller[h] = o;
    }
  w.map.hex.site[w.countries[2].capital] = SITE.none;
  const c2 = hexAt(w.map, 17, 12);
  w.countries[2].capital = c2;
  w.map.hex.site[c2] = SITE.capital;
  const isle = hexAt(w.map, 125, 12);
  w.map.hex.site[isle] = SITE.town;
  for (const c of [1, 2]) w.countries[c].stock.money = 1_000_000;
  return { w, isle, home: hexAt(w.map, 10, 10) };
}

describe('S6-05 植民地', () => {
  it('首都と別の陸の 30 マス以上・100 マス以上のまとまりだけ植民地にできる (本土・小さな島は理由つきで断る)。植民地は飛び地にしない', () => {
    const { w, isle, home } = islandWorld();
    // 小さな島 (110〜 列のうち 1 マスだけ離した島)
    const tiny = hexAt(w.map, 70, 5);
    w.map.hex.terrain[tiny] = TERRAIN.plain;
    w.map.hex.owner[tiny] = 1;
    w.map.hex.controller[tiny] = 1;
    const rej = days(w, 1, [
      cmd(1, { kind: 'setColony', hex: home, on: true }),
      cmd(1, { kind: 'setColony', hex: tiny, on: true }),
      cmd(1, { kind: 'setColony', hex: isle, on: true }),
    ]);
    expect(rej.map((r) => r.reason)).toEqual([
      expect.stringContaining('首都と同じ陸'),
      expect.stringContaining(`${K.minHexes} マス以上`),
    ]);
    const v = colonyView(w, 1);
    expect(v.colonies).toHaveLength(1);
    expect(v.colonies[0].seat).toBe(isle);
    exclaveDay(w, 1);
    expect(w.countries[1].exclave?.includes(isle) ?? false).toBe(false);
    expect(w.countries[1].exclave).toContain(tiny);
    // 本土のまま に戻す
    days(w, 1, [cmd(1, { kind: 'setColony', hex: isle, on: false })]);
    expect(colonyView(w, 1).colonies).toHaveLength(0);
  });

  it('海の道が切れていると、植民地の産地の産出は植民地の倉庫にたまる (本国の倉庫に入らない)。重い治め方は税 ×1.5', () => {
    const { w, isle } = islandWorld();
    w.countries[1].stock.coal = 100_000;
    const mine = hexAt(w.map, 127, 14);
    w.map.hex.building[mine] = buildingId('extractor');
    w.map.hex.deposit[mine] = 1 | (3 << 3); // 鉄・多
    w.map.hex.building[hexAt(w.map, 126, 14)] = buildingId('powerThermal');
    for (let y = 0; y < 20; y++) w.map.hex.population[hexAt(w.map, 115, y)] = 200;
    days(w, 1, [cmd(1, { kind: 'setColony', hex: isle, on: true })]);
    const col = coloniesOf(w).list[0];
    const iron0 = w.countries[1].stock.iron;
    // 1 日ぶん (帳簿 → 植民地) を直に回す
    const ch = newChanges();
    economyDay(w, 1);
    const tax1 = w.countries[1].ledger.in.money ?? 0;
    colonyDay(w, 1, ch);
    expect(col.store.iron).toBeGreaterThan(0);
    expect(w.countries[1].stock.iron).toBe(iron0);
    expect(colonyView(w, 1).colonies[0].linked).toBe(false);
    // 重い治め方は 180 日に 1 回: すぐには変えられない
    expect(days(w, 1, [cmd(1, { kind: 'setColonyRule', id: col.id, rule: 'heavy' })])[0].reason).toContain(
      '180 日に 1 回',
    );
    col.ruleTick -= K.ruleChangeDays * TICKS_PER_DAY;
    expect(days(w, 1, [cmd(1, { kind: 'setColonyRule', id: col.id, rule: 'heavy' })])).toEqual([]);
    economyDay(w, 1);
    colonyDay(w, 1, ch);
    expect(w.countries[1].ledger.in.money ?? 0).toBeGreaterThan(tax1);
  });

  it('重い治め方で満足が下がり、反乱軍は立たない (11/30 なくした)、10 未満が 60 日で独立 (戦争なし・関係 −30)。同じ状態なら同じ結果', () => {
    const run = () => {
      const { w, isle } = islandWorld();
      w.logistics = true;
      w.countries[1].stock.food = 10_000_000;
      for (let x = 112; x < 140; x += 5) w.map.hex.site[hexAt(w.map, x, 30)] = SITE.town;
      days(w, 1, [cmd(1, { kind: 'setColony', hex: isle, on: true })]);
      const col = coloniesOf(w).list[0];
      col.rule = 'heavy';
      const s0 = col.sat;
      days(w, 2);
      expect(col.sat).toBeLessThan(s0);
      col.sat = 9_000;
      days(w, K.independenceDays + 2);
      return { w, isle };
    };
    const { w, isle } = run();
    expect(seenLog.get(w)!.some((e) => e.kind === 'rebels')).toBe(false); // 反乱軍はなくした (11/30)
    const nid = w.countries.length - 1;
    expect(w.countries[nid].rebel).toBeFalsy();
    expect(w.map.hex.owner[w.countries[nid].capital]).toBe(nid);
    void isle;
    expect(w.countries[nid].alive).toBe(true);
    expect(w.countries[nid].gov).toBe('council'); // 重い治め方 → 評議会制
    expect(atWar(w, 1, nid)).toBe(false);
    expect(relationOf(w, 1, nid)).toBeLessThanOrEqual(K.indepRelation * 1000);
    expect(coloniesOf(w).list).toHaveLength(0);
    expect(stateHash(run().w)).toBe(stateHash(run().w));
  });

  it('コンピューターの国は、条件を満たすまとまりを植民地にする', () => {
    const { w } = islandWorld();
    w.countries[1].isPlayer = false;
    days(w, 8);
    expect(coloniesOf(w).list.filter((c) => c.country === 1)).toHaveLength(1);
  });
});
