// 戦場の印 (交差した剣)。攻められているマスの右上に出す (STAGE1 S1-13)。
import { Container, Graphics } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';

export type BattleMark = { id: number; col: number; row: number; attackerColor: number };

const MIN_HEX_PX = 3;

function swords(color: number): Graphics {
  const g = new Graphics();
  g.circle(0, 0, 9).fill({ color: 0x1a1110, alpha: 0.92 }).stroke({ width: 1.5, color });
  const blade = { width: 2, color: 0xf2e6c8, cap: 'round' as const };
  g.moveTo(-5, -5).lineTo(5, 5).moveTo(5, -5).lineTo(-5, 5).stroke(blade);
  g.moveTo(-6, -2).lineTo(-2, -6).moveTo(2, -6).lineTo(6, -2).stroke({ width: 1.5, color: 0xf2e6c8 });
  return g;
}

export class BattleLayer implements MapLayer {
  readonly container = new Container();
  private items: { mark: BattleMark; g: Graphics }[] = [];

  set(view: MapView, marks: BattleMark[]): void {
    this.container.removeChildren().forEach((c) => c.destroy());
    this.items = marks.map((mark) => {
      const g = swords(mark.attackerColor);
      this.container.addChild(g);
      return { mark, g };
    });
    view.requestDraw();
  }

  private pos(view: MapView, m: BattleMark): [number, number] {
    const [x, y] = cellCenter(m.col, m.row);
    const [sx, sy] = view.cam.toScreen(x, y);
    const off = Math.min(14, view.cam.hexPx * 0.35);
    return [sx + off, sy - off];
  }

  update(view: MapView): boolean {
    const show = view.cam.hexPx >= MIN_HEX_PX;
    this.container.visible = show;
    if (!show) return false;
    for (const it of this.items) {
      const [sx, sy] = this.pos(view, it.mark);
      it.g.visible = sx > -20 && sy > -20 && sx < view.cam.viewW + 20 && sy < view.cam.viewH + 20;
      it.g.position.set(Math.round(sx), Math.round(sy));
    }
    return false;
  }

  /** 画面の点に近い戦場 */
  pick(view: MapView, sx: number, sy: number, radius = 16): BattleMark | undefined {
    if (view.cam.hexPx < MIN_HEX_PX) return undefined;
    let best: BattleMark | undefined, bd = radius * radius;
    for (const it of this.items) {
      const [x, y] = this.pos(view, it.mark);
      const d = (x - sx) ** 2 + (y - sy) ** 2;
      if (d < bd) {
        bd = d;
        best = it.mark;
      }
    }
    return best;
  }
}
