// 世界づくり部: 地図づくりの小道具 (六角形・乱数・ノイズ・PNG)。外のライブラリは使わない
import zlib from 'node:zlib';

export const W = 1000, H = 500;
export const idx = (q, r) => r * W + q;

// ── 六角形 (先がとがった向き・odd-r: 奇数の行が半マス右) ──
// 向き: 0 東 / 1 北東 / 2 北西 / 3 西 / 4 南西 / 5 南東
const EVEN = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]];
const ODD = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];
export function nb(i, d) {
  const q = i % W, r = (i / W) | 0;
  const o = (r & 1 ? ODD : EVEN)[d];
  const nr = r + o[1];
  if (nr < 0 || nr >= H) return -1;
  const nq = (q + o[0] + W) % W; // 東西はつながる (設計部 Q3 の案)
  return nr * W + nq;
}
export const OPP = [3, 4, 5, 0, 1, 2];
// マスの中心 (単位: マスの幅)
export const cx = (q, r) => q + 0.5 * (r & 1);
export const cy = (r) => r * 0.8660254;

// 東西の回り込みを考えた列の差
export const dq = (a, b) => { let d = a - b; if (d > W / 2) d -= W; if (d < -W / 2) d += W; return d; };

// 楕円の中にどれだけ入っているか (中心 1 → 縁 0)
export function ellipse(q, r, e) {
  const x = dq(q, e.c[0]) / e.rad[0], y = (r - e.c[1]) / e.rad[1];
  const d = x * x + y * y;
  return d >= 1 ? 0 : 1 - d;
}

// 点から折れ線までの距離 (単位: マスの幅)
export function distPolyline(x, y, pts) {
  let best = 1e9;
  for (let k = 0; k + 1 < pts.length; k++) {
    const ax = pts[k][0], ay = cy(pts[k][1]), bx = pts[k + 1][0], by = cy(pts[k + 1][1]);
    let px = x;
    // 東西の回り込み
    if (px - ax > W / 2) px -= W; if (ax - px > W / 2) px += W;
    const vx = bx - ax, vy = by - ay, wx = px - ax, wy = y - ay;
    const t = Math.max(0, Math.min(1, (vx * wx + vy * wy) / (vx * vx + vy * vy || 1)));
    const ex = wx - t * vx, ey = wy - t * vy;
    const d = Math.sqrt(ex * ex + ey * ey);
    if (d < best) best = d;
  }
  return best;
}

// ── 種つきの乱数とノイズ (Math.random は使わない) ──
export function hash3(a, b, c) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const smooth = (t) => t * t * (3 - 2 * t);
const mod = (a, m) => ((a % m) + m) % m;
// 横方向に周期 P のなめらかなノイズ (0〜1)
export function vnoise(x, y, seed, P = 1 << 30) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = smooth(x - x0), fy = smooth(y - y0);
  const xa = mod(x0, P), xb = mod(x0 + 1, P);
  const a = hash3(xa, y0, seed), b = hash3(xb, y0, seed), c = hash3(xa, y0 + 1, seed), d = hash3(xb, y0 + 1, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
// 何段も重ねたノイズ (0〜1)。東西をつなぐので横は世界 1 周で切れ目なし
export function fbm(q, r, scale, seed, oct = 4) {
  let s = 0, amp = 1, tot = 0;
  for (let o = 0; o < oct; o++) {
    const f = (1 / scale) * (1 << o);
    const P = Math.max(1, Math.round(W * f));
    s += amp * vnoise(q * P / W, r * f, seed + o * 101, P);
    tot += amp; amp *= 0.5;
  }
  return s / tot;
}

// ── 小さな最小ヒープ ──
export class Heap {
  constructor(n) { this.k = new Float64Array(n); this.v = new Int32Array(n); this.n = 0; }
  push(key, val) {
    if (this.n >= this.k.length) { const k = new Float64Array(this.k.length * 2); k.set(this.k); this.k = k; const v = new Int32Array(this.v.length * 2); v.set(this.v); this.v = v; }
    let i = this.n++; const K = this.k, V = this.v;
    while (i > 0) { const p = (i - 1) >> 1; if (K[p] <= key) break; K[i] = K[p]; V[i] = V[p]; i = p; }
    K[i] = key; V[i] = val;
  }
  pop() {
    const K = this.k, V = this.v, topK = K[0], topV = V[0];
    const lk = K[--this.n], lv = V[this.n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1; if (c >= this.n) break;
      if (c + 1 < this.n && K[c + 1] < K[c]) c++;
      if (K[c] >= lk) break;
      K[i] = K[c]; V[i] = V[c]; i = c;
    }
    K[i] = lk; V[i] = lv;
    this.topKey = topK; return topV;
  }
}

// ── PNG (RGB) を書く ──
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
function crc32(buf) { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
export function encodePNG(width, height, rgb) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    rgb.copy ? rgb.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3)
             : raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
export const hex2rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
