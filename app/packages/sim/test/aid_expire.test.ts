// 1 回のあげる (援助) は 30 日で送りきれなくても取りやめる。貸したものは残る (11/19「重さの原因探して」・「終了した物は自然と削除」)
import { describe, expect, it } from 'vitest';
import { step, TICKS_PER_DAY, aidOf } from '../src/index';
import { ONCE_EXPIRE_DAYS } from '../src/aid';
import { testWorld } from './helpers';

describe('1 回のあげるの取りやめ', () => {
  it('30 日たって送りきれない 1 回のあげるは消える。貸したもの・毎日のあげるは消えない', () => {
    const w = testWorld();
    w.tick = 100 * TICKS_PER_DAY - 1;
    const s = aidOf(w);
    const t0 = w.tick - ONCE_EXPIRE_DAYS * TICKS_PER_DAY;
    s.flows.push(
      { id: 901, from: 1, to: 2, res: 'iron', perDay: 1e12, daysLeft: 1, once: true, start: t0 },
      { id: 902, from: 1, to: 2, res: 'iron', perDay: 1e12, daysLeft: 1, once: true, start: t0 + 2 * TICKS_PER_DAY },
      { id: 903, from: 1, to: 2, res: 'iron', perDay: 1e12, daysLeft: 1, once: true, start: t0, loan: 1 },
      { id: 904, from: 1, to: 2, res: 'iron', perDay: 1, daysLeft: 500, start: t0 },
    );
    step(w);
    step(w);
    const ids = s.flows.map((f) => f.id);
    expect(ids).not.toContain(901);
    expect(ids).toContain(902);
    expect(ids).toContain(903);
    expect(ids).toContain(904);
  });
});
