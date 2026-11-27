// 部隊の札 (PixiJS、見た目部 HANDOFF_UI 13 章 段 L・STYLE 14 章)。国の色の台 + 形 (白か黒を国の色の明るさで) + 帯の中に兵力・結束 + 段の線 + 重なりの数。
// 陸は四角・海は下が丸い船体・空は両端が丸い台。上の国の色の板を関係のふち (自国 金・同盟 青・敵 赤・ほか 暗) で囲む。
// 外につく印: 戦っている・動いている (矢)・退いている (赤い矢)。自国の動いている部隊は行き先まで点線。
// 寄り具合で 3 段: 5〜9 px は国の色の点、9〜30 px は小さい札 32×22、30 px〜 は大きい札 40×28。y の順に描く。見えている部隊だけ。

import { Container, Graphics, Rectangle, Sprite, Text, Texture, type WebGLRenderer } from 'pixi.js';
import type { MapLayer, MapView } from './MapView';
import { cellCenter } from './hexMath';
import { unitDefs } from '@game/data';

export type UnitView = {
  id: number;
  country: number;
  /** 0 歩兵 1 山岳 2 自動車化歩兵 3 中戦車 4 砲兵 5 対戦車 (data/units.json の順に合わせる) */
  kind: number;
  /** 表示の列・行 (いるマス) と、次のマスへの進み具合 */
  col: number;
  row: number;
  toCol?: number;
  toRow?: number;
  progress?: number; // 0〜1
  strength: number; // 0〜1
  org: number; // 0〜1
  /** 段 0〜3 (札の左上に 0〜3 本の線。S2-19) */
  rank?: number;
  /** 台の形 (陸・海・空)。海の上の陸の部隊は海 */
  domain?: Domain;
  /** 遊ぶ人の国から見た関係 (ふちの色) */
  rel?: Rel;
  /** 補給 0〜1 (帯の左の印。7 割以上 緑・3 割以上 琥珀・未満 赤) */
  supply?: number;
  /** 戦場のマスにいる */
  battle?: boolean;
  /** 退いて立て直している */
  retreat?: boolean;
  /** 自国の動いている部隊の行き先 (表示の列・行)。点線を引く */
  dest?: [number, number];
  /** 届いていない物 (3 割未満。自分の国の部隊だけ)。札の上に赤い丸 + 印 (1 マス 22 px から) */
  lack?: Lack[];
  /** 任せた部隊 (S2-37)。札の左下に小さな「任」 */
  delegated?: boolean;
  /** 霧の中の「最後に見た所」の札 (S2-31・FOG-08): 何日前か。50% の薄さ・バーなし */
  ghost?: number;
};
export type Lack = 'food' | 'fuel' | 'ammo';
const LACK_FROM_HEX_PX = 22;
export type Domain = 'land' | 'sea' | 'air';
export type Rel = 'self' | 'ally' | 'enemy' | 'other';
/** 関係のふちの色と太さ (見た目部 units.html の C) */
export const REL_COLOR: Record<Rel, number> = { self: 0xe2b85a, ally: 0x6fb4ff, enemy: 0xe2603f, other: 0x0c1117 };
const EDGE = 0x0c1117;
/** 札の寸法 (大きい札。小さい札は root の scale で縮める)。上の板の高さ・角の丸み [上, 下]・バーの [x, 幅]・補給の印の x */
const TOP = 20;
const RAD: Record<Domain, [number, number]> = { land: [4, 4], sea: [4, 12], air: [14, 14] };
const BARS: Record<Domain, [number, number]> = { land: [6, 30], sea: [7, 26], air: [9, 22] };
const MARK_X: Record<Domain, number> = { land: 1, sea: 3, air: 5 };
/** 形のファイル番号から台の形 (14〜21 海、22〜27 空) */
export function domainOfKey(key: string): Domain {
  const no = Number(KEY_FILE[key] ?? '01');
  return no >= 14 && no <= 21 ? 'sea' : no >= 22 && no <= 27 ? 'air' : 'land';
}
/** 上と下で丸みの違う角丸の四角 */
function shapePath(g: Graphics, x: number, y: number, w: number, h: number, rt: number, rb: number): Graphics {
  rt = Math.max(0, Math.min(rt, w / 2, h / 2));
  rb = Math.max(0, Math.min(rb, w / 2, h / 2));
  g.moveTo(x + rt, y).lineTo(x + w - rt, y);
  if (rt) g.arcTo(x + w, y, x + w, y + rt, rt);
  g.lineTo(x + w, y + h - rb);
  if (rb) g.arcTo(x + w, y + h, x + w - rb, y + h, rb);
  g.lineTo(x + rb, y + h);
  if (rb) g.arcTo(x, y + h, x, y + h - rb, rb);
  g.lineTo(x, y + rt);
  if (rt) g.arcTo(x, y, x + rt, y, rt);
  return g.closePath();
}

/** 大きい札 (寄り 30 px〜)。小さい札 (9〜30 px) は 0.8 倍 = 32×22 (見た目部 STYLE 14 章) */
const W = 40, H = 28;
const SMALL = 0.8;
/** これより寄ったら札。下の 5〜9 px は国の色の点 (HANDOFF_UI 13 章) */
export const MIN_HEX_PX_FOR_UNITS = 9;
export const MIN_HEX_PX_FOR_DOTS = 5;
const LARGE_FROM = 30;

/** 部隊の形の絵 (art/icons/units を写した物。fill=currentColor なので白にしてから絵にする) */
const SVG = import.meta.glob(['../assets/units/*.svg'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
/** 状態の印 (art/icons/badges の写し) */
const BADGE_SVG = import.meta.glob(['../assets/badges/{in_battle,moving,retreating,lack_food,lack_fuel,lack_ammo}.svg'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
/** units.json の key → 形のファイルの番号 (GAME_RULES 5 章の番号) */
const KEY_FILE: Record<string, string> = {
  infantry: '01', mountain: '02', cavalry: '03', motorized: '04', mechanized: '05', lightTank: '06', mediumTank: '07', heavyTank: '08',
  artillery: '09', antiTank: '10', antiAir: '11', engineer: '12', paratrooper: '13', destroyer: '14', lightCruiser: '15', heavyCruiser: '16',
  battleship: '17', carrier: '18', submarine: '19', transport: '20', minesweeper: '21', fighter: '22', tacBomber: '23', heavyBomber: '24',
  navalAircraft: '25', transportAir: '26', recon: '27', assaultGun: '28', tankDestroyer: '29', spArtillery: '30', armoredCar: '31',
};
function svgFor(key: string): string | undefined {
  const no = KEY_FILE[key] ?? '01';
  const path = Object.keys(SVG).find((p) => p.includes(`/${no}_`));
  return path ? SVG[path] : undefined;
}

/** 点線 (4 px 引いて 3 px あける) */
function dashed(g: Graphics, x0: number, y0: number, x1: number, y1: number, color: number, alpha: number): void {
  const len = Math.hypot(x1 - x0, y1 - y0);
  if (len < 6) return;
  const ux = (x1 - x0) / len, uy = (y1 - y0) / len;
  for (let t = 0; t < len; t += 7) {
    const e = Math.min(len, t + 4);
    g.moveTo(x0 + ux * t, y0 + uy * t).lineTo(x0 + ux * e, y0 + uy * e);
  }
  g.stroke({ width: 2, color, alpha });
}

/** 形の色: 国の色の相対輝度 0.18 を境に黒か白 (32 色どれでも見やすさの比 4.08 以上。STYLE 14 章) */
export function shapeTintFor(color: number): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const L = 0.2126 * lin((color >> 16) & 255) + 0.7152 * lin((color >> 8) & 255) + 0.0722 * lin(color & 255);
  return L >= 0.18 ? 0x11151a : 0xf4f1ea;
}

type Slot = { root: Container; body: Sprite; top: Sprite; ring: Sprite; icon: Sprite; strBg: Sprite; orgBg: Sprite; str: Sprite; org: Sprite; mark: Sprite; sel: Sprite; count: Text; dg: Text; rk: Sprite[]; dot: Sprite; flag: Sprite; flagBg: Sprite; lackBg: Sprite[]; lackIc: Sprite[]; domain?: Domain };

export class UnitLayer implements MapLayer {
  readonly container = new Container();
  /** 台 (暗い全体)・上の板 (白、国の色で tint)・関係のふち (白、関係の色で tint)・選んだ輪。陸・海・空ごと */
  private bodyTex = {} as Record<Domain, Texture>;
  private topTex = {} as Record<Domain, Texture>;
  private relTex = {} as Record<Domain, Texture>;
  private relThinTex = {} as Record<Domain, Texture>;
  private selTex = {} as Record<Domain, Texture>;
  private badgeTex = new Map<string, Texture>();
  private discTex: Texture;
  /** 自国の動いている部隊の行き先までの点線 (札の下) */
  private lines = new Graphics();
  private cards = new Container();
  private dotTex: Texture;
  private kindTex: Texture[] = [];
  private white: Texture;
  private pool: Slot[] = [];
  private tintCache = new Map<number, number>();
  units: UnitView[] = [];
  /** いま描いている札の数 (調べる用の表示) */
  drawn = 0;
  selected = new Set<number>();
  countryColor: (id: number) => number = () => 0x888888;
  /** 絵を読み終えたら描き直す */
  onReady?: () => void;

  constructor(renderer: WebGLRenderer) {
    this.cards.sortableChildren = true;
    this.container.addChild(this.lines, this.cards);
    const gen = (g: Graphics) => renderer.generateTexture({ target: g, resolution: 2, antialias: true });
    for (const d of ['land', 'sea', 'air'] as Domain[]) {
      const [rt, rb] = RAD[d];
      this.bodyTex[d] = gen(shapePath(new Graphics(), 0, 0, W, H, rt, rb).fill(EDGE));
      // 上の板: 台の内側 1 px の形を上 TOP px で切った物 (下の帯は暗いまま)
      const topOnly = new Graphics();
      const clip = new Graphics().rect(0, 0, W, TOP).fill(0xffffff);
      shapePath(topOnly, 1, 1, W - 2, H - 2, rt - 1, rb - 1).fill(0xffffff);
      topOnly.mask = clip;
      const wrap = new Container();
      wrap.addChild(topOnly, clip);
      this.topTex[d] = renderer.generateTexture({ target: wrap, frame: new Rectangle(0, 0, W, TOP), resolution: 2, antialias: true });
      for (const [thin, store] of [[false, this.relTex], [true, this.relThinTex]] as const) {
        const rw = thin ? 1.5 : 2;
        const ring = new Graphics();
        const ringClip = new Graphics().rect(0, 0, W, TOP).fill(0xffffff);
        shapePath(ring, 1 + rw / 2, 1 + rw / 2, W - 2 - rw, H - 2 - rw, rt - 1 - rw / 2, rb - 1 - rw / 2).stroke({ width: rw, color: 0xffffff });
        ring.moveTo(1, TOP - rw / 2).lineTo(W - 1, TOP - rw / 2).stroke({ width: rw, color: 0xffffff });
        ring.mask = ringClip;
        const rwrap = new Container();
        rwrap.addChild(ring, ringClip);
        store[d] = renderer.generateTexture({ target: rwrap, frame: new Rectangle(0, 0, W, TOP), resolution: 2, antialias: true });
      }
      this.selTex[d] = gen(shapePath(new Graphics(), 0, 0, W + 8, H + 8, rt + 4, rb + 4).stroke({ width: 2, color: 0xffffff, alignment: 1 }));
    }
    this.discTex = gen(new Graphics().circle(7, 7, 7).fill(0xffffff));
    const dot = new Graphics().circle(5, 5, 4).fill(0xffffff).stroke({ width: 1.5, color: 0x0c1117 });
    this.dotTex = renderer.generateTexture({ target: dot, resolution: 2, antialias: true });
    this.white = Texture.WHITE;
    void this.loadBadges();
    // 形の絵は非同期で読む。読むまでは白い四角を出さないよう空の絵
    this.kindTex = unitDefs.map(() => Texture.EMPTY);
    void this.loadIcons();
  }

  private async loadIcons(): Promise<void> {
    const out = await Promise.all(
      unitDefs.map(async (d) => {
        const raw = svgFor(d.key);
        if (!raw) return Texture.EMPTY;
        const img = new Image();
        img.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(raw.replace(/currentColor/g, '#ffffff'));
        try {
          await img.decode();
        } catch {
          return Texture.EMPTY;
        }
        // 32 の viewBox を 3 倍の canvas に描いてから絵にする (寄っても にじまない)
        const cv = document.createElement('canvas');
        cv.width = cv.height = 96;
        cv.getContext('2d')?.drawImage(img, 0, 0, 96, 96);
        return Texture.from(cv);
      }),
    );
    this.kindTex = out;
    this.onReady?.();
  }

  private async loadBadges(): Promise<void> {
    for (const [key, raw] of Object.entries(BADGE_SVG)) {
      const name = key.split('/').pop()!.replace('.svg', '');
      const img = new Image();
      img.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(raw.replace(/currentColor/g, '#ffffff'));
      try {
        await img.decode();
      } catch {
        continue;
      }
      const cv = document.createElement('canvas');
      cv.width = cv.height = 48;
      cv.getContext('2d')?.drawImage(img, 0, 0, 48, 48);
      this.badgeTex.set(name, Texture.from(cv));
    }
    this.onReady?.();
  }

  private shapeTint(country: number): number {
    let t = this.tintCache.get(country);
    if (t === undefined) {
      t = shapeTintFor(this.countryColor(country));
      this.tintCache.set(country, t);
    }
    return t;
  }
  /** 国の色が変わったとき (建国・色の変更) */
  colorsChanged(): void {
    this.tintCache.clear();
  }

  private get(i: number): Slot {
    let p = this.pool[i];
    if (p) return p;
    const root = new Container();
    const sel = new Sprite(this.selTex.land);
    sel.position.set(-4, -4);
    const body = new Sprite(this.bodyTex.land);
    body.width = W;
    body.height = H;
    const top = new Sprite(this.topTex.land);
    top.width = W;
    top.height = TOP;
    const ring = new Sprite(this.relThinTex.land);
    ring.width = W;
    ring.height = TOP;
    const icon = new Sprite(Texture.EMPTY);
    icon.position.set(11, 1);
    icon.width = 18;
    icon.height = 18;
    // 下の暗い帯に兵力・結束のバー (下地 #263140 の上に値の長さ) と補給の印 (STYLE 5 章・units.html)
    const bar = (y: number, tint: number) => {
      const sp = new Sprite(this.white);
      sp.position.set(6, y);
      sp.height = 2;
      sp.tint = tint;
      return sp;
    };
    const strBg = bar(21.2, 0x263140), orgBg = bar(24.4, 0x263140), str = bar(21.2, 0xf4f1ea), org = bar(24.4, 0xe9b44c);
    const mark = new Sprite(this.white);
    mark.position.set(1, TOP);
    mark.width = 3;
    mark.height = 7;
    const count = new Text({ text: '', style: { fontFamily: 'system-ui, sans-serif', fontSize: 11, fontWeight: '700', fill: 0xffffff, stroke: { color: 0x000000, width: 3 } } });
    count.position.set(W - 2, -8);
    const dg = new Text({ text: '任', style: { fontFamily: 'system-ui, sans-serif', fontSize: 9, fontWeight: '700', fill: 0xe2b85a, stroke: { color: 0x000000, width: 3 } } });
    dg.position.set(-6, H - 6);
    dg.visible = false;
    const rk = [0, 1, 2].map((k) => {
      const sp = new Sprite(this.white);
      sp.width = 7;
      sp.height = 1.5;
      sp.position.set(3, 3 + k * 3);
      sp.visible = false;
      return sp;
    });
    const dot = new Sprite(this.dotTex);
    dot.width = 10;
    dot.height = 10;
    dot.position.set(W / 2 - 5, H / 2 - 5);
    // 外につく印 (左上 = 戦っている、右 = 動き・退きの矢)。暗い丸の上に印
    const flagBg = new Sprite(this.discTex);
    flagBg.tint = EDGE;
    flagBg.width = flagBg.height = 14;
    const flag = new Sprite(Texture.EMPTY);
    flag.anchor.set(0.5);
    flag.width = flag.height = 10;
    // 届いていない物の印 (上の赤い丸 3 つまで)
    const lackBg = [0, 1, 2].map(() => {
      const sp = new Sprite(this.discTex);
      sp.tint = 0xe2603f;
      sp.width = sp.height = 14;
      sp.visible = false;
      return sp;
    });
    const lackIc = [0, 1, 2].map(() => {
      const sp = new Sprite(Texture.EMPTY);
      sp.anchor.set(0.5);
      sp.width = sp.height = 10;
      sp.tint = 0x11151a;
      sp.visible = false;
      return sp;
    });
    root.addChild(sel, body, top, ring, icon, strBg, orgBg, str, org, mark, count, dg, ...rk, dot, flagBg, flag, ...lackBg, ...lackIc);
    p = { root, body, top, ring, icon, strBg, orgBg, str, org, mark, sel, count, dg, rk, dot, flag, flagBg, lackBg, lackIc };
    this.pool.push(p);
    this.cards.addChild(root);
    return p;
  }

  /** 台の形を変える (陸・海・空でバーの長さと印の位置が違う) */
  private setDomain(p: Slot, d: Domain): void {
    if (p.domain === d) return;
    p.domain = d;
    p.body.texture = this.bodyTex[d];
    p.top.texture = this.topTex[d];
    p.sel.texture = this.selTex[d];
    const [bx, bw] = BARS[d];
    for (const sp of [p.strBg, p.orgBg, p.str, p.org]) sp.x = bx;
    p.strBg.width = p.orgBg.width = bw;
    p.mark.x = MARK_X[d];
    const [rx, ry] = d === 'air' ? [4, 6] : [3, 3];
    p.rk.forEach((r, k) => r.position.set(rx, ry + k * 3));
  }

  update(view: MapView): boolean {
    const cam = view.cam;
    const show = cam.hexPx >= MIN_HEX_PX_FOR_DOTS;
    this.container.visible = show;
    const lines = this.lines;
    lines.clear();
    if (!show) {
      this.drawn = 0;
      return false;
    }
    const dots = cam.hexPx < MIN_HEX_PX_FOR_UNITS;
    const scale = cam.hexPx >= LARGE_FROM ? 1 : SMALL;
    // 同じマスの部隊はまとめて 1 枚 (上に数)
    const byHex = new Map<string, UnitView[]>();
    for (const u of this.units) {
      const key = u.progress && u.toCol !== undefined ? `m${u.id}` : `${u.col},${u.row}`;
      const a = byHex.get(key);
      if (a) a.push(u);
      else byHex.set(key, [u]);
    }
    let n = 0;
    const margin = 40;
    for (const group of byHex.values()) {
      const u = group[0];
      let [x, y] = cellCenter(u.col, u.row);
      if (u.progress && u.toCol !== undefined && u.toRow !== undefined) {
        const [bx, by] = cellCenter(u.toCol, u.toRow);
        let dx = bx - x;
        dx -= Math.round(dx / cam.worldW) * cam.worldW;
        x += dx * u.progress;
        y += (by - y) * u.progress;
      }
      const [sx, sy] = cam.toScreen(x, y);
      if (sx < -margin || sy < -margin || sx > cam.viewW + margin || sy > cam.viewH + margin) continue;
      const sel = group.some((g) => this.selected.has(g.id));
      // 自国の動いている部隊: 行き先まで点線 (選んだ部隊は PathLayer が道すじを引くので出さない)
      let ang: number | undefined;
      if (u.dest && !dots) {
        const [dx0, dy0] = cellCenter(u.dest[0], u.dest[1]);
        let ddx = dx0 - x;
        ddx -= Math.round(ddx / cam.worldW) * cam.worldW;
        const [ex, ey] = cam.toScreen(x + ddx, dy0);
        ang = Math.atan2(ey - sy, ex - sx);
        if (!sel) dashed(lines, sx, sy, ex, ey, u.retreat ? 0xe2603f : 0xe6ebf0, u.retreat ? 0.9 : 0.55);
      }
      const p = this.get(n++);
      const color = this.countryColor(u.country);
      p.root.visible = true;
      const ghost = group.every((g) => g.ghost !== undefined) ? Math.min(...group.map((g) => g.ghost!)) : undefined;
      p.root.alpha = ghost !== undefined ? 0.5 : 1;
      // y の順に描く (下の札が上に重なる。小さい札はとなりどうしで重なるため)
      p.root.zIndex = sy;
      p.root.scale.set(dots ? 1 : scale);
      const w = (dots ? 1 : scale) * W, h = (dots ? 1 : scale) * H;
      p.root.position.set(Math.round(sx - w / 2), Math.round(sy - h / 2));
      for (const c of [p.body, p.top, p.ring, p.icon, p.strBg, p.orgBg, p.str, p.org, p.mark, p.count, ...p.rk]) c.visible = !dots;
      p.dot.visible = dots;
      p.sel.visible = sel && !dots;
      const battle = group.some((g) => g.battle);
      if (dots) {
        p.dot.tint = sel ? 0xffffff : battle ? 0xe2603f : color;
        p.flag.visible = p.flagBg.visible = false;
        for (const x of [...p.lackBg, ...p.lackIc]) x.visible = false;
        continue;
      }
      const dom = u.domain ?? 'land';
      this.setDomain(p, dom);
      const rel = u.rel ?? 'other';
      p.ring.texture = rel === 'other' ? this.relThinTex[dom] : this.relTex[dom];
      p.ring.tint = REL_COLOR[rel];
      p.top.tint = color;
      const fg = this.shapeTint(u.country);
      p.icon.texture = this.kindTex[u.kind] ?? Texture.EMPTY;
      p.icon.tint = fg;
      const s = group.reduce((a, g) => a + g.strength, 0) / group.length;
      const o = group.reduce((a, g) => a + g.org, 0) / group.length;
      const bw = BARS[dom][1];
      p.str.width = Math.max(1, bw * s);
      p.org.width = Math.max(1, bw * o);
      // 兵力は白、結束は琥珀。3 割を切ったら赤 (STYLE 2-5)
      p.str.tint = s < 0.3 ? 0xe2603f : 0xf4f1ea;
      p.org.tint = o < 0.3 ? 0xe2603f : 0xe9b44c;
      // 小さい札は結束のバーを出さない (高さが足りない。units.html の S)
      p.org.visible = p.orgBg.visible = scale === 1;
      const sup = Math.min(...group.map((g) => g.supply ?? 1));
      p.mark.tint = sup >= 0.7 ? 0x77b779 : sup >= 0.3 ? 0xe9b44c : 0xe2603f;
      const rank = Math.max(...group.map((g) => g.rank ?? 0));
      p.rk.forEach((r, k) => {
        r.visible = k < rank;
        r.tint = fg;
      });
      const cnt = ghost !== undefined ? `${ghost}日前` : group.length > 1 ? String(group.length) : '';
      if (p.count.text !== cnt) p.count.text = cnt;
      if (ghost !== undefined) for (const c of [p.strBg, p.orgBg, p.str, p.org, p.mark]) c.visible = false;
      p.dg.visible = group.some((g) => g.delegated);
      // 届いていない物 (同じマスの部隊のどれか)
      const lack = [...new Set(group.flatMap((g) => g.lack ?? []))] as Lack[];
      this.setLack(p, lack, cam.hexPx >= LACK_FROM_HEX_PX);
      // 外の印: 戦っているが先、なければ動き・退きの矢 (行き先の向き)
      const retreat = group.some((g) => g.retreat);
      const fk = battle ? 'in_battle' : retreat && ang !== undefined ? 'retreating' : ang !== undefined && u.progress ? 'moving' : '';
      const ft = fk ? this.badgeTex.get(fk) : undefined;
      p.flag.visible = p.flagBg.visible = !!ft;
      if (ft) {
        p.flag.texture = ft;
        p.flag.width = p.flag.height = 10;
        if (fk === 'in_battle') {
          p.flagBg.position.set(-10, -10);
          p.flag.position.set(-3, -3);
          p.flag.rotation = 0;
          p.flag.tint = 0xe2603f;
        } else {
          p.flagBg.position.set(W + 2, H / 2 - 7);
          p.flag.position.set(W + 9, H / 2);
          p.flag.rotation = (ang ?? 0) + (fk === 'retreating' ? Math.PI : 0);
          p.flag.tint = fk === 'retreating' ? 0xe2603f : 0xe6ebf0;
        }
      }
    }
    for (let i = n; i < this.pool.length; i++) this.pool[i].root.visible = false;
    this.drawn = n;
    return false;
  }

  /** 届いていない物の赤い丸 (札の上のまん中から左右に並べる) */
  private setLack(p: Slot, lack: Lack[] | undefined, on: boolean): void {
    const ls = on ? (lack ?? []).slice(0, 3) : [];
    for (let k = 0; k < 3; k++) {
      const l = ls[k];
      const bg = p.lackBg[k], ic = p.lackIc[k];
      bg.visible = ic.visible = !!l;
      if (!l) continue;
      const x = W / 2 + (k - (ls.length - 1) / 2) * 15;
      bg.position.set(x - 7, -18);
      ic.texture = this.badgeTex.get(`lack_${l}`) ?? Texture.EMPTY;
      ic.position.set(x, -11);
    }
  }

  /** 画面の四角に入る部隊 */
  inBox(view: MapView, x0: number, y0: number, x1: number, y1: number): UnitView[] {
    const cam = view.cam;
    if (cam.hexPx < MIN_HEX_PX_FOR_UNITS) return [];
    const [ax, bx] = x0 < x1 ? [x0, x1] : [x1, x0];
    const [ay, by] = y0 < y1 ? [y0, y1] : [y1, y0];
    return this.units.filter((u) => {
      const [x, y] = cellCenter(u.col, u.row);
      const [sx, sy] = cam.toScreen(x, y);
      return sx >= ax && sx <= bx && sy >= ay && sy <= by;
    });
  }

  /** 画面の点に近い部隊 (指で押しやすいよう少し広め) */
  pick(view: MapView, sx: number, sy: number, radius = 22): UnitView[] {
    const cam = view.cam;
    if (cam.hexPx < MIN_HEX_PX_FOR_UNITS) return [];
    let best: UnitView | undefined, bd = radius * radius;
    for (const u of this.units) {
      if (u.ghost !== undefined) continue; // 最後に見た所の札は選べない
      const [x, y] = cellCenter(u.col, u.row);
      const [ux, uy] = cam.toScreen(x, y);
      const d = (ux - sx) ** 2 + (uy - sy) ** 2;
      if (d < bd) {
        bd = d;
        best = u;
      }
    }
    if (!best) return [];
    return this.units.filter((u) => u.ghost === undefined && u.col === best!.col && u.row === best!.row);
  }
}
