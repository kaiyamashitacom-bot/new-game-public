// 建設中の物の進みの輪 (見た目部 15 章・設計部 23:09)。自国の建設の列のマス (道路・鉄道は 2 マスのまん中) に、
// 暗い輪の上に金の弧 (進み)。順番待ちは点線の輪、順番待ちのマスが敵に支配されているときは赤。値は sim の buildQueue。
import { Container, Graphics } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';

export type JobMark = { col: number; row: number; col2?: number; row2?: number; progress: number; waiting: boolean; blocked: boolean };
export const MIN_HEX_PX_FOR_JOBS = 12;

export class JobLayer implements MapLayer {
  readonly container = new Container();
  private g = new Graphics();
  private items: JobMark[] = [];
  private lastKey = '';

  constructor() {
    this.container.addChild(this.g);
  }

  set(view: MapView, items: JobMark[]): void {
    this.items = items;
    this.lastKey = '#';
    view.requestDraw();
  }

  update(view: MapView): boolean {
    const cam = view.cam;
    const on = this.items.length > 0 && cam.hexPx >= MIN_HEX_PX_FOR_JOBS;
    const key = on ? `${cam.cx},${cam.cy},${cam.scale},${cam.viewW},${cam.viewH}` : '';
    if (key === this.lastKey) return false;
    this.lastKey = key;
    const g = this.g;
    g.clear();
    if (!on) return false;
    const rad = Math.max(4, Math.min(10, cam.scale * 0.32));
    for (const j of this.items) {
      let [x, y] = cellCenter(j.col, j.row);
      if (j.col2 !== undefined && j.row2 !== undefined) {
        const [x2, y2] = cellCenter(j.col2, j.row2);
        if (Math.abs(x2 - x) < 3) {
          x = (x + x2) / 2;
          y = (y + y2) / 2;
        }
      }
      const [sx, sy] = cam.toScreen(x, y + 0.42);
      if (sx < -20 || sy < -20 || sx > cam.viewW + 20 || sy > cam.viewH + 20) continue;
      g.circle(sx, sy, rad + 1.5).fill({ color: 0x0c1117, alpha: 0.75 });
      g.circle(sx, sy, rad).stroke({ width: 2, color: 0x263140 });
      const p = Math.max(0, Math.min(1, j.progress));
      if (p > 0) {
        const a0 = -Math.PI / 2;
        g.moveTo(sx + Math.cos(a0) * rad, sy + Math.sin(a0) * rad).arc(sx, sy, rad, a0, a0 + p * Math.PI * 2).stroke({ width: 2.5, color: j.blocked ? 0xe2603f : 0xe2b85a, cap: 'round' });
      }
      if (j.waiting) g.circle(sx, sy, rad * 0.35).fill({ color: j.blocked ? 0xe2603f : 0x8d99a6 });
    }
    return false;
  }
}
