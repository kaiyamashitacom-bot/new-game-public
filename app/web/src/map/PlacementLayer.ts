// なぞって置く物の影 (見た目部 15 章 段 N・S2-33、道路・鉄道は planEdges)。
// 置けるマスは白 20%、置けないマスは赤 45% + 白の × (STYLE 16 章)。道路・鉄道は並びの真ん中どうしを線でつなぐ。置けるかは sim の答え (画面で計算しない)。
import { Container, Graphics } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';

/** cells は表示の列・行。bad は置けないマス ('col,row')。edges = 線でつなぐ (道路・鉄道) */
export type Placement = { cells: [number, number][]; bad: Set<string>; edges: boolean };

const CORNERS = [0, 1, 2, 3, 4, 5].map((k) => {
  const a = (Math.PI / 180) * (60 * k - 90);
  return [Math.cos(a), Math.sin(a)] as const;
});
const GOLD = 0xe2b85a;
const RED = 0xe2603f;

export class PlacementLayer implements MapLayer {
  readonly container = new Container();
  private g = new Graphics();
  private p: Placement | undefined;
  private lastKey = '';

  constructor() {
    this.container.addChild(this.g);
  }

  set(view: MapView, p: Placement | undefined): void {
    this.p = p;
    this.lastKey = '#';
    view.requestDraw();
  }

  update(view: MapView): boolean {
    const cam = view.cam;
    const key = this.p ? `${cam.cx},${cam.cy},${cam.scale},${cam.viewW},${cam.viewH}` : '';
    if (key === this.lastKey) return false;
    this.lastKey = key;
    const g = this.g;
    g.clear();
    const p = this.p;
    if (!p || !p.cells.length) return false;
    const r = cam.scale;
    const pts = p.cells.map(([c, rr]) => {
      const [x, y] = cellCenter(c, rr);
      return cam.toScreen(x, y);
    });
    // 塗り (薄く) と縁
    for (const bad of [false, true]) {
      let any = false;
      p.cells.forEach(([c, rr], k) => {
        if (p.bad.has(`${c},${rr}`) !== bad) return;
        const [sx, sy] = pts[k];
        g.poly(CORNERS.flatMap(([kx, ky]) => [sx + kx * r * 0.9, sy + ky * r * 0.9]));
        any = true;
      });
      // 形がないのに fill / stroke すると前の形を赤で塗り直してしまう (Pixi v8。検証部 C1)
      if (!any) continue;
      // STYLE 16 章: 置けるマス = 白 20%、置けないマス = 赤 45% + 白の ×
      g.fill({ color: bad ? RED : 0xffffff, alpha: bad ? 0.45 : 0.2 }).stroke({ width: Math.max(1.5, r * 0.08), color: bad ? RED : 0xffffff, alpha: bad ? 0.95 : 0.55 });
    }
    let crosses = false;
    if (r >= 10)
      p.cells.forEach(([c, rr], k) => {
        if (!p.bad.has(`${c},${rr}`)) return;
        const [sx, sy] = pts[k], d = r * 0.28;
        g.moveTo(sx - d, sy - d).lineTo(sx + d, sy + d).moveTo(sx + d, sy - d).lineTo(sx - d, sy + d);
        crosses = true;
      });
    if (crosses) g.stroke({ width: Math.max(1.5, r * 0.09), color: 0xffffff, alpha: 0.9, cap: 'round' });
    if (p.edges && pts.length > 1) {
      // 東西の回り込みで画面の反対へ飛ぶ所はつながない
      for (let k = 0; k + 1 < pts.length; k++) {
        const [x0, y0] = pts[k], [x1, y1] = pts[k + 1];
        if (Math.hypot(x1 - x0, y1 - y0) > r * 3) continue;
        g.moveTo(x0, y0).lineTo(x1, y1);
      }
      g.stroke({ width: Math.max(2, r * 0.14), color: GOLD, alpha: 0.9, cap: 'round', join: 'round' });
    }
    return false;
  }
}
