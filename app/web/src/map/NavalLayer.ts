// 海の艦と空の航空団 (段階 2b S2-26。見た目部 5b 章: 船の札・航空団は空港のタイルに数の丸・空域の境を寄りで薄く)。
// 艦は同じマスの物を 1 枚の札にまとめ (数を右上に)、台の形は海 (船首のとがった板)。航空団は基地のマスに「✈ 数」の丸。
// 空域 (= 区画 25×25) の境は、航空団を選んだときと空の任務の場所を選んでいるときだけ薄く引く。数値は sim の答えのまま。
import { Container, Graphics, Text } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';
import { REL_COLOR, type Rel } from './UnitLayer';

export type ShipMark = { hex: number; col: number; row: number; ids: number[]; country: number; color: number; rel: Rel; strength: number; label: string; moving: boolean; cargo: number; dest?: [number, number] };
export type WingMark = { hex: number; col: number; row: number; ids: number[]; color: number; rel: Rel; count: number; busy: boolean };
/** 空域の四隅 (表示の列・行)。control = 自国の制空 ‰ (なし = 出さない) */
export type ZoneMark = { zone: number; c0: number; r0: number; c1: number; r1: number; control?: number; picked?: boolean };

const MIN_PX = 9;

export class NavalLayer implements MapLayer {
  readonly container = new Container();
  private g = new Graphics();
  private labels = new Container();
  private pool: Text[] = [];
  private ships: ShipMark[] = [];
  private wings: WingMark[] = [];
  private zones: ZoneMark[] = [];
  selected = new Set<number>();
  private lastKey = '';

  constructor() {
    this.container.addChild(this.g, this.labels);
  }

  set(view: MapView, ships: ShipMark[], wings: WingMark[], zones: ZoneMark[]): void {
    this.ships = ships;
    this.wings = wings;
    this.zones = zones;
    this.lastKey = '#';
    view.requestDraw();
  }

  private text(k: number, s: string, size: number, color: number): Text {
    let t = this.pool[k];
    if (!t) {
      t = new Text({ text: s, style: { fontFamily: 'system-ui, sans-serif', fontSize: size, fill: color, fontWeight: '700' } });
      t.anchor.set(0.5);
      this.pool[k] = t;
      this.labels.addChild(t);
    }
    if (t.text !== s) t.text = s;
    if (t.style.fontSize !== size) t.style.fontSize = size;
    t.style.fill = color;
    t.visible = true;
    return t;
  }

  update(view: MapView): boolean {
    const cam = view.cam;
    const key = `${cam.cx},${cam.cy},${cam.scale},${cam.viewW},${cam.viewH},${[...this.selected].join('.')}`;
    if (key === this.lastKey) return false;
    this.lastKey = key;
    const g = this.g;
    g.clear();
    for (const t of this.pool) t.visible = false;
    const r = cam.scale;
    const scr = (c: number, rr: number) => {
      const [x, y] = cellCenter(c, rr);
      return cam.toScreen(x, y);
    };
    // 空域の境 (区画の四隅を結ぶ。六角形のずれは気にしない薄い線)
    for (const z of this.zones) {
      const [x0, y0] = scr(z.c0, z.r0);
      const [x1, y1] = scr(z.c1, z.r1);
      if (Math.abs(x1 - x0) > cam.viewW * 4) continue; // 東西の回り込み
      g.rect(Math.min(x0, x1) - r, Math.min(y0, y1) - r, Math.abs(x1 - x0) + 2 * r, Math.abs(y1 - y0) + 2 * r);
      g.fill({ color: 0x8fb3c9, alpha: z.picked ? 0.1 : 0.04 }).stroke({ width: 1.5, color: 0x8fb3c9, alpha: z.picked ? 0.7 : 0.35 });
    }
    if (r < MIN_PX) return false;
    let k = 0;
    const lw = Math.max(1, r * 0.07);
    // 艦: 船首のとがった板 (横 1.5r × 縦 0.8r)。ふちは関係の色、選んだ物は白の輪
    for (const s of this.ships) {
      const [x, y] = scr(s.col, s.row);
      if (x < -2 * r || y < -2 * r || x > cam.viewW + 2 * r || y > cam.viewH + 2 * r) continue;
      const w = r * 1.5, h = r * 0.8;
      if (s.dest && s.rel === 'self') {
        const [dx, dy] = scr(s.dest[0], s.dest[1]);
        g.moveTo(x, y).lineTo(dx, dy).stroke({ width: Math.max(1, r * 0.06), color: 0xf4f1ea, alpha: 0.6 });
        g.circle(dx, dy, r * 0.18).fill({ color: 0xf4f1ea, alpha: 0.7 });
      }
      const pts = [x - w / 2, y - h / 2, x + w / 2 - h / 2, y - h / 2, x + w / 2, y, x + w / 2 - h / 2, y + h / 2, x - w / 2, y + h / 2];
      g.poly(pts).fill({ color: s.color }).stroke({ width: s.ids.some((i) => this.selected.has(i)) ? lw * 3 : lw * 1.6, color: s.ids.some((i) => this.selected.has(i)) ? 0xffffff : REL_COLOR[s.rel] });
      // 下の帯: 兵力
      g.rect(x - w / 2, y + h / 2 + 1, w, Math.max(2, r * 0.1)).fill({ color: 0x0b0f14, alpha: 0.85 });
      g.rect(x - w / 2, y + h / 2 + 1, (w * Math.max(0, Math.min(100, s.strength))) / 100, Math.max(2, r * 0.1)).fill({ color: s.strength < 40 ? 0xe2603f : 0x9ac27a });
      if (r >= 16) {
        const t = this.text(k++, s.label, Math.max(9, Math.round(r * 0.42)), luminance(s.color) > 0.45 ? 0x11151a : 0xf4f1ea);
        t.position.set(x - h / 4, y);
      }
      if (s.ids.length > 1 || s.cargo > 0) {
        const t = this.text(k++, `${s.ids.length > 1 ? s.ids.length : ''}${s.cargo ? `+${s.cargo}` : ''}`, Math.max(9, Math.round(r * 0.36)), 0xf4f1ea);
        g.circle(x + w / 2, y - h / 2, r * 0.32).fill({ color: 0x0b0f14 }).stroke({ width: 1, color: REL_COLOR[s.rel] });
        t.position.set(x + w / 2, y - h / 2);
      }
    }
    // 航空団: 基地のマスの右上に数の丸 (任務に出ている団があれば金のふち)
    for (const wm of this.wings) {
      const [x0, y0] = scr(wm.col, wm.row);
      const x = x0 + r * 0.55, y = y0 - r * 0.55;
      if (x < -2 * r || y < -2 * r || x > cam.viewW + 2 * r || y > cam.viewH + 2 * r) continue;
      const sel = wm.ids.some((i) => this.selected.has(i));
      g.roundRect(x - r * 0.55, y - r * 0.3, r * 1.1, r * 0.6, r * 0.3)
        .fill({ color: wm.color })
        .stroke({ width: sel ? lw * 3 : lw * 1.4, color: sel ? 0xffffff : wm.busy ? 0xd9b25a : REL_COLOR[wm.rel] });
      const t = this.text(k++, `✈${wm.count}`, Math.max(9, Math.round(r * 0.38)), luminance(wm.color) > 0.45 ? 0x11151a : 0xf4f1ea);
      t.position.set(x, y);
    }
    return false;
  }

  /** 押した所の艦 (同じマスの物みな) か航空団 */
  pick(view: MapView, sx: number, sy: number): { ships?: ShipMark; wings?: WingMark } | undefined {
    const cam = view.cam;
    const r = cam.scale;
    if (r < MIN_PX) return undefined;
    for (const wm of this.wings) {
      const [x0, y0] = cam.toScreen(...cellCenter(wm.col, wm.row));
      if (Math.abs(sx - (x0 + r * 0.55)) < r * 0.6 && Math.abs(sy - (y0 - r * 0.55)) < r * 0.4) return { wings: wm };
    }
    for (const s of this.ships) {
      const [x, y] = cam.toScreen(...cellCenter(s.col, s.row));
      if (Math.abs(sx - x) < r * 0.8 && Math.abs(sy - y) < r * 0.55) return { ships: s };
    }
    return undefined;
  }
}

function luminance(c: number): number {
  const f = (v: number) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f((c >> 16) & 255) + 0.7152 * f((c >> 8) & 255) + 0.0722 * f(c & 255);
}
