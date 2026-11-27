// 六角形の座標と区画 (STAGE1 3 章・TECH 2 章)。
// - 地図は 25×25 マスの区画の集まり。マスの番号 = 区画の番号 × 1024 + 区画の中の位置 (行 × 25 + 列)
// - 区画の列は columnOrder の順に東→西 … ではなく西→東に並び、最後の列の東は最初の列につながる (東西の回り込み)
// - 行ずらしは odd-r (世界の通しの行番号が奇数の行が半マス右)。先がとがった向き
// - ほかのファイルで座標・区画を直接いじらない。大きさは MapLayout から読む
//
// マスごとの値 (地形・持ち主…) は「マスの番号で引く大きな型付き配列」に入れ、区画ごとの配列はその一部の見え方 (subarray) にする。
// こうすると sim はマスの番号で速く引け、画面は区画ごとに配列を取り出せる。

export const CHUNK = 25;
export const CHUNK_HEXES = CHUNK * CHUNK;
export const CHUNK_SHIFT = 10;
export const CHUNK_STRIDE = 1 << CHUNK_SHIFT; // 1024

/** マスごとの値の名前 (区画も同じ名前で見え方を持つ) */
export const HEX_FIELDS = [
  'terrain',
  'river',
  'owner',
  'controller',
  'infra',
  'site',
  'roads',
  'rails',
  'zone',
  'riverSize',
  // 段階 2 (S2-01)
  'flags',
  'deposit',
  'population',
  'food',
  'building',
  'buildingDamage',
  'fort',
  'fortHp',
  'railDamage',
] as const;
export type HexField = (typeof HEX_FIELDS)[number];

export type HexArrays = {
  /** 地形の番号 (data/terrain.json) */
  terrain: Uint8Array;
  /** 6 辺それぞれに川があるか (ビット d = 方向 d) */
  river: Uint8Array;
  /** 持ち主の国 (0 = 無主地・海) */
  owner: Uint16Array;
  /** 支配している国 (占領中なら占領した国) */
  controller: Uint16Array;
  /** 0 なし / 1 道路 / 2 鉄道 */
  infra: Uint8Array;
  /** 0 なし / 1 町 / 2 都市 / 3 首都 */
  site: Uint8Array;
  /** 道路が 6 辺のどちらへつながるか (ビット d)。画面で線を引く用 (dev-ui UQ4) */
  roads: Uint8Array;
  /** 鉄道が 6 辺のどちらへつながるか (ビット d) */
  rails: Uint8Array;
  /** 建国の候補地の番号 1〜10 (0 = 候補地ではない。世界づくり部の zone 層) */
  zone: Uint8Array;
  /** 川の太さ 0〜3 (世界づくり部の flags bit3-4)。辺の太さは riverEdgeSize で引く */
  riverSize: Uint8Array;
  // ---- 段階 2 (S2-01) ----
  /** 世界づくり部の flags (bit0 植民地 / bit1 水力に向く / bit2 湖 / bit3-4 川の太さ) */
  flags: Uint8Array;
  /** 資源の産地 (bit0-2 種類 1 鉄 2 石炭 3 石油 4 ゴム 5 アルミ / bit3-4 量 1〜3 / bit5 隠れた資源) */
  deposit: Uint8Array;
  /** 人口の値 0〜255 (× 4,000 人。GAME_RULES 3 章 D8) */
  population: Uint8Array;
  /** 食料の値 0〜3 */
  food: Uint8Array;
  /** 建物の種類 (0 なし / data stage2Tables.buildings の id) */
  building: Uint8Array;
  /** 建物の壊れ度 0〜100 */
  buildingDamage: Uint8Array;
  /** 防御物の種類 (0 なし / stage2Tables.forts の id。1 マス 1 つ、Q2) */
  fort: Uint8Array;
  /** 防御物の残りの耐久 */
  fortHp: Uint16Array;
  /** 壊れた鉄道の辺 (ビット d)。占領した鉄道・自分で壊した辺 (S2-06) */
  railDamage: Uint8Array;
};

export type Chunk = { id: number; cx: number; cy: number } & HexArrays;

export type MapLayout = {
  chunks: Map<number, Chunk>;
  /** 区画の列 (cx) の西→東の並び。最後の東は最初につながる */
  columnOrder: number[];
  /** 区画の行の数 */
  rows: number;
  /** マスの番号で引く配列 (長さ = capacity × 1024) */
  hex: HexArrays;
  /** 配列が持てる区画の数 */
  capacity: number;
  nextChunkId: number;
  // ---- 下は columnOrder から作る引き表 (rebuildIndex) ----
  /** [並びの位置 × rows + cy] → 区画の番号 */
  grid: Int32Array;
  /** 区画の番号 → 並びの位置 (-1 = なし) */
  chunkPos: Int32Array;
  /** 区画の番号 → cy */
  chunkRow: Int32Array;
  /** 世界の横のマス数 / 縦のマス数 */
  width: number;
  height: number;
  /** となりの表 [マスの番号 × 6 + 方向] (-1 = なし)。はじめて使うときに作る。地図が変わったら作り直す */
  nbr?: Int32Array;
};

export const SITE = { none: 0, town: 1, city: 2, capital: 3 } as const;

export function allocArrays(capacity: number): HexArrays {
  const n = capacity * CHUNK_STRIDE;
  return {
    terrain: new Uint8Array(n),
    river: new Uint8Array(n),
    owner: new Uint16Array(n),
    controller: new Uint16Array(n),
    infra: new Uint8Array(n),
    site: new Uint8Array(n),
    roads: new Uint8Array(n),
    rails: new Uint8Array(n),
    zone: new Uint8Array(n),
    riverSize: new Uint8Array(n),
    flags: new Uint8Array(n),
    deposit: new Uint8Array(n),
    population: new Uint8Array(n),
    food: new Uint8Array(n),
    building: new Uint8Array(n),
    buildingDamage: new Uint8Array(n),
    fort: new Uint8Array(n),
    fortHp: new Uint16Array(n),
    railDamage: new Uint8Array(n),
  };
}

function chunkView(hex: HexArrays, id: number, cx: number, cy: number): Chunk {
  const a = id * CHUNK_STRIDE;
  const b = a + CHUNK_HEXES;
  return {
    id,
    cx,
    cy,
    terrain: hex.terrain.subarray(a, b),
    river: hex.river.subarray(a, b),
    owner: hex.owner.subarray(a, b),
    controller: hex.controller.subarray(a, b),
    infra: hex.infra.subarray(a, b),
    site: hex.site.subarray(a, b),
    roads: hex.roads.subarray(a, b),
    rails: hex.rails.subarray(a, b),
    zone: hex.zone.subarray(a, b),
    riverSize: hex.riverSize.subarray(a, b),
    flags: hex.flags.subarray(a, b),
    deposit: hex.deposit.subarray(a, b),
    population: hex.population.subarray(a, b),
    food: hex.food.subarray(a, b),
    building: hex.building.subarray(a, b),
    buildingDamage: hex.buildingDamage.subarray(a, b),
    fort: hex.fort.subarray(a, b),
    fortHp: hex.fortHp.subarray(a, b),
    railDamage: hex.railDamage.subarray(a, b),
  };
}

/** 空の地図を作る。区画の番号は列ごとに cx × rows + cy */
export function createLayout(columns: number, rows: number): MapLayout {
  const count = columns * rows;
  const layout: MapLayout = {
    chunks: new Map(),
    columnOrder: [],
    rows,
    hex: allocArrays(count),
    capacity: count,
    nextChunkId: 0,
    grid: new Int32Array(0),
    chunkPos: new Int32Array(0),
    chunkRow: new Int32Array(0),
    width: 0,
    height: 0,
  };
  for (let cx = 0; cx < columns; cx++) {
    layout.columnOrder.push(cx);
    for (let cy = 0; cy < rows; cy++) {
      const id = layout.nextChunkId++;
      layout.chunks.set(id, chunkView(layout.hex, id, cx, cy));
    }
  }
  rebuildIndex(layout);
  return layout;
}

/** columnOrder と区画から引き表を作り直す */
export function rebuildIndex(layout: MapLayout): void {
  const cols = layout.columnOrder.length;
  const rows = layout.rows;
  const byCol = new Map<number, number[]>();
  for (const c of layout.chunks.values()) {
    let a = byCol.get(c.cx);
    if (!a) byCol.set(c.cx, (a = new Array(rows).fill(-1)));
    a[c.cy] = c.id;
  }
  layout.grid = new Int32Array(cols * rows).fill(-1);
  layout.chunkPos = new Int32Array(layout.capacity).fill(-1);
  layout.chunkRow = new Int32Array(layout.capacity).fill(-1);
  for (let p = 0; p < cols; p++) {
    const ids = byCol.get(layout.columnOrder[p]);
    if (!ids) throw new Error(`区画の列 ${layout.columnOrder[p]} がない`);
    for (let cy = 0; cy < rows; cy++) {
      const id = ids[cy];
      layout.grid[p * rows + cy] = id;
      layout.chunkPos[id] = p;
      layout.chunkRow[id] = cy;
    }
  }
  layout.width = cols * CHUNK;
  layout.height = rows * CHUNK;
  layout.nbr = undefined;
}

function buildNeighborTable(layout: MapLayout): Int32Array {
  const t = new Int32Array(layout.capacity * CHUNK_STRIDE * 6).fill(-1);
  for (const id of layout.chunks.keys()) {
    const base = id << CHUNK_SHIFT;
    for (let i = 0; i < CHUNK_HEXES; i++) {
      const h = base + i;
      for (let d = 0; d < 6; d++) t[h * 6 + d] = neighborSlow(layout, h, d);
    }
  }
  layout.nbr = t;
  return t;
}

/** 配列が持てる区画の数を増やす (中身は写す。区画の見え方も作り直す) */
function grow(layout: MapLayout, need: number): void {
  if (need <= layout.capacity) return;
  let cap = layout.capacity;
  while (cap < need) cap *= 2;
  const next = allocArrays(cap);
  for (const f of HEX_FIELDS) (next[f] as Uint8Array).set(layout.hex[f] as Uint8Array);
  layout.hex = next;
  layout.capacity = cap;
  layout.nbr = undefined;
  for (const [id, c] of layout.chunks) layout.chunks.set(id, chunkView(next, id, c.cx, c.cy));
}

export type NewColumn = {
  /** 区画の行ごと (cy = 0..rows-1) の中身。625 マス分ずつ。省いた値は 0 */
  chunks: Partial<Record<HexField, ArrayLike<number>>>[];
};

/**
 * 区画の列を、並びの位置 atOrderIndex の前に差し込む (果ての海に新しい帯を足す)。
 * もとからあるマスの番号は変わらない。変わるのは「並び」と、差し込んだ所の両側のとなり関係だけ。
 * 戻り値: 新しい区画の列の cx。
 */
export function insertChunkColumns(layout: MapLayout, atOrderIndex: number, columns: NewColumn[]): number[] {
  const rows = layout.rows;
  grow(layout, layout.nextChunkId + columns.length * rows);
  let maxCx = -1;
  for (const c of layout.chunks.values()) if (c.cx > maxCx) maxCx = c.cx;
  const newCx: number[] = [];
  columns.forEach((col, k) => {
    const cx = maxCx + 1 + k;
    newCx.push(cx);
    for (let cy = 0; cy < rows; cy++) {
      const id = layout.nextChunkId++;
      const ch = chunkView(layout.hex, id, cx, cy);
      const src = col.chunks[cy] ?? {};
      for (const f of HEX_FIELDS) {
        const v = src[f];
        if (v) (ch[f] as Uint8Array).set(v as ArrayLike<number>);
      }
      layout.chunks.set(id, ch);
    }
  });
  layout.columnOrder.splice(atOrderIndex, 0, ...newCx);
  rebuildIndex(layout);
  return newCx;
}

// ---------------------------------------------------------------- 座標

/** マスの番号 → 世界の通しの列 (0..width-1) */
export function colOf(layout: MapLayout, id: number): number {
  const chunk = id >> CHUNK_SHIFT;
  const local = id & (CHUNK_STRIDE - 1);
  return layout.chunkPos[chunk] * CHUNK + (local % CHUNK);
}

/** マスの番号 → 世界の通しの行 (0..height-1) */
export function rowOf(layout: MapLayout, id: number): number {
  const chunk = id >> CHUNK_SHIFT;
  const local = id & (CHUNK_STRIDE - 1);
  return layout.chunkRow[chunk] * CHUNK + ((local / CHUNK) | 0);
}

/** 世界の通しの列・行 → マスの番号。列は回り込む。行が外なら -1 */
export function hexAt(layout: MapLayout, col: number, row: number): number {
  if (row < 0 || row >= layout.height) return -1;
  const w = layout.width;
  if (col < 0 || col >= w) col = ((col % w) + w) % w;
  const p = (col / CHUNK) | 0;
  const cy = (row / CHUNK) | 0;
  const chunk = layout.grid[p * layout.rows + cy];
  return (chunk << CHUNK_SHIFT) + (row - cy * CHUNK) * CHUNK + (col - p * CHUNK);
}

/** マスの番号として使える値か (区画があり、区画の中の位置が 0..624) */
export function isHex(layout: MapLayout, id: number): boolean {
  if (id < 0) return false;
  const chunk = id >> CHUNK_SHIFT;
  return chunk < layout.capacity && layout.chunkPos[chunk] >= 0 && (id & (CHUNK_STRIDE - 1)) < CHUNK_HEXES;
}

// 方向: 0 東 / 1 北東 / 2 北西 / 3 西 / 4 南西 / 5 南東。反対は (d + 3) % 6
const DCOL_EVEN = [1, 0, -1, -1, -1, 0];
const DCOL_ODD = [1, 1, 0, -1, 0, 1];
const DROW = [0, -1, -1, 0, 1, 1];

export function opposite(dir: number): number {
  return (dir + 3) % 6;
}

/** となりのマス (方向 dir)。世界の上下の外なら -1 */
export function neighbor(layout: MapLayout, id: number, dir: number): number {
  const t = layout.nbr ?? buildNeighborTable(layout);
  return t[id * 6 + dir];
}

function neighborSlow(layout: MapLayout, id: number, dir: number): number {
  const col = colOf(layout, id);
  const row = rowOf(layout, id);
  const nr = row + DROW[dir];
  if (nr < 0 || nr >= layout.height) return -1;
  return hexAt(layout, col + ((row & 1) === 1 ? DCOL_ODD[dir] : DCOL_EVEN[dir]), nr);
}

/** となり 6 つを out に入れる (-1 = なし) */
export function neighbors(layout: MapLayout, id: number, out: Int32Array | number[]): void {
  const t = layout.nbr ?? buildNeighborTable(layout);
  const b = id * 6;
  out[0] = t[b];
  out[1] = t[b + 1];
  out[2] = t[b + 2];
  out[3] = t[b + 3];
  out[4] = t[b + 4];
  out[5] = t[b + 5];
}

/** a から b がとなりなら方向、ちがえば -1 */
export function directionTo(layout: MapLayout, a: number, b: number): number {
  for (let d = 0; d < 6; d++) if (neighbor(layout, a, d) === b) return d;
  return -1;
}

function cubeDist(c1: number, r1: number, c2: number, r2: number): number {
  const q1 = c1 - ((r1 - (r1 & 1)) >> 1);
  const q2 = c2 - ((r2 - (r2 & 1)) >> 1);
  const dq = q1 - q2;
  const dr = r1 - r2;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) >> 1;
}

/** 2 つのマスの距離 (マスの数)。東西の回り込みを考える */
export function distance(layout: MapLayout, a: number, b: number): number {
  const c1 = colOf(layout, a);
  const r1 = rowOf(layout, a);
  const c2 = colOf(layout, b);
  const r2 = rowOf(layout, b);
  const w = layout.width;
  const d0 = cubeDist(c1, r1, c2, r2);
  const d1 = cubeDist(c1, r1, c2 + w, r2);
  const d2 = cubeDist(c1, r1, c2 - w, r2);
  return d0 < d1 ? (d0 < d2 ? d0 : d2) : d1 < d2 ? d1 : d2;
}

/** すべてのマスを「区画の番号の小さい順 → 区画の中の位置の順」に回す (決まった順) */
export function forEachHex(layout: MapLayout, fn: (id: number) => void): void {
  const ids = [...layout.chunks.keys()].sort((x, y) => x - y);
  for (const c of ids) {
    const base = c << CHUNK_SHIFT;
    for (let i = 0; i < CHUNK_HEXES; i++) fn(base + i);
  }
}

/** マスの番号 → 区画の番号 */
export function chunkOf(id: number): number {
  return id >> CHUNK_SHIFT;
}

// ---------------------------------------------------------------- ピクセル (画面用)
// マスの大きさ size = 中心から角までの長さ。先がとがった向き。
// 世界の通しの列・行 → 中心の位置。x は 0..width×√3×size で回り込む。
// ここは画面の手伝いで、sim のルールの計算では使わない (小数を使うため)。

const SQRT3 = Math.sqrt(3);

export function hexToPixel(layout: MapLayout, id: number, size: number): { x: number; y: number } {
  return colRowToPixel(colOf(layout, id), rowOf(layout, id), size);
}

export function colRowToPixel(col: number, row: number, size: number): { x: number; y: number } {
  return { x: SQRT3 * size * (col + 0.5 * (row & 1)), y: 1.5 * size * row };
}

/** 位置 → 世界の通しの列・行 (列は回り込む前の値。hexAt に渡せば回り込む) */
export function pixelToColRow(x: number, y: number, size: number): { col: number; row: number } {
  const qf = ((SQRT3 / 3) * x - (1 / 3) * y) / size;
  const rf = ((2 / 3) * y) / size;
  const sf = -qf - rf;
  let q = Math.round(qf);
  let r = Math.round(rf);
  const s = Math.round(sf);
  const dq = Math.abs(q - qf);
  const dr = Math.abs(r - rf);
  const ds = Math.abs(s - sf);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  return { col: q + ((r - (r & 1)) >> 1), row: r };
}

export function pixelToHex(layout: MapLayout, x: number, y: number, size: number): number {
  const { col, row } = pixelToColRow(x, y, size);
  return hexAt(layout, col, row);
}

/** a から方向 dir の辺の川の太さ (0 = 川なし、1 小・2 中・3 大河)。両側のマスの太さの大きい方 (0 なら 1) */
export function riverEdgeSize(layout: MapLayout, a: number, dir: number): number {
  if (!(layout.hex.river[a] & (1 << dir))) return 0;
  const b = neighbor(layout, a, dir);
  const s = Math.max(layout.hex.riverSize[a], b >= 0 ? layout.hex.riverSize[b] : 0);
  return s === 0 ? 1 : s;
}
