// 東西の回り込みをまたぐ線 (11/16 空の道・海の道が地図を横切って遠回りに描かれていた)
import { describe, expect, it } from 'vitest';
import { cellCenter, mod, unwrapCols } from './hexMath';
import { airLanePoints } from './SeaLaneLayer';

const COLS = 1000;
const W = cellCenter(COLS, 0)[0]; // 世界の幅 (camera の worldW と同じ)

/** つながった点の並びの、となりどうしの横の差 (世界の単位) */
const gaps = (pts: [number, number][]) =>
  pts.slice(1).map(([c, r], k) => Math.abs(cellCenter(c, r)[0] - cellCenter(...pts[k])[0]));

describe('unwrapCols', () => {
  it('つなぎ目をまたぐ海の道のマスの並び: 1 つ前の点の近い側に並ぶ (となりの差は世界の半分より小さい)', () => {
    const raw: [number, number][] = [
      [996, 10],
      [997, 10],
      [998, 11],
      [999, 11],
      [0, 12],
      [1, 12],
      [2, 13],
    ];
    expect(Math.max(...gaps(raw))).toBeGreaterThan(W / 2); // ほどく前は 999 → 0 で世界を横切る
    const out = unwrapCols(raw, COLS);
    expect(Math.max(...gaps(out))).toBeLessThan(W / 2);
    expect(out.map(([c]) => c)).toEqual([996, 997, 998, 999, 1000, 1001, 1002]);
    // 行は変わらず、回り込みを戻せば同じマス
    expect(out.map(([c, r]) => [mod(c, COLS), r])).toEqual(raw);
  });

  it('西へまたぐ向きも同じ (列が負になる)。つなぎ目をまたがない線はそのまま', () => {
    const out = unwrapCols(
      [
        [1, 5],
        [0, 5],
        [999, 5],
        [998, 6],
      ],
      COLS,
    );
    expect(out.map(([c]) => c)).toEqual([1, 0, -1, -2]);
    const flat: [number, number][] = [
      [400, 1],
      [401, 2],
      [402, 2],
    ];
    expect(unwrapCols(flat, COLS)).toEqual(flat);
  });
});

describe('airLanePoints', () => {
  it('両端がつなぎ目の両側にある空の道は、つなぎ目を越える短い側を通る', () => {
    const a: [number, number] = [990, 20];
    const b: [number, number] = [8, 26];
    const pts = airLanePoints(a, b, COLS);
    // 端から端まで 18 列 (遠回りなら 982 列)
    expect(pts.length).toBeLessThan(30);
    expect(Math.max(...gaps(pts))).toBeLessThan(W / 2);
    expect(pts[0]).toEqual(a);
    const end = pts[pts.length - 1];
    expect(end).toEqual([1008, 26]); // つなぎ目の向こうの写し
    expect([mod(end[0], COLS), end[1]]).toEqual(b);
    // 列は西の端から東へ、つなぎ目 (列 1000) をまたいで単調にふえる
    for (let k = 1; k < pts.length; k++) expect(pts[k][0]).toBeGreaterThan(pts[k - 1][0]);
    expect(pts.some(([c]) => c < COLS) && pts.some(([c]) => c > COLS)).toBe(true);
  });

  it('cols を渡さないときは前と同じ (まっすぐ埋めるだけ)', () => {
    expect(airLanePoints([0, 0], [2, 0])).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
    ]);
  });
});
