// 地図のカメラ。cx, cy は画面の真ん中に来る世界の点。scale は「世界の 1 単位 = 何 CSS px」
// 東西は回り込むので cx は世界の幅で割った余りに保つ。

import { SQRT3 } from './hexMath';

export class Camera {
  cx = 0;
  cy = 0;
  scale = 1;
  minScale = 0.2;
  maxScale = 60;
  /** 世界の幅・高さ (世界の単位)。地図が広がったら setWorldSize で変える */
  worldW = 1;
  worldH = 1;
  viewW = 1;
  viewH = 1;

  setWorldSize(cols: number, rows: number): void {
    this.worldW = cols * SQRT3;
    this.worldH = rows * 1.5;
    this.clamp();
  }

  /** 1 マスの横幅が何 px か */
  get hexPx(): number {
    return this.scale * SQRT3;
  }

  toWorld(sx: number, sy: number): [number, number] {
    return [(sx - this.viewW / 2) / this.scale + this.cx, (sy - this.viewH / 2) / this.scale + this.cy];
  }

  /** 世界の点 → 画面の点。東西の回り込みのうち、カメラにいちばん近い写しを選ぶ */
  toScreen(wx: number, wy: number): [number, number] {
    let dx = wx - this.cx;
    const w = this.worldW;
    dx -= Math.round(dx / w) * w;
    return [dx * this.scale + this.viewW / 2, (wy - this.cy) * this.scale + this.viewH / 2];
  }

  panBy(dxPx: number, dyPx: number): void {
    this.cx -= dxPx / this.scale;
    this.cy -= dyPx / this.scale;
    this.clamp();
  }

  zoomAt(sx: number, sy: number, factor: number): void {
    const [wx, wy] = this.toWorld(sx, sy);
    this.scale = Math.min(this.maxScale, Math.max(this.minScale, this.scale * factor));
    this.cx = wx - (sx - this.viewW / 2) / this.scale;
    this.cy = wy - (sy - this.viewH / 2) / this.scale;
    this.clamp();
  }

  /** いちばん引いた大きさ: 画面の横幅が世界 1 周ぶんを超えない所 (同じ大陸が 2 つ並んで見えない。STAGE1 S1-05 UQ3) */
  fitMinScale(): void {
    if (this.worldW <= 1) return; // まだ地図がない
    this.minScale = this.viewW / this.worldW;
    this.clamp();
  }

  clamp(): void {
    this.scale = Math.min(this.maxScale, Math.max(this.minScale, this.scale));
    this.cx = ((this.cx % this.worldW) + this.worldW) % this.worldW;
    // 南北は回り込まない。画面より世界が低いときは真ん中に置く
    const halfH = this.viewH / 2 / this.scale;
    if (this.worldH <= halfH * 2) this.cy = this.worldH / 2;
    else this.cy = Math.max(halfH - 2, Math.min(this.worldH - halfH + 2, this.cy));
  }
}
