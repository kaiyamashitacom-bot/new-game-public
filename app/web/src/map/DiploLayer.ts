// 外交の地図の印 (S4-13、見本 art/mockups/stage4.html 3): 効いている非武装の帯は白っぽい斜線 (#f4f1ea)、
// 提案を組み立てている間は 渡す領土 = 白いふち + 薄い白の斜線、選んだ非武装の帯 = 斜線を濃く。寄ったとき (5 px〜) だけ描く
import { Container, Graphics } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';

export const MIN_HEX_PX_FOR_DIPLO = 5;
const DMZ = 0xf4f1ea;
const WHITE = 0xffffff;

type Cell = [number, number];

export class DiploLayer implements MapLayer {
  readonly container = new Container();
  private g = new Graphics();
  private dmz: Cell[] = [];
  private terr: Cell[] = [];
  private draftDmz: Cell[] = [];
  private lastKey = '';

  constructor() {
    this.container.addChild(this.g);
  }

  set(view: MapView, marks: { dmz: Cell[]; territory: Cell[]; draftDmz: Cell[] }): void {
    this.dmz = marks.dmz;
    this.terr = marks.territory;
    this.draftDmz = marks.draftDmz;
    this.lastKey = '#';
    view.requestDraw();
  }

  update(view: MapView): boolean {
    const cam = view.cam;
    const any = this.dmz.length + this.terr.length + this.draftDmz.length > 0;
    const on = any && cam.hexPx >= MIN_HEX_PX_FOR_DIPLO;
    const key = on ? `${cam.cx},${cam.cy},${cam.scale},${cam.viewW},${cam.viewH}` : '';
    if (key === this.lastKey) return false;
    this.lastKey = key;
    const g = this.g;
    g.clear();
    if (!on) return false;
    const r = cam.scale;
    const lw = Math.max(1, cam.hexPx / 16);
    const draw = (cells: Cell[], color: number, alpha: number, fill: number, outline: boolean) => {
      for (const [col, row] of cells) {
        const [x, y] = cellCenter(col, row);
        const [sx, sy] = cam.toScreen(x, y);
        if (sx < -r || sy < -r || sx > cam.viewW + r || sy > cam.viewH + r) continue;
        const rr = r * 0.9;
        const pts: number[] = [];
        for (let k = 0; k < 6; k++) {
          const a = (Math.PI / 180) * (60 * k - 30);
          pts.push(sx + rr * Math.cos(a), sy + rr * Math.sin(a));
        }
        g.poly(pts).fill({ color, alpha: fill });
        if (outline) g.poly(pts).stroke({ width: lw * 1.5, color, alpha: 0.95 });
        // 斜線 3 本 (六角の内側に収まる長さ)
        for (const t of [-0.45, 0, 0.45]) {
          const cx = sx + t * rr;
          const cy = sy;
          const h = rr * (0.62 - Math.abs(t) * 0.5);
          g.moveTo(cx - h * 0.6, cy + h).lineTo(cx + h * 0.6, cy - h);
        }
        g.stroke({ width: lw, color, alpha });
      }
    };
    draw(this.dmz, DMZ, 0.55, 0.06, false);
    draw(this.draftDmz, DMZ, 0.9, 0.12, false);
    draw(this.terr, WHITE, 0.6, 0.1, true);
    return false;
  }
}
