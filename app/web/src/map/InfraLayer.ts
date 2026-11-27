// 建物・防御物・資源の産地 (段階 2 S2-12・S2-15)。寄ったときだけ、見えているマスに平らなアイコンを描く。
// 防壁は、となりの防壁と接している辺へマスの真ん中から太い線を伸ばし、つながった 1 本の壁に見せる (21:08 ユーザーの決定)。
// 接していない防壁は短い塔。建設中は薄く、耐久が半分を切った防壁は途切れた線。**見た目だけ** (強さは sim がマスごとに決める)。
import { Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import { fortsTable, stage2Tables } from '@game/data';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';
import { KIND_COLOR } from '../ui/resources';

/** 区画ごとの中身 (区画の中の位置で引く 625 個) */
export type InfraChunk = { building: Uint8Array; buildingDamage: Uint8Array; fort: Uint8Array; fortHp: Uint16Array; deposit: Uint8Array; wall: Uint8Array };

/** これより引いたら描かない (マスの幅 px) */
export const MIN_HEX_PX_FOR_INFRA = 12;
/** 資源の産地はもっと寄ったときだけ (数が多いので。建国画面では showDeposits で 12 から) */
export const MIN_HEX_PX_FOR_DEPOSITS = 24;

const B = Object.fromEntries(stage2Tables.buildings.map((b) => [b.id, b.key]));
const F = Object.fromEntries(stage2Tables.forts.map((f) => [f.id, f]));
const WALL_ID = stage2Tables.forts.find((f) => f.key === 'wall')?.id ?? -1;
const GATE_ID = stage2Tables.forts.find((f) => f.key === 'gate')?.id ?? -2;

/** sim の方向 d のとなり (odd-r。sim hex.ts の DCOL_EVEN / DCOL_ODD / DROW と同じ) */
const DCOL_EVEN = [1, 0, -1, -1, -1, 0];
const DCOL_ODD = [1, 1, 0, -1, 0, 1];
const DROW = [0, -1, -1, 0, 1, 1];

/** 資源の産地の色 (deposit の bit0-2: 1 鉄 2 石炭 3 石油 4 ゴム 5 アルミ。LedgerPanel の色と同じ) */
const DEPOSIT_COLOR = [0, 0x9aa7b4, 0x6b7178, 0x5a6f8a, 0x8a7a5a, 0xc7ced6];
/** 光鉱 (deposit の種類 6) の色 (資源のパネルの色と同じ) */
const LUMEN = 6;
const LUMEN_COLOR = KIND_COLOR[LUMEN] ?? 0x9be7ff;

const INK = 0x101418;
/** 六角形の角 (とがった頭) */
const CORNERS6 = [0, 1, 2, 3, 4, 5].map((k) => {
  const a = (Math.PI / 180) * (60 * k - 90);
  return [Math.cos(a), Math.sin(a)] as const;
});
const LIGHT = 0xe9edf1;
const WALL_COLOR = 0xc9c2b0;

/** 大きな建物の絵 (art/icons の写し。fill=currentColor を白にして 1 回だけ絵に) */
const BIG_SVG = import.meta.glob('../assets/buildings/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const BIG_FILE: Record<string, string> = { airport: 'airfield', shipyard: 'shipyard', fortress: 'fortress', launchSite: 'launchsite' };
/** taken・damage は cells と同じ並び (占領されたマス・壊れ度 0〜100) */
export type BigView = { key: string; rot: number; cells: [number, number][]; stopped: boolean; taken?: boolean[]; damage?: number[] };
/** これより小さいマスでは大きな建物の絵をやめ、タイル 1 つ + マス数 (見た目部 14 章) */
export const BIG_ART_MIN_HEX_PX = 22;
/** 方向 d の辺の 2 つの角 (CORNERS6 の番号)。d0 東 = 角 1・2、d1 北東 = 角 0・1 … */
const EDGE_CORNERS = [0, 1, 2, 3, 4, 5].map((d) => [(7 - d) % 6, (8 - d) % 6] as const);

export class InfraLayer implements MapLayer {
  readonly container = new Container();
  private g = new Graphics();
  /** 大きな建物の絵の上に重ねる物 (占領されたマスの灰色・壊れ度の斜線) */
  private gTop = new Graphics();
  private bigLayer = new Container();
  private bigPool: Sprite[] = [];
  private bigCount: Text[] = [];
  private bigTex = new Map<string, Texture>();
  private big: BigView[] = [];
  /** 大きな建物のマス (1 マスの絵を描かない)。'col,row' */
  private bigCells = new Set<string>();
  onReady?: () => void;
  /** 国の色 (防壁の持ち主の筋。見た目部 16 章) */
  countryColor: (id: number) => number = () => 0x888888;

  /** 建設中の防壁のマス ('col,row'。建設の列の what=fort・key=wall) */
  private pendingWalls = new Set<string>();
  setPendingWalls(view: MapView, cells: [number, number][]): void {
    this.pendingWalls = new Set(cells.map(([c, r]) => `${c},${r}`));
    this.lastKey = '#';
    view.requestDraw();
  }

  /** 大きな建物を受け取る (App が sim のマスの番号を表示の列・行に直して渡す) */
  setBig(view: MapView, items: BigView[]): void {
    this.big = items;
    this.bigCells = new Set(items.flatMap((b) => b.cells.map(([c, r]) => `${c},${r}`)));
    this.lastKey = '#';
    view.requestDraw();
  }

  private async loadBig(): Promise<void> {
    for (const [key, file] of Object.entries(BIG_FILE)) {
      const path = Object.keys(BIG_SVG).find((p) => p.endsWith(`/${file}.svg`));
      if (!path) continue;
      const img = new Image();
      img.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(BIG_SVG[path].replace(/currentColor/g, '#ffffff'));
      try {
        await img.decode();
      } catch {
        continue;
      }
      const cv = document.createElement('canvas');
      cv.width = cv.height = 96;
      cv.getContext('2d')?.drawImage(img, 0, 0, 96, 96);
      this.bigTex.set(key, Texture.from(cv));
    }
    this.lastKey = '#';
    this.onReady?.();
  }
  private chunks = new Map<number, InfraChunk>();
  private lastKey = '#';
  /** 産地を寄りの手前 (12 px) から出すか (建国画面で true)。false でも 24 px からは出す */
  showDeposits = false;
  /** 建国画面では付く領土の中の産地だけ出す (マスの番号。undefined なら全部) */
  depositOnly: Set<number> | undefined;
  /** いま描いている物の数 (調べる用) */
  drawn = 0;

  constructor() {
    this.container.addChild(this.g, this.bigLayer, this.gTop);
    void this.loadBig();
  }

  /** 中身が変わるたびに増える (資源の重ね表示 ResourceLayer が見る) */
  rev = 0;
  /** 受け取った区画 (ResourceLayer が産地と建物を読む) */
  chunkEntries(): IterableIterator<[number, InfraChunk]> {
    return this.chunks.entries();
  }

  clear(view: MapView): void {
    this.rev++;
    this.chunks.clear();
    this.lastKey = '#';
    view.requestDraw();
  }

  /** Worker の 'infra' を受け取る */
  put(view: MapView, chunkIds: number[], m: InfraChunk): void {
    this.rev++;
    chunkIds.forEach((id, k) => {
      const a = k * 625, b = a + 625;
      this.chunks.set(id, {
        building: m.building.slice(a, b),
        buildingDamage: m.buildingDamage.slice(a, b),
        fort: m.fort.slice(a, b),
        fortHp: m.fortHp.slice(a, b),
        deposit: m.deposit.slice(a, b),
        wall: m.wall.slice(a, b),
      });
    });
    this.lastKey = '#';
    view.requestDraw();
  }

  /** マス 1 つの中身 (パネル用) */
  at(chunkId: number, local: number): { building: number; buildingDamage: number; fort: number; fortHp: number; deposit: number } | undefined {
    const c = this.chunks.get(chunkId);
    if (!c) return undefined;
    return { building: c.building[local], buildingDamage: c.buildingDamage[local], fort: c.fort[local], fortHp: c.fortHp[local], deposit: c.deposit[local] };
  }

  update(view: MapView): boolean {
    const cam = view.cam;
    const on = cam.hexPx >= MIN_HEX_PX_FOR_INFRA && this.chunks.size > 0;
    const key = on ? `${cam.cx},${cam.cy},${cam.scale},${cam.viewW},${cam.viewH},${this.showDeposits},${this.depositOnly?.size ?? -1},${this.big.length},${this.pendingWalls.size}` : '';
    if (key === this.lastKey) return false;
    this.lastKey = key;
    const g = this.g;
    g.clear();
    this.gTop.clear();
    this.drawn = 0;
    if (!on) {
      for (const sp of this.bigPool) sp.visible = false;
      for (const t of this.bigCount) t.visible = false;
      return false;
    }
    const r = cam.scale; // マスの半径 (px)
    const deps = this.showDeposits || cam.hexPx >= MIN_HEX_PX_FOR_DEPOSITS;
    const { c0, r0, c1, r1 } = view.visibleRange();
    const walls: [number, number, number, number, boolean, boolean, number][] = []; // 線 (x0,y0,x1,y1, 建設中, 壊れ, 支配する国)
    const towers: [number, number, boolean, boolean][] = [];
    const gates: [number, number, number, boolean][] = []; // x, y, 向き (rad), 壊れ
    for (let row = Math.max(0, r0); row <= r1; row++) {
      for (let col = c0; col <= c1; col++) {
        const at = view.atlas.cellAt(col, row);
        if (!at) continue;
        const ch = this.chunks.get(at.chunkId);
        if (!ch) continue;
        const i = at.local;
        const bld = ch.building[i], fort = ch.fort[i], dep = ch.deposit[i];
        if (!bld && !fort && !(dep && deps)) continue;
        if (!bld && !fort && this.showDeposits && this.depositOnly && !this.depositOnly.has(at.chunkId * 1024 + i)) continue;
        const [wx, wy] = cellCenter(col, row);
        const [sx, sy] = cam.toScreen(wx, wy);
        this.drawn++;
        // 隠れた資源 (bit5) は出さない。ただし光鉱 (種類 6) はいつも隠れた資源の印が付いているので出す (資源のパネルと同じ。11/13)
        const depOn = dep && deps && (!(dep & 0x20) || (dep & 7) === LUMEN) && (!this.showDeposits || !this.depositOnly || this.depositOnly.has(at.chunkId * 1024 + i));
        if (depOn) {
          // 産地: マスの左下に小さなひし形 (量 1〜3 で大きさ)。光鉱は光る輪つき
          const kind = dep & 7, amount = (dep >> 3) & 3;
          const s = Math.max(3, r * (0.14 + 0.04 * amount));
          const x = sx - r * 0.45, y = sy + r * 0.35;
          if (kind === LUMEN) g.circle(x, y, s * 1.7).fill({ color: LUMEN_COLOR, alpha: 0.25 }).stroke({ width: 1, color: LUMEN_COLOR, alpha: 0.8 });
          g.poly([x, y - s, x + s, y, x, y + s, x - s, y]).fill({ color: kind === LUMEN ? LUMEN_COLOR : (DEPOSIT_COLOR[kind] ?? LIGHT) }).stroke({ width: 1, color: INK });
        }
        const inBig = this.bigCells.has(`${col},${row}`);
        if (bld && !inBig) drawBuilding(g, B[bld], sx, sy - r * 0.15, Math.max(5, r * 0.32), ch.buildingDamage[i]);
        if (fort === WALL_ID || fort === GATE_ID) {
          const def = F[fort];
          const building = false; // 建設中の防壁 (sim の建設の列が入ったら buildQueue から)
          const broken = !!def && ch.fortHp[i] < (def.hp * fortsTable.hpScale) / 2;
          const bits = ch.wall[i];
          const owner = view.atlas.valuesAt(at.chunkId, i)?.controller ?? 0;
          if (fort === GATE_ID) {
            // 城門: 壁の向き (いちばん若いつながりの辺) に回した門の形をマスの真ん中に (STYLE 17 章)
            let d0 = -1;
            for (let d = 0; d < 6; d++) if (bits & (1 << d)) { d0 = d; break; }
            gates.push([sx, sy, d0 < 0 ? 0 : (-d0 * Math.PI) / 3, broken]);
          } else if (!bits) towers.push([sx, sy, building, broken]);
          for (let d = 0; d < 6; d++) {
            if (!(bits & (1 << d))) continue;
            // 向かいのマスも同じ辺を描くので、半分 (真ん中 → 辺の真ん中) だけ
            const nc = col + ((row & 1) === 1 ? DCOL_ODD[d] : DCOL_EVEN[d]);
            const [nx, ny] = cellCenter(nc, row + DROW[d]);
            const [ex, ey] = cam.toScreen((wx + nx) / 2, (wy + ny) / 2);
            walls.push([sx, sy, ex, ey, building, broken, owner]);
          }
        } else if (fort && !inBig) drawFort(g, F[fort]?.key, sx + r * 0.4, sy + r * 0.3, Math.max(4, r * 0.2));
      }
    }
    // 建設中の防壁: 薄い線で、となりの防壁 (建て終わった物・建設中の物) へつなぐ。つながりがなければ薄い塔
    for (const key of this.pendingWalls) {
      const [col, row] = key.split(',').map(Number);
      const [wx, wy] = cellCenter(col, row);
      const [sx, sy] = cam.toScreen(wx, wy);
      if (sx < -r * 2 || sy < -r * 2 || sx > cam.viewW + r * 2 || sy > cam.viewH + r * 2) continue;
      let linked = false;
      for (let d = 0; d < 6; d++) {
        const nc = col + ((row & 1) === 1 ? DCOL_ODD[d] : DCOL_EVEN[d]), nr = row + DROW[d];
        const pend = this.pendingWalls.has(`${nc},${nr}`);
        let wall = pend;
        if (!wall) {
          const at = view.atlas.cellAt(nc, nr);
          const ch = at && this.chunks.get(at.chunkId);
          wall = !!ch && (ch.fort[at!.local] === WALL_ID || ch.fort[at!.local] === GATE_ID);
        }
        if (!wall) continue;
        linked = true;
        const [nx, ny] = cellCenter(nc, nr);
        const [ex, ey] = cam.toScreen((wx + nx) / 2, (wy + ny) / 2);
        walls.push([sx, sy, ex, ey, true, false, 0]);
        // 建て終わった壁の側の半分も薄く (その壁のつながりのビットには建設中の物が入らないので)
        if (!pend) {
          const [nsx, nsy] = cam.toScreen(nx, ny);
          walls.push([nsx, nsy, ex, ey, true, false, 0]);
        }
      }
      if (!linked) towers.push([sx, sy, true, false]);
    }
    // 防壁: 下に濃い縁、上に明るい線 (つながった 1 本に見えるよう角は丸く)
    const ww = Math.max(3, r * 0.32);
    for (const [x0, y0, x1, y1, building, broken, owner] of walls) {
      if (broken) {
        const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
        g.moveTo(x0, y0).lineTo(x0 + (mx - x0) * 0.6, y0 + (my - y0) * 0.6);
      } else g.moveTo(x0, y0).lineTo(x1, y1);
      g.stroke({ width: ww + 2, color: INK, alpha: building ? 0.35 : 0.9, cap: 'round' });
      if (broken) {
        const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
        g.moveTo(x0, y0).lineTo(x0 + (mx - x0) * 0.6, y0 + (my - y0) * 0.6);
      } else g.moveTo(x0, y0).lineTo(x1, y1);
      g.stroke({ width: ww, color: WALL_COLOR, alpha: building ? 0.4 : 1, cap: 'round' });
      // 持ち主 (支配する国) の色の筋 2 px
      if (owner && !building) {
        if (broken) {
          const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
          g.moveTo(x0, y0).lineTo(x0 + (mx - x0) * 0.6, y0 + (my - y0) * 0.6);
        } else g.moveTo(x0, y0).lineTo(x1, y1);
        g.stroke({ width: Math.max(1.5, ww * 0.28), color: this.countryColor(owner), cap: 'round' });
      }
    }
    // 大きな建物: 台はマスごとに暗く、ふちは形の外の辺だけ。形の真ん中に 1 枚の絵を rot × 60° で (見た目部 14 章)。
    // 止まっていれば絵を灰色、大要塞は占領されたマスだけ灰色の六角を重ねる。壊れ度はマスごとの斜線。22 px 未満はタイル + マス数
    let bn = 0;
    const artOn = cam.hexPx >= BIG_ART_MIN_HEX_PX;
    for (const b of this.big) {
      const pts = b.cells.map(([c, rr]) => {
        const [x, y] = cellCenter(c, rr);
        return cam.toScreen(x, y);
      });
      if (!pts.length) continue;
      const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
      if (cx < -r * 3 || cy < -r * 3 || cx > cam.viewW + r * 3 || cy > cam.viewH + r * 3) continue;
      const tex = this.bigTex.get(b.key);
      let sp = this.bigPool[bn];
      if (tex && !sp) {
        sp = new Sprite(tex);
        sp.anchor.set(0.5);
        this.bigPool.push(sp);
        this.bigLayer.addChild(sp);
        const t = new Text({ text: '', style: { fontFamily: 'system-ui, sans-serif', fontSize: 11, fontWeight: '700', fill: LIGHT, stroke: { color: INK, width: 3 } } });
        t.anchor.set(0, 0.5);
        this.bigCount.push(t);
        this.bigLayer.addChild(t);
      }
      if (!artOn) {
        // 引いたとき: 形の真ん中にタイル 1 つ (絵を小さく) + マス数
        const s2 = Math.max(9, r * 1.1);
        g.roundRect(cx - s2 / 2, cy - s2 / 2, s2, s2, 3).fill({ color: 0x151c25, alpha: 0.9 }).stroke({ width: 1, color: b.stopped ? 0x8a8d90 : LIGHT, alpha: 0.8 });
        if (tex && sp) {
          sp.texture = tex;
          sp.visible = true;
          sp.width = sp.height = s2 * 0.8;
          sp.position.set(cx, cy);
          sp.rotation = 0;
          sp.tint = b.stopped ? 0x8a8d90 : LIGHT;
          const t = this.bigCount[bn];
          t.visible = true;
          t.text = `${pts.length}`;
          t.position.set(cx + s2 / 2 + 2, cy);
          bn++;
        }
        continue;
      }
      const inShape = new Set(b.cells.map(([c, rr]) => `${c},${rr}`));
      for (const [px, py] of pts) g.poly(CORNERS6.flatMap(([kx, ky]) => [px + kx * r * 0.98, py + ky * r * 0.98]));
      g.fill({ color: 0x151c25, alpha: 0.55 });
      // ふち: となりが形の外の辺だけ
      b.cells.forEach(([c, rr], k) => {
        const [px, py] = pts[k];
        for (let d = 0; d < 6; d++) {
          const nc = c + ((rr & 1) === 1 ? DCOL_ODD[d] : DCOL_EVEN[d]);
          if (inShape.has(`${nc},${rr + DROW[d]}`)) continue;
          const [a, z] = EDGE_CORNERS[d];
          g.moveTo(px + CORNERS6[a][0] * r, py + CORNERS6[a][1] * r).lineTo(px + CORNERS6[z][0] * r, py + CORNERS6[z][1] * r);
        }
      });
      g.stroke({ width: Math.max(1.5, r * 0.08), color: b.stopped ? 0x8a8d90 : LIGHT, alpha: 0.85, cap: 'round' });
      // 大要塞: 占領されたマスだけ灰色。そのほかの建物は止まっていれば絵ごと灰色
      const perCell = b.key === 'fortress';
      b.cells.forEach((_, k) => {
        const [px, py] = pts[k];
        if (perCell && b.taken?.[k]) this.gTop.poly(CORNERS6.flatMap(([kx, ky]) => [px + kx * r * 0.9, py + ky * r * 0.9])).fill({ color: 0x8a8d90, alpha: 0.6 });
        const dmg = b.damage?.[k] ?? 0;
        if (dmg >= 10) hatch(this.gTop, px, py, r * 0.8, dmg);
      });
      if (!tex || !sp) continue;
      sp.texture = tex;
      sp.visible = true;
      this.bigCount[bn].visible = false;
      const size = r * (pts.length >= 3 ? 2.2 : pts.length === 2 ? 1.7 : 1.1);
      sp.width = sp.height = size;
      sp.position.set(cx, cy);
      sp.rotation = ((b.rot < 0 ? 0 : b.rot) * Math.PI) / 3;
      sp.tint = b.stopped && !perCell ? 0x8a8d90 : 0xe9edf1;
      bn++;
    }
    for (let k = bn; k < this.bigPool.length; k++) {
      this.bigPool[k].visible = false;
      this.bigCount[k].visible = false;
    }
    for (const [x, y, a, broken] of gates) {
      // 門の形: 壁より太い石の箱 + 真ん中に暗い通り口 (向き a は東 = 0、反時計回り。画面の y は下向き)
      const L = r * 0.62, T = Math.max(4, r * 0.42), D = L * 0.42;
      const ca = Math.cos(a), sa = Math.sin(a);
      const box = (hl: number, ht: number) => [[-hl, -ht], [hl, -ht], [hl, ht], [-hl, ht]].flatMap(([u, v]) => [x + u * ca - v * sa, y + u * sa + v * ca]);
      g.poly(box(L / 2, T / 2)).fill({ color: WALL_COLOR }).stroke({ width: 1.5, color: INK });
      if (!broken) g.poly(box(D / 2, T / 2 + 0.5)).fill({ color: INK });
      else g.moveTo(x - L / 2, y - T / 2).lineTo(x + L / 2, y + T / 2).stroke({ width: 1.5, color: 0xc4483e });
    }
    for (const [x, y, building, broken] of towers) {
      const s = Math.max(4, r * 0.3);
      g.rect(x - s / 2, y - s, s, s * 1.6).fill({ color: WALL_COLOR, alpha: building ? 0.4 : 1 }).stroke({ width: 1.5, color: INK });
      if (broken) g.moveTo(x - s / 2, y - s).lineTo(x + s / 2, y + s * 0.6).stroke({ width: 1.5, color: INK });
    }
    return false;
  }
}

/** 建物の平らなアイコン (s = 大きさの半分)。壊れ度が 30 以上なら斜線 */
/** 壊れ度の斜線 (マスの中に、壊れ度 10 ごとに 1 本、最大 6 本。赤み) */
function hatch(g: Graphics, x: number, y: number, s: number, dmg: number): void {
  const n = Math.min(6, Math.max(1, Math.round(dmg / 17)));
  for (let k = 0; k < n; k++) {
    const o = ((k + 0.5) / n - 0.5) * s * 0.8;
    g.moveTo(x - s * 0.5 + o, y + s * 0.5).lineTo(x + s * 0.5 + o, y - s * 0.5);
  }
  g.stroke({ width: Math.max(1, s * 0.08), color: 0xc4483e, alpha: 0.8 });
}

function drawBuilding(g: Graphics, key: string | undefined, x: number, y: number, s: number, damage: number): void {
  const fill = { color: LIGHT };
  const line = { width: 1.2, color: INK };
  switch (key) {
    case 'armsFactory': // のこぎり屋根
      g.poly([x - s, y + s * 0.7, x - s, y - s * 0.1, x - s * 0.33, y - s * 0.6, x - s * 0.33, y - s * 0.1, x + s * 0.33, y - s * 0.6, x + s * 0.33, y - s * 0.1, x + s, y - s * 0.6, x + s, y + s * 0.7]).fill({ color: 0xd98a6a }).stroke(line);
      break;
    case 'civFactory':
      g.poly([x - s, y + s * 0.7, x - s, y - s * 0.1, x - s * 0.33, y - s * 0.6, x - s * 0.33, y - s * 0.1, x + s * 0.33, y - s * 0.6, x + s * 0.33, y - s * 0.1, x + s, y - s * 0.6, x + s, y + s * 0.7]).fill({ color: 0x8ab4d9 }).stroke(line);
      break;
    case 'shipyard':
      g.poly([x - s, y, x + s, y, x + s * 0.6, y + s * 0.7, x - s * 0.6, y + s * 0.7]).fill({ color: 0x7ac8ff }).stroke(line);
      g.rect(x - s * 0.1, y - s * 0.8, s * 0.2, s * 0.8).fill(fill).stroke(line);
      break;
    case 'powerThermal':
      g.rect(x - s * 0.8, y - s * 0.2, s * 1.6, s * 0.9).fill({ color: 0xe8d36a }).stroke(line);
      g.rect(x + s * 0.2, y - s, s * 0.35, s * 0.8).fill({ color: 0xe8d36a }).stroke(line);
      break;
    case 'powerHydro':
      g.poly([x - s, y + s * 0.7, x - s * 0.6, y - s * 0.6, x + s * 0.6, y - s * 0.6, x + s, y + s * 0.7]).fill({ color: 0xe8d36a }).stroke(line);
      g.moveTo(x - s * 0.5, y + s * 0.2).lineTo(x + s * 0.5, y + s * 0.2).stroke({ width: 1.5, color: 0x3f7fbf });
      break;
    case 'extractor': // やぐら
      g.poly([x - s * 0.7, y + s * 0.7, x, y - s, x + s * 0.7, y + s * 0.7]).fill({ color: 0x9aa7b4 }).stroke(line);
      break;
    case 'port': // いかり
      g.circle(x, y - s * 0.55, s * 0.25).stroke({ width: 1.5, color: LIGHT });
      g.moveTo(x, y - s * 0.3).lineTo(x, y + s * 0.7).stroke({ width: 2, color: LIGHT });
      // arc の前に始めの点へ moveTo (Pixi v8 の arc は前の物の終わりからつなぐ)
      g.moveTo(x + Math.cos(0.2) * s * 0.6, y + s * 0.1 + Math.sin(0.2) * s * 0.6)
        .arc(x, y + s * 0.1, s * 0.6, 0.2, Math.PI - 0.2)
        .stroke({ width: 2, color: LIGHT });
      break;
    case 'airport':
      g.poly([x, y - s, x + s * 0.15, y - s * 0.1, x + s, y + s * 0.2, x + s * 0.15, y + s * 0.15, x + s * 0.1, y + s * 0.6, x + s * 0.4, y + s * 0.8, x - s * 0.4, y + s * 0.8, x - s * 0.1, y + s * 0.6, x - s * 0.15, y + s * 0.15, x - s, y + s * 0.2, x - s * 0.15, y - s * 0.1]).fill(fill).stroke(line);
      break;
    case 'trainingGround': // 旗
      g.moveTo(x - s * 0.5, y + s * 0.8).lineTo(x - s * 0.5, y - s).stroke({ width: 1.5, color: LIGHT });
      g.poly([x - s * 0.5, y - s, x + s * 0.7, y - s * 0.6, x - s * 0.5, y - s * 0.2]).fill({ color: 0xa3b08a }).stroke(line);
      break;
    case 'town':
    case 'city':
      // 町・都市は段階 1 の印 (地図の site) で描くので、ここでは描かない
      return;
    default:
      g.rect(x - s * 0.6, y - s * 0.6, s * 1.2, s * 1.2).fill(fill).stroke(line);
  }
  if (damage >= 30) g.moveTo(x - s, y + s * 0.7).lineTo(x + s, y - s * 0.7).stroke({ width: 1.5, color: 0xc4483e });
}

/** 防壁以外の防御物の小さな印 (マスの右下) */
function drawFort(g: Graphics, key: string | undefined, x: number, y: number, s: number): void {
  const line = { width: 1, color: INK };
  // 暗い丸い台の上に印を描く (地形の色に溶けないように。11/13 ユーザー「デザインしっかり」)
  g.circle(x, y, s * 1.45).fill({ color: 0x151c25, alpha: 0.82 }).stroke({ width: 1, color: LIGHT, alpha: 0.45 });
  switch (key) {
    case 'trench': // ジグザグ
      g.moveTo(x - s, y).lineTo(x - s * 0.5, y - s * 0.5).lineTo(x, y).lineTo(x + s * 0.5, y - s * 0.5).lineTo(x + s, y).stroke({ width: 2, color: 0xb59a6a });
      break;
    case 'wire': // ×
      g.moveTo(x - s, y - s).lineTo(x + s, y + s).moveTo(x - s, y + s).lineTo(x + s, y - s).stroke({ width: 1.5, color: LIGHT });
      break;
    case 'antiTank': // 三角
      g.poly([x - s, y + s * 0.7, x, y - s * 0.8, x + s, y + s * 0.7]).fill({ color: 0xb9c3cc }).stroke(line);
      break;
    case 'mines': // 点 3 つ
      for (const dx of [-0.6, 0, 0.6]) g.circle(x + dx * s, y, s * 0.28).fill({ color: 0xc4483e });
      break;
    case 'pillbox': {
      // 半円の丸屋根 + 銃眼 (暗い細長い穴)。arc は使わない: Pixi v8 の arc は前の物の終わりの点から線をつなぐので、
      // 首都のまわりのトーチカから長いくさびが伸びていた (11/13 ユーザー「要塞とかから出てる変な線修正して」)
      const pts: number[] = [];
      for (let k = 0; k <= 10; k++) {
        const a = Math.PI + (k * Math.PI) / 10;
        pts.push(x + Math.cos(a) * s, y + s * 0.45 + Math.sin(a) * s * 0.9);
      }
      g.poly(pts).fill({ color: 0xb9c3cc }).stroke(line);
      g.rect(x - s * 0.5, y - s * 0.05, s, s * 0.18).fill({ color: INK });
      break;
    }
    case 'artillery':
    case 'coastal':
    case 'flak':
      g.circle(x, y, s * 0.7).fill({ color: key === 'flak' ? 0x6fb4ff : key === 'coastal' ? 0x7ac8ff : 0xd98a6a }).stroke(line);
      g.moveTo(x, y).lineTo(x + s, y - s).stroke({ width: 2, color: INK });
      break;
    case 'fortress': // 星形の要塞
      g.star(x, y, 5, s * 1.1, s * 0.55).fill({ color: WALL_COLOR }).stroke(line);
      break;
    default:
      g.rect(x - s * 0.6, y - s * 0.6, s * 1.2, s * 1.2).fill({ color: LIGHT }).stroke(line);
  }
}
