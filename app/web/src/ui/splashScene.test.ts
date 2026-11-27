import { describe, expect, it } from 'vitest';
import { NATIONS, buildScene, mix, shouldPlayIntro } from './splashScene';

describe('起動時の絵', () => {
  it('毎回同じ形になる', () => {
    expect(JSON.stringify(buildScene())).toBe(JSON.stringify(buildScene()));
  });
  it('大陸・山・前線・嵐の雲がそろっている', () => {
    const s = buildScene();
    expect(s.cells.length).toBeGreaterThan(10);
    expect(s.mountains.some((m) => m.high)).toBe(true);
    expect(s.front.length).toBeGreaterThan(0);
    expect(s.counters.length).toBeGreaterThanOrEqual(2);
    expect(s.counters.map((c) => c.color)).toContain(NATIONS[0]);
    expect(s.puffsBack.length).toBeGreaterThan(20);
    expect(s.puffsFront.length).toBeGreaterThan(20);
  });
  it('形のデータは軽い (300 KB より十分小さい)', () => {
    expect(JSON.stringify(buildScene()).length).toBeLessThan(200_000);
  });
  it('色を混ぜる', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
  });
  it('出だしの画面ははじめてで、動きを減らしていないときだけ', () => {
    expect(shouldPlayIntro(false, true)).toBe(true);
    expect(shouldPlayIntro(true, true)).toBe(false);
    expect(shouldPlayIntro(false, false)).toBe(false);
  });
});
