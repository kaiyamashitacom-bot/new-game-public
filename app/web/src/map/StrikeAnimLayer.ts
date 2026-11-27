// 大陸間弾道ミサイル・灰燼弾の飛ぶ様子と着弾 (11/13 ユーザー「核爆弾の発射から直撃し終わるまでアニメーションが欲しい」)。
// 上空モードでなくても、いつも描く (自国が撃った物と、自国が狙われた物だけ。sim の icbmsInFlight)。
//  - 飛ぶ: 発射炉 → 的の高い弧。通った所は光る尾、先に明るい弾。進みは「撃った刻み → 落ちる刻み」を、刻みの間も現実の時間で滑らかに
//  - 着弾: 白い光 → 広がる衝撃の輪 2 本 → 橙の芯が薄れる (灰燼弾は大きく長く)。むごい絵は描かない (TO_DEV_UI 21:44)
// 数は計算しない (いつ・どこに落ちるかは sim の答え)。動いている間だけ毎フレーム描く
import { Container, Graphics } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';

type Cell = [number, number];
export type FlightAnim = { id: number; from: Cell; to: Cell; launched: number; land: number; mine: boolean; wmd: boolean };
type Impact = { at: Cell; start: number; big: boolean };

const GOLD = 0xe2b85a;
const RED = 0xe2603f;
const WHITE = 0xffffff;
const HOT = 0xffb35c;

export class StrikeAnimLayer implements MapLayer {
  readonly container = new Container();
  private g = new Graphics();
  private flights: FlightAnim[] = [];
  private impacts: Impact[] = [];
  /** いまの刻みと、それを受け取った現実の時刻 (刻みの間を滑らかに) */
  private tick = 0;
  private tickAt = 0;
  private msPerTick = 5000;
  private reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor() {
    this.container.addChild(this.g);
  }

  setClock(view: MapView, tick: number, msPerTick: number): void {
    if (tick !== this.tick) {
      this.tick = tick;
      this.tickAt = performance.now();
    }
    this.msPerTick = Math.max(50, msPerTick);
    if (this.flights.length) view.requestDraw();
  }

  /** 飛んでいる物を入れかえる。消えた物で落ちる刻みに来ていた物は、着弾の動きにする */
  setFlights(view: MapView, list: FlightAnim[]): void {
    const now = performance.now();
    const next = new Set(list.map((f) => f.id));
    for (const f of this.flights) if (!next.has(f.id) && this.tick >= f.land - 1) this.impacts.push({ at: f.to, start: now, big: f.wmd });
    this.flights = list;
    view.requestDraw();
  }

  /** 世界の記録から着弾を足す (灰燼弾の使用 = 大きく、誘導弾 = 小さく)。同じ所に今の着弾があれば大きさだけ合わせる */
  impact(view: MapView, at: Cell, big: boolean): void {
    const now = performance.now();
    const same = this.impacts.find((x) => x.at[0] === at[0] && x.at[1] === at[1] && now - x.start < 1500);
    if (same) same.big ||= big;
    else this.impacts.push({ at, start: now, big });
    view.requestDraw();
  }

  update(view: MapView, now: number): boolean {
    const cam = view.cam;
    const g = this.g;
    g.clear();
    this.impacts = this.impacts.filter((x) => now - x.start < (x.big ? 5200 : 2600));
    if (!this.flights.length && !this.impacts.length) return false;
    const r = cam.scale;
    // いまの刻み (小数): 受け取ってからの現実の時間で進める (止まっている間は 1 刻みの先まで行かない)
    const t = this.tick + Math.min(0.999, (now - this.tickAt) / this.msPerTick);
    for (const f of this.flights) {
      const [ax, ay] = cam.toScreen(...cellCenter(...f.from));
      const [bx, by] = cam.toScreen(...cellCenter(...f.to));
      const span = Math.max(1, f.land - f.launched);
      const p = Math.max(0, Math.min(1, (t - f.launched) / span));
      const dist = Math.hypot(bx - ax, by - ay);
      // 高い弧 (まん中を真上へ。遠いほど高く、画面の上にはみ出しすぎない)
      const mx = (ax + bx) / 2, my = (ay + by) / 2 - Math.min(cam.viewH * 0.45, dist * 0.45 + 40);
      const at = (u: number): [number, number] => {
        const k = 1 - u;
        return [k * k * ax + 2 * k * u * mx + u * u * bx, k * k * ay + 2 * k * u * my + u * u * by];
      };
      const col = f.mine ? GOLD : RED;
      // 道すじ (薄い点線) と、通った所の光る尾
      const steps = 40;
      for (let i = 0; i < steps; i += 2) {
        const [x0, y0] = at(i / steps), [x1, y1] = at((i + 1) / steps);
        g.moveTo(x0, y0).lineTo(x1, y1);
      }
      g.stroke({ width: 1.5, color: col, alpha: 0.35 });
      const n = Math.max(1, Math.round(steps * p));
      const [sx, sy] = at(0);
      g.moveTo(sx, sy);
      for (let i = 1; i <= n; i++) g.lineTo(...at((p * i) / n));
      g.stroke({ width: 4, color: col, alpha: 0.25, cap: 'round' });
      g.moveTo(sx, sy);
      for (let i = 1; i <= n; i++) g.lineTo(...at((p * i) / n));
      g.stroke({ width: 1.8, color: WHITE, alpha: 0.8, cap: 'round' });
      // 弾 (光の輪 + 明るい芯)。灰燼弾は大きめ
      const [hx, hy] = at(p);
      const s = f.wmd ? 6 : 4.5;
      const pulse = this.reduced ? 0 : (Math.sin(now / 90) + 1) / 2;
      g.circle(hx, hy, s * (2.2 + pulse)).fill({ color: col, alpha: 0.25 });
      g.circle(hx, hy, s).fill({ color: WHITE }).stroke({ width: 2, color: col });
      // 発射炉の印と的の照準
      g.circle(ax, ay, 5).fill({ color: col, alpha: 0.9 });
      const k = Math.max(10, r * 1.2) * (1.4 - 0.4 * p);
      g.circle(bx, by, k).stroke({ width: 2, color: col, alpha: 0.5 + 0.5 * p });
      g.moveTo(bx - k * 1.4, by).lineTo(bx - k * 0.6, by).moveTo(bx + k * 0.6, by).lineTo(bx + k * 1.4, by);
      g.moveTo(bx, by - k * 1.4).lineTo(bx, by - k * 0.6).moveTo(bx, by + k * 0.6).lineTo(bx, by + k * 1.4);
      g.stroke({ width: 2, color: col, alpha: 0.8 });
    }
    // 着弾
    for (const x of this.impacts) {
      const [cx, cy] = cam.toScreen(...cellCenter(...x.at));
      const life = x.big ? 5200 : 2600;
      const u = (now - x.start) / life; // 0 → 1
      const R = x.big ? Math.max(90, r * 10) : Math.max(22, r * 2);
      // 0. 灰燼弾は画面ぜんたいがうすく白む (はじめの 8%。動きを減らす設定では出さない)
      if (x.big && u < 0.08 && !this.reduced) g.rect(0, 0, cam.viewW, cam.viewH).fill({ color: WHITE, alpha: 0.22 * (1 - u / 0.08) });
      // 1. 白い光 (はじめの 15%)
      if (u < 0.15) g.circle(cx, cy, R * (0.3 + u * 3)).fill({ color: WHITE, alpha: 0.9 * (1 - u / 0.15) });
      // 2. 橙の芯 (薄れていく)
      g.circle(cx, cy, R * (0.25 + 0.2 * Math.min(1, u * 3))).fill({ color: HOT, alpha: Math.max(0, 0.75 * (1 - u)) });
      // 3. 衝撃の輪 2 本 (外へ広がって薄れる)
      for (const lag of x.big ? [0, 0.14, 0.3] : [0, 0.18]) {
        const v = Math.max(0, u - lag) / (1 - lag);
        if (v <= 0) continue;
        g.circle(cx, cy, R * (0.3 + (x.big ? 2.3 : 1.7) * v)).stroke({ width: x.big ? 4 : 2.5, color: lag ? HOT : WHITE, alpha: Math.max(0, 0.85 * (1 - v)) });
      }
    }
    return true;
  }
}
