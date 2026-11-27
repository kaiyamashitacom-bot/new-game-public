// 地図の画面 1 枚。<canvas> 1 つ・WebGL2 の文脈 1 つを、地図の板 (自作シェーダー) と PixiJS (部隊・文字・印) で分け合う。
// 描くのは「変わったとき」と「動いているもの があるとき」だけ (電池のため)。

import { Container, WebGLRenderer } from 'pixi.js';
import { ChunkAtlas } from './atlas';
import { Camera } from './camera';
import { pointToCell, mod } from './hexMath';
import { attachMapInput, type MapInputHandlers } from './input';
import { MapRenderer } from './MapRenderer';

export type CellRef = { col: number; row: number; chunkId: number; local: number };

/** PixiJS で描く層。update が true を返すと次のフレームも描く */
export interface MapLayer {
  readonly container: Container;
  update(view: MapView, now: number): boolean;
}

export type MapViewOptions = {
  chunkSize: number;
  maxDpr?: number;
  onCellTap?: (cell: CellRef | undefined, shift: boolean, sx: number, sy: number) => void;
  onCellLongPress?: (cell: CellRef | undefined, sx: number, sy: number) => void;
  onBox?: MapInputHandlers['onBox'];
  boxMode?: MapInputHandlers['boxMode'];
  traceMode?: MapInputHandlers['traceMode'];
  onTrace?: MapInputHandlers['onTrace'];
  /** 見えている区画が変わったとき (細かい層を頼む) */
  onViewChunks?: (ids: number[], hexPx: number) => void;
};

export class MapView {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext;
  readonly cam = new Camera();
  readonly atlas: ChunkAtlas;
  readonly renderer: MapRenderer;
  readonly pixi: WebGLRenderer;
  readonly stage = new Container();
  private layers: MapLayer[] = [];
  private dirty = true;
  private raf = 0;
  private dpr: number;
  private detach: () => void;
  private ro: ResizeObserver;
  private lastViewKey = '';
  readonly stats = { fps: 0, frameMs: 0, frames: 0, lastStat: 0, acc: 0 };

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, pixi: WebGLRenderer, private opts: MapViewOptions) {
    this.canvas = canvas;
    this.gl = gl;
    this.pixi = pixi;
    this.dpr = Math.min(opts.maxDpr ?? 2, window.devicePixelRatio || 1);
    this.atlas = new ChunkAtlas(gl, opts.chunkSize);
    this.renderer = new MapRenderer(gl);
    this.detach = attachMapInput(canvas, this.cam, {
      onChange: () => this.requestDraw(),
      onTap: (sx, sy, e) => opts.onCellTap?.(this.cellAtScreen(sx, sy), e.shift, sx, sy),
      onLongPress: (sx, sy) => opts.onCellLongPress?.(this.cellAtScreen(sx, sy), sx, sy),
      onBox: opts.onBox,
      boxMode: opts.boxMode,
      traceMode: opts.traceMode,
      onTrace: opts.onTrace,
    });
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
  }

  static async create(canvas: HTMLCanvasElement, opts: MapViewOptions): Promise<MapView> {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: true, stencil: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('この端末では WebGL2 が使えません');
    const pixi = new WebGLRenderer();
    await pixi.init({
      context: gl,
      canvas,
      width: canvas.clientWidth || 1,
      height: canvas.clientHeight || 1,
      resolution: Math.min(opts.maxDpr ?? 2, window.devicePixelRatio || 1),
      autoDensity: false,
      antialias: false,
      backgroundAlpha: 0,
      clearBeforeRender: false,
    });
    return new MapView(canvas, gl, pixi, opts);
  }

  addLayer(layer: MapLayer): void {
    this.layers.push(layer);
    this.stage.addChild(layer.container);
    this.requestDraw();
  }

  requestDraw(): void {
    this.dirty = true;
    if (!this.raf) this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  private resize(): void {
    const w = Math.max(1, this.canvas.clientWidth), h = Math.max(1, this.canvas.clientHeight);
    this.dpr = Math.min(this.opts.maxDpr ?? 2, window.devicePixelRatio || 1);
    this.pixi.resize(w, h, this.dpr);
    this.cam.viewW = w;
    this.cam.viewH = h;
    this.cam.fitMinScale();
    this.requestDraw();
  }

  /** 区画の並びが決まった / 変わったとき */
  layoutChanged(): void {
    const first = this.cam.worldW <= 1;
    const { cols, rows } = this.atlas.width;
    this.cam.setWorldSize(cols, rows);
    this.cam.fitMinScale();
    if (first) this.showWholeWorld();
    this.requestDraw();
  }

  /** 世界全体が見える大きさにして真ん中に置く。つなぎ目 (嵐の帯、列 0) が画面の左右の端に来る */
  showWholeWorld(): void {
    const c = this.cam;
    c.scale = Math.max(c.minScale, Math.min(c.viewH / c.worldH, c.viewW / c.worldW));
    c.cx = c.worldW / 2;
    c.cy = c.worldH / 2;
    c.clamp();
    this.requestDraw();
  }

  /** 世界の通しの列・行を真ん中にして、1 マスの幅を hexPx にする */
  focusCell(col: number, row: number, hexPx?: number): void {
    const c = this.cam;
    if (hexPx) c.scale = hexPx / Math.sqrt(3);
    // 見えている地図 (上の帯・パネルを除いた所) の真ん中に (見た目部 8 章)
    const [ox, oy] = this.visibleCenterOffset();
    c.cx = col * Math.sqrt(3) + (row & 1) * (Math.sqrt(3) / 2) - ox / c.scale;
    c.cy = row * 1.5 - oy / c.scale;
    c.clamp();
    this.requestDraw();
  }

  /** 地図の真ん中から、見えている所の真ん中までのずれ (画面 px)。パネル・上の帯は DOM から */
  visibleCenterOffset(): [number, number] {
    if (typeof document === 'undefined') return [0, 0];
    const cv = this.canvas.getBoundingClientRect();
    if (!cv.width || !cv.height) return [0, 0];
    const left = cv.left;
    let right = cv.right, top = cv.top, bottom = cv.bottom;
    const bar = document.querySelector('.topbar')?.getBoundingClientRect();
    if (bar && bar.bottom < cv.top + cv.height / 3) top = Math.max(top, bar.bottom);
    const panel = document.querySelector('.panel')?.getBoundingClientRect();
    if (panel && panel.width) {
      if (panel.height > cv.height / 2 && panel.left > cv.left + cv.width / 3) right = Math.min(right, panel.left);
      else if (panel.width > cv.width / 2 && panel.top > cv.top + cv.height / 3) bottom = Math.min(bottom, panel.top);
    }
    return [(left + right) / 2 - (cv.left + cv.right) / 2, (top + bottom) / 2 - (cv.top + cv.bottom) / 2];
  }

  cellAtScreen(sx: number, sy: number): CellRef | undefined {
    const [wx, wy] = this.cam.toWorld(sx, sy);
    const [c, row] = pointToCell(wx, wy);
    const { cols } = this.atlas.width;
    const col = mod(c, cols);
    const at = this.atlas.cellAt(col, row);
    return at && { col, row, ...at };
  }

  /** 見えている表示の列・行の範囲 (回り込み前) */
  visibleRange(): { c0: number; r0: number; c1: number; r1: number } {
    const [x0, y0] = this.cam.toWorld(0, 0);
    const [x1, y1] = this.cam.toWorld(this.cam.viewW, this.cam.viewH);
    return { c0: Math.floor(x0 / Math.sqrt(3)) - 1, r0: Math.floor(y0 / 1.5) - 1, c1: Math.ceil(x1 / Math.sqrt(3)) + 1, r1: Math.ceil(y1 / 1.5) + 1 };
  }

  private frame(now: number): void {
    this.raf = 0;
    if (!this.dirty) return;
    this.dirty = false;
    const t0 = performance.now();
    this.atlas.flush();
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.renderer.draw(this.atlas, this.cam, this.canvas.width, this.canvas.height);
    let again = false;
    for (const l of this.layers) again = l.update(this, now) || again;
    this.pixi.resetState();
    this.pixi.render({ container: this.stage, clear: false });
    this.reportView();
    const s = this.stats;
    s.acc += performance.now() - t0;
    s.frames++;
    if (now - s.lastStat > 500) {
      s.fps = Math.round((s.frames * 1000) / (now - s.lastStat || 1));
      s.frameMs = s.acc / s.frames;
      s.lastStat = now;
      s.frames = 0;
      s.acc = 0;
    }
    if (again) this.requestDraw();
  }

  private reportView(): void {
    if (!this.opts.onViewChunks) return;
    const r = this.visibleRange();
    const ids = this.atlas.chunksInView(r.c0, r.r0, r.c1, r.r1, 1);
    const key = Math.round(this.cam.hexPx) + ':' + ids.join(',');
    if (key === this.lastViewKey) return;
    this.lastViewKey = key;
    this.opts.onViewChunks(ids, this.cam.hexPx);
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.detach();
    this.ro.disconnect();
    this.pixi.destroy();
  }
}
