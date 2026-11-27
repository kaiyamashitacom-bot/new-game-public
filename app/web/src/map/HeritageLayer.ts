// 世界遺産の印 (S5-08、design/STAGE5_NEW_RULES.md 8-2)。種類ごとの小さな平らなアイコン 9 種と、寄ると名前の札。
// 霧に関係なく全員に見える (地形と同じ)。ゲームの数には何も効かない。
import { Container, Graphics, Text, type TextStyleOptions } from 'pixi.js';
import type { HeritageKind } from '@game/data';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';

/** 印を出す寄り具合 (マス幅 px。町の印が見える倍率から)・名前の札を出す寄り具合 */
export const HERITAGE_ICON_FROM = 2.5;
export const HERITAGE_NAME_FROM = 9;
const GOLD = 0xe9d9a8;
const BADGE = 0x2a2418;
const NAME_STYLE: TextStyleOptions = {
  fontFamily: 'system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif',
  fontSize: 11,
  fontWeight: '600',
  fill: GOLD,
  stroke: { color: 0x0b0f14, width: 3, join: 'round' },
};

export type HeritageMark = { id: number; kind: HeritageKind; name: string; col: number; row: number };

/** 種類ごとの絵 (半径 1 の中の折れ線。鏡の湖は楕円も)。地図 (Pixi) と一覧・カード (SVG) で同じ形 */
export const HERITAGE_GLYPH: Record<HeritageKind, { lines: number[][]; ellipse?: [number, number] }> = {
  ancientCity: {
    lines: [
      [-0.6, -0.25, 0, -0.6, 0.6, -0.25],
      [-0.4, -0.15, -0.4, 0.45],
      [0, -0.15, 0, 0.45],
      [0.4, -0.15, 0.4, 0.45],
      [-0.6, 0.5, 0.6, 0.5],
    ],
  }, // 屋根と柱
  stonePillars: {
    lines: [
      [-0.45, 0.5, -0.45, -0.2],
      [0, 0.5, 0, -0.55],
      [0.45, 0.5, 0.45, 0],
    ],
  }, // 高さの違う石の柱
  greatFalls: {
    lines: [
      [-0.6, -0.45, 0.6, -0.45],
      [-0.3, -0.35, -0.3, 0.35],
      [0, -0.35, 0, 0.35],
      [0.3, -0.35, 0.3, 0.35],
      [-0.55, 0.5, -0.2, 0.4, 0.2, 0.5, 0.55, 0.4],
    ],
  }, // 落ちる水
  whitePeak: {
    lines: [
      [-0.65, 0.45, 0, -0.55, 0.65, 0.45],
      [-0.25, -0.12, 0, 0, 0.25, -0.12],
    ],
  }, // 雪の帽子の山
  mirrorLake: { lines: [[-0.3, 0, 0.3, 0]], ellipse: [0.6, 0.32] }, // 湖
  ancientForest: {
    lines: [
      [-0.5, 0.2, 0, -0.6, 0.5, 0.2, -0.5, 0.2],
      [0, 0.2, 0, 0.55],
    ],
  }, // 木
  rockGate: {
    lines: [
      [-0.55, 0.5, -0.55, -0.2, -0.3, -0.5, 0.3, -0.5, 0.55, -0.2, 0.55, 0.5],
      [-0.2, 0.5, -0.2, 0, 0.2, 0, 0.2, 0.5],
    ],
  }, // 岩の門
  farIsland: {
    lines: [
      [-0.4, 0.05, -0.2, -0.3, 0.2, -0.3, 0.4, 0.05],
      [-0.65, 0.3, -0.35, 0.15, 0, 0.3, 0.35, 0.15, 0.65, 0.3],
    ],
  }, // 波の上の島
  iceCorridor: {
    lines: [
      [0, -0.6, 0, 0.6],
      [-0.52, -0.3, 0.52, 0.3],
      [-0.52, 0.3, 0.52, -0.3],
    ],
  }, // 氷の結晶
};

/** 種類ごとの絵を描く (中心 x,y・大きさ s = 半径) */
export function drawHeritageGlyph(
  g: Graphics,
  kind: HeritageKind,
  x: number,
  y: number,
  s: number,
  color = GOLD,
): void {
  const w = Math.max(1, s * 0.18);
  const def = HERITAGE_GLYPH[kind];
  if (!def) return;
  if (def.ellipse) {
    g.ellipse(x, y, s * def.ellipse[0], s * def.ellipse[1]);
    g.stroke({ width: w, color });
  }
  for (const pts of def.lines) {
    g.moveTo(x + pts[0] * s, y + pts[1] * s);
    for (let k = 2; k < pts.length; k += 2) g.lineTo(x + pts[k] * s, y + pts[k + 1] * s);
  }
  g.stroke({ width: w, color, cap: 'round', join: 'round' });
}

export class HeritageLayer implements MapLayer {
  readonly container = new Container();
  private g = new Graphics();
  private names = new Container();
  private marks: { mark: HeritageMark; text?: Text }[] = [];
  private lastKey = '';

  constructor() {
    this.container.addChild(this.g, this.names);
  }

  set(view: MapView, marks: HeritageMark[]): void {
    for (const m of this.marks) m.text?.destroy();
    this.names.removeChildren();
    this.marks = marks.map((mark) => ({ mark }));
    this.lastKey = '#';
    view.requestDraw();
  }

  update(view: MapView): boolean {
    const cam = view.cam;
    const hp = cam.hexPx;
    const on = this.marks.length > 0 && hp >= HERITAGE_ICON_FROM;
    const key = on ? `${cam.cx},${cam.cy},${cam.scale},${cam.viewW},${cam.viewH}` : '';
    if (key === this.lastKey) return false;
    this.lastKey = key;
    const g = this.g;
    g.clear();
    for (const m of this.marks) if (m.text) m.text.visible = false;
    if (!on) return false;
    const r = Math.max(6, Math.min(12, hp * 0.45)); // 印の半径 (px)
    const named = hp >= HERITAGE_NAME_FROM;
    for (const m of this.marks) {
      const [x, y] = cellCenter(m.mark.col, m.mark.row);
      const [sx, sy] = cam.toScreen(x, y);
      if (sx < -40 || sy < -40 || sx > cam.viewW + 160 || sy > cam.viewH + 40) continue;
      // 印の丸はマスの左上へ少しずらす (町・部隊の札と重なりにくく)
      const bx = Math.round(sx - r * 0.2),
        by = Math.round(sy - r * 0.2);
      g.circle(bx, by, r).fill({ color: BADGE, alpha: 0.92 });
      g.circle(bx, by, r).stroke({ width: 1.2, color: GOLD, alpha: 0.95 });
      drawHeritageGlyph(g, m.mark.kind, bx, by, r * 0.62);
      if (named) {
        if (!m.text) {
          m.text = new Text({ text: m.mark.name, style: NAME_STYLE, resolution: 2 });
          m.text.anchor.set(0.5, 0);
          this.names.addChild(m.text);
        }
        m.text.position.set(bx, by + r + 2);
        m.text.visible = true;
      }
    }
    return false;
  }
}
