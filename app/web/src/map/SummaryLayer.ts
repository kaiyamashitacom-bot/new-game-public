// 引いたとき (部隊の札を出さない寄り具合) に、区画ごとの部隊の数を小さな札で見せる (TECH 2 章)。
import { Container, Graphics, Text } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { MIN_HEX_PX_FOR_DOTS } from './UnitLayer';
import { cellCenter } from './hexMath';

type Item = { chunk: number; country: number; count: number; root: Container; bg: Graphics; text: Text };

const MIN_HEX_PX = 2.5; // これより引くと世界全体なので出さない (国名を優先)

export class SummaryLayer implements MapLayer {
  readonly container = new Container();
  private items: Item[] = [];
  countryColor: (id: number) => number = () => 0x888888;

  set(view: MapView, triples: Int32Array): void {
    this.container.removeChildren().forEach((c) => c.destroy({ children: true }));
    this.items = [];
    for (let i = 0; i < triples.length; i += 3) {
      const [chunk, country, count] = [triples[i], triples[i + 1], triples[i + 2]];
      if (!view.atlas.chunkOrigin(chunk)) continue;
      const root = new Container();
      const text = new Text({
        text: String(count),
        style: { fontFamily: 'system-ui, sans-serif', fontSize: 11, fontWeight: '700', fill: 0xffffff },
        resolution: 2,
      });
      text.anchor.set(0.5);
      const w = Math.max(18, text.width + 8);
      const bg = new Graphics().roundRect(-w / 2, -8, w, 16, 8).fill(this.countryColor(country)).stroke({ width: 1, color: 0x0b0f14 });
      root.addChild(bg, text);
      this.container.addChild(root);
      this.items.push({ chunk, country, count, root, bg, text });
    }
    view.requestDraw();
  }

  update(view: MapView): boolean {
    const cam = view.cam;
    const show = cam.hexPx >= MIN_HEX_PX && cam.hexPx < MIN_HEX_PX_FOR_DOTS;
    this.container.visible = show;
    if (!show) return false;
    const cs = view.atlas.cs;
    for (const it of this.items) {
      const o = view.atlas.chunkOrigin(it.chunk);
      if (!o) {
        it.root.visible = false;
        continue;
      }
      const [x, y] = cellCenter(o[0] + cs / 2, o[1] + cs / 2);
      const [sx, sy] = cam.toScreen(x, y);
      it.root.visible = sx > -30 && sy > -20 && sx < cam.viewW + 30 && sy < cam.viewH + 20;
      it.root.position.set(Math.round(sx), Math.round(sy));
    }
    return false;
  }
}
