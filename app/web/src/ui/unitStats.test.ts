import { describe, expect, it } from 'vitest';
import { unitDefs } from '@game/data';
import { paceText, statRows, traits } from './unitStats';

describe('部隊の数値の見せ方', () => {
  it('歩兵は表の値 (速さ 1 マス/日・軽攻 6・防御 16)', () => {
    const r = Object.fromEntries(statRows(unitDefs[0]).map((x) => [x.key, x.value]));
    expect(r.speed).toBe('1 マス/日');
    expect(r.soft).toBe('6');
    expect(r.defense).toBe('16');
    expect(r.hardness).toBe('0%');
  });
  it('中戦車は車両で硬さ 90%', () => {
    const tank = unitDefs.find((u) => u.key === 'mediumTank')!;
    expect(Object.fromEntries(statRows(tank).map((x) => [x.key, x.value])).hardness).toBe('90%');
    expect(traits(tank)[0]).toContain('車両');
  });
  it('はやさ: 動いているときは 1 つ、止まっているときは幅', () => {
    expect(paceText({ min: 500, max: 2000, via: 'road' }, false)).toBe('0.5〜2');
    expect(paceText({ min: 2000, max: 2000, via: 'road' }, true)).toBe('2 (道路)');
    expect(paceText(undefined, false)).toBe('—');
  });
});
