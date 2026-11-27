// 区画 (25×25) を GPU の大きな絵 (置き場) に敷き詰めて持つ (design/TECH.md 2 章)。
//   絵 stat : R=地形 G=川 (6 辺のビット) + 町の種類 << 6 B=道路 (6 辺のビット) A=鉄道 (6 辺のビット)
//            (辺のビットの番号は sim の hex.ts の方向: 0 東 / 1 北東 / 2 北西 / 3 西 / 4 南西 / 5 南東)
//   絵 dyn  : RG=持ち主 (16 ビット) BA=支配 (16 ビット)
//   絵 aux  : R=補給の強さ (0〜100%) G=川の太さ (段階 2 で建物を足すときに置き場を見直す) B=防御物 (段階 2) A=建国できる所 (1)
//   絵 page : (区画の列の並び順 oi, 区画の行 cy) → 置き場の場所 (R=列 G=行 B=あり)
//   絵 over : 引いたとき用の色 (表示の並びで 1 マス 1 画素。縮小版つき)
// 地図が広がったら setLayout で page と over を作り直す。stat / dyn は作り直さない (置き場がいっぱいのときだけ広げる)。

import { LAKE_RGB, SEA_BANDS } from './colors';
import { mod } from './hexMath';

/** 自国から見た外交の関係 (地図の国境の色。11/16 ユーザーの一覧) */
export type MapRelation = 'self' | 'enemy' | 'ally' | 'pact';
/** 関係の色: 敵 = 赤、同盟 = 青、不可侵 = 黄、自国 = 白 (前線の線・国の色と見分けやすく) */
export const REL_COLOR: Record<MapRelation, number> = { self: 0xf4f1ea, enemy: 0xff3b2f, ally: 0x3d9bff, pact: 0xf2c230 };
/** 外交の地図で関係のない国の塗り */
const REL_NONE = 0x6b7178;
/** 色の表の a に入れる関係の印 (シェーダーの relOf と同じ値) */
const REL_ALPHA: Record<MapRelation, number> = { self: 10, enemy: 20, ally: 30, pact: 40 };

export type ChunkCells = {
  terrain: Uint8Array;
  river: Uint8Array;
  riverSize: Uint8Array;
  site: Uint8Array;
  roads: Uint8Array;
  rails: Uint8Array;
  owner: Uint16Array;
  controller: Uint16Array;
  /** 陸 = 高さの陰 0〜15・海 = 岸からの距離 (stat の R の上 4 ビットへ。なければ 8) */
  shade?: Uint8Array;
};

export type MapLayoutView = {
  chunkSize: number;
  /** 区画の列の東→西の並び。値は区画の列の番号 cx */
  columnOrder: readonly number[];
  /** 区画の行の数 */
  rows: number;
};

export type Rgb = readonly [number, number, number];

type ChunkSlot = { slot: number; cx: number; cy: number; stat: Uint8Array; dyn: Uint8Array; aux: Uint8Array };

const SLOT_NONE = 255;

/** PixiJS と文脈を分け合うので、絵を送る前に「そのまま送る」設定に戻す (アルファを掛けると中身の数字がこわれる) */
export function rawUnpack(gl: WebGL2RenderingContext): void {
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
}

export class ChunkAtlas {
  readonly cs: number;
  private gl: WebGL2RenderingContext;
  private chunks = new Map<number, ChunkSlot>();
  private byPos = new Map<number, number>(); // (cx, cy) → 区画の番号
  private freeSlots: number[] = [];
  private nextSlot = 0;
  private slotsPerRow: number;
  private slotRows = 0;
  private atlasW: number;
  private atlasH = 0;

  tStat: WebGLTexture;
  tDyn: WebGLTexture;
  tAux: WebGLTexture;
  tPage: WebGLTexture;
  tOver: WebGLTexture;
  tPal: WebGLTexture;
  /** 国 × 国 の戦争の表 (256 × 256、R = 255 なら戦争中)。前線の線に使う (STYLE 3-3) */
  tWar: WebGLTexture;
  private warKey = '#';

  layout: MapLayoutView = { chunkSize: 25, columnOrder: [], rows: 0 };
  private orderIndexOf = new Map<number, number>(); // cx → oi
  /** 表示の並びの写し (引いたときの色と国境の計算用) */
  private dispTerrain = new Uint8Array(0);
  private dispShade = new Uint8Array(0);
  private dispOwner = new Uint16Array(0);
  private dispSupply = new Uint8Array(0);
  private dispFound = new Uint8Array(0);
  private overPx = new Uint8Array(0);
  private overDirty = new Set<number>(); // 区画の番号
  private overAll = false;
  private overSize: [number, number] = [0, 0];

  terrainColors: Rgb[] = [];
  /** 氷原・嵐の帯の番号 (無主地でも色を抜かない) */
  iceId = -1;
  shallowId = 1;
  stormId = -1;
  /** 水の地形のビット (MapRenderer と同じ値を入れる) */
  waterMask = 0;
  private isWater(t: number): boolean {
    return ((this.waterMask >>> t) & 1) === 1;
  }
  private countryRgb: Uint8Array = new Uint8Array(4);

  constructor(gl: WebGL2RenderingContext, chunkSize: number) {
    this.gl = gl;
    this.cs = chunkSize;
    const max = Math.min(2048, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number);
    this.slotsPerRow = Math.floor(max / chunkSize);
    this.atlasW = this.slotsPerRow * chunkSize;
    this.tStat = this.makeTex(false);
    this.tDyn = this.makeTex(false);
    this.tAux = this.makeTex(false);
    this.tPage = this.makeTex(false);
    this.tOver = this.makeTex(true);
    this.tPal = this.makeTex(false);
    this.tWar = this.makeTex(false);
    this.setCountryColors([]);
    this.setWars([]);
  }

  get width(): { cols: number; rows: number } {
    return { cols: this.layout.columnOrder.length * this.cs, rows: this.layout.rows * this.cs };
  }

  private makeTex(mip: boolean): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mip ? gl.LINEAR : gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, mip ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    return t;
  }

  private upload(t: WebGLTexture, x: number, y: number, w: number, h: number, px: Uint8Array): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, t);
    rawUnpack(gl);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  }

  /** 置き場が足りないときだけ広げる (中身は手元の写しから書き戻す) */
  private ensureSlots(n: number): void {
    const needRows = Math.ceil(n / this.slotsPerRow);
    if (needRows <= this.slotRows) return;
    const rows = Math.max(needRows, this.slotRows * 2, 4);
    this.slotRows = rows;
    this.atlasH = rows * this.cs;
    const gl = this.gl;
    for (const t of [this.tStat, this.tDyn, this.tAux]) {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.atlasW, this.atlasH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    for (const c of this.chunks.values()) this.uploadChunk(c);
  }

  private slotXY(slot: number): [number, number] {
    return [(slot % this.slotsPerRow) * this.cs, Math.floor(slot / this.slotsPerRow) * this.cs];
  }

  private uploadChunk(c: ChunkSlot): void {
    const [x, y] = this.slotXY(c.slot);
    this.upload(this.tStat, x, y, this.cs, this.cs, c.stat);
    this.upload(this.tDyn, x, y, this.cs, this.cs, c.dyn);
    this.upload(this.tAux, x, y, this.cs, this.cs, c.aux);
  }

  /** 区画の並び (東西のつながり) を決める。地図が広がったときも呼ぶ */
  setLayout(layout: MapLayoutView): void {
    if (layout.chunkSize !== this.cs) throw new Error('区画の大きさが違う');
    this.layout = { chunkSize: layout.chunkSize, columnOrder: [...layout.columnOrder], rows: layout.rows };
    this.orderIndexOf.clear();
    this.layout.columnOrder.forEach((cx, oi) => this.orderIndexOf.set(cx, oi));
    this.rebuildPage();
    const { cols, rows } = this.width;
    this.dispTerrain = new Uint8Array(cols * rows);
    this.dispShade = new Uint8Array(cols * rows).fill(8);
    this.dispOwner = new Uint16Array(cols * rows);
    this.dispSupply = new Uint8Array(cols * rows);
    this.dispFound = new Uint8Array(cols * rows);
    this.overPx = new Uint8Array(cols * rows * 4);
    this.overSize = [cols, rows];
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tOver);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [id, c] of this.chunks) this.copyToDisplay(id, c);
    this.overAll = true;
  }

  private rebuildPage(): void {
    const n = this.layout.columnOrder.length, rows = this.layout.rows;
    const px = new Uint8Array(n * rows * 4);
    for (let cy = 0; cy < rows; cy++)
      for (let oi = 0; oi < n; oi++) {
        const i = (cy * n + oi) * 4;
        const id = this.byPos.get(this.posKey(this.layout.columnOrder[oi], cy));
        const c = id === undefined ? undefined : this.chunks.get(id);
        if (!c) {
          px[i] = SLOT_NONE;
          continue;
        }
        const sx = c.slot % this.slotsPerRow, sy = Math.floor(c.slot / this.slotsPerRow);
        px[i] = sx;
        px[i + 1] = sy;
        px[i + 2] = 255;
      }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tPage);
    rawUnpack(gl);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, Math.max(1, n), Math.max(1, rows), 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
  }

  private posKey(cx: number, cy: number): number {
    return cy * 65536 + cx;
  }

  /** 区画を置く (初めて、または中身をまるごと書きかえ) */
  putChunk(id: number, cx: number, cy: number, cells: ChunkCells): void {
    let c = this.chunks.get(id);
    const n = this.cs * this.cs;
    if (!c) {
      const slot = this.freeSlots.pop() ?? this.nextSlot++;
      if (slot >= 255 * this.slotsPerRow) throw new Error('置き場がいっぱい');
      c = { slot, cx, cy, stat: new Uint8Array(n * 4), dyn: new Uint8Array(n * 4), aux: new Uint8Array(n * 4) };
      this.chunks.set(id, c);
      this.byPos.set(this.posKey(cx, cy), id);
      this.ensureSlots(this.nextSlot);
      this.rebuildPage();
    }
    this.fillStat(c, cells);
    this.fillDyn(c, cells.owner, cells.controller);
    this.uploadChunk(c);
    this.copyToDisplay(id, c);
  }

  /** 持ち主・支配だけ書きかえる (刻みごとの差分。変わった区画だけ) */
  updateOwnership(id: number, owner: Uint16Array, controller: Uint16Array): void {
    const c = this.chunks.get(id);
    if (!c) return;
    this.fillDyn(c, owner, controller);
    const [x, y] = this.slotXY(c.slot);
    this.upload(this.tDyn, x, y, this.cs, this.cs, c.dyn);
    this.copyToDisplay(id, c);
  }

  /** 道路・鉄道だけ書きかえる (stat の B・A。建て終わった・壊した道。変わっていなければ何もしない) */
  updateEdges(id: number, roads: Uint8Array, rails: Uint8Array): void {
    const c = this.chunks.get(id);
    if (!c) return;
    const s = c.stat;
    let changed = false;
    for (let i = 0; i < this.cs * this.cs; i++) {
      if (s[i * 4 + 2] !== roads[i] || s[i * 4 + 3] !== rails[i]) {
        s[i * 4 + 2] = roads[i];
        s[i * 4 + 3] = rails[i];
        changed = true;
      }
    }
    if (!changed) return;
    const [x, y] = this.slotXY(c.slot);
    this.upload(this.tStat, x, y, this.cs, this.cs, c.stat);
    this.copyToDisplay(id, c);
  }

  /** 1 マスの町・都市・首都の印 (site 0〜3) を書きかえる (遷都で首都の星が動く。11/16) */
  updateSite(id: number, local: number, site: number): void {
    const c = this.chunks.get(id);
    if (!c) return;
    const s = c.stat;
    const g = (s[local * 4 + 1] & 63) | ((site & 3) << 6);
    if (s[local * 4 + 1] === g) return;
    s[local * 4 + 1] = g;
    const [x, y] = this.slotXY(c.slot);
    this.upload(this.tStat, x, y, this.cs, this.cs, c.stat);
    this.copyToDisplay(id, c);
  }

  /** 補給の強さ (0〜100) を書きかえる。重ねる色を出しているときだけ送ればよい */
  updateSupply(id: number, supply: Uint8Array): void {
    const c = this.chunks.get(id);
    if (!c) return;
    for (let i = 0; i < this.cs * this.cs; i++) c.aux[i * 4] = supply[i];
    const [x, y] = this.slotXY(c.slot);
    this.upload(this.tAux, x, y, this.cs, this.cs, c.aux);
    if (this.overlay === 'supply') this.copyToDisplay(id, c);
  }

  /** 建国できる所 (1 = できる) を書きかえる */
  updateFoundMask(id: number, mask: Uint8Array): void {
    const c = this.chunks.get(id);
    if (!c) return;
    for (let i = 0; i < this.cs * this.cs; i++) c.aux[i * 4 + 3] = mask[i] ? 255 : 0;
    const [x, y] = this.slotXY(c.slot);
    this.upload(this.tAux, x, y, this.cs, this.cs, c.aux);
    if (this.overlay === 'found') this.copyToDisplay(id, c);
  }

  /** 霧が効いているか (aux.a を見えるマスとして読む。S2-30) */
  fog = false;
  /** 地図に重ねる色 (none / supply / found)。引いたときの色の絵にも入れる */
  overlay: 'none' | 'supply' | 'found' = 'none';
  setOverlay(o: 'none' | 'supply' | 'found'): void {
    if (this.overlay === o) return;
    this.overlay = o;
    for (const [id, c] of this.chunks) this.copyToDisplay(id, c);
    this.overAll = true;
  }

  private fillStat(c: ChunkSlot, cells: ChunkCells): void {
    const s = c.stat;
    for (let i = 0; i < this.cs * this.cs; i++) {
      s[i * 4] = (cells.terrain[i] & 15) | (((cells.shade?.[i] ?? 8) & 15) << 4);
      s[i * 4 + 1] = (cells.river[i] & 63) | ((cells.site[i] & 3) << 6);
      s[i * 4 + 2] = cells.roads[i];
      s[i * 4 + 3] = cells.rails[i];
      c.aux[i * 4 + 1] = cells.riverSize[i];
    }
  }

  private fillDyn(c: ChunkSlot, owner: Uint16Array, controller: Uint16Array): void {
    const d = c.dyn;
    for (let i = 0; i < this.cs * this.cs; i++) {
      d[i * 4] = owner[i] & 255;
      d[i * 4 + 1] = owner[i] >> 8;
      d[i * 4 + 2] = controller[i] & 255;
      d[i * 4 + 3] = controller[i] >> 8;
    }
  }

  private copyToDisplay(id: number, c: ChunkSlot): void {
    const oi = this.orderIndexOf.get(c.cx);
    if (oi === undefined || c.cy >= this.layout.rows) return;
    const cols = this.overSize[0];
    for (let r = 0; r < this.cs; r++) {
      const row = c.cy * this.cs + r;
      for (let k = 0; k < this.cs; k++) {
        const i = r * this.cs + k, j = row * cols + oi * this.cs + k;
        this.dispTerrain[j] = c.stat[i * 4] & 15;
        this.dispShade[j] = c.stat[i * 4] >> 4;
        this.dispOwner[j] = c.dyn[i * 4 + 2] | (c.dyn[i * 4 + 3] << 8); // 引いたときは支配で塗る
        this.dispSupply[j] = c.aux[i * 4];
        this.dispFound[j] = c.aux[i * 4 + 3];
      }
    }
    this.overDirty.add(id);
  }

  setCountryColors(colors: readonly (number | undefined)[]): void {
    this.baseColors = colors;
    const n = Math.max(1, colors.length, this.relOf.size ? Math.max(...this.relOf.keys()) + 1 : 0);
    const h = Math.ceil(n / 256);
    const px = new Uint8Array(256 * h * 4);
    colors.forEach((c, i) => {
      if (c === undefined) return;
      // 外交の地図 (relFill): 国の色の代わりに関係の色で塗る。関係のない国は灰色
      const rel = this.relOf.get(i);
      const k = this.relFill ? (rel ? REL_COLOR[rel] : REL_NONE) : c;
      px[i * 4] = (k >> 16) & 255;
      px[i * 4 + 1] = (k >> 8) & 255;
      px[i * 4 + 2] = k & 255;
      // a = 外交の関係 (シェーダーの国境の色。REL_ALPHA)。関係がなければ 255
      px[i * 4 + 3] = rel ? REL_ALPHA[rel] : 255;
    });
    this.countryRgb = px;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tPal);
    rawUnpack(gl);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    this.overAll = true;
  }

  /**
   * 外交の関係 (11/16 ユーザーの一覧「地図で外交の関係を色分け」)。自国から見た 敵 (戦争)・同盟・不可侵・自国 を国境の色にする。
   * fill = 外交の地図 (国の塗りも関係の色にする)。変わったときだけ色の表を作り直す
   */
  setRelations(rel: ReadonlyMap<number, MapRelation>, fill: boolean): void {
    const key = `${fill}|${[...rel].map(([k, v]) => `${k}:${v}`).join(',')}`;
    if (key === this.relKey) return;
    this.relKey = key;
    this.relOf = new Map(rel);
    this.relFill = fill;
    this.setCountryColors(this.baseColors);
  }
  private baseColors: readonly (number | undefined)[] = [];
  private relOf = new Map<number, MapRelation>();
  private relFill = false;
  private relKey = '';

  /** 戦争の組を書きかえる (宣戦・講和のとき)。国の番号は 256 未満 */
  setWars(countries: readonly { id: number; atWarWith: readonly number[] }[]): void {
    const key = countries.map((c) => `${c.id}:${c.atWarWith.join(',')}`).join(';');
    if (key === this.warKey) return;
    this.warKey = key;
    const px = new Uint8Array(256 * 256 * 4);
    for (const c of countries)
      for (const e of c.atWarWith)
        if (c.id < 256 && e < 256) {
          px[(e * 256 + c.id) * 4] = 255;
          px[(c.id * 256 + e) * 4] = 255;
        }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tWar);
    rawUnpack(gl);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
  }

  /** 引いたとき用の色を、変わった所だけ作り直す。描く前に 1 回呼ぶ */
  flush(): boolean {
    if (!this.overAll && this.overDirty.size === 0) return false;
    const [cols, rows] = this.overSize;
    if (cols === 0) return false;
    if (this.overAll) {
      for (let row = 0; row < rows; row++) this.colorRow(row, 0, cols);
      this.upload(this.tOver, 0, 0, cols, rows, this.overPx);
    } else {
      for (const id of this.overDirty) {
        const c = this.chunks.get(id);
        const oi = c && this.orderIndexOf.get(c.cx);
        if (!c || oi === undefined) continue;
        // となりの区画との国境も変わるので 1 マス広く
        const x0 = oi * this.cs - 1, y0 = Math.max(0, c.cy * this.cs - 1);
        const y1 = Math.min(rows, c.cy * this.cs + this.cs + 1);
        for (let row = y0; row < y1; row++) this.colorRow(row, x0, this.cs + 2);
        const sub = new Uint8Array((this.cs + 2) * (y1 - y0) * 4);
        for (let row = y0; row < y1; row++)
          for (let k = 0; k < this.cs + 2; k++) {
            const col = mod(x0 + k, cols);
            sub.set(this.overPx.subarray((row * cols + col) * 4, (row * cols + col) * 4 + 4), ((row - y0) * (this.cs + 2) + k) * 4);
          }
        // つなぎ目をまたぐときは 2 回に分けず、全体を送る (まれ)
        if (x0 < 0 || x0 + this.cs + 2 > cols) this.upload(this.tOver, 0, 0, cols, rows, this.overPx);
        else this.upload(this.tOver, x0, y0, this.cs + 2, y1 - y0, sub);
      }
    }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tOver);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.overAll = false;
    this.overDirty.clear();
    return true;
  }

  /** 引いた絵のマスが国のふちか (上下左右のどれかが別の持ち主か海) */
  private edgeOf(row: number, col: number, o: number): boolean {
    const [cols, rows] = this.overSize;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const rr = row + dr;
      if (rr < 0 || rr >= rows) continue;
      const k = rr * cols + mod(col + dc, cols);
      if (this.dispOwner[k] !== o || this.isWater(this.dispTerrain[k])) return true;
    }
    return false;
  }

  private colorRow(row: number, x0: number, w: number): void {
    const [cols, rows] = this.overSize;
    const pal = this.countryRgb;
    for (let k = 0; k < w; k++) {
      const col = mod(x0 + k, cols);
      const j = row * cols + col;
      const t = this.dispTerrain[j], o = this.dispOwner[j], sh = this.dispShade[j];
      let [r, g, b] = this.terrainColors[t] ?? [0, 0, 0];
      const water = this.isWater(t);
      if (water && t === this.shallowId && sh >= 1 && sh <= 4) [r, g, b] = SEA_BANDS[sh - 1];
      else if (water && sh === 15) [r, g, b] = LAKE_RGB;
      else if (!water) {
        // 高さの陰 (STYLE 3-2): 地形 × 0.84〜1.16
        const k = 0.84 + (sh / 15) * 0.32;
        r *= k;
        g *= k;
        b *= k;
      }
      if (o && !this.isWater(t)) {
        // 国の色を平らに、地形の色は 14% だけ (STYLE 3-1。高さの陰は段 C で掛ける)
        // 国の色 × 高さの陰 (0.72〜1.08) に地形を 14%
        const ks = 0.72 + (sh / 15) * 0.36;
        r = Math.min(255, pal[o * 4] * ks) * 0.86 + r * 0.14;
        g = Math.min(255, pal[o * 4 + 1] * ks) * 0.86 + g * 0.14;
        b = Math.min(255, pal[o * 4 + 2] * ks) * 0.86 + b * 0.14;
        const jr = row * cols + mod(col + 1, cols), jd = j + cols;
        const right = this.dispOwner[jr], down = row + 1 < rows ? this.dispOwner[jd] : o;
        const rw = this.isWater(this.dispTerrain[jr]), dw = row + 1 < rows ? this.isWater(this.dispTerrain[jd]) : true;
        const rel = this.relOf.get(o);
        if (rel && this.edgeOf(row, col, o)) {
          // 関係のある国のふち (岸も): 関係の色 (外交の地図でないときもいつも)
          const rc = REL_COLOR[rel];
          r = (rc >> 16) & 255;
          g = (rc >> 8) & 255;
          b = rc & 255;
        } else if ((right !== o && !rw) || (down !== o && !dw)) {
          // となりが海のときは暗くしない (岸が二重に暗くならないように)
          r *= 0.5;
          g *= 0.5;
          b *= 0.5;
        }
      } else if (!o && !this.isWater(t) && t !== this.iceId && t !== this.stormId) {
        // 無主地: 色を抜いて、国のある所と分ける
        const gr = (r + g + b) / 3;
        r = r * 0.45 + gr * 0.55;
        g = g * 0.45 + gr * 0.55;
        b = b * 0.45 + gr * 0.55;
      }
      if (this.overlay === 'supply' && o && t < this.terrainColors.length && !this.isWater(t)) {
        const v = this.dispSupply[j];
        const [sr, sg, sb] = v >= 50 ? [107, 199, 97] : [199, 61, 51];
        const a = v >= 100 ? 0.6 : v >= 50 ? 0.28 : 0.35; // シェーダーと同じ (DQ30)
        r = r * (1 - a) + sr * a;
        g = g * (1 - a) + sg * a;
        b = b * (1 - a) + sb * a;
      }
      if (this.overlay === 'found') {
        // 建国できる所は明るく、ほかは暗く
        const k = this.dispFound[j] ? 1.25 : 0.4;
        r = Math.min(255, r * k);
        g = Math.min(255, g * k);
        b = Math.min(255, b * k);
      }
      const p = j * 4;
      this.overPx[p] = r;
      this.overPx[p + 1] = g;
      this.overPx[p + 2] = b;
      this.overPx[p + 3] = 255;
    }
  }

  /** 表示の列・行 → 区画の番号と区画の中の位置 (なければ undefined) */
  cellAt(col: number, row: number): { chunkId: number; local: number } | undefined {
    const { cols, rows } = this.width;
    if (row < 0 || row >= rows || cols === 0) return undefined;
    const c = mod(col, cols);
    const oi = Math.floor(c / this.cs), cy = Math.floor(row / this.cs);
    const id = this.byPos.get(this.posKey(this.layout.columnOrder[oi], cy));
    if (id === undefined) return undefined;
    return { chunkId: id, local: (row % this.cs) * this.cs + (c % this.cs) };
  }

  /** 区画の中の 1 マスの値 (選んだマスの説明用) */
  valuesAt(chunkId: number, local: number): { terrain: number; river: number; site: number; roads: number; rails: number; owner: number; controller: number } | undefined {
    const c = this.chunks.get(chunkId);
    if (!c) return undefined;
    const s = c.stat, d = c.dyn, i = local * 4;
    return { terrain: s[i] & 15, river: s[i + 1] & 63, site: s[i + 1] >> 6, roads: s[i + 2], rails: s[i + 3], owner: d[i] | (d[i + 1] << 8), controller: d[i + 2] | (d[i + 3] << 8) };
  }

  /** 区画の番号 → 表示の左上の列・行 */
  chunkOrigin(id: number): [number, number] | undefined {
    const c = this.chunks.get(id);
    const oi = c && this.orderIndexOf.get(c.cx);
    if (!c || oi === undefined) return undefined;
    return [oi * this.cs, c.cy * this.cs];
  }

  /** 画面に入っている区画の番号 (まわり margin 区画を含む) */
  chunksInView(c0: number, r0: number, c1: number, r1: number, margin = 1): number[] {
    const n = this.layout.columnOrder.length;
    if (n === 0) return [];
    const out: number[] = [];
    const oi0 = Math.floor(c0 / this.cs) - margin, oi1 = Math.floor(c1 / this.cs) + margin;
    const cy0 = Math.max(0, Math.floor(r0 / this.cs) - margin), cy1 = Math.min(this.layout.rows - 1, Math.floor(r1 / this.cs) + margin);
    const seen = new Set<number>();
    for (let oi = oi0; oi <= Math.min(oi1, oi0 + n - 1); oi++)
      for (let cy = cy0; cy <= cy1; cy++) {
        const id = this.byPos.get(this.posKey(this.layout.columnOrder[mod(oi, n)], cy));
        if (id !== undefined && !seen.has(id)) {
          seen.add(id);
          out.push(id);
        }
      }
    return out;
  }

  get stats() {
    return { chunks: this.chunks.size, atlas: `${this.atlasW}x${this.atlasH}` };
  }
}

/** 補給の強さ (0〜100%) → 色。赤 (届かない) → 黄 → 緑 (十分)。シェーダーの supplyColor と同じ */
export function supplyColor(v: number): [number, number, number] {
  const t = Math.max(0, Math.min(100, v)) / 100;
  if (t < 0.5) {
    const k = t / 0.5;
    return [200, 60 + 140 * k, 50];
  }
  const k = (t - 0.5) / 0.5;
  return [200 - 120 * k, 200, 50 + 30 * k];
}
