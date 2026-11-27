// 画面の点 ⇄ 「世界の通しの列・行」。式は sim の hex.ts のものを使う (マスの大きさ = 1)。
// シェーダー (shader.ts) にも同じ式を GLSL で書いている。hex.ts の式が変わったら shader.ts も直す。
import { colRowToPixel, pixelToColRow } from '@game/sim';

export const SQRT3 = Math.sqrt(3);

/** 世界の点 → 世界の通しの列・行 (列は回り込み前の値) */
export function pointToCell(wx: number, wy: number): [number, number] {
  const { col, row } = pixelToColRow(wx, wy, 1);
  return [col + 0, row + 0]; // -0 を 0 にそろえる
}

/** 世界の通しの列・行 → マスの中心 */
export function cellCenter(col: number, row: number): [number, number] {
  const { x, y } = colRowToPixel(col, row, 1);
  return [x, y];
}

/** 余りを 0 以上にそろえる */
export function mod(a: number, n: number): number {
  return ((a % n) + n) % n;
}

/**
 * 東西の回り込みをまたぐ線 (11/16 空の道・海の道): 点の並び (表示の列・行) の列を、1 つ前の点から見て近い側の写しにずらす。
 * 列の差が世界の半分 (cols / 2) を超えたら ±cols する。行はそのまま。cols ずらしても行の偶奇は変わらないので、
 * マスの中心はちょうど世界の幅 (camera の worldW) だけずれる。戻り値の列は 0〜cols の外に出ることがある
 */
export function unwrapCols(pts: readonly (readonly [number, number])[], cols: number): [number, number][] {
  const out: [number, number][] = [];
  let prev: number | undefined;
  for (const [c, r] of pts) {
    const x = prev === undefined || cols <= 0 ? c : c - Math.round((c - prev) / cols) * cols;
    out.push([x, r]);
    prev = x;
  }
  return out;
}
