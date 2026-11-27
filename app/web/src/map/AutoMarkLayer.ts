// 自動の開拓の印 (S2-35): 次に取るマス (5 つまで) を点線の縁と順番の数字で、方向を指定の目印を小さな旗で出す。
// マスの並びは sim の autoColonizeView の next・mark のまま (画面で点数を計算しない)。
import { Container, Graphics, Text } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';

const CORNERS = [0, 1, 2, 3, 4, 5].map((k) => {
  const a = (Math.PI / 180) * (60 * k - 90);
  return [Math.cos(a), Math.sin(a)] as const;
});
const GOLD = 0xe2b85a;

export class AutoMarkLayer implements MapLayer {
  readonly container = new Container();
  private g = new Graphics();
  private texts: Text[] = [];
  private next: [number, number][] = [];
  private mark: [number, number] | undefined;
  private lastKey = '';

  constructor() {
    this.container.addChild(this.g);
  }

  set(view: MapView, next: [number, number][], mark: [number, number] | undefined): void {
    this.next = next;
    this.mark = mark;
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
    for (const t of this.texts) t.visible = false;
    const r = cam.scale;
    if (r < 6) return false;
    this.next.forEach(([c, rr], k) => {
      const [sx, sy] = cam.toScreen(...cellCenter(c, rr));
      // 点線の縁: 6 辺を 2 つずつに切って半分だけ引く
      for (let e = 0; e < 6; e++) {
        const [ax, ay] = CORNERS[e], [bx, by] = CORNERS[(e + 1) % 6];
        for (let q = 0; q < 4; q += 2) {
          const t0 = q / 4, t1 = (q + 1) / 4;
          g.moveTo(sx + r * 0.88 * (ax + (bx - ax) * t0), sy + r * 0.88 * (ay + (by - ay) * t0)).lineTo(sx + r * 0.88 * (ax + (bx - ax) * t1), sy + r * 0.88 * (ay + (by - ay) * t1));
        }
      }
      if (r >= 12) {
        let t = this.texts[k];
        if (!t) {
          t = new Text({ text: '', style: { fontFamily: 'system-ui, sans-serif', fontSize: 12, fill: GOLD, fontWeight: '700', stroke: { color: 0x0b0f14, width: 3 } } });
          t.anchor.set(0.5);
          this.texts[k] = t;
          this.container.addChild(t);
        }
        t.text = String(k + 1);
        t.style.fontSize = Math.max(10, Math.round(r * 0.5));
        t.position.set(sx, sy);
        t.visible = true;
      }
    });
    if (this.next.length) g.stroke({ width: Math.max(1.5, r * 0.08), color: GOLD, alpha: 0.95 });
    if (this.mark) {
      // 目印の旗: 竿と三角
      const [sx, sy] = cam.toScreen(...cellCenter(this.mark[0], this.mark[1]));
      const h = Math.max(10, r * 0.8);
      g.moveTo(sx, sy + h * 0.4).lineTo(sx, sy - h * 0.6).stroke({ width: Math.max(1.5, r * 0.07), color: 0xf4f1ea });
      g.poly([sx, sy - h * 0.6, sx + h * 0.55, sy - h * 0.42, sx, sy - h * 0.24]).fill({ color: GOLD });
    }
    return false;
  }
}
