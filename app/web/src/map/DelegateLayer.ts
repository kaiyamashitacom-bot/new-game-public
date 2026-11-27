// 任せた部隊を選んだときの印 (S2-37): 担当の範囲 (home から 8 マス) を薄く、次に行く先・攻める先へ細い矢印。
// 範囲は六角形の距離 8 の外の辺をそのまま描くかわりに、真ん中から 8.5 マス分の六角形で近づける (薄い目安)。
import { Container, Graphics } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';

export type DelegateMark = { home: [number, number]; from: [number, number]; to?: [number, number] };
/** 軍の作戦の線 (段階 3a S3-10): 前線の線と、攻めの矢印 (start → 1 段目 → 2 段目 …。stage より前の段は薄く) */
export type OpsMark = { line: [number, number][]; start?: [number, number]; arrows: [number, number][]; stage: number };
const GOLD = 0xe2b85a;

export class DelegateLayer implements MapLayer {
  readonly container = new Container();
  private g = new Graphics();
  private marks: DelegateMark[] = [];
  private ops: OpsMark[] = [];
  private lastKey = '';

  constructor() {
    this.container.addChild(this.g);
  }

  set(view: MapView, marks: DelegateMark[]): void {
    this.marks = marks;
    this.lastKey = '#';
    view.requestDraw();
  }

  setOps(view: MapView, ops: OpsMark[]): void {
    this.ops = ops;
    this.lastKey = '#';
    view.requestDraw();
  }

  update(view: MapView): boolean {
    const cam = view.cam;
    const key = `${cam.cx},${cam.cy},${cam.scale},${cam.viewW},${cam.viewH}`;
    if (key === this.lastKey) return false;
    this.lastKey = key;
    const g = this.g;
    g.clear();
    const r = cam.scale;
    this.drawOps(view);
    if (!this.marks.length) return false;
    const seen = new Set<string>();
    for (const m of this.marks) {
      const k = m.home.join(',');
      if (seen.has(k)) continue;
      seen.add(k);
      const [hx, hy] = cam.toScreen(...cellCenter(m.home[0], m.home[1]));
      // 距離 8 の六角形 (尖った向き): 角までの長さ = 8.5 マス × 1 マスの幅 (√3 r)
      const R = 8.5 * Math.sqrt(3) * r;
      const pts: number[] = [];
      for (let e = 0; e < 6; e++) {
        const a = (Math.PI / 180) * (60 * e);
        pts.push(hx + R * Math.cos(a), hy + R * Math.sin(a));
      }
      g.poly(pts).fill({ color: GOLD, alpha: 0.06 }).stroke({ width: 1.5, color: GOLD, alpha: 0.45 });
    }
    let arrows = false;
    for (const m of this.marks) {
      if (!m.to) continue;
      const [x0, y0] = cam.toScreen(...cellCenter(m.from[0], m.from[1]));
      const [x1, y1] = cam.toScreen(...cellCenter(m.to[0], m.to[1]));
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 2 || len > cam.viewW * 3) continue;
      const ux = (x1 - x0) / len, uy = (y1 - y0) / len, hs = Math.max(6, r * 0.35);
      g.moveTo(x0, y0).lineTo(x1 - ux * hs * 0.6, y1 - uy * hs * 0.6);
      g.moveTo(x1, y1).lineTo(x1 - ux * hs - uy * hs * 0.5, y1 - uy * hs + ux * hs * 0.5).moveTo(x1, y1).lineTo(x1 - ux * hs + uy * hs * 0.5, y1 - uy * hs - ux * hs * 0.5);
      arrows = true;
    }
    if (arrows) g.stroke({ width: Math.max(1.5, r * 0.07), color: GOLD, alpha: 0.9, cap: 'round' });
    return false;
  }

  private drawOps(view: MapView): void {
    const cam = view.cam, g = this.g, r = cam.scale;
    const scr = (p: [number, number]) => cam.toScreen(...cellCenter(p[0], p[1]));
    for (const o of this.ops) {
      // 前線の線: 太い青灰の線 (となりどうしだけつなぐ。東西の回り込みは切る)
      let any = false;
      for (let k = 0; k + 1 < o.line.length; k++) {
        const [x0, y0] = scr(o.line[k]), [x1, y1] = scr(o.line[k + 1]);
        if (Math.hypot(x1 - x0, y1 - y0) > r * 3) continue;
        g.moveTo(x0, y0).lineTo(x1, y1);
        any = true;
      }
      if (any) g.stroke({ width: Math.max(2, r * 0.22), color: 0x8fb3c9, alpha: 0.75, cap: 'round', join: 'round' });
      // 攻めの矢印: 段ごとに太い矢 (済んだ段は薄く)
      let prev = o.start;
      o.arrows.forEach((t, k) => {
        if (!prev) {
          prev = t;
          return;
        }
        const [x0, y0] = scr(prev), [x1, y1] = scr(t);
        prev = t;
        const len = Math.hypot(x1 - x0, y1 - y0);
        if (len < 4 || len > cam.viewW * 3) return;
        const ux = (x1 - x0) / len, uy = (y1 - y0) / len, hs = Math.max(8, r * 0.6);
        const a = k < o.stage ? 0.35 : 0.95;
        g.moveTo(x0, y0).lineTo(x1 - ux * hs * 0.7, y1 - uy * hs * 0.7).stroke({ width: Math.max(3, r * 0.2), color: 0xe2603f, alpha: a, cap: 'round' });
        g.poly([x1, y1, x1 - ux * hs - uy * hs * 0.6, y1 - uy * hs + ux * hs * 0.6, x1 - ux * hs + uy * hs * 0.6, y1 - uy * hs - ux * hs * 0.6]).fill({ color: 0xe2603f, alpha: a });
      });
    }
  }
}
