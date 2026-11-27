// 起動時の絵 (11/16「起動時のイラストを作り表示させる」)。
// 嵐の帯に囲まれた架空の大陸を、斜め上から見た 1 枚。画像のファイルは使わず、ここで形を作る (毎回同じ形)。
// 色は見た目部の決まり (art/STYLE.md: 地形・海の帯・国の色・関係の色) から取り、夜の暗さに少し落とす。
// 実在の国・兵器・記章は描かない。国の札はゲームのコマと同じ「色の板」だけ。

/** 絵の広さ (viewBox の単位) */
export const ART_W = 1600;
export const ART_H = 1000;
/** 嵐の環の中心と、斜めから見たつぶれ (縦 ÷ 横) */
export const RING = { cx: 560, cy: 548, k: 0.52, r: 420 } as const;

const HEX = 12; // 1 マスの大きさ (中心から角まで)
const SQ3 = Math.sqrt(3);

// 地形 (夜の暗さ。STYLE 2 章の色を 0.72 倍ほどに落とした)
const TERRAIN = {
  plain: '#656d4e',
  forest: '#43553c',
  hill: '#71684d',
  mountain: '#5f5951',
  high: '#8c8882',
  desert: '#877a57',
} as const;
type Terrain = keyof typeof TERRAIN;
/** 国の色 (STYLE 4 章の 32 色から 4 つ + 自国の金) */
export const NATIONS = ['#e2b85a', '#ac5853', '#2d74aa', '#8a9444', '#9579ab'] as const;
const SEA_BANDS = ['#24394c', '#1d3245'];
const LINE_DARK = '#0c1117';
const FRONT = '#e2603f';

export type Shape = { d: string; fill: string; opacity?: number };
export type Puff = { x: number; y: number; r: number; tone: number };
export type Mount = { x: number; y: number; h: number; high: boolean };
export type Counter = { x: number; y: number; color: string };
export type Bolt = { points: string };

export type SplashScene = {
  /** マスの面 (色ごとに 1 本の path) */
  cells: Shape[];
  /** 海の浅い帯 */
  shallows: Shape[];
  /** 国境 (暗い線) と前線 (戦争中の 2 国の間) */
  borders: string;
  front: string;
  mountains: Mount[];
  cities: { x: number; y: number; big: boolean }[];
  counters: Counter[];
  /** 嵐の雲。奥の半分 (大陸より先に描く) と手前の半分 */
  puffsBack: Puff[];
  puffsFront: Puff[];
  bolts: Bolt[];
  stars: { x: number; y: number; r: number; o: number }[];
};

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s >>> 8) / 16777216;
  };
}

/** なめらかな揺らぎ (いくつかの sin の重ね。-1〜1 くらい) */
function waves(rand: () => number, n: number) {
  const w = Array.from({ length: n }, (_, i) => ({
    a: (rand() * 2 - 1) * (0.012 + i * 0.01),
    b: (rand() * 2 - 1) * (0.012 + i * 0.01),
    p: rand() * 6.283,
    amp: 1 / (i + 1),
  }));
  const sum = w.reduce((s, q) => s + q.amp, 0);
  return (x: number, y: number) => w.reduce((s, q) => s + q.amp * Math.sin(q.a * x + q.b * y + q.p), 0) / sum;
}

const f1 = (v: number) => Math.round(v * 10) / 10;

/** 円の中の座標 (つぶす前) → 絵の座標 */
export function project(x: number, y: number): [number, number] {
  return [RING.cx + x, RING.cy + y * RING.k];
}

function hexCenter(col: number, row: number): [number, number] {
  return [HEX * SQ3 * (col + 0.5 * (row & 1)), HEX * 1.5 * row];
}
function corner(cx: number, cy: number, i: number): [number, number] {
  const a = (Math.PI / 180) * (60 * i - 30);
  return [cx + HEX * Math.cos(a), cy + HEX * Math.sin(a)];
}
/** odd-r の隣 (向き 0..5 = 右・右下・左下・左・左上・右上) と、その向きの辺の角の番号 */
const NB_EVEN = [
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
];
const NB_ODD = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 0],
  [0, -1],
  [1, -1],
];
const EDGE = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [4, 5],
  [5, 0],
];

function hexPath(cx: number, cy: number): string {
  let d = '';
  for (let i = 0; i < 6; i++) {
    const [x, y] = project(...corner(cx, cy, i));
    d += (i ? 'L' : 'M') + f1(x) + ' ' + f1(y);
  }
  return d + 'Z';
}

export function buildScene(seed = 1931): SplashScene {
  const rand = rng(seed);
  const elev = waves(rand, 5);
  const wet = waves(rand, 4);
  const coast = waves(rand, 4);
  const p1 = rand() * 6.28,
    p2 = rand() * 6.28,
    p3 = rand() * 6.28;
  const landR = (x: number, y: number) => {
    const t = Math.atan2(y, x);
    return (
      292 * (1 + 0.1 * Math.sin(2 * t + p1) + 0.07 * Math.sin(3 * t + p2) + 0.05 * Math.sin(5 * t + p3)) +
      coast(x, y) * 26
    );
  };
  // 国の芯 (自国は左寄り、敵は右寄りに。前線は自国と 1 番の国の間)
  const seeds: [number, number][] = [
    [-150, 40],
    [40, -10],
    [-30, -170],
    [190, 130],
    [-80, 200],
  ];

  type Cell = {
    col: number;
    row: number;
    x: number;
    y: number;
    land: boolean;
    t: Terrain;
    owner: number;
    dist: number;
  };
  const cells = new Map<string, Cell>();
  const key = (c: number, r: number) => c + ',' + r;
  for (let row = -22; row <= 22; row++) {
    for (let col = -17; col <= 17; col++) {
      const [x, y] = hexCenter(col, row);
      const d = Math.hypot(x, y);
      if (d > 372) continue;
      const land =
        d < landR(x, y) ||
        Math.hypot(x - 255, y + 215) < 34 + coast(x, y) * 10 ||
        Math.hypot(x + 300, y - 150) < 26;
      const spine = Math.abs(y - (-60 + 70 * Math.sin(x / 110 + 0.6))); // 山の背 (左から右へうねる)
      const e = elev(x, y) * 0.6 + Math.max(0, 1 - spine / 70) * 0.9;
      const m = wet(x, y);
      let t: Terrain = 'plain';
      if (e > 0.78) t = 'high';
      else if (e > 0.5) t = 'mountain';
      else if (e > 0.3) t = 'hill';
      else if (x > 60 && y > 40 && m < -0.05) t = 'desert';
      else if (m > 0.18) t = 'forest';
      let owner = 0,
        best = Infinity;
      seeds.forEach(([sx, sy], i) => {
        const dd = Math.hypot(x - sx, y - sy) + elev(x * 1.7, y * 1.7) * 40;
        if (dd < best) {
          best = dd;
          owner = i;
        }
      });
      cells.set(key(col, row), { col, row, x, y, land, t, owner, dist: d });
    }
  }
  const nb = (c: Cell, i: number) => {
    const o = (c.row & 1 ? NB_ODD : NB_EVEN)[i];
    return cells.get(key(c.col + o[0], c.row + o[1]));
  };

  // 面: 地形 × 国 ごとにまとめる。国の色は 28% 重ねる (地図の国の色と同じ考え)
  const groups = new Map<string, string>();
  const shallow1: string[] = [],
    shallow2: string[] = [];
  let borders = '',
    front = '';
  for (const c of cells.values()) {
    if (c.land) {
      const fill = mix(TERRAIN[c.t], NATIONS[c.owner], 0.28);
      groups.set(fill, (groups.get(fill) ?? '') + hexPath(c.x, c.y));
      for (let i = 0; i < 6; i++) {
        const n = nb(c, i);
        if (!n || !n.land || n.owner === c.owner || n.owner < c.owner) continue;
        const [a, b] = EDGE[i];
        const [x1, y1] = project(...corner(c.x, c.y, a));
        const [x2, y2] = project(...corner(c.x, c.y, b));
        const seg = `M${f1(x1)} ${f1(y1)}L${f1(x2)} ${f1(y2)}`;
        if ((c.owner === 0 && n.owner === 1) || (c.owner === 1 && n.owner === 0)) front += seg;
        else borders += seg;
      }
    } else {
      let near = 9;
      for (let i = 0; i < 6; i++) {
        const n = nb(c, i);
        if (n?.land) near = 1;
        else if (near > 2 && n) for (let j = 0; j < 6; j++) if (nb(n, j)?.land) near = 2;
      }
      if (near === 1) shallow1.push(hexPath(c.x, c.y));
      else if (near === 2) shallow2.push(hexPath(c.x, c.y));
    }
  }

  // 山 (奥から手前へ)
  const mountains: Mount[] = [];
  const cities: SplashScene['cities'] = [];
  const counters: Counter[] = [];
  const landCells = [...cells.values()].filter((c) => c.land).sort((a, b) => a.y - b.y || a.x - b.x);
  for (const c of landCells) {
    const [px, py] = project(c.x, c.y);
    if (c.t === 'high' || (c.t === 'mountain' && rand() < 0.75))
      mountains.push({
        x: f1(px + (rand() - 0.5) * 6),
        y: f1(py + 4),
        h: c.t === 'high' ? 24 + rand() * 8 : 13 + rand() * 6,
        high: c.t === 'high',
      });
  }
  // 町の灯り (平地・丘に)。それぞれの国の芯は大きめ
  seeds.forEach(([sx, sy]) => {
    const [px, py] = project(sx, sy);
    cities.push({ x: f1(px), y: f1(py), big: true });
  });
  for (const c of landCells) {
    if ((c.t === 'plain' || c.t === 'hill' || c.t === 'forest') && rand() < 0.045) {
      const [px, py] = project(c.x, c.y);
      cities.push({ x: f1(px), y: f1(py), big: false });
    }
  }
  // 前線の両側にコマの板を向かい合わせに置く
  const frontCells = landCells.filter(
    (c) => c.owner === 0 && [0, 1, 2, 3, 4, 5].some((i) => nb(c, i)?.land && nb(c, i)?.owner === 1),
  );
  const picks = [0.2, 0.5, 0.8]
    .map((q) => frontCells[Math.floor(q * (frontCells.length - 1))])
    .filter(Boolean);
  for (const c of picks) {
    for (let i = 0; i < 6; i++) {
      const n = nb(c, i);
      if (n?.land && n.owner === 1) {
        const [ax, ay] = project(c.x - (n.x - c.x) * 0.7, c.y - (n.y - c.y) * 0.7);
        const [bx, by] = project(n.x + (n.x - c.x) * 0.7, n.y + (n.y - c.y) * 0.7);
        counters.push(
          { x: f1(ax), y: f1(ay), color: NATIONS[0] },
          { x: f1(bx), y: f1(by), color: NATIONS[1] },
        );
        break;
      }
    }
  }

  // 嵐の雲: 環にそって並べる。奥と手前に分ける
  const puffs: Puff[] = [];
  const N = 210;
  for (let i = 0; i < N; i++) {
    const t = (i / N) * Math.PI * 2 + (rand() - 0.5) * 0.05;
    const rr = RING.r + (rand() - 0.45) * 70;
    const tower = rand() < 0.22; // 高く積み上がった雲
    const [px, py] = project(Math.cos(t) * rr, Math.sin(t) * rr);
    puffs.push({
      x: f1(px),
      y: f1(py - 12 - rand() * 16 - (tower ? 22 + rand() * 18 : 0)),
      r: f1(tower ? 26 + rand() * 14 : 30 + rand() * 30),
      tone: Math.floor(rand() * 3),
    });
  }
  puffs.sort((a, b) => a.y - b.y);
  const puffsBack = puffs.filter((p) => p.y < RING.cy - 6);
  const puffsFront = puffs.filter((p) => p.y >= RING.cy - 6);

  // 稲妻 (雲の下へ折れながら落ちる)
  const bolts: Bolt[] = [0.35, 2.2, 4.1].map((t) => {
    let [x, y] = project(Math.cos(t) * RING.r, Math.sin(t) * RING.r);
    y -= 4;
    const pts = [[x, y]];
    for (let s = 0; s < 5; s++) {
      x += (s % 2 ? 1 : -1) * (5 + rand() * 7);
      y += 10 + rand() * 8;
      pts.push([x, y]);
    }
    return { points: pts.map(([a, b]) => f1(a) + ',' + f1(b)).join(' ') };
  });

  const stars = Array.from({ length: 46 }, () => ({
    x: f1(rand() * ART_W),
    y: f1(rand() * 170),
    r: f1(0.6 + rand() * 1.1),
    o: f1(0.2 + rand() * 0.5),
  }));

  return {
    cells: [...groups].map(([fill, d]) => ({ d, fill })),
    shallows: [
      { d: shallow2.join(''), fill: SEA_BANDS[1] },
      { d: shallow1.join(''), fill: SEA_BANDS[0] },
    ],
    borders,
    front,
    mountains,
    cities,
    counters,
    puffsBack,
    puffsFront,
    bolts,
    stars,
  };
}

/** 2 色を混ぜる (#rrggbb) */
export function mix(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return (
    '#' +
    pa
      .map((v, i) =>
        Math.round(v + (pb[i] - v) * t)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

export const LINE = { dark: LINE_DARK, front: FRONT };

// --- 出だしの画面 (はじめて開いたときだけ。動きを減らす設定では出さない) ---
export const INTRO_KEY = 'ng.splash.v1';
export const INTRO_MS = 1800;
export function shouldPlayIntro(seen: boolean, motionOk: boolean): boolean {
  return motionOk && !seen;
}
