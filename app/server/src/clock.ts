// 時計と進め方 (STAGE3 S3-02)。世界の時刻はここだけで刻みの番号にする (sim は時計を読まない)。

/** 1 刻み = 現実 5 秒 (ゲーム 1 時間。現実 1 時間 = ゲーム 1 か月) */
export const MS_PER_TICK = 5000;
/** 誰もいない間に起きる間 (現実 10 分 = 120 刻み) */
export const IDLE_WAKE_MS = 10 * 60 * 1000;
/**
 * 1 回の起き上がりでまとめて計算する上限 (残りはすぐ次の起き上がりで)。
 * 11/17 20:41、iPhone がつないだときの 60 刻みが 32.5 秒かかって上限を越え、DO が作り直されて接続が切れた (1 刻み 0.5 秒前後まで重くなった)。60 → 20。
 * 11/16 18:05、世界が育って 1 刻みが重くなり、×4 の 10 分ぶん (240〜360 刻み) で DO の計算時間の上限 (30 秒) を越え、
 * 進めた分が保存されないまま起きるたびに同じ計算をして止まり続けた。起き上がりごとに上限は数え直すので、小さく分ける
 */
export const MAX_TICKS_PER_WAKE = 20;
/** これより長く止まっていたら、その長さぶん世界の時計も止めていた扱い (猶予・保護が減らない) */
export const OUTAGE_MS = 10 * 60 * 1000;
/** 「時刻の決まった出来事」のために早く起きることがあっても、これより短くは起きない */
export const MIN_WAKE_MS = 50;

/** 世界の時計の持ち物 (保存の meta に入る) */
export type ClockState = {
  /** 世界の始まりの現実の時刻 */
  startedAt: number;
  /** 止まっていた長さの合計 (サーバーが止まっていた・管理する人が止めた) */
  pausedMs: number;
  /** 管理する人が止めている間: 止めた時刻 (動いているときは null) */
  pausedSince: number | null;
  /** 1 刻みの現実の長さ (世界の速さ。なければ 5 秒 = ×1。setSpeed で変わる) */
  msPerTick?: number;
};

/** いまの 1 刻みの長さ */
export function msOf(c: ClockState): number {
  return c.msPerTick ?? MS_PER_TICK;
}

/** 世界の速さ (×1 = 5 秒で 1 刻み) */
export function speedOf(c: ClockState): number {
  return MS_PER_TICK / msOf(c);
}

/**
 * 速さを変える (いまの刻みと、刻みの途中の割合はそのまま。そこから先を新しい長さで数える)。
 * 始まりの時刻を数え直すだけで、止まっていた長さには触らない。computedTick = いま計算してある刻み (これより戻さない)
 */
export function rebaseSpeed(c: ClockState, now: number, msPerTick: number, computedTick: number): void {
  const stop = c.pausedSince !== null ? now - c.pausedSince : 0;
  const run = now - c.startedAt - c.pausedMs - stop;
  const pos = Math.max(computedTick, run / msOf(c));
  c.msPerTick = msPerTick;
  c.startedAt = now - c.pausedMs - stop - Math.ceil(pos * msPerTick);
}

/** 今の刻み = (今 − 始まり − 止まっていた長さ) ÷ 5 秒 (切り捨て) */
export function targetTick(c: ClockState, now: number): number {
  const stop = c.pausedSince !== null ? now - c.pausedSince : 0;
  return Math.max(0, Math.floor((now - c.startedAt - c.pausedMs - stop) / msOf(c)));
}

/** 刻み t を計算してよくなる現実の時刻 */
export function tickTime(c: ClockState, tick: number): number {
  return c.startedAt + c.pausedMs + tick * msOf(c);
}

/**
 * 起きたとき (起動・アラーム) に、予定 (dueAt) よりどれだけ遅れたかを見る。
 * 10 分を超えたら、その遅れ全部を「止まっていた長さ」に足す (S3-02)。足した長さを返す (0 = 足していない)
 */
export function absorbOutage(c: ClockState, dueAt: number | undefined, now: number): number {
  if (dueAt === undefined || c.pausedSince !== null) return 0;
  const late = now - dueAt;
  if (late <= OUTAGE_MS) return 0;
  c.pausedMs += late;
  return late;
}

/**
 * 次に起きる時刻。
 * - 遅れている (計算が追いついていない) → すぐ
 * - だれかがつないでいる → 次の刻みの時刻
 * - だれもいない → 10 分後 (ただし、早く起きる刻み wakeTick があればその時刻)
 */
export function nextWake(
  c: ClockState,
  computedTick: number,
  now: number,
  connected: boolean,
  wakeTick?: number,
): number {
  if (c.pausedSince !== null) return now + IDLE_WAKE_MS;
  if (targetTick(c, now) > computedTick) return now;
  if (connected) return Math.max(now + MIN_WAKE_MS, tickTime(c, computedTick + 1));
  let at = now + IDLE_WAKE_MS;
  if (wakeTick !== undefined && wakeTick > computedTick) at = Math.min(at, tickTime(c, wakeTick));
  return Math.max(now + MIN_WAKE_MS, at);
}
