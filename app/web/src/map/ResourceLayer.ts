// 資源の場所の重ね表示 (11/13 00:4x ユーザーの頼み)。「資源」を入れているあいだだけ描く。
// 引いた地図 (マスの幅 24 px 未満) では産地を色の点で、寄ったら InfraLayer のひし形に色の輪を重ねて、選んだ種類を目立たせる。
// 点の縁で持ち主を分ける: 白 = 自国、二重 = 空き地 (部隊で取れる)、黒 = ほかの国。霧の中 (いま見えていないマス) は描かない。
// 中身は InfraLayer が受け取った区画の deposit と building (sim が画面に渡している分) だけを読む。
import { Container, Graphics } from 'pixi.js';
import { stage2Tables } from '@game/data';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';
import { MIN_HEX_PX_FOR_DEPOSITS, type InfraLayer } from './InfraLayer';
import { CHUNK_STRIDE } from '../worker/protocol';
import { KIND_COLOR, depositKind, passes, type DepositCell, type ResourceFilter } from '../ui/resources';

const EXTRACTOR = stage2Tables.buildings.find((b) => b.key === 'extractor')?.id ?? -1;
const INK = 0x101418;
const LIGHT = 0xf2f5f8;
const ACCENT = 0xffd166;

export class ResourceLayer implements MapLayer {
  readonly container = new Container();
  private g = new Graphics();
  /** 入れているか (下のボタン「資源」) */
  on = false;
  filter: ResourceFilter = { kinds: new Set(), owners: new Set() };
  player = 0;
  /** 見えるマスの印 (App の fogMask。霧を消しているあいだは undefined) */
  fog: () => Map<number, Uint8Array> | undefined = () => undefined;
  /** 霧・持ち主が変わったときに増やす (一覧と点を作り直す) */
  stamp = 0;
  /** 一覧から飛んだ産地 (表示の列・行)。輪で示す */
  focus: [number, number] | undefined;
  private cells: DepositCell[] = [];
  private cellsKey = '#';
  private lastKey = '#';

  constructor(private infra: InfraLayer) {
    this.container.addChild(this.g);
  }

  /** 見えている産地 (霧の外)。持ち主は地図のいまの値 */
  cellsNow(view: MapView): DepositCell[] {
    const fog = this.fog();
    const key = `${this.infra.rev},${this.stamp},${fog ? fog.size : -1}`;
    if (key === this.cellsKey) return this.cells;
    this.cellsKey = key;
    const out: DepositCell[] = [];
    const cs = view.atlas.cs;
    for (const [id, ch] of this.infra.chunkEntries()) {
      const o = view.atlas.chunkOrigin(id);
      if (!o) continue;
      const mask = fog?.get(id);
      if (fog && !mask) continue;
      for (let i = 0; i < ch.deposit.length; i++) {
        const dep = ch.deposit[i];
        if (!dep) continue;
        const kind = depositKind(dep);
        if (!kind) continue;
        if (mask && !mask[i]) continue;
        const v = view.atlas.valuesAt(id, i);
        out.push({
          hex: id * CHUNK_STRIDE + i,
          col: o[0] + (i % cs),
          row: o[1] + Math.floor(i / cs),
          kind,
          amount: Math.max(1, (dep >> 3) & 3),
          owner: v?.owner ?? 0,
          controller: v?.controller ?? 0,
          mined: ch.building[i] === EXTRACTOR,
        });
      }
    }
    this.cells = out;
    return out;
  }

  update(view: MapView): boolean {
    const g = this.g;
    if (!this.on) {
      if (this.lastKey !== '') {
        g.clear();
        this.lastKey = '';
      }
      return false;
    }
    const cam = view.cam;
    const cells = this.cellsNow(view);
    const f = this.filter;
    const key = `${cam.cx},${cam.cy},${cam.scale},${cam.viewW},${cam.viewH},${this.cellsKey},${[...f.kinds].join('.')},${[...f.owners].join('.')},${this.player},${this.focus?.join(',')}`;
    if (key === this.lastKey) return false;
    this.lastKey = key;
    g.clear();
    const r = cam.scale;
    const near = cam.hexPx >= MIN_HEX_PX_FOR_DEPOSITS;
    const m = 12;
    for (const c of cells) {
      if (!passes(c, f, this.player)) continue;
      const [wx, wy] = cellCenter(c.col, c.row);
      const [sx, sy] = cam.toScreen(wx, wy);
      if (sx < -m || sy < -m || sx > cam.viewW + m || sy > cam.viewH + m) continue;
      const color = KIND_COLOR[c.kind] ?? LIGHT;
      const who = !c.owner ? 'free' : c.owner === this.player ? 'self' : 'other';
      if (near) {
        // 寄ったとき: InfraLayer のひし形 (マスの左下) を色の輪で囲む
        const s = Math.max(3, r * (0.14 + 0.04 * c.amount));
        const x = sx - r * 0.45, y = sy + r * 0.35;
        g.circle(x, y, s + 3).stroke({ width: 2.5, color });
        if (who === 'free') g.circle(x, y, s + 6).stroke({ width: 1.5, color: LIGHT, alpha: 0.9 });
        continue;
      }
      // 引いたとき: 色の点 (量で少し大きく)。縁で持ち主
      const rad = Math.max(2.5, Math.min(7, r * (0.4 + 0.12 * c.amount)));
      g.circle(sx, sy, rad).fill({ color, alpha: who === 'other' ? 0.8 : 1 });
      if (who === 'self') g.stroke({ width: 1.5, color: LIGHT });
      else if (who === 'other') g.stroke({ width: 1.2, color: INK });
      else {
        g.stroke({ width: 1, color: INK });
        g.circle(sx, sy, rad + 2).stroke({ width: 1.2, color: LIGHT, alpha: 0.9 });
      }
    }
    if (this.focus) {
      const [wx, wy] = cellCenter(this.focus[0], this.focus[1]);
      const [sx, sy] = cam.toScreen(wx, wy);
      g.circle(sx, sy, Math.max(10, r * 1.15)).stroke({ width: 3, color: INK, alpha: 0.7 });
      g.circle(sx, sy, Math.max(10, r * 1.15)).stroke({ width: 2, color: ACCENT });
    }
    return false;
  }
}
