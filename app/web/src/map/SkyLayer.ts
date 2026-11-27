// 上空モード (11/13 ユーザー「上空モードを作るとかどう？」「上空で戦闘」「編隊を組んで飛ばしたい」)。
// 地上を暗く沈め、その上に空だけを描く:
//  - 空域 (区画 25 × 25) の枠。自国の任務の空域は制空の割合で色 (自国の色 ⇄ 赤) と上のふちのバー
//  - 任務の道すじ: 基地 (空港) → 目標のマスへ弧。戦闘機の任務は空色、爆撃・支援は金、輸送は緑、偵察は白、敵は赤
//  - 空港: 自国の航空団の数の丸
//  - 空中戦: 目標のマスに脈打つ輪と交差の印 (動いている間は毎フレーム描く)
// 数の計算はしない (sim の airFightsView・wingsView・airControl の答えをそのまま描く)
import { Container, Graphics } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';

export type Cell = [number, number];
export type SkyRoute = { from: Cell; to: Cell; kind: string; enemy: boolean; n: number; flight: boolean };
export type SkyData = {
  /** 自国の任務の空域 (区画の番号) と制空 ‰ */
  zones: { zone: number; control: number }[];
  /** 空中戦の空域と目標のマス */
  fights: { zone: number; at: Cell }[];
  routes: SkyRoute[];
  bases: { at: Cell; n: number }[];
  /** 自国の色 */
  color: number;
  /** 軍事衛星が見張る空域 (公開。S2-39): mine = 自国の衛星、color = 持ち主の国の色 */
  sats?: { zone: number; mine: boolean; color: number }[];
  /** 飛んでいる大陸間弾道ミサイルの的 (mine = 自国が撃った物) */
  strikes?: { at: Cell; mine: boolean }[];
};

const RED = 0xe2603f;
const LIGHT = 0xe9edf1;
const INK = 0x0b0f14;
const KIND_COLOR: Record<string, number> = {
  superiority: 0x7fc4e8, intercept: 0x7fc4e8, support: 0xe2b85a, strategic: 0xe2b85a, naval: 0xe2b85a, transport: 0x8fc79a, recon: LIGHT,
};

export class SkyLayer implements MapLayer {
  readonly container = new Container();
  private g = new Graphics();
  private on = false;
  private data: SkyData = { zones: [], fights: [], routes: [], bases: [], color: 0x7fc4e8 };
  private lastKey = '';

  constructor() {
    this.container.addChild(this.g);
  }

  set(view: MapView, on: boolean, data?: SkyData): void {
    this.on = on;
    if (data) this.data = data;
    this.lastKey = '#';
    view.requestDraw();
  }

  update(view: MapView, now: number): boolean {
    const cam = view.cam;
    const anim = this.on && (this.data.fights.length > 0 || !!this.data.strikes?.length);
    const key = this.on ? `${cam.cx},${cam.cy},${cam.scale},${cam.viewW},${cam.viewH}` : '';
    if (!anim && key === this.lastKey) return false;
    this.lastKey = key;
    const g = this.g;
    g.clear();
    if (!this.on) return false;
    const r = cam.scale;
    // 地上を沈める
    g.rect(0, 0, cam.viewW, cam.viewH).fill({ color: 0x05080c, alpha: 0.5 });
    const atlas = view.atlas;
    const cs = atlas.cs;
    const zoneRect = (zone: number): [number, number, number, number] | undefined => {
      const o = atlas.chunkOrigin(zone);
      if (!o) return undefined;
      const [x0, y0] = cam.toScreen(...cellCenter(o[0], o[1]));
      const [x1, y1] = cam.toScreen(...cellCenter(o[0] + cs - 1, o[1] + cs - 1));
      const pad = r * 0.9;
      return [x0 - pad, y0 - pad, x1 - x0 + pad * 2.6, y1 - y0 + pad * 2];
    };
    const inView = (x: number, y: number, w: number, h: number) => x + w > 0 && y + h > 0 && x < cam.viewW && y < cam.viewH;
    // 空域の枠 (寄ったときだけ。引いたときは線だらけになるので出さない)
    const [c0w, r0w] = cam.toWorld(0, 0);
    const [c1w, r1w] = cam.toWorld(cam.viewW, cam.viewH);
    if (cam.hexPx >= 3) {
      const rowsPx = 1.5; // 行の高さ (世界の単位)
      const colW = Math.sqrt(3);
      const ids = atlas.chunksInView(Math.floor(c0w / colW) - 1, Math.floor(r0w / rowsPx) - 1, Math.ceil(c1w / colW) + 1, Math.ceil(r1w / rowsPx) + 1, 0);
      for (const id of ids) {
        const z = zoneRect(id);
        if (z && inView(...z)) g.rect(...z);
      }
      g.stroke({ width: 1, color: LIGHT, alpha: 0.14 });
    }
    // 自国の任務の空域: 制空で色
    const fightZones = new Set(this.data.fights.map((f) => f.zone));
    for (const { zone, control } of this.data.zones) {
      const z = zoneRect(zone);
      if (!z || !inView(...z)) continue;
      const good = control >= 500;
      g.rect(...z).fill({ color: good ? this.data.color : RED, alpha: 0.13 }).stroke({ width: 2, color: good ? this.data.color : RED, alpha: 0.7 });
      // 上のふちの制空のバー
      const bw = Math.min(z[2] - 8, Math.max(40, r * 6)), bh = Math.max(4, r * 0.35);
      g.rect(z[0] + 4, z[1] + 4, bw, bh).fill({ color: INK, alpha: 0.8 });
      g.rect(z[0] + 4, z[1] + 4, (bw * Math.max(0, Math.min(1000, control))) / 1000, bh).fill({ color: good ? this.data.color : RED });
    }
    // 軍事衛星の見張る空域: 自国の衛星は国の色の太い枠と四隅の印、ほかの国の衛星は左上に小さな印 (公開)
    const otherSat = new Map<number, number>();
    for (const x of this.data.sats ?? []) {
      const z = zoneRect(x.zone);
      if (!z || !inView(...z)) continue;
      if (x.mine) {
        g.rect(...z).stroke({ width: 3, color: x.color, alpha: 0.9 });
        const k = Math.max(8, r * 1.2);
        for (const [cx, cy, dx, dy] of [[z[0], z[1], 1, 1], [z[0] + z[2], z[1], -1, 1], [z[0], z[1] + z[3], 1, -1], [z[0] + z[2], z[1] + z[3], -1, -1]])
          g.moveTo(cx + dx * k, cy).lineTo(cx, cy).lineTo(cx, cy + dy * k).stroke({ width: 4, color: x.color, cap: 'round' });
      } else {
        const n = otherSat.get(x.zone) ?? 0;
        otherSat.set(x.zone, n + 1);
        const sx = z[0] + 10 + n * 16, sy = z[1] + 14;
        g.circle(sx, sy, 6).fill({ color: x.color }).stroke({ width: 1.5, color: INK });
        g.moveTo(sx - 10, sy).lineTo(sx + 10, sy).stroke({ width: 2, color: x.color });
      }
    }
    // 任務の道すじ (弧)。編隊は太く
    for (const rt of this.data.routes) {
      const [ax, ay] = cam.toScreen(...cellCenter(...rt.from));
      const [bx, by] = cam.toScreen(...cellCenter(...rt.to));
      if (!inView(Math.min(ax, bx) - 20, Math.min(ay, by) - 40, Math.abs(bx - ax) + 40, Math.abs(by - ay) + 80)) continue;
      const color = rt.enemy ? RED : (KIND_COLOR[rt.kind] ?? LIGHT);
      const mx = (ax + bx) / 2, my = (ay + by) / 2 - Math.hypot(bx - ax, by - ay) * 0.18;
      const w = Math.max(1.5, Math.min(6, (rt.flight ? 2.5 : 1.5) + rt.n * 0.5));
      g.moveTo(ax, ay).quadraticCurveTo(mx, my, bx, by).stroke({ width: w + 2, color: INK, alpha: 0.6, cap: 'round' });
      g.moveTo(ax, ay).quadraticCurveTo(mx, my, bx, by).stroke({ width: w, color, alpha: 0.95, cap: 'round' });
      // 矢じり (弧の終わりの向き)
      const ang = Math.atan2(by - my, bx - mx), s = Math.max(6, w * 2.4);
      g.poly([bx, by, bx - Math.cos(ang - 0.45) * s, by - Math.sin(ang - 0.45) * s, bx - Math.cos(ang + 0.45) * s, by - Math.sin(ang + 0.45) * s]).fill({ color });
    }
    // 空港: 自国の航空団の数 (丸の大きさ)
    for (const b of this.data.bases) {
      const [x, y] = cam.toScreen(...cellCenter(...b.at));
      if (!inView(x - 30, y - 30, 60, 60)) continue;
      const rr = Math.max(7, Math.min(16, r * 0.55 + b.n));
      g.circle(x, y, rr).fill({ color: INK, alpha: 0.9 }).stroke({ width: 2, color: this.data.color });
      // 航空団の数を点で (6 まで)
      for (let k = 0; k < Math.min(6, b.n); k++) {
        const a = -Math.PI / 2 + (k * Math.PI * 2) / Math.min(6, b.n);
        g.circle(x + Math.cos(a) * rr * 0.5, y + Math.sin(a) * rr * 0.5, Math.max(1.5, rr * 0.16)).fill({ color: LIGHT });
      }
    }
    // 空中戦: 脈打つ輪 + 交差の印
    const t = (now % 1200) / 1200;
    for (const f of this.data.fights) {
      const [x, y] = cam.toScreen(...cellCenter(...f.at));
      if (!inView(x - 60, y - 60, 120, 120)) continue;
      const base = Math.max(10, r * 1.1);
      g.circle(x, y, base * (1 + t * 1.2)).stroke({ width: 2.5, color: RED, alpha: 0.85 * (1 - t) });
      g.circle(x, y, base).fill({ color: INK, alpha: 0.85 }).stroke({ width: 2, color: RED });
      const s = base * 0.55;
      g.moveTo(x - s, y - s).lineTo(x + s, y + s).moveTo(x + s, y - s).lineTo(x - s, y + s).stroke({ width: 2.5, color: LIGHT, cap: 'round' });
      void fightZones;
    }
    // 大陸間弾道ミサイルの的: 狙われた所は赤、自国が撃った所は金の、縮んでいく輪
    for (const st of this.data.strikes ?? []) {
      const [x, y] = cam.toScreen(...cellCenter(...st.at));
      if (!inView(x - 80, y - 80, 160, 160)) continue;
      const col = st.mine ? 0xe2b85a : RED;
      const base = Math.max(14, r * 1.6);
      g.circle(x, y, base * (2.2 - t * 1.4)).stroke({ width: 3, color: col, alpha: 0.3 + 0.6 * t });
      g.circle(x, y, base * 0.45).fill({ color: col, alpha: 0.85 }).stroke({ width: 2, color: INK });
      g.moveTo(x - base, y).lineTo(x + base, y).moveTo(x, y - base).lineTo(x, y + base).stroke({ width: 1.5, color: col, alpha: 0.9 });
    }
    return anim;
  }
}
