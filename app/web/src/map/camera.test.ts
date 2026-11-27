import { describe, expect, it } from 'vitest';
import { Camera } from './camera';
import { cellCenter, pointToCell, mod } from './hexMath';
import { countryCentroids } from './LabelLayer';

describe('Camera', () => {
  const cam = () => {
    const c = new Camera();
    c.viewW = 800;
    c.viewH = 600;
    c.setWorldSize(1000, 500);
    c.fitMinScale();
    c.scale = 10;
    c.cx = 500;
    c.cy = 300;
    return c;
  };

  it('画面 → 世界 → 画面で同じ点に戻る', () => {
    const c = cam();
    const [wx, wy] = c.toWorld(123, 456);
    const [sx, sy] = c.toScreen(wx, wy);
    expect(sx).toBeCloseTo(123, 6);
    expect(sy).toBeCloseTo(456, 6);
  });

  it('拡大しても指の下の点は動かない', () => {
    const c = cam();
    const before = c.toWorld(200, 150);
    c.zoomAt(200, 150, 1.7);
    const after = c.toWorld(200, 150);
    expect(after[0]).toBeCloseTo(before[0], 6);
    expect(after[1]).toBeCloseTo(before[1], 6);
  });

  it('東西は回り込む (世界の幅だけ動かすと同じ場所)', () => {
    const c = cam();
    const x0 = c.cx;
    c.panBy(-c.worldW * c.scale, 0);
    expect(c.cx).toBeCloseTo(x0, 6);
  });

  it('つなぎ目の向こうの点は近い方の写しで画面に出る', () => {
    const c = cam();
    c.cx = 1; // 西の端の近く
    const [sx] = c.toScreen(c.worldW - 1, c.cy); // 東の端の点
    expect(sx).toBeCloseTo(c.viewW / 2 - 2 * c.scale, 6);
  });

  it('南北は世界の外へ出すぎない', () => {
    const c = cam();
    c.panBy(0, 1e9);
    expect(c.cy).toBeGreaterThanOrEqual(0);
    c.panBy(0, -1e9);
    expect(c.cy).toBeLessThanOrEqual(c.worldH);
  });
});

describe('hexMath (sim の式と同じ)', () => {
  it('マスの中心 → マスで同じマスに戻る', () => {
    for (const [col, row] of [[0, 0], [5, 3], [999, 499], [12, 7], [400, 250]]) {
      const [x, y] = cellCenter(col, row);
      expect(pointToCell(x, y)).toEqual([col, row]);
      // 中心から少しずらしても同じマス
      expect(pointToCell(x + 0.4, y - 0.3)).toEqual([col, row]);
    }
  });
  it('mod は負の数も 0 以上にする', () => {
    expect(mod(-1, 1000)).toBe(999);
    expect(mod(1000, 1000)).toBe(0);
  });
});

describe('countryCentroids', () => {
  it('つなぎ目をまたぐ国の真ん中はつなぎ目の近くになる', () => {
    const cols = 100, rows = 10;
    const owner = (c: number) => (c < 5 || c >= 95 ? 1 : 0);
    const m = countryCentroids(cols, (c) => owner(c), rows);
    const p = m.get(1)!;
    expect(Math.min(p.col, cols - p.col)).toBeLessThanOrEqual(3);
  });
});
