import { describe, expect, it } from 'vitest';
import {
  CHUNK,
  colOf,
  createLayout,
  distance,
  hexAt,
  hexToPixel,
  insertChunkColumns,
  neighbor,
  opposite,
  pixelToHex,
  rowOf,
} from '../src/hex';

const L = () => createLayout(40, 20);

describe('S1-02 六角形の座標と区画', () => {
  it('大きさは 1000 × 500、区画 800', () => {
    const l = L();
    expect(l.width).toBe(1000);
    expect(l.height).toBe(500);
    expect(l.chunks.size).toBe(800);
  });

  it('番号 ⇄ 座標の往復', () => {
    const l = L();
    for (const [c, r] of [
      [0, 0],
      [24, 24],
      [25, 25],
      [999, 499],
      [512, 263],
    ]) {
      const id = hexAt(l, c, r);
      expect(colOf(l, id)).toBe(c);
      expect(rowOf(l, id)).toBe(r);
    }
  });

  it('(1) 区画の境とつなぎ目でのとなり', () => {
    const l = L();
    // 区画の境: 列 24 の東は列 25 (別の区画)
    const a = hexAt(l, 24, 10);
    const b = neighbor(l, a, 0);
    expect(colOf(l, b)).toBe(25);
    expect(b >> 10).not.toBe(a >> 10);
    // 行の境: 偶数の行 24 の南東は (24, 25)、奇数の行 25 の南東は (25, 26)
    expect([colOf(l, neighbor(l, hexAt(l, 24, 24), 5)), rowOf(l, neighbor(l, hexAt(l, 24, 24), 5))]).toEqual([
      24, 25,
    ]);
    expect([colOf(l, neighbor(l, hexAt(l, 24, 25), 5)), rowOf(l, neighbor(l, hexAt(l, 24, 25), 5))]).toEqual([
      25, 26,
    ]);
    // つなぎ目: 列 999 の東は列 0、列 0 の西は列 999
    expect(colOf(l, neighbor(l, hexAt(l, 999, 7), 0))).toBe(0);
    expect(colOf(l, neighbor(l, hexAt(l, 0, 8), 3))).toBe(999);
    // 奇数の行の列 999 の北東は列 0
    expect(colOf(l, neighbor(l, hexAt(l, 999, 9), 1))).toBe(0);
    // 上下の端の外は -1
    expect(neighbor(l, hexAt(l, 5, 0), 1)).toBe(-1);
    expect(neighbor(l, hexAt(l, 5, 499), 5)).toBe(-1);
  });

  it('となりのとなり (反対の方向) で戻る', () => {
    const l = L();
    for (const [c, r] of [
      [0, 0],
      [999, 13],
      [24, 24],
      [500, 250],
      [0, 499],
    ]) {
      const id = hexAt(l, c, r);
      for (let d = 0; d < 6; d++) {
        const n = neighbor(l, id, d);
        if (n < 0) continue;
        expect(neighbor(l, n, opposite(d))).toBe(id);
        expect(distance(l, id, n)).toBe(1);
      }
    }
  });

  it('(2) 距離の対称性と回り込み', () => {
    const l = L();
    const pts = [
      [0, 0],
      [999, 0],
      [10, 300],
      [990, 301],
      [500, 250],
      [3, 499],
    ].map(([c, r]) => hexAt(l, c, r));
    for (const a of pts) for (const b of pts) expect(distance(l, a, b)).toBe(distance(l, b, a));
    expect(distance(l, hexAt(l, 0, 0), hexAt(l, 999, 0))).toBe(1);
    expect(distance(l, hexAt(l, 10, 300), hexAt(l, 990, 300))).toBe(20);
    expect(distance(l, hexAt(l, 0, 0), hexAt(l, 0, 10))).toBe(10);
  });

  it('(3) ピクセル → マス → ピクセルの往復', () => {
    const l = L();
    for (const [c, r] of [
      [0, 0],
      [1, 1],
      [700, 333],
      [999, 499],
    ]) {
      const id = hexAt(l, c, r);
      const p = hexToPixel(l, id, 10);
      expect(pixelToHex(l, p.x, p.y, 10)).toBe(id);
      expect(pixelToHex(l, p.x + 3, p.y - 4, 10)).toBe(id);
    }
  });

  it('(4) 果ての海に区画の列 4 本を差し込んでも、もとのマスの番号ととなりが変わらない', () => {
    const l = L();
    // 目印: すべてのマスの「番号 → となり 6 つ」を覚える
    const before = new Map<number, number[]>();
    for (const id of l.chunks.keys()) {
      for (let i = 0; i < CHUNK * CHUNK; i++) {
        const h = (id << 10) + i;
        before.set(
          h,
          [0, 1, 2, 3, 4, 5].map((d) => neighbor(l, h, d)),
        );
      }
    }
    l.hex.owner[hexAt(l, 500, 250)] = 7;
    const marked = hexAt(l, 500, 250);
    // つなぎ目 (並びの最後の後ろ = 列 39 と 0 の間) に 4 本差し込む
    const newCx = insertChunkColumns(
      l,
      l.columnOrder.length,
      [0, 1, 2, 3].map(() => ({ chunks: [] })),
    );
    expect(newCx).toEqual([40, 41, 42, 43]);
    expect(l.width).toBe(1100);
    expect(l.chunks.size).toBe(880);
    expect(l.hex.owner[marked]).toBe(7);
    let changed = 0;
    for (const [h, ns] of before) {
      const now = [0, 1, 2, 3, 4, 5].map((d) => neighbor(l, h, d));
      if (now.some((n, d) => n !== ns[d])) {
        changed++;
        // 変わってよいのは つなぎ目の列 (0 と 999) だけ
        const c = colOf(l, h);
        expect(c === 0 || c === 999).toBe(true);
      }
    }
    expect(changed).toBeGreaterThan(0);
    // 新しい列は 999 の東、0 の西
    expect(colOf(l, neighbor(l, hexAt(l, 999, 4), 0))).toBe(1000);
    expect(colOf(l, neighbor(l, hexAt(l, 0, 4), 3))).toBe(1099);
  });

  it('真ん中に差し込むと、東側のマスの列の数字はずれるが番号は同じ', () => {
    const l = L();
    const id = hexAt(l, 600, 100);
    insertChunkColumns(l, 20, [{ chunks: [] }]);
    expect(colOf(l, id)).toBe(625);
    expect(hexAt(l, 625, 100)).toBe(id);
  });
});
