// 縦向きのスマホを回して横画面にする入れ物の置き方 (11/16 ユーザー「画面ロックでも初期で横画面」)
import { describe, expect, it } from 'vitest';
import { frameBox } from './orientation';

const none = { top: 0, right: 0, bottom: 0, left: 0 };

/** 回したあとの 4 隅 (時計回り 90 度、左上が中心): (x, y) → (left − y, top + x) */
const corners = (b: ReturnType<typeof frameBox>) =>
  [
    [0, 0],
    [b.width, 0],
    [0, b.height],
    [b.width, b.height],
  ].map(([x, y]) => (b.rotate ? [b.left - y, b.top + x] : [b.left + x, b.top + y]));

describe('frameBox', () => {
  it('縦 (375×812) は回して、中は 812×375 の横画面', () => {
    const b = frameBox(375, 812, none);
    expect(b).toEqual({ left: 375, top: 0, width: 812, height: 375, rotate: true });
    // 回したあとは画面いっぱい (はみ出さない)
    const cs = corners(b);
    expect(Math.min(...cs.map((c) => c[0]))).toBe(0);
    expect(Math.max(...cs.map((c) => c[0]))).toBe(375);
    expect(Math.min(...cs.map((c) => c[1]))).toBe(0);
    expect(Math.max(...cs.map((c) => c[1]))).toBe(812);
    // 中の左上 (0, 0) は画面の右上 = 端末を左に倒すと左上になる
    expect(cs[0]).toEqual([375, 0]);
  });

  it('縦で切り欠きの余白 (上 47・下 34) をよける', () => {
    const b = frameBox(390, 844, { top: 47, right: 0, bottom: 34, left: 0 });
    expect(b).toEqual({ left: 390, top: 47, width: 763, height: 390, rotate: true });
    const cs = corners(b);
    expect(Math.min(...cs.map((c) => c[1]))).toBe(47);
    expect(Math.max(...cs.map((c) => c[1]))).toBe(844 - 34);
  });

  it('本当に横 (812×375) なら回さない', () => {
    expect(frameBox(812, 375, { top: 0, right: 47, bottom: 21, left: 47 })).toEqual({ left: 47, top: 0, width: 718, height: 354, rotate: false });
  });
});
