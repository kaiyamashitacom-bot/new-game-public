// 制海の重ね表示 (S6-01、design/STAGE6_DIPLO_MILITARY.md 1-3)。海の区画 (25 × 25) を自国の制海で塗る:
// 1000 = 濃い青、500 = 薄い色、0 = 赤 (その間はまっすぐ混ぜる)。押して選んだ区画は太い枠。
// 塗るのは艦のいる区画だけ (sim の seaZonesView。ほかの区画は誰の艦もいない = 制海 1000)。数の計算はしない
import { Container, Graphics, Text } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';

export type SeaZoneMark = { zone: number; control: number };

const DEEP = 0x1d4f91;
const PALE = 0xd9e6ef;
const RED = 0xe2603f;
const INK = 0x0b0f14;

const mix = (a: number, b: number, t: number) => {
  const ch = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
};
/** 制海 ‰ → 塗る色 (0 赤 → 500 薄い → 1000 濃い青) */
export function seaColor(control: number): number {
  const c = Math.max(0, Math.min(1000, control));
  return c < 500 ? mix(RED, PALE, c / 500) : mix(PALE, DEEP, (c - 500) / 500);
}

export class SeaControlLayer implements MapLayer {
  readonly container = new Container();
  private g = new Graphics();
  private texts: Text[] = [];
  private on = false;
  private zones: SeaZoneMark[] = [];
  /** 押して選んだ区画 */
  picked = -1;
  private lastKey = '';

  constructor() {
    this.container.addChild(this.g);
  }

  set(view: MapView, on: boolean, zones?: SeaZoneMark[]): void {
    this.on = on;
    if (zones) this.zones = zones;
    this.lastKey = '#';
    view.requestDraw();
  }

  update(view: MapView): boolean {
    const cam = view.cam;
    const key = this.on ? `${cam.cx},${cam.cy},${cam.scale},${cam.viewW},${cam.viewH},${this.picked}` : '';
    if (key === this.lastKey) return false;
    this.lastKey = key;
    const g = this.g;
    g.clear();
    for (const t of this.texts) t.visible = false;
    if (!this.on) return false;
    const atlas = view.atlas;
    const cs = atlas.cs;
    const r = cam.scale;
    let k = 0;
    for (const { zone, control } of this.zones) {
      const o = atlas.chunkOrigin(zone);
      if (!o) continue;
      const [x0, y0] = cam.toScreen(...cellCenter(o[0], o[1]));
      const [x1, y1] = cam.toScreen(...cellCenter(o[0] + cs - 1, o[1] + cs - 1));
      const pad = r * 0.9;
      const z: [number, number, number, number] = [x0 - pad, y0 - pad, x1 - x0 + pad * 2.6, y1 - y0 + pad * 2];
      if (z[0] + z[2] < 0 || z[1] + z[3] < 0 || z[0] > cam.viewW || z[1] > cam.viewH) continue;
      const col = seaColor(control);
      const sel = zone === this.picked;
      g.rect(...z).fill({ color: col, alpha: 0.38 }).stroke({ width: sel ? 4 : 1.5, color: sel ? 0xf4f1ea : col, alpha: sel ? 1 : 0.8 });
      // 区画の真ん中に制海の数 (寄ったときだけ)
      if (z[2] >= 60) {
        let t = this.texts[k];
        if (!t) {
          t = new Text({ text: '', style: { fontFamily: 'system-ui, sans-serif', fontSize: 14, fill: 0xf4f1ea, fontWeight: '700', stroke: { color: INK, width: 3 } } });
          t.anchor.set(0.5);
          this.texts[k] = t;
          this.container.addChild(t);
        }
        t.text = `制海 ${control}`;
        t.style.fontSize = Math.max(11, Math.min(20, Math.round(z[2] / 9)));
        t.position.set(z[0] + z[2] / 2, z[1] + z[3] / 2);
        t.visible = true;
        k++;
      }
    }
    return false;
  }
}
