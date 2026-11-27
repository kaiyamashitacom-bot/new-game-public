import { describe, expect, it } from 'vitest';
import { plain } from '@game/data';
import { formatDate, MS_PER_TICK_AT_X1, tickToDate } from './calendar';

describe('calendar', () => {
  it('刻み 0 は始まりの年の 1 月 1 日 00:00', () => {
    expect(tickToDate(0)).toEqual({ year: plain.calendar.startYear, month: 1, day: 1, hour: 0 });
    expect(formatDate(0)).toBe(`${plain.calendar.era} ${plain.calendar.startYear} 年 1 月 1 日 00:00`);
  });
  it('2 月 1 日 は 31 日目', () => {
    expect(tickToDate(31 * plain.ticksPerDay + 6)).toMatchObject({ month: 2, day: 1, hour: 6 });
  });
  it('1 年たつと年が 1 つ進む', () => {
    const days = plain.calendar.monthDays.reduce((a, b) => a + b, 0);
    expect(tickToDate(days * plain.ticksPerDay)).toMatchObject({ year: plain.calendar.startYear + 1, month: 1, day: 1 });
  });
  it('速さ 1 の 1 刻みは 現実 1 時間 ÷ ticksPerRealHour (22:29 から 5 秒 = 現実 1 時間でゲーム 1 か月)', () => {
    expect(MS_PER_TICK_AT_X1).toBeCloseTo(3_600_000 / plain.ticksPerRealHour, 6);
  });
});

import { realTime } from './BattlePanel';
describe('戦いの決着までの現実の時間', () => {
  it('×1 で ticksPerRealHour 刻み = 現実 1 時間', () => {
    const h = plain.ticksPerRealHour;
    expect(realTime(h)).toBe('約 1 時間');
    expect(realTime(h / 2)).toBe('約 30 分');
    expect(realTime(h + h / 12)).toBe('約 1 時間 5 分');
  });
});
