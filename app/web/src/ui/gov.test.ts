import { describe, expect, it } from 'vitest';
import { found } from '@game/data';
import { GOV_NAME, govChangeDaysOf, govNote } from './ledger';

describe('政治の仕組みの説明 (S5-06)', () => {
  it('7 つとも名前と説明がある', () => {
    for (const g of found.govs) {
      expect(GOV_NAME[g], g).toBeTruthy();
      expect(govNote(g), g).toMatch(/^兵員 \d+%/);
    }
  });
  it('表の値をそのまま短く', () => {
    expect(govNote('democracy')).toBe('兵員 4%・お金 +15%・研究 +10%・宣戦は緊張度 50 から・厭戦 ×2');
    expect(govNote('federal')).toBe('兵員 5%・お金 +5%・研究 +5%・建設の速さ −10%・宣戦は緊張度 45 から・厭戦 ×1.5・開拓 +1/日・都市を取られたときの安定度の下がり ×0.5・政変 135 日');
    expect(govNote('mercantile')).toContain('兵員 4% (上限 −10%)');
    expect(govNote('mercantile')).toContain('資源の売値 +25%');
    expect(govNote('military')).toContain('安定度 −10・結束の上限 +10・宣戦は緊張度 20 から');
    expect(govNote('military')).toContain('ほかの国との関係 −10 から');
    expect(govNote('dictatorship')).toContain('いつでも宣戦できる');
  });
  it('政変の日数', () => {
    expect(govChangeDaysOf('democracy', 'military')).toBe(90);
    expect(govChangeDaysOf('federal', 'military')).toBe(135);
  });
});
