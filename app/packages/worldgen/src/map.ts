// 地図を作る (STAGE1 S1-03、world/MAPGEN.md)。
// 入力: 世界の種 + 下書き (粗い文字の地図)。同じ入力なら毎回まったく同じ地図。
// 手順: 陸と海 → 高さ → 気候 → 地形 → 川 → 整える → (国は nations.ts)
// 計算は「横 W × 縦 H の一枚の配列」(添字 = 行 × W + 列) で行い、最後に区画の地図 (MapLayout) に詰める。
import { TERRAIN, sketch as defaultSketch } from '@game/data';
import { createLayout, hexAt, CHUNK, Heap, type MapLayout } from '@game/sim';
import { fbm } from './noise';

export type Sketch = typeof defaultSketch;

export type MapGenOptions = {
  seed: number;
  /** 下書き。省くと data の下書き (WORLD.md の文字の地図) */
  sketch?: Sketch;
  /** 区画の列・行の数 (最初は 40 × 20) */
  columns?: number;
  rows?: number;
  /** 陸の割合 (‰)。既定 300 = 30% */
  landPermille?: number;
};

export type Dense = {
  W: number;
  H: number;
  terrain: Uint8Array;
  river: Uint8Array;
  elev: Int32Array;
  /** 下書きの文字 (揺らして読んだもの)。国・候補地の割り当てに使う */
  mark: Uint8Array;
};

// ---- 一枚の配列の上のとなり (hex.ts と同じ odd-r。横は回り込む)
const DCOL_EVEN = [1, 0, -1, -1, -1, 0];
const DCOL_ODD = [1, 1, 0, -1, 0, 1];
const DROW = [0, -1, -1, 0, 1, 1];
export function dNeighbor(W: number, H: number, i: number, dir: number): number {
  const y = (i / W) | 0;
  const x = i - y * W;
  const ny = y + DROW[dir];
  if (ny < 0 || ny >= H) return -1;
  let nx = x + ((y & 1) === 1 ? DCOL_ODD[dir] : DCOL_EVEN[dir]);
  if (nx < 0) nx += W;
  else if (nx >= W) nx -= W;
  return ny * W + nx;
}

/** 下書きの文字を読む (列・行はマス単位。横は回り込む、縦は端でとめる) */
function sketchAt(sk: Sketch, x: number, y: number, W: number, H: number): string {
  const cols = sk.rows[0].length;
  const rows = sk.rows.length;
  const xx = ((x % W) + W) % W;
  const yy = y < 0 ? 0 : y >= H ? H - 1 : y;
  const cx = Math.min(cols - 1, Math.floor((xx * cols) / W));
  const cy = Math.min(rows - 1, Math.floor((yy * rows) / H));
  return sk.rows[cy][cx];
}

function isSketchLand(ch: string, sk: Sketch): boolean {
  return ch !== sk.legend.sea && ch !== sk.legend.storm && ch !== sk.legend.ice;
}

/** 幅優先で「印のついたマスからの距離」を測る (印 = from[i] が真) */
function bfsDistance(
  W: number,
  H: number,
  from: (i: number) => boolean,
  through: (i: number) => boolean,
  cap: number,
): Int32Array {
  const N = W * H;
  const dist = new Int32Array(N).fill(cap);
  const q = new Int32Array(N);
  let qh = 0;
  let qt = 0;
  for (let i = 0; i < N; i++)
    if (from(i)) {
      dist[i] = 0;
      q[qt++] = i;
    }
  while (qh < qt) {
    const i = q[qh++];
    const nd = dist[i] + 1;
    if (nd >= cap) continue;
    for (let d = 0; d < 6; d++) {
      const j = dNeighbor(W, H, i, d);
      if (j >= 0 && dist[j] > nd && through(j)) {
        dist[j] = nd;
        q[qt++] = j;
      }
    }
  }
  return dist;
}

/** 値の上から何‰の所の「しきい」を出す (0..range の整数) */
function quantile(
  values: Int32Array,
  mask: (i: number) => boolean,
  range: number,
  topPermille: number,
): number {
  const hist = new Int32Array(range + 1);
  let total = 0;
  for (let i = 0; i < values.length; i++)
    if (mask(i)) {
      const v = values[i] < 0 ? 0 : values[i] > range ? range : values[i];
      hist[v]++;
      total++;
    }
  const want = Math.floor((total * topPermille) / 1000);
  let acc = 0;
  for (let v = range; v >= 0; v--) {
    acc += hist[v];
    if (acc >= want) return v;
  }
  return 0;
}

/** 行 (緯度) から気候の帯 (WORLD.md 1 章の表) */
export function climateOf(y: number, H: number): 'ice' | 'polar' | 'cold' | 'temperate' | 'dry' | 'equator' {
  const r = Math.floor((y * 500) / H); // 500 行のときの行に直す
  if (r < 25 || r >= 475) return 'ice';
  if (r < 60 || r >= 430) return 'polar';
  if (r < 95 || r >= 410) return 'cold';
  if (r < 160 || (r >= 340 && r < 410)) return 'temperate';
  if (r < 210 || (r >= 290 && r < 340)) return 'dry';
  return 'equator';
}

/** 高さ・気候・湿り気から地形 (陸) */
export function landTerrain(climate: ReturnType<typeof climateOf>, moist: number, elevRank: number): number {
  // elevRank: 2 = 山, 1 = 丘, 0 = 低地
  if (climate === 'ice') return TERRAIN.ice;
  if (elevRank === 2) return TERRAIN.mountain;
  if (elevRank === 1) return climate === 'polar' ? TERRAIN.tundra : TERRAIN.hill;
  switch (climate) {
    case 'polar':
      return moist > 700 ? TERRAIN.marsh : TERRAIN.tundra;
    case 'cold':
      return moist > 760 ? TERRAIN.marsh : moist > 380 ? TERRAIN.forest : TERRAIN.tundra;
    case 'temperate':
      return moist > 640 ? TERRAIN.forest : TERRAIN.plain;
    case 'dry':
      return moist < 470 ? TERRAIN.desert : TERRAIN.plain;
    case 'equator':
      return moist > 800 ? TERRAIN.marsh : moist > 360 ? TERRAIN.jungle : TERRAIN.plain;
  }
}

/** 陸と海・高さ・地形・川を一枚の配列で作る */
export function generateDense(opts: MapGenOptions): Dense {
  const sk = opts.sketch ?? defaultSketch;
  const seed = opts.seed | 0;
  const W = (opts.columns ?? 40) * CHUNK;
  const H = (opts.rows ?? 20) * CHUNK;
  const N = W * H;
  const landPermille = opts.landPermille ?? 300;
  // 嵐の帯 (果ての海): 下書きの 1 行目の左端に並ぶ嵐の文字の数 × 文字の幅 (WORLD.md では 5 文字 = 50 列)
  let stormChars = 0;
  while (stormChars < sk.rows[0].length && sk.rows[0][stormChars] === sk.legend.storm) stormChars++;
  const stormCols = Math.floor((stormChars * W) / sk.rows[0].length);
  const isStorm = (x: number) => x < stormCols || x >= W - stormCols;

  // 1. 陸らしさ: 下書きの陸 (1000) / 海 (0) を、文字の中心どうしでなめらかにつなぎ、ノイズで揺らす
  const cellW = Math.floor(W / sk.rows[0].length);
  const cellH = Math.floor(H / sk.rows.length);
  const landness = new Int32Array(N);
  const ice = new Uint8Array(N);
  const cols = sk.rows[0].length;
  const rows = sk.rows.length;
  const cellLand = (cx: number, cy: number) => {
    const ccx = ((cx % cols) + cols) % cols;
    const ccy = cy < 0 ? 0 : cy >= rows ? rows - 1 : cy;
    return isSketchLand(sk.rows[ccy][ccx], sk) ? 1000 : 0;
  };
  for (let y = 0; y < H; y++) {
    // 文字の中心からの位置 (1024 倍)
    const fy = Math.floor(((2 * y + 1) * 512 * rows) / H) - 512;
    const cy0 = Math.floor(fy / 1024);
    const ty = fy - cy0 * 1024;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const fx = Math.floor(((2 * x + 1) * 512 * cols) / W) - 512;
      const cx0 = Math.floor(fx / 1024);
      const tx = fx - cx0 * 1024;
      const a = cellLand(cx0, cy0);
      const b = cellLand(cx0 + 1, cy0);
      const c = cellLand(cx0, cy0 + 1);
      const d = cellLand(cx0 + 1, cy0 + 1);
      const top = a * (1024 - tx) + b * tx;
      const bot = c * (1024 - tx) + d * tx;
      const base = Math.floor((top * (1024 - ty) + bot * ty) / (1024 * 1024)); // 0..1000
      const n1 = fbm(x, y, 32, 4, W, seed + 11) - 512; // ±512
      landness[i] = base + Math.floor((n1 * 900) / 512);
      // 氷: 下書きの氷の文字 (少し揺らす)
      const jx = Math.floor(((fbm(x, y, 16, 2, W, seed + 23) - 512) * cellW) / 512);
      const jy = Math.floor(((fbm(x, y, 16, 2, W, seed + 29) - 512) * (cellH >> 1)) / 512);
      if (sketchAt(sk, x + jx, y + jy, W, H) === sk.legend.ice) ice[i] = 1;
    }
  }
  // 陸の割合が landPermille になるように「しきい」を決める (嵐の帯と氷は数えない)
  const usable = (i: number) => !isStorm(i % W) && !ice[i];
  const shifted = new Int32Array(N);
  for (let i = 0; i < N; i++) shifted[i] = landness[i] + 1000;
  const usableCount = (() => {
    let n = 0;
    for (let i = 0; i < N; i++) if (usable(i)) n++;
    return n;
  })();
  const permilleOfUsable = Math.floor((landPermille * N) / usableCount);
  const thr = quantile(shifted, usable, 3000, permilleOfUsable);
  const land = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (usable(i) && shifted[i] >= thr) land[i] = 1;

  // 2. 整える: 小さな島 (30 マス未満) は海に、小さな湖 (40 マス未満) は陸に
  cleanup(W, H, land, ice, isStorm);

  // 3. 海岸からの距離 (陸の中) と、陸からの距離 (海の中)
  const coastIn = bfsDistance(
    W,
    H,
    (i) => !land[i],
    (i) => land[i] === 1,
    64,
  );
  const coastOut = bfsDistance(
    W,
    H,
    (i) => land[i] === 1,
    (i) => !land[i],
    8,
  );

  // 4. 高さ: 海岸から離れるほど高く + ノイズ (山の筋っぽく、ノイズの尾根を強める)
  const elev = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    if (!land[i]) {
      elev[i] = -coastOut[i];
      continue;
    }
    const x = i % W;
    const y = (i / W) | 0;
    const ridge = 1023 - Math.abs(fbm(x, y, 48, 4, W, seed + 41) - 512) * 2; // 尾根: 0..1023 (512 付近が高い)
    const hills = fbm(x, y, 20, 3, W, seed + 43);
    const inland = Math.min(coastIn[i], 30) * 12;
    elev[i] = Math.floor((ridge * 3 + hills) / 4) + inland;
  }
  const isLand = (i: number) => land[i] === 1;
  const mountainThr = quantile(elev, isLand, 2000, 60); // 陸の上 6% が山
  const hillThr = quantile(elev, isLand, 2000, 180); // 次の 12% が丘

  // 5. 地形
  const terrain = new Uint8Array(N);
  const mark = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const x = i % W;
    const y = (i / W) | 0;
    if (isStorm(x)) {
      terrain[i] = TERRAIN.storm;
      continue;
    }
    if (ice[i] && !land[i]) {
      terrain[i] = TERRAIN.ice;
      continue;
    }
    if (!land[i]) {
      terrain[i] = coastOut[i] <= 3 ? TERRAIN.shallowSea : TERRAIN.deepSea;
      continue;
    }
    const moist = Math.min(1023, fbm(x, y, 40, 3, W, seed + 53) + Math.max(0, 6 - coastIn[i]) * 40);
    const rank = elev[i] >= mountainThr ? 2 : elev[i] >= hillThr ? 1 : 0;
    // 気候の帯の境を揺らす (±12 行くらい)
    const yj = y + Math.floor(((fbm(x, y, 30, 2, W, seed + 59) - 512) * 12) / 512);
    terrain[i] = landTerrain(climateOf(yj < 0 ? 0 : yj >= H ? H - 1 : yj, H), moist, rank);
  }

  // 6. 下書きの文字を揺らして読む (国境が文字の四角にならないように)
  for (let i = 0; i < N; i++) {
    if (!land[i]) continue;
    const x = i % W;
    const y = (i / W) | 0;
    const jx = Math.floor(((fbm(x, y, 24, 3, W, seed + 61) - 512) * Math.floor((cellW * 4) / 5)) / 512);
    const jy = Math.floor(((fbm(x, y, 24, 3, W, seed + 67) - 512) * (cellH >> 1)) / 512);
    let ch = sketchAt(sk, x + jx, y + jy, W, H);
    // 揺らした先が海なら、揺らさずに読む。それも海なら近くの陸の文字を探す (下は nations.ts で補う)
    if (!isSketchLand(ch, sk)) ch = sketchAt(sk, x, y, W, H);
    mark[i] = isSketchLand(ch, sk) ? ch.charCodeAt(0) : 0;
  }

  // 7. 川
  const river = new Uint8Array(N);
  makeRivers(W, H, seed, terrain, elev, land, river);

  return { W, H, terrain, river, elev, mark };
}

function cleanup(
  W: number,
  H: number,
  land: Uint8Array,
  ice: Uint8Array,
  isStorm: (x: number) => boolean,
): void {
  const N = W * H;
  const comp = new Int32Array(N).fill(-1);
  const q = new Int32Array(N);
  for (const target of [1, 0]) {
    comp.fill(-1);
    for (let s = 0; s < N; s++) {
      if (comp[s] >= 0 || land[s] !== target || (target === 0 && (ice[s] || isStorm(s % W)))) continue;
      let qh = 0;
      let qt = 0;
      q[qt++] = s;
      comp[s] = s;
      let touchesOcean = false;
      while (qh < qt) {
        const i = q[qh++];
        for (let d = 0; d < 6; d++) {
          const j = dNeighbor(W, H, i, d);
          if (j < 0) continue;
          if (target === 0 && (ice[j] || isStorm(j % W))) touchesOcean = true;
          if (comp[j] >= 0 || land[j] !== target) continue;
          if (target === 0 && (ice[j] || isStorm(j % W))) continue;
          comp[j] = s;
          q[qt++] = j;
        }
      }
      const small = target === 1 ? qt < 30 : qt < 40 && !touchesOcean;
      if (small) for (let k = 0; k < qt; k++) land[q[k]] = 1 - target;
    }
  }
}

/**
 * 川。まず「海から低い順に陸を満たす」(priority flood) で、どのマスの水がどのとなりへ流れるかを決める。
 * これで窪みがあっても必ず海に着き、谷に沿って曲がる。山・丘から流れの向きをたどって海まで引く。
 * 川は「進んだ向きの左側の辺」に引く (辺がつながって見える)
 */
function makeRivers(
  W: number,
  H: number,
  seed: number,
  terrain: Uint8Array,
  elev: Int32Array,
  land: Uint8Array,
  river: Uint8Array,
): void {
  const N = W * H;
  const flowTo = new Int32Array(N).fill(-1);
  const level = new Int32Array(N);
  const done = new Uint8Array(N);
  const heap = new Heap();
  for (let i = 0; i < N; i++) {
    if (land[i]) continue;
    for (let d = 0; d < 6; d++) {
      const j = dNeighbor(W, H, i, d);
      if (j >= 0 && land[j]) {
        done[i] = 1;
        level[i] = -1;
        heap.push(-1, i);
        break;
      }
    }
  }
  while (heap.size > 0) {
    const cur = heap.pop();
    const lv = heap.lastKey;
    for (let d = 0; d < 6; d++) {
      const j = dNeighbor(W, H, cur, d);
      if (j < 0 || done[j] || !land[j]) continue;
      done[j] = 1;
      flowTo[j] = cur;
      level[j] = elev[j] > lv ? elev[j] : lv;
      heap.push(level[j], j);
    }
  }

  const cand: number[] = [];
  for (let i = 0; i < N; i++)
    if (terrain[i] === TERRAIN.mountain || terrain[i] === TERRAIN.hill) cand.push(i);
  const key = (i: number) => fbmHash(i, seed);
  cand.sort((a, b) => key(a) - key(b) || a - b);
  const sources: number[] = [];
  const target = 200;
  for (const s of cand) {
    if (sources.length >= target * 2) break;
    let ok = true;
    for (const t of sources) if (wrapDist(W, s, t) < 16) ok = false;
    if (ok) sources.push(s);
  }
  const onRiver = new Uint8Array(N);
  let made = 0;
  for (const s of sources) {
    if (made >= target) break;
    const path: number[] = [s];
    let cur = s;
    while (flowTo[cur] >= 0 && path.length < 600) {
      cur = flowTo[cur];
      path.push(cur);
      if (!land[cur] || onRiver[cur]) break;
    }
    if (path.length < 8) continue;
    made++;
    for (let k = 0; k + 1 < path.length; k++) {
      const a = path[k];
      const b = path[k + 1];
      onRiver[a] = 1;
      let dir = -1;
      for (let d = 0; d < 6; d++) if (dNeighbor(W, H, a, d) === b) dir = d;
      if (dir < 0) continue;
      // a の (dir+1) の辺と、b の (dir+2) の辺 (どちらも同じとなり n との辺)
      const n = dNeighbor(W, H, a, (dir + 1) % 6);
      if (n >= 0 && land[a] && land[n]) {
        river[a] |= 1 << ((dir + 1) % 6);
        river[n] |= 1 << ((dir + 4) % 6);
      }
      if (n >= 0 && land[b] && land[n]) {
        river[b] |= 1 << ((dir + 2) % 6);
        river[n] |= 1 << ((dir + 5) % 6);
      }
    }
  }
}

function fbmHash(i: number, seed: number): number {
  let h = Math.imul(i ^ seed, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return (h ^ (h >>> 13)) >>> 0;
}

function wrapDist(W: number, a: number, b: number): number {
  const ax = a % W;
  const ay = (a / W) | 0;
  const bx = b % W;
  const by = (b / W) | 0;
  let dx = Math.abs(ax - bx);
  if (dx > W / 2) dx = W - dx;
  return Math.max(dx, Math.abs(ay - by));
}

/** 一枚の配列 → 区画の地図 */
export function packLayout(d: Dense, columns: number, rows: number): MapLayout {
  const layout = createLayout(columns, rows);
  for (let y = 0; y < d.H; y++)
    for (let x = 0; x < d.W; x++) {
      const i = y * d.W + x;
      const h = hexAt(layout, x, y);
      layout.hex.terrain[h] = d.terrain[i];
      layout.hex.river[h] = d.river[i];
    }
  return layout;
}
