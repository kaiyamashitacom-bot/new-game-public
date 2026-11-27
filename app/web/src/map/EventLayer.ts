// 海・空の戦いの印・爆撃の跡・荒れ地 (段階 2b S2-26・S2-29。TO_DEV_UI 21:44「むごい場面をくわしく描かない」)。
// - 荒れ地: マスに灰色の斜線 (戻った割合で薄くなる)。sim の wasteShare
// - 出来事の印: 世界の記録の海戦・撃沈・上陸・爆撃・誘導弾・灰燼弾のマスに小さな平らな印 (5 日で消える)
import { Container, Graphics } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';

export type WasteMark = { col: number; row: number; share: number };
export type EventMark = { col: number; row: number; kind: string; age: number };

const CORNERS = [0, 1, 2, 3, 4, 5].map((k) => {
  const a = (Math.PI / 180) * (60 * k - 90);
  return [Math.cos(a), Math.sin(a)] as const;
});

export class EventLayer implements MapLayer {
  readonly container = new Container();
  private g = new Graphics();
  private wastes: WasteMark[] = [];
  private events: EventMark[] = [];
  private lastKey = '';
  /** 灰燼弾の狙いの下見 (まん中・まわり・衝撃の届く所の輪) */
  private rings: { col: number; row: number; radii: number[] } | undefined;

  setRings(view: MapView, rings: { col: number; row: number; radii: number[] } | undefined): void {
    this.rings = rings;
    this.lastKey = '#';
    view.requestDraw();
  }

  /** 選んだ監視塔の見える範囲 (白い輪。高山でえぐれる形は sim の見えるマスの絵が出す) */
  private vision: { col: number; row: number; radius: number } | undefined;
  setVision(view: MapView, v: { col: number; row: number; radius: number } | undefined): void {
    this.vision = v;
    this.lastKey = '#';
    view.requestDraw();
  }

  constructor() {
    this.container.addChild(this.g);
  }

  set(view: MapView, wastes: WasteMark[], events: EventMark[]): void {
    this.wastes = wastes;
    this.events = events;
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
    const on = (x: number, y: number) => x > -2 * r && y > -2 * r && x < cam.viewW + 2 * r && y < cam.viewH + 2 * r;
    // 荒れ地: 灰色の地 + 斜線 3 本 (戻るほど薄く)
    for (const w of this.wastes) {
      const [sx, sy] = cam.toScreen(...cellCenter(w.col, w.row));
      if (!on(sx, sy)) continue;
      const a = 1 - w.share / 1000;
      g.poly(CORNERS.flatMap(([kx, ky]) => [sx + kx * r, sy + ky * r])).fill({ color: 0x5b5e62, alpha: 0.55 * a });
      if (r >= 6) {
        for (let k = -1; k <= 1; k++) {
          const o = k * r * 0.45;
          g.moveTo(sx - r * 0.5 + o, sy + r * 0.5).lineTo(sx + r * 0.5 + o, sy - r * 0.5);
        }
        g.stroke({ width: Math.max(1, r * 0.08), color: 0x2c2f33, alpha: 0.7 * a });
      }
    }
    if (this.rings) {
      const [cx, cy] = cam.toScreen(...cellCenter(this.rings.col, this.rings.row));
      this.rings.radii.forEach((n, k) => {
        const R = (n + 0.5) * Math.sqrt(3) * r;
        const pts: number[] = [];
        for (let e = 0; e < 6; e++) pts.push(cx + R * Math.cos((Math.PI / 3) * e), cy + R * Math.sin((Math.PI / 3) * e));
        g.poly(pts).fill({ color: 0xe2603f, alpha: k === 0 ? 0.25 : 0.08 }).stroke({ width: 2, color: k === 0 ? 0xe2603f : 0xe2a04f, alpha: 0.85 });
      });
    }
    if (this.vision && this.vision.radius > 0) {
      const [cx, cy] = cam.toScreen(...cellCenter(this.vision.col, this.vision.row));
      const R = (this.vision.radius + 0.5) * Math.sqrt(3) * r;
      const pts: number[] = [];
      for (let e = 0; e < 6; e++) pts.push(cx + R * Math.cos((Math.PI / 3) * e), cy + R * Math.sin((Math.PI / 3) * e));
      g.poly(pts).stroke({ width: 2, color: 0xf4f1ea, alpha: 0.8 });
    }
    if (r < 8) return false;
    const s = Math.max(5, r * 0.32);
    for (const e of this.events) {
      const [x0, y0] = cam.toScreen(...cellCenter(e.col, e.row));
      const x = x0 - r * 0.5, y = y0 - r * 0.5;
      if (!on(x, y)) continue;
      const a = Math.max(0.35, 1 - e.age / 5);
      if (e.kind === 'navalBattle' || e.kind === 'sunk') {
        g.circle(x, y, s).fill({ color: 0x1b3a5c, alpha: a }).stroke({ width: 1.5, color: 0x6fb4ff, alpha: a });
        g.moveTo(x - s * 0.5, y - s * 0.5).lineTo(x + s * 0.5, y + s * 0.5).moveTo(x + s * 0.5, y - s * 0.5).lineTo(x - s * 0.5, y + s * 0.5).stroke({ width: 1.8, color: 0xffffff, alpha: a });
      } else if (e.kind === 'landing') {
        g.circle(x, y, s).fill({ color: 0x23402a, alpha: a }).stroke({ width: 1.5, color: 0x9ac27a, alpha: a });
        g.moveTo(x - s * 0.5, y + s * 0.2).lineTo(x, y - s * 0.4).lineTo(x + s * 0.5, y + s * 0.2).stroke({ width: 1.8, color: 0xffffff, alpha: a });
      } else if (e.kind === 'wmd') {
        g.circle(x0, y0, r * 1.2).stroke({ width: 2, color: 0xd8d8d8, alpha: a });
      } else {
        // 爆撃・誘導弾: 橙の丸に短い 4 本の筋
        g.circle(x, y, s * 0.7).fill({ color: 0xc98a3a, alpha: a });
        for (let k = 0; k < 4; k++) {
          const ang = (Math.PI / 4) * (2 * k + 1);
          g.moveTo(x + Math.cos(ang) * s * 0.85, y + Math.sin(ang) * s * 0.85).lineTo(x + Math.cos(ang) * s * 1.3, y + Math.sin(ang) * s * 1.3);
        }
        g.stroke({ width: 1.5, color: 0xe2a04f, alpha: a });
      }
    }
    return false;
  }
}
