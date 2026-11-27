// 飛び地 (GAME_RULES d930728、sim の Country.exclave): 本土とつながっていない自国のマス。色は自国のまま、
// マスの内側に琥珀の細いふちと薄い塗りを重ねて「人口・食料・建物の働きが半分・補給が届きにくい」所だと分かるようにする。
// マスの番号は帳簿 (ledger.exclave) から。寄ったとき (6 px〜) だけ描く
import { Container, Graphics } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';

export const MIN_HEX_PX_FOR_EXCLAVE = 6;
const AMBER = 0xd9a03a;

export class ExclaveLayer implements MapLayer {
  readonly container = new Container();
  private g = new Graphics();
  private cells: [number, number][] = [];
  private lastKey = '';

  constructor() {
    this.container.addChild(this.g);
  }

  set(view: MapView, cells: [number, number][]): void {
    this.cells = cells;
    this.lastKey = '#';
    view.requestDraw();
  }

  update(view: MapView): boolean {
    const cam = view.cam;
    const on = this.cells.length > 0 && cam.hexPx >= MIN_HEX_PX_FOR_EXCLAVE;
    const key = on ? `${cam.cx},${cam.cy},${cam.scale},${cam.viewW},${cam.viewH}` : '';
    if (key === this.lastKey) return false;
    this.lastKey = key;
    const g = this.g;
    g.clear();
    if (!on) return false;
    const r = cam.scale * 0.82; // 少し内側 (国境の線と重ねない)
    for (const [col, row] of this.cells) {
      const [x, y] = cellCenter(col, row);
      const [sx, sy] = cam.toScreen(x, y);
      if (sx < -r || sy < -r || sx > cam.viewW + r || sy > cam.viewH + r) continue;
      const pts: number[] = [];
      for (let k = 0; k < 6; k++) {
        const a = (Math.PI / 180) * (60 * k - 30); // とがった頭
        pts.push(sx + r * Math.cos(a), sy + r * Math.sin(a));
      }
      g.poly(pts).fill({ color: AMBER, alpha: 0.12 }).stroke({ width: Math.max(1, cam.hexPx / 14), color: AMBER, alpha: 0.85 });
    }
    return false;
  }
}
