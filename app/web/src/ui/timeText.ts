// 建設の残りと日数の目安の字 (建設の日数が 1/20 になった 11/13。最低 1 日)。工事は国の 1 日の区切り
// (sim の countryHour = 国の番号 % 24 時) に進むので、残りが 1 日を切ったら「残り ○ 時間」(次の区切りまで)。
// 現実の時間 (いまの速さで) も添える。
// いまの刻みと 1 刻みの現実の長さは App が刻みのたびに setClock で入れる (パネルは App といっしょに描き直される)

let clock = { tick: 0, msPerTick: 5000, dayHour: 0 };

/** dayHour = 自分の国の 1 日の区切りの時 (sim の countryHour: 国の番号 % 24) */
export function setClock(tick: number, msPerTick: number, dayHour = 0): void {
  clock = { tick, msPerTick: msPerTick > 0 ? msPerTick : 5000, dayHour: ((dayHour % 24) + 24) % 24 };
}

/** 現実の長さ (約 40 秒・約 3 分・約 1 時間 20 分) */
export function realSpan(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 90) return `約 ${s} 秒`;
  const m = Math.round(s / 60);
  if (m < 90) return `約 ${m} 分`;
  const h = Math.floor(m / 60);
  return `約 ${h} 時間${m % 60 ? ` ${m % 60} 分` : ''}`;
}

/**
 * 工事の残り: 国の 1 日の区切りで進むので、終わるのは 次の区切り + (残りの日 − 1) 日。
 * 区切りの時ちょうど (0) は、建設の列の知らせが 1 刻みあとに届くので、まだ前の数 → その区切りで済む扱い
 */
export function jobLeftHours(daysLeft: number, tick = clock.tick, dayHour = clock.dayHour, ticksPerDay = 24): number {
  const next = (dayHour - (tick % ticksPerDay) + ticksPerDay) % ticksPerDay; // 0〜23
  return (Math.max(1, daysLeft) - 1) * ticksPerDay + next;
}

export function jobLeftText(daysLeft: number, tick = clock.tick, msPerTick = clock.msPerTick, dayHour = clock.dayHour): string {
  const h = jobLeftHours(daysLeft, tick, dayHour);
  if (h <= 0) return 'まもなく終わる';
  const game = h < 24 ? `残り ${h} 時間` : `残り ${Math.ceil(h / 24)} 日`;
  return `${game} (現実 ${realSpan(h * msPerTick)})`;
}

/** 見積もりの日数 (建てるまで) と、いまの速さでの現実の時間 */
export function daysText(days: number, msPerTick = clock.msPerTick): string {
  return `${days} 日 (現実 ${realSpan(days * 24 * msPerTick)})`;
}
