// 補給の拠点 (S2-06、見た目部 5b 章「拠点の在庫のバー」)。補給の重ね表示のあいだだけ、自国の拠点のマスに
// 暗い札 + 糧食・燃料・弾薬の 3 本の縦のバー (上限に対する在庫)。優先の拠点は金のふち。値は sim の depotsOf。
import { Container, Graphics } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';

export type DepotMark = { col: number; row: number; food: number; fuel: number; ammo: number; max: number; priority: boolean };

const BAR = [0x9bc26b, 0x5b8fb4, 0xc98a3a];
export const MIN_HEX_PX_FOR_DEPOTS = 10;

export class DepotLayer implements MapLayer {
  readonly container = new Container();
  private g = new Graphics();
  private items: DepotMark[] = [];
  private lastKey = '';

  constructor() {
    this.container.addChild(this.g);
  }

  set(view: MapView, items: DepotMark[]): void {
    this.items = items;
    this.lastKey = '#';
    view.requestDraw();
  }

  update(view: MapView): boolean {
    const cam = view.cam;
    const on = this.items.length > 0 && cam.hexPx >= MIN_HEX_PX_FOR_DEPOTS;
    const key = on ? `${cam.cx},${cam.cy},${cam.scale},${cam.viewW},${cam.viewH}` : '';
    if (key === this.lastKey) return false;
    this.lastKey = key;
    const g = this.g;
    g.clear();
    if (!on) return false;
    const w = 16, h = 14;
    for (const d of this.items) {
      const [x, y] = cellCenter(d.col, d.row);
      const [sx0, sy0] = cam.toScreen(x, y);
      if (sx0 < -20 || sy0 < -20 || sx0 > cam.viewW + 20 || sy0 > cam.viewH + 20) continue;
      // マスの右上に寄せる (都市・町の印と重ならないよう)
      const sx = sx0 + cam.scale * 0.35, sy = sy0 - cam.scale * 0.55 - h / 2;
      g.roundRect(sx - w / 2, sy - h / 2, w, h, 3).fill({ color: 0x0c1117, alpha: 0.88 }).stroke({ width: d.priority ? 2 : 1, color: d.priority ? 0xe2b85a : 0x8d99a6 });
      [d.food, d.fuel, d.ammo].forEach((v, k) => {
        const bh = (h - 4) * Math.max(0, Math.min(1, v / Math.max(1, d.max)));
        const bx = sx - w / 2 + 2.5 + k * 4;
        g.rect(bx, sy + h / 2 - 2 - (h - 4), 3, h - 4).fill({ color: 0x263140 });
        if (bh > 0) g.rect(bx, sy + h / 2 - 2 - bh, 3, bh).fill({ color: BAR[k] });
      });
    }
    return false;
  }
}
