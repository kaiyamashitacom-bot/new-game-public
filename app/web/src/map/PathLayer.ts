// 選んだ部隊の進む道 (遊ぶ人の国の部隊だけ)。移動は白、攻撃・上陸は赤。目標に丸。
import { Container, Graphics } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';

export type PathLine = { kind: 'move' | 'attack' | 'sea'; cells: [number, number][] };

const COLOR = { move: 0xf2f4f6, attack: 0xff7a6a, sea: 0x7ac8ff } as const;

export class PathLayer implements MapLayer {
  readonly container = new Container();
  private g = new Graphics();
  private lines: PathLine[] = [];
  private lastKey = '';

  constructor() {
    this.container.addChild(this.g);
  }

  set(view: MapView, lines: PathLine[]): void {
    this.lines = lines;
    // 空にしたときも次の update で必ず消す ('' のままだと「空 = 変わらず」と見て clear されず、前の絵が画面に残っていた)
    this.lastKey = '#';
    view.requestDraw();
  }

  update(view: MapView): boolean {
    const cam = view.cam;
    const key = this.lines.length ? `${cam.cx},${cam.cy},${cam.scale},${cam.viewW},${cam.viewH}` : '';
    if (key === this.lastKey) return false;
    this.lastKey = key;
    this.g.clear();
    for (const line of this.lines) {
      if (line.cells.length < 2) continue;
      const pts = line.cells.map(([c, r]) => {
        const [x, y] = cellCenter(c, r);
        return cam.toScreen(x, y);
      });
      // つなぎ目をまたぐとき (画面で大きく飛ぶ) は線を切る
      this.g.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        const px = pts[i - 1][0];
        const [x, y] = pts[i];
        if (Math.abs(x - px) > cam.viewW / 2) this.g.moveTo(x, y);
        else this.g.lineTo(x, y);
      }
      const color = COLOR[line.kind];
      this.g.stroke({ width: 2.5, color, alpha: 0.9, cap: 'round', join: 'round' });
      const [tx, ty] = pts[pts.length - 1];
      this.g.circle(tx, ty, Math.max(4, cam.scale * 0.35)).stroke({ width: 2, color });
    }
    return false;
  }
}
