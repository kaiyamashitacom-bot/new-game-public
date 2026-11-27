// 海の道 (11/16 ユーザー「港と港を繋げる海の運送も海に線を描いて…」。sim の seaLanesView)。
// 港から港へ、海のマスの中心を結ぶ線。色だけでなく線の形でも分かるように:
//   ふつう = 青の実線、細い (敵の艦がいる) = 琥珀の破線、切れた = 赤の点線 + 敵の艦のいる所に ✕ の印
// 自国の線 (自国が相手の貿易の線も) は太く、ほかの国の線は細く薄く。両端の港に小さな丸。押すと線の中身 (App が SeaLanePanel を出す)
// 空の道 (11/16、sim の airLanesView。air = true) も同じ層に描く: 空港から空港へまっすぐ、海の道と見分けられるよう
//   ふつう = 薄紫の長い破線、細い (敵の制空) = 琥珀の短い破線、切れた = 赤の点線 + まん中に ✕。両端の空港に小さなひし形。押すと AirLanePanel
import { Container, Graphics } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { cellCenter, unwrapCols } from './hexMath';

export type LaneState = 'ok' | 'thin' | 'cut';
export type LaneMark = {
  /** 線の名札 (国:港>港。選んだ線を一覧が変わっても見失わないように) */
  key: string;
  /** 港 → 海のマス → 港 (表示の列・行) */
  pts: [number, number][];
  state: LaneState;
  /** 自国の線 (自国の港どうし・自国の貿易) */
  mine: boolean;
  /** 細らせている敵の艦のいる所 (自国の線だけ。切れた線の ✕ の印) */
  marks: [number, number][];
  /** 空の道 (空港どうし。pts は両端の間をまっすぐ埋めた点) */
  air?: boolean;
};

export const LANE_COLOR: Record<LaneState, number> = { ok: 0x6cc4e8, thin: 0xe8b04a, cut: 0xe2603f };
/** 空の道の色 (ふつうだけ海の道と変える。細い・切れたは同じ琥珀・赤) */
export const AIR_LANE_COLOR: Record<LaneState, number> = { ok: 0xb58cff, thin: 0xe8b04a, cut: 0xe2603f };

/**
 * 空の道の点の並び: 両端 (表示の列・行) の間をまっすぐ 1 マスごとに埋める。
 * cols (世界の列の数) を渡すと、東西の回り込みの近い側を通る (b を a から見て近い写しにずらしてから埋める。11/16)
 */
export function airLanePoints(a: [number, number], b: [number, number], cols = 0): [number, number][] {
  const [, bb] = unwrapCols([a, b], cols);
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(bb[0] - a[0]), Math.abs(bb[1] - a[1]))));
  const out: [number, number][] = [];
  for (let k = 0; k <= n; k++) out.push([a[0] + ((bb[0] - a[0]) * k) / n, a[1] + ((bb[1] - a[1]) * k) / n]);
  return out;
}
/** 引いた (世界を全体で見る) ときの境: 1 マスがこれより小さいと、線を太さの下限で描き、ほかの国の線は薄くする。
 *  前はここより引くと線を描かなかった (11/16 ユーザー「航路の表示を全体で見た時も見えるようにして」) */
const FAR_PX = 2;

/** 太さ ‰ → 状態 */
export function laneState(strength: number): LaneState {
  return strength >= 1000 ? 'ok' : strength > 0 ? 'thin' : 'cut';
}

export class SeaLaneLayer implements MapLayer {
  readonly container = new Container();
  private g = new Graphics();
  private lanes: LaneMark[] = [];
  /** 選んでいる線の名札 (なし '') */
  picked = '';
  private lastKey = '';

  constructor() {
    this.container.addChild(this.g);
  }

  set(view: MapView, lanes: LaneMark[]): void {
    // 東西の回り込みをまたぐ線は、1 つ前の点から見て近い側の写しに列をずらしておく (海の道のマスの並びも、空の道も)
    const { cols } = view.atlas.width;
    this.lanes = lanes.map((l) => ({ ...l, pts: unwrapCols(l.pts, cols) }));
    this.lastKey = '#';
    view.requestDraw();
  }

  /**
   * 画面の点の並び。点は set で東西の回り込みをほどいてある (unwrapCols) ので、はじめの点をカメラに近い写しに置き、
   * あとは世界の差のまま並べる (つなぎ目をまたいでも近い側を通る)。つなぎ目の向こうへはみ出す分は、
   * 世界 1 周ぶんずらした写しも画面にかかれば足す。点が抜けて大きく飛ぶ所 (区画がまだ届いていない) は切る
   */
  private screenRuns(view: MapView, l: LaneMark): [number, number][][] {
    const cam = view.cam;
    if (!l.pts.length) return [];
    const [x0, y0] = cellCenter(...l.pts[0]);
    const ox = cam.toScreen(x0, y0)[0] - x0 * cam.scale;
    const base: [number, number][][] = [];
    let cur: [number, number][] = [];
    let last: [number, number] | undefined;
    let lo = Infinity;
    let hi = -Infinity;
    for (const [c, r] of l.pts) {
      const [x, y] = cellCenter(c, r);
      const p: [number, number] = [x * cam.scale + ox, (y - cam.cy) * cam.scale + cam.viewH / 2];
      if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) > cam.scale * 4) {
        if (cur.length > 1) base.push(cur);
        cur = [];
      }
      cur.push(p);
      last = p;
      lo = Math.min(lo, p[0]);
      hi = Math.max(hi, p[0]);
    }
    if (cur.length > 1) base.push(cur);
    // 画面にかかる写し (世界 1 周 = span px ずらす)
    const span = cam.worldW * cam.scale;
    const m = cam.scale * 2;
    if (!(span > 0)) return base;
    const runs: [number, number][][] = [];
    const k0 = Math.ceil((-m - hi) / span);
    const k1 = Math.floor((cam.viewW + m - lo) / span);
    for (let k = k0; k <= k1; k++)
      for (const run of base) runs.push(k ? run.map(([x, y]) => [x + k * span, y] as [number, number]) : run);
    return runs;
  }

  update(view: MapView): boolean {
    const cam = view.cam;
    const on = this.lanes.length > 0;
    const far = cam.hexPx < FAR_PX;
    const key = on ? `${cam.cx},${cam.cy},${cam.scale},${cam.viewW},${cam.viewH},${this.picked}` : '';
    if (key === this.lastKey) return false;
    this.lastKey = key;
    const g = this.g;
    g.clear();
    if (!on) return false;
    const r = cam.scale;
    // ほかの国の線を先に (自国の線を上に)
    const order = [...this.lanes].sort((a, b) => Number(a.mine) - Number(b.mine));
    for (const l of order) {
      const runs = this.screenRuns(view, l);
      if (
        !runs.some((run) => run.some(([x, y]) => x > -r && y > -r && x < cam.viewW + r && y < cam.viewH + r))
      )
        continue;
      const sel = l.key === this.picked;
      // 引いたときは自国の線を 2px、ほかの国は 1px で薄く (世界じゅうの線で地図が埋まらないように)
      const w =
        (far ? (l.mine ? 2 : 1) : Math.max(1.2, Math.min(6, r * (l.mine ? 0.16 : 0.09)))) * (sel ? 1.6 : 1);
      const alpha = l.mine ? 0.95 : far ? 0.4 : 0.55;
      const color = (l.air ? AIR_LANE_COLOR : LANE_COLOR)[l.state];
      if (l.air) {
        drawAir(g, cam, l, runs, w, color, alpha, sel);
        continue;
      }
      for (const run of runs) {
        // 下に暗いふち (明るい海の上でも見えるように)
        if (l.mine)
          polyline(g, run).stroke({
            width: w + 2,
            color: 0x0b1620,
            alpha: 0.45,
            cap: 'round',
            join: 'round',
          });
        if (sel)
          polyline(g, run).stroke({
            width: w + 5,
            color: 0xffffff,
            alpha: 0.35,
            cap: 'round',
            join: 'round',
          });
        if (l.state === 'ok')
          polyline(g, run).stroke({ width: w, color, alpha, cap: 'round', join: 'round' });
        else if (l.state === 'thin') dashed(g, run, w * 3.2, w * 2.2, w, color, alpha);
        else dotted(g, run, w * 2.6, w * 0.75, color, alpha);
      }
      // 両端の港
      const ends = [l.pts[0], l.pts[l.pts.length - 1]];
      for (const [c, rr] of ends) {
        const [x, y] = cam.toScreen(...cellCenter(c, rr));
        g.circle(x, y, w * 1.4)
          .fill({ color: 0x0b1620, alpha })
          .stroke({ width: Math.max(1, w * 0.6), color, alpha });
      }
      // 切れた・細い線の敵の艦の所に ✕ (引いたときは自国の線だけ)
      if (l.state !== 'ok' && (l.mine || !far))
        for (const [c, rr] of l.marks.length ? l.marks : [l.pts[l.pts.length >> 1]]) {
          const [x, y] = cam.toScreen(...cellCenter(c, rr));
          const s = Math.max(4, w * 2.4);
          g.circle(x, y, s * 1.15).fill({ color: 0x0b1620, alpha: 0.8 });
          g.moveTo(x - s * 0.7, y - s * 0.7)
            .lineTo(x + s * 0.7, y + s * 0.7)
            .moveTo(x + s * 0.7, y - s * 0.7)
            .lineTo(x - s * 0.7, y + s * 0.7);
          g.stroke({ width: Math.max(1.5, w * 0.8), color, alpha: 1, cap: 'round' });
        }
    }
    return false;
  }

  /** 押した所のいちばん近い線 (自国の線を先に)。なければ undefined */
  pick(view: MapView, sx: number, sy: number): LaneMark | undefined {
    const cam = view.cam;
    if (!this.lanes.length) return undefined;
    const tol = Math.max(8, cam.scale * 0.6);
    let best: LaneMark | undefined;
    let bd = Infinity;
    for (const l of this.lanes)
      for (const run of this.screenRuns(view, l))
        for (let k = 1; k < run.length; k++) {
          const d = segDist(sx, sy, run[k - 1], run[k]) - (l.mine ? 2 : 0);
          if (d < tol && d < bd) {
            bd = d;
            best = l;
          }
        }
    return best;
  }
}

/** 空の道 1 本: 長い破線 (細い = 短い破線、切れた = 点線と ✕)、両端にひし形 */
function drawAir(
  g: Graphics,
  cam: MapView['cam'],
  l: LaneMark,
  runs: [number, number][][],
  w: number,
  color: number,
  alpha: number,
  sel: boolean,
): void {
  for (const run of runs) {
    if (l.mine) dashed(g, run, w * 6, w * 2, w + 2, 0x0b1620, 0.45);
    if (sel)
      polyline(g, run).stroke({ width: w + 5, color: 0xffffff, alpha: 0.35, cap: 'round', join: 'round' });
    if (l.state === 'ok') dashed(g, run, w * 6, w * 2, w, color, alpha);
    else if (l.state === 'thin') dashed(g, run, w * 2.4, w * 2.2, w, color, alpha);
    else dotted(g, run, w * 2.6, w * 0.75, color, alpha);
  }
  const ends = [l.pts[0], l.pts[l.pts.length - 1]];
  for (const [c, rr] of ends) {
    const [x, y] = cam.toScreen(...cellCenter(c, rr));
    const s = w * 1.9;
    g.poly([x, y - s, x + s, y, x, y + s, x - s, y])
      .fill({ color: 0x0b1620, alpha })
      .stroke({ width: Math.max(1, w * 0.6), color, alpha });
  }
  if (l.state === 'cut') {
    const [c, rr] = l.pts[l.pts.length >> 1];
    const [x, y] = cam.toScreen(...cellCenter(c, rr));
    const s = Math.max(4, w * 2.4);
    g.circle(x, y, s * 1.15).fill({ color: 0x0b1620, alpha: 0.8 });
    g.moveTo(x - s * 0.7, y - s * 0.7)
      .lineTo(x + s * 0.7, y + s * 0.7)
      .moveTo(x + s * 0.7, y - s * 0.7)
      .lineTo(x - s * 0.7, y + s * 0.7);
    g.stroke({ width: Math.max(1.5, w * 0.8), color, alpha: 1, cap: 'round' });
  }
}

function polyline(g: Graphics, run: [number, number][]): Graphics {
  g.moveTo(run[0][0], run[0][1]);
  for (let k = 1; k < run.length; k++) g.lineTo(run[k][0], run[k][1]);
  return g;
}

/** 破線: on の長さ描いて off あける (曲がり角をまたいでも続ける) */
function dashed(
  g: Graphics,
  run: [number, number][],
  on: number,
  off: number,
  w: number,
  color: number,
  alpha: number,
): void {
  let draw = true;
  let left = on;
  for (let k = 1; k < run.length; k++) {
    let [x0, y0] = run[k - 1];
    const [x1, y1] = run[k];
    let seg = Math.hypot(x1 - x0, y1 - y0);
    const ux = seg ? (x1 - x0) / seg : 0;
    const uy = seg ? (y1 - y0) / seg : 0;
    while (seg > 0) {
      const t = Math.min(seg, left);
      const x = x0 + ux * t,
        y = y0 + uy * t;
      if (draw) g.moveTo(x0, y0).lineTo(x, y);
      x0 = x;
      y0 = y;
      seg -= t;
      left -= t;
      if (left <= 0) {
        draw = !draw;
        left = draw ? on : off;
      }
    }
  }
  g.stroke({ width: w, color, alpha, cap: 'butt' });
}

/** 点線: step ごとに丸 */
function dotted(
  g: Graphics,
  run: [number, number][],
  step: number,
  rad: number,
  color: number,
  alpha: number,
): void {
  let left = 0;
  for (let k = 1; k < run.length; k++) {
    const [x0, y0] = run[k - 1];
    const [x1, y1] = run[k];
    const seg = Math.hypot(x1 - x0, y1 - y0);
    let t = left;
    while (t <= seg) {
      const f = seg ? t / seg : 0;
      g.circle(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, rad);
      t += step;
    }
    left = t - seg;
  }
  g.fill({ color, alpha });
}

function segDist(px: number, py: number, a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / l2)) : 0;
  return Math.hypot(px - (a[0] + dx * t), py - (a[1] + dy * t));
}
