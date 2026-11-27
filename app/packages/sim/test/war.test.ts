// DQ16 (21:10 設計部): 世界で 1 週に始まる戦争は 2 つまで、遊ぶ人の宣戦は緊張度 30 から、宣戦ごとの緊張度 +3
import { describe, expect, it } from 'vitest';
import { cannotDeclareWar, declareWar, step, warsStartedThisWeek } from '../src/index';
import { testWorld } from './helpers';

describe('宣戦の決まり (DQ16)', () => {
  it('遊ぶ人は緊張度 30 から宣戦できる', () => {
    const w = testWorld();
    w.tension = 29_999;
    expect(cannotDeclareWar(w, 1, 2)).toMatch(/30/);
    w.tension = 30_000;
    expect(cannotDeclareWar(w, 1, 2)).toBeNull();
  });

  it('世界で 1 週に始まった戦争が 2 つなら、その週は断り、次の週から宣戦できる', () => {
    const w = testWorld();
    w.tension = 50_000;
    w.warStarts = { week: 0, count: 2 };
    expect(cannotDeclareWar(w, 1, 2)).toMatch(/今週/);
    const r = step(w, [{ country: 1, seq: 1, cmd: { kind: 'declareWar', target: 2 } }]);
    expect(r.rejected[0]?.reason).toMatch(/今週/);
    w.tick = 168; // 次の週
    expect(warsStartedThisWeek(w)).toBe(0);
    expect(cannotDeclareWar(w, 1, 2)).toBeNull();
  });

  it('宣戦で緊張度 +3、この週の数が 1 増える', () => {
    const w = testWorld();
    w.tension = 50_000;
    declareWar(w, 1, 2);
    expect(w.tension).toBe(53_000);
    expect(warsStartedThisWeek(w)).toBe(1);
  });

  it('宣戦できる緊張度は政治で決まる: 民主制 50・立憲君主制 30・評議会制 40・独裁制 いつでも (S2-09)', () => {
    const w = testWorld();
    w.tension = 35_000;
    const line = (gov: string) => {
      w.countries[1].gov = gov;
      return cannotDeclareWar(w, 1, 2);
    };
    expect(line('democracy')).toMatch(/50/);
    expect(line('constitutional')).toBeNull();
    expect(line('council')).toMatch(/40/);
    w.tension = 0;
    expect(line('dictatorship')).toBeNull();
  });

  it('政変は 90 日で次の政治に。すぐに安定度 −30', () => {
    const w = testWorld();
    const r = step(w, [{ country: 1, seq: 1, cmd: { kind: 'changeGov', gov: 'council' } }]);
    expect(r.rejected).toEqual([]);
    expect(w.countries[1].stability).toBe(40);
    for (let t = 0; t < 24 * 89; t++) step(w);
    expect(w.countries[1].gov).toBe('constitutional');
    for (let t = 0; t < 24 * 2; t++) step(w);
    expect(w.countries[1].gov).toBe('council');
  });
});
