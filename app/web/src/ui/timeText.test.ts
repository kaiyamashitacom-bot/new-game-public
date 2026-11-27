// 建設の残り・日数の字 (建設の日数 1/20、日の区切りで進む)
import { describe, expect, it } from 'vitest';
import { daysText, jobLeftHours, jobLeftText, realSpan } from './timeText';

describe('建設の残りの字', () => {
  it('残り 1 日は国の 1 日の区切り (国の番号 % 24 時) までの時間', () => {
    // 国 3 の区切りは 3 時。いま 10 日の 1 時 → 2 時間
    expect(jobLeftHours(1, 24 * 10 + 1, 3)).toBe(2);
    expect(jobLeftText(1, 24 * 10 + 1, 5000, 3)).toBe('残り 2 時間 (現実 約 10 秒)');
    // ちょうど 3 時 (列の知らせはまだ前の数) → その区切りで済む
    expect(jobLeftHours(1, 24 * 10 + 3, 3)).toBe(0);
    expect(jobLeftText(1, 24 * 10 + 3, 5000, 3)).toBe('まもなく終わる');
    expect(jobLeftHours(1, 24 * 10 + 5, 0)).toBe(19);
  });

  it('2 日以上は日で、現実の時間も添える', () => {
    expect(jobLeftHours(3, 24 * 10 + 1, 0)).toBe(71);
    expect(jobLeftText(3, 24 * 10 + 1, 5000, 0)).toBe('残り 3 日 (現実 約 6 分)');
    expect(jobLeftText(2, 24 * 10 + 20, 5000, 0)).toBe('残り 2 日 (現実 約 2 分)');
  });

  it('見積もりの日数と現実の時間 (速さで変わる)', () => {
    expect(daysText(1, 5000)).toBe('1 日 (現実 約 2 分)');
    expect(daysText(5, 1250)).toBe('5 日 (現実 約 3 分)');
    expect(realSpan(30_000)).toBe('約 30 秒');
    expect(realSpan(2 * 3600_000 + 15 * 60_000)).toBe('約 2 時間 15 分');
  });
});
