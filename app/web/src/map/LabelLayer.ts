// 国名・首都の名前と印 (PixiJS)。寄り具合で出す物を変える (TECH 2 章の表)。
//   いちばん引き: 国名 (大きめ)・首都の星
//   中くらい: 国名 (うすく)・首都の星と名前
//   いちばん寄り: 首都の名前だけ (国名は消す)
import { Container, Graphics, Text, type TextStyleOptions } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';

export type CountryLabel = { id: number; name: string; col: number; row: number; size: number; color: number };
export type CapitalLabel = { country: number; name: string; col: number; row: number; /** 陥落までの残り (時間)。支配されていなければ undefined */ fallIn?: number; /** 自分の国の首都 (いちばん引いても名前を出す) */ mine?: boolean };
/** 都市・町の名前 (data/world/sites.json。col・row は世界の通しの列・行) */
export type PlaceLabel = { name: string; col: number; row: number; kind: 'city' | 'town' };
const PLACE_STYLE: TextStyleOptions = { fontFamily: 'system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif', fontSize: 11, fontWeight: '500', fill: 0xe6ebf0, stroke: { color: 0x0b0f14, width: 3, join: 'round' } };
/** 都市の名前はこの寄り具合 (マス幅 px) から、町は 24 px から (見た目部 5 章) */
const CITY_NAME_FROM = 5, TOWN_NAME_FROM = 24;

const NAME_STYLE: TextStyleOptions = {
  fontFamily: 'system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif',
  fontWeight: '700',
  fill: 0xf2f4f6,
  letterSpacing: 2,
  stroke: { color: 0x0b0f14, width: 4, join: 'round' },
};
const CAP_STYLE: TextStyleOptions = {
  fontFamily: NAME_STYLE.fontFamily,
  fontSize: 12,
  fontWeight: '600',
  fill: 0xf2f4f6,
  stroke: { color: 0x0b0f14, width: 3, join: 'round' },
};

export class LabelLayer implements MapLayer {
  readonly container = new Container();
  private names: { label: CountryLabel; text: Text }[] = [];
  private caps: { label: CapitalLabel; star: Graphics; text: Text }[] = [];
  private places: { label: PlaceLabel; text?: Text }[] = [];
  private placeLayer = new Container();

  /** 都市・町の名前 (字は見えたときに作る) */
  setPlaces(places: PlaceLabel[]): void {
    for (const p of this.places) p.text?.destroy();
    this.placeLayer.removeChildren();
    this.places = places.map((label) => ({ label }));
  }

  setLabels(countries: CountryLabel[], capitals: CapitalLabel[]): void {
    this.container.removeChildren().forEach((c) => c !== this.placeLayer && c.destroy());
    this.container.addChild(this.placeLayer);
    this.names = countries.map((label) => {
      const text = new Text({ text: label.name, style: { ...NAME_STYLE, fontSize: 14 }, resolution: 2 });
      text.anchor.set(0.5);
      this.container.addChild(text);
      return { label, text };
    });
    this.caps = capitals.map((label) => {
      const star = new Graphics().star(0, 0, 5, 6, 2.6).fill(0xf2e6c8).stroke({ width: 1.2, color: 0x0b0f14 });
      const falling = label.fallIn !== undefined;
      const text = new Text({
        text: falling ? `${label.name}  陥落まで ${label.fallIn} 時間` : label.name,
        style: falling ? { ...CAP_STYLE, fill: 0xff9a8a } : CAP_STYLE,
        resolution: 2,
      });
      text.anchor.set(0, 0.5);
      this.container.addChild(star, text);
      return { label, star, text };
    });
  }

  update(view: MapView): boolean {
    const cam = view.cam;
    const hp = cam.hexPx;
    type Box = [number, number, number, number];
    const placed: Box[] = [];
    const hits = (b: Box) => placed.some((p) => b[0] < p[2] && b[2] > p[0] && b[1] < p[3] && b[3] > p[1]);
    // 縮めた地図で国名と首都名が重ならないように (11/16 ユーザーの一覧):
    //   1. 首都の星と、自国・陥落しかけの首都の名前を先に置く (いつも出す)
    //   2. 国名は大きい国から。星や名前と重なるなら上か下へずらし、それでも重なれば出さない
    //   3. ほかの首都の名前は、星の右 → 左 → 下 → 上 の空いた所へ。どこも重なれば名前だけ消す (星は残す)。引いた地図では字を小さく
    const starOn = hp < 7;
    const capName = hp >= 2.5;
    const capScale = hp < 5 ? 0.85 : 1;
    // 部隊の札 (幅 40) が出る寄り具合では札の右に
    const right = hp >= 9 ? 24 : Math.max(8, hp * 0.6);
    const caps = this.caps.map((c) => {
      const [x, y] = cellCenter(c.label.col, c.label.row);
      const [sx, sy] = cam.toScreen(x, y);
      const on = sx > -60 && sx < cam.viewW + 60 && sy > -30 && sy < cam.viewH + 30;
      c.star.visible = on && starOn;
      c.star.position.set(Math.round(sx), Math.round(sy));
      if (c.star.visible) placed.push([sx - 7, sy - 7, sx + 7, sy + 7]);
      return { ...c, sx, sy, on, must: c.label.fallIn !== undefined || !!c.label.mine };
    });
    const putCap = (c: (typeof caps)[number], force: boolean): boolean => {
      const t = c.text;
      t.scale.set(c.must ? 1 : capScale);
      const w = t.width, h = t.height;
      const spots: [number, number][] = [
        [c.sx + right, c.sy],
        [c.sx - right - w, c.sy],
        [c.sx - w / 2, c.sy + h / 2 + 7],
        [c.sx - w / 2, c.sy - h / 2 - 7],
      ];
      for (const [x, y] of spots) {
        const b: Box = [x, y - h / 2, x + w, y + h / 2];
        if (!force && hits(b)) continue;
        t.position.set(Math.round(x), Math.round(y));
        placed.push(b);
        return true;
      }
      return false;
    };
    for (const c of caps) {
      if (!c.must) continue;
      c.text.visible = c.on;
      if (c.on && !putCap(c, false)) putCap(c, true);
    }
    // 国名: 引いているほど見せる。国の大きさで字の大きさを変える。大きい国から置き、重なる名前は出さない (検証部 N11)
    const nameAlpha = hp < 6 ? 1 : hp < 14 ? 1 - (hp - 6) / 8 : 0;
    const byLarge = [...this.names].sort((a, b) => b.label.size - a.label.size);
    for (const { label, text } of byLarge) {
      if (nameAlpha <= 0) {
        text.visible = false;
        continue;
      }
      const [x, y] = cellCenter(label.col, label.row);
      const [sx, sy] = cam.toScreen(x, y);
      const fs = Math.max(10, Math.min(26, Math.sqrt(label.size) * hp * 0.09));
      text.scale.set(fs / 14);
      text.alpha = nameAlpha * 0.9;
      const w = text.width / 2 + 4, h = text.height / 2 + 2;
      const onScreen = sx > -200 && sx < cam.viewW + 200 && sy > -50 && sy < cam.viewH + 50;
      text.visible = false;
      if (!onScreen) continue;
      for (const dy of [0, h * 2 + 4, -(h * 2 + 4)]) {
        const box: Box = [sx - w, sy + dy - h, sx + w, sy + dy + h];
        if (hits(box)) continue;
        text.position.set(Math.round(sx), Math.round(sy + dy));
        text.visible = true;
        placed.push(box);
        break;
      }
    }
    // ほかの首都の名前
    for (const c of caps) {
      if (c.must) continue;
      c.text.visible = c.on && capName && putCap(c, false);
    }
    // 都市・町の名前: マスの右下。国名・首都・ほかの地名と重なる物は出さない (都市が先)
    for (const kind of ['city', 'town'] as const) {
      const from = kind === 'city' ? CITY_NAME_FROM : TOWN_NAME_FROM;
      for (const p of this.places) {
        if (p.label.kind !== kind) continue;
        if (hp < from) {
          if (p.text) p.text.visible = false;
          continue;
        }
        const [x, y] = cellCenter(p.label.col, p.label.row);
        const [sx, sy] = cam.toScreen(x, y);
        if (sx < -80 || sy < -20 || sx > cam.viewW + 20 || sy > cam.viewH + 20) {
          if (p.text) p.text.visible = false;
          continue;
        }
        if (!p.text) {
          p.text = new Text({ text: p.label.name, style: kind === 'city' ? { ...PLACE_STYLE, fontWeight: '600' } : PLACE_STYLE, resolution: 2 });
          p.text.anchor.set(0, 0);
          this.placeLayer.addChild(p.text);
        }
        const ox = Math.max(4, hp * 0.35), oy = Math.max(2, hp * 0.2);
        const bx = sx + ox, by = sy + oy;
        const box: [number, number, number, number] = [bx, by, bx + p.text.width, by + p.text.height];
        const hit = placed.some((q) => box[0] < q[2] && box[2] > q[0] && box[1] < q[3] && box[3] > q[1]);
        p.text.visible = !hit;
        if (hit) continue;
        p.text.position.set(Math.round(bx), Math.round(by));
        placed.push(box);
      }
    }
    return false;
  }
}

/** 国の名前を置く場所: 国のマスの真ん中 (東西の回り込みを考えて、円の上の平均を取る) */
export function countryCentroids(
  cols: number,
  owners: (col: number, row: number) => number,
  rows: number,
): Map<number, { col: number; row: number; size: number }> {
  const acc = new Map<number, { sx: number; sy: number; r: number; n: number }>();
  for (let row = 0; row < rows; row += 2)
    for (let col = 0; col < cols; col += 2) {
      const o = owners(col, row);
      if (!o) continue;
      const a = (col / cols) * Math.PI * 2;
      const e = acc.get(o) ?? { sx: 0, sy: 0, r: 0, n: 0 };
      e.sx += Math.cos(a);
      e.sy += Math.sin(a);
      e.r += row;
      e.n++;
      acc.set(o, e);
    }
  const out = new Map<number, { col: number; row: number; size: number }>();
  for (const [id, e] of acc) {
    let a = Math.atan2(e.sy, e.sx);
    if (a < 0) a += Math.PI * 2;
    out.set(id, { col: Math.round((a / (Math.PI * 2)) * cols) % cols, row: Math.round(e.r / e.n), size: e.n * 4 });
  }
  return out;
}
