// 建国の下見: 建てたときの領土 (半径 4) と町 2 つを薄く見せる (STAGE1 S1-13)。位置は sim の foundingPlan の答え。
import { Container, Graphics } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';

export type PreviewCells = { territory: [number, number][]; towns: [number, number][]; buildings?: [number, number][]; color: number };

const CORNERS = [0, 1, 2, 3, 4, 5].map((k) => {
  const a = (Math.PI / 180) * (60 * k - 90);
  return [Math.cos(a), Math.sin(a)] as const;
});

export class PreviewLayer implements MapLayer {
  readonly container = new Container();
  private g = new Graphics();
  private cells: PreviewCells | undefined;
  private lastKey = '';

  constructor() {
    this.container.addChild(this.g);
  }

  set(view: MapView, cells: PreviewCells | undefined): void {
    this.cells = cells;
    // 空にしたときも次の update で必ず消す ('' のままだと「空 = 変わらず」と見て clear されず、前の絵が画面に残っていた)
    this.lastKey = '#';
    view.requestDraw();
  }

  update(view: MapView): boolean {
    const cam = view.cam;
    const key = this.cells ? `${cam.cx},${cam.cy},${cam.scale},${cam.viewW},${cam.viewH}` : '';
    if (key === this.lastKey) return false;
    this.lastKey = key;
    this.g.clear();
    if (!this.cells) return false;
    const r = cam.scale; // マスの半径 (px)
    for (const [col, row] of this.cells.territory) {
      const [x, y] = cellCenter(col, row);
      const [sx, sy] = cam.toScreen(x, y);
      if (sx < -r || sy < -r || sx > cam.viewW + r || sy > cam.viewH + r) continue;
      this.g.poly(CORNERS.flatMap(([cx, cy]) => [sx + cx * r, sy + cy * r]));
    }
    this.g.fill({ color: this.cells.color, alpha: 0.38 });
    for (const [col, row] of this.cells.towns) {
      const [x, y] = cellCenter(col, row);
      const [sx, sy] = cam.toScreen(x, y);
      this.g.circle(sx, sy, Math.max(4, r * 0.35));
    }
    this.g.fill({ color: 0xf2f4f6 }).stroke({ width: 1.5, color: 0x0b0f14 });
    // 自動で建つ物 (小さな四角)
    for (const [col, row] of this.cells.buildings ?? []) {
      const [x, y] = cellCenter(col, row);
      const [sx, sy] = cam.toScreen(x, y);
      const q = Math.max(3, r * 0.28);
      this.g.rect(sx - q, sy - q, q * 2, q * 2);
    }
    if (this.cells.buildings?.length) this.g.fill({ color: 0xe9edf1, alpha: 0.85 }).stroke({ width: 1, color: 0x0b0f14 });
    return false;
  }
}
