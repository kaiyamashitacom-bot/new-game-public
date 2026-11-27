// 刻み (ゲーム 1 時間) → 暦の文字 (「統一暦 931 年 3 月 14 日 06:00」)。暦の決まりは data/rules.json。
import { plain } from '@game/data';

const DAYS_PER_YEAR = plain.calendar.monthDays.reduce((a, b) => a + b, 0);

export type GameDate = { year: number; month: number; day: number; hour: number };

export function tickToDate(tick: number): GameDate {
  const tpd = plain.ticksPerDay;
  const hour = tick % tpd;
  let d = Math.floor(tick / tpd);
  const year = plain.calendar.startYear + Math.floor(d / DAYS_PER_YEAR);
  d %= DAYS_PER_YEAR;
  let month = 0;
  while (d >= plain.calendar.monthDays[month]) d -= plain.calendar.monthDays[month++];
  return { year, month: month + 1, day: d + 1, hour };
}

export function formatDate(tick: number, withHour = true): string {
  const t = tickToDate(tick);
  const base = `${plain.calendar.era} ${t.year} 年 ${t.month} 月 ${t.day} 日`;
  return withHour ? `${base} ${String(t.hour).padStart(2, '0')}:00` : base;
}

/** 速さ 1 のときの 1 刻みの現実の長さ (ms)。現実 1 時間 = ゲーム 1 週 */
export const MS_PER_TICK_AT_X1 = 3_600_000 / plain.ticksPerRealHour;

/** 速さ (設計部 22:29: 止める / ×1 (5 秒で 1 刻み) / ×5 / ×20 / ×80) */
export const SPEEDS = [0, 1, 5, 20, 80] as const;
export type Speed = (typeof SPEEDS)[number];
