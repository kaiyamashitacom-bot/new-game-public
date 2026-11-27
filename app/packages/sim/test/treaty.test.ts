// 条約のデータの形 (22:52、GAME_RULES 9 章「条約の効力」。段階 2 の講和は「いまの支配のまま」+ 1 年の不可侵)
import { describe, expect, it } from 'vitest';
import { plain } from '@game/data';
import { deserialize, makePeace, serialize, stateHash, TICKS_PER_DAY } from '../src/index';
import { prepareWorld, setWar, testWorld } from './helpers';

describe('条約 (world.treaties)', () => {
  it('講和すると条約が 1 つ: 当事国・条項 (いまの支配のまま・1 年の不可侵)・始まり。保存しても同じ', () => {
    const w = testWorld();
    setWar(w, 1, 2);
    prepareWorld(w);
    w.tick = 100;
    makePeace(w, 2, 1);
    expect(w.treaties).toHaveLength(1);
    const t = w.treaties[0];
    expect(t.parties).toEqual([1, 2]);
    expect(t.start).toBe(100);
    expect(t.end).toBe(-1);
    expect(t.clauses).toEqual([
      { kind: 'statusQuo' },
      { kind: 'nonAggression', until: 100 + plain.peaceNoWarDays * TICKS_PER_DAY },
    ]);
    expect(w.countries[1].noWarUntil[2]).toBe(100 + plain.peaceNoWarDays * TICKS_PER_DAY);
    const back = deserialize(serialize(w));
    expect(back.treaties).toEqual(w.treaties);
    expect(stateHash(back)).toBe(stateHash(w));
  });
});
