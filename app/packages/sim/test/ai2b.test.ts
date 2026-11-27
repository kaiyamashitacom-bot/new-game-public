// S2-24 コンピューターの国の研究・設計・海と空の済んだ形 (小さな世界で)
import { describe, expect, it } from 'vitest';
import {
  aiBranch,
  aiDesignDay,
  aiResearchDay,
  b2,
  labMulOf,
  researchDay,
  researchOf,
  type World,
} from '../src/index';
import { testWorld } from './helpers';

function ai(w: World, c: number, aggression: number, caution: number): void {
  const k = w.countries[c];
  k.isPlayer = false;
  k.personality = { aggression, caution };
  k.ledger.people = 44_000_000;
  k.ledger.labs = 5;
  k.ledger.labMul = labMulOf(5);
}
function days(w: World, c: number, n: number): void {
  for (let d = 0; d < n; d++) {
    aiResearchDay(w, c);
    researchDay(w, c);
  }
}

describe('S2-24 コンピューターの研究', () => {
  it('性格の違う 3 つの国が、表どおり違う枝を選ぶ (機甲: 攻めっ気 8 → 重戦車 / 慎重さ 7 → 駆逐戦車 / ほか → 突撃砲)', () => {
    const got: string[] = [];
    for (const [a, cau] of [
      [8, 3],
      [3, 7],
      [4, 4],
    ]) {
      const w = testWorld();
      ai(w, 1, a, cau);
      expect(aiBranch(w, w.countries[1], 'armor')).toBe(
        a >= 7 ? 'heavy' : cau >= 6 ? 'destroyer' : 'assault',
      );
      days(w, 1, 1500);
      got.push(researchOf(w.countries[1]).branch.armor ?? '-');
    }
    expect(got).toEqual(['heavy', 'destroyer', 'assault']);
  });

  it('枠はいつも埋まり、同じ日数なら同じ研究の並び', () => {
    const run = () => {
      const w = testWorld();
      ai(w, 1, 6, 5);
      days(w, 1, 400);
      return [...researchOf(w.countries[1]).done];
    };
    const a = run();
    expect(a.length).toBeGreaterThan(12);
    expect(run()).toEqual(a);
  });

  it('戦車の節を研究し終えたら、性格の型を 1 つ設計する (攻めっ気 8 → 火力重視)', () => {
    const w = testWorld();
    ai(w, 1, 8, 3);
    aiDesignDay(w, 1);
    const d = b2(w).designs.filter((x) => x.country === 1);
    expect(d).toHaveLength(1);
    expect(d[0].node).toBe('mt1');
    expect(d[0].alloc.firepower).toBe(8);
  });
});
