// 世界づくり部: 足していく土地 (帯) を作る。いまは暁の大陸 (帯 1〜3 本目、HISTORY.md 4-2)
// 使い方:  node world/tools/strip.mjs
// 本土の地図 (map.bin.gz) は変えない。帯は別のファイル (world/data/strips/) に、本土と同じ層の並びで 1 本ずつ書く
// 3 本をつなげた 300 × 500 の上で作り、100 列ずつに切る。東西は回り込まない (帯の外は嵐の帯)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fbm, hash3, distPolyline, cx, cy, Heap, encodePNG, hex2rgb } from './lib.mjs';
import { raster } from './render.mjs';
import { buildStage2 } from './stage2.mjs';
import { buildRoads } from './roadlib.mjs';
import { shrinkNations } from './smalllib.mjs';
import * as F from './features.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const WORLD_DIR = path.resolve(here, '..');
const D = F.DAWN, S = D.seed;
const W = 300, H = 500, N = W * H, STRIP = 100;
const T = { DEEP: 0, SHALLOW: 1, PLAIN: 2, FOREST: 3, HILL: 4, MOUNTAIN: 5, MARSH: 6, DESERT: 7, TUNDRA: 8, JUNGLE: 9, ICE: 10, STORM: 11, HIGH: 12 };
const EVEN = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]], ODD = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];
const OPP = [3, 4, 5, 0, 1, 2];
const nb = (i, d) => { const q = i % W, r = (i / W) | 0; const o = (r & 1 ? ODD : EVEN)[d]; const nq = q + o[0], nr = r + o[1]; return nq < 0 || nq >= W || nr < 0 || nr >= H ? -1 : nr * W + nq; };
const ell = (q, r, e) => { const x = (q - e.c[0]) / e.rad[0], y = (r - e.c[1]) / e.rad[1]; const d = x * x + y * y; return d >= 1 ? 0 : 1 - d; };
const SK = (a, b) => D.sketch[Math.max(0, Math.min(24, b))][Math.max(0, Math.min(29, a))];
const isLandCh = (c) => !'~#*'.includes(c);
const nationByCh = Object.fromEntries(D.nations.map((n) => [n.ch, n]));
const zoneByCh = Object.fromEntries(D.zones.map((z) => [z.ch, z]));

// ── 陸と海・持ち主 (本土と同じやり方。ノイズの種だけ別) ──
const terrain = new Uint8Array(N), land = new Uint8Array(N), owner = new Uint8Array(N), zone = new Uint8Array(N);
for (let r = 0; r < H; r++) for (let q = 0; q < W; q++) {
  const i = r * W + q;
  const wx = q + 16 * (fbm(q, r, 45, S + 1, 3) - 0.5) + 8 * (fbm(q, r, 12, S + 2, 2) - 0.5);
  const wy = r + 18 * (fbm(q, r, 45, S + 3, 3) - 0.5) + 8 * (fbm(q, r, 12, S + 4, 2) - 0.5);
  const u = wx / 10 - 0.5, v = wy / 20 - 0.5, i0 = Math.floor(u), j0 = Math.floor(v), fu = u - i0, fv = v - j0;
  const lv = (a, b) => (isLandCh(SK(a, b)) ? 1 : 0);
  let field = lv(i0, j0) * (1 - fu) * (1 - fv) + lv(i0 + 1, j0) * fu * (1 - fv) + lv(i0, j0 + 1) * (1 - fu) * fv + lv(i0 + 1, j0 + 1) * fu * fv;
  field += (fbm(q, r, 26, S + 5, 5) - 0.5) * 0.7 + (fbm(q, r, 7, S + 32, 3) - 0.5) * 0.3;
  const iceN = Math.floor(14 * fbm(q, r, 30, S + 31, 3));
  if (r < 8 + iceN || r >= 492 - iceN) { terrain[i] = T.ICE; continue; }
  // 古い世界の側 (西) の端 10 列は浅い海、反対 (東) の端 10 列は深い海 (MAPGEN 4-1)
  if (q < 10) { terrain[i] = T.SHALLOW; continue; }
  if (q >= W - 10 || field <= 0.62) { terrain[i] = T.DEEP; continue; }
  land[i] = 1;
  const ox = q + 34 * (fbm(q, r, 40, S + 33, 4) - 0.5), oy = r + 34 * (fbm(q, r, 40, S + 35, 4) - 0.5);
  let ch = SK(Math.floor(ox / 10), Math.floor(oy / 20));
  if (!isLandCh(ch)) { let best = 1e9; const ci = Math.floor(ox / 10), cj = Math.floor(oy / 20); for (let b = cj - 2; b <= cj + 2; b++) for (let a = ci - 2; a <= ci + 2; a++) { const c = SK(a, b); if (!isLandCh(c)) continue; const d = (ox - (a + 0.5) * 10) ** 2 + ((oy - (b + 0.5) * 20) * 0.5) ** 2; if (d < best) { best = d; ch = c; } } }
  if (nationByCh[ch]) owner[i] = nationByCh[ch].id; else if (zoneByCh[ch]) zone[i] = zoneByCh[ch].id;
}
// 国の土地は、首都のある帯とその東の帯だけ (首都より先に足す帯にある分は無主地。帯を足したとき首都のない国ができないように)
for (const n of D.nations) { const cs = Math.floor(n.cap[0] / STRIP); for (let i = 0; i < N; i++) if (owner[i] === n.id && Math.floor((i % W) / STRIP) < cs) owner[i] = 0; }
// 海岸からの距離・水からの距離
const coast = new Int16Array(N).fill(-1), wdist = new Int16Array(N).fill(-1);
{ const qu = new Int32Array(N); let h = 0, t = 0; for (let i = 0; i < N; i++) if (!land[i]) { coast[i] = 0; qu[t++] = i; } while (h < t) { const c = qu[h++]; for (let d = 0; d < 6; d++) { const k = nb(c, d); if (k >= 0 && coast[k] === -1) { coast[k] = coast[c] + 1; qu[t++] = k; } } }
  h = 0; t = 0; for (let i = 0; i < N; i++) if (land[i]) { wdist[i] = 0; qu[t++] = i; } while (h < t) { const c = qu[h++]; for (let d = 0; d < 6; d++) { const k = nb(c, d); if (k >= 0 && wdist[k] === -1) { wdist[k] = wdist[c] + 1; qu[t++] = k; } } } }

// ── 高さ・気候・地形 ──
const elev = new Float32Array(N), temp = new Float32Array(N), moist = new Float32Array(N), valley = new Float32Array(N);
const BAND = [[0, 0.95], [10, 0.85], [17, 0.5], [24, 0.18], [32, 0.3], [42, 0.55], [55, 0.66], [70, 0.48], [90, 0.3]];
const band = (lat) => { for (let k = 1; k < BAND.length; k++) if (lat <= BAND[k][0]) { const [a, va] = BAND[k - 1], [b, vb] = BAND[k]; return va + (vb - va) * (lat - a) / (b - a); } return 0.3; };
for (let r = 0; r < H; r++) for (let q = 0; q < W; q++) {
  const i = r * W + q;
  if (!land[i]) { if (terrain[i] === T.DEEP && q < W - 10 && wdist[i] <= 1 + Math.floor(5 * fbm(q, r, 20, S + 27, 2))) terrain[i] = T.SHALLOW; continue; }
  const x = cx(q, r), y = cy(r);
  let e = 0.08 + 0.16 * fbm(q, r, 70, S + 6, 4) + 0.05 * Math.min(1, coast[i] / 30) + Math.max(0, fbm(q, r, 22, S + 7, 4) - 0.6) * 1.1;
  const ridge = 1 - Math.abs(2 * fbm(q, r, 11, S + 8, 3) - 1);
  const rx = x + 10 * (fbm(q, r, 16, S + 23, 2) - 0.5), ry = y + 10 * (fbm(q, r, 16, S + 24, 2) - 0.5);
  let m = 0; for (const rg of D.ranges) { const d = distPolyline(rx, ry, rg.pts), w = rg.w * 1.45; if (d < w) m = Math.max(m, rg.h * (1 - d / w) * (0.45 + 0.55 * ridge)); }
  e += m;
  const vx = x + 14 * (fbm(q, r, 14, S + 25, 3) - 0.5), vy = y + 14 * (fbm(q, r, 14, S + 26, 3) - 0.5);
  let vv = 0; for (const rv of D.rivers) { const d = distPolyline(vx, vy, rv.pts); if (d < 3) vv = Math.max(vv, 1 - d / 3); }
  valley[i] = vv; e *= 1 - 0.35 * vv; if (coast[i] <= 1) e *= 0.85; elev[i] = Math.min(1.25, e);
  const lat = Math.abs(r + 36 * (fbm(q, r, 60, S + 37, 3) - 0.5) - 249.5) / 250 * 90;
  const t = 1 - lat / 90 - 0.3 * Math.max(0, e - 0.2) + (fbm(q, r, 40, S + 14, 3) - 0.5) * 0.2;
  let mo = band(lat) + 0.22 * Math.exp(-coast[i] / 18) - 0.15 * Math.min(1, coast[i] / 120) + (fbm(q, r, 35, S + 9, 4) - 0.5) * 0.6;
  for (const c of D.climate) { const k = ell(q, r, c); if (k > 0) mo += c.moist * Math.min(1, k * 1.8); }
  temp[i] = t; moist[i] = mo;
  terrain[i] = e >= 0.62 ? T.MOUNTAIN : e >= 0.4 ? T.HILL : t < 0.24 ? T.TUNDRA : mo < 0.22 ? T.DESERT : t > 0.72 && mo > 0.68 ? T.JUNGLE : e < 0.15 && mo > 0.62 && fbm(q, r, 8, S + 10, 2) > 0.72 ? T.MARSH : mo > 0.56 || (t < 0.42 && mo > 0.42) ? T.FOREST : T.PLAIN;
}

// ── 川 (本土と同じ: 頂点を低い順にたどり、辺に引く) ──
const NV = N * 2;
const vHexes = (v) => { const i = v >> 1; return v & 1 ? [i, nb(i, 4), nb(i, 5)] : [i, nb(i, 2), nb(i, 1)]; };
function vNeighbors(v) {
  const i = v >> 1, out = [];
  if ((v & 1) === 0) { const nw = nb(i, 2), ne = nb(i, 1); if (nw >= 0) out.push([nw * 2 + 1, i, 2]); if (ne >= 0) out.push([ne * 2 + 1, i, 1]); if (nw >= 0) { const x = nb(nw, 1); if (x >= 0) out.push([x * 2 + 1, nw, 0]); } }
  else { const sw = nb(i, 4), se = nb(i, 5); if (sw >= 0) out.push([sw * 2, i, 4]); if (se >= 0) out.push([se * 2, i, 5]); if (sw >= 0) { const y = nb(sw, 5); if (y >= 0) out.push([y * 2, sw, 0]); } }
  return out;
}
const vWater = (v) => vHexes(v).some((h) => h < 0 || !land[h]);
const rnoise = new Float32Array(N); for (let i = 0; i < N; i++) rnoise[i] = 0.7 * fbm(i % W, (i / W) | 0, 14, S + 15, 3) + 0.3 * fbm(i % W, (i / W) | 0, 4, S + 16, 2);
const vElev = (v) => { let es = 0, vv = 0, rn = 0; for (const h of vHexes(v)) { if (h < 0) continue; es += elev[h]; vv = Math.max(vv, valley[h]); rn += rnoise[h]; } return es / 3 + 0.12 * (rn / 3) - 0.45 * vv; };
const vdist = new Float64Array(NV).fill(Infinity), vpar = new Int32Array(NV).fill(-1);
{ const heap = new Heap(1 << 18); for (let v = 0; v < NV; v++) if (vWater(v)) { vdist[v] = -1; heap.push(-1, v); } let seq = 0;
  while (heap.n) { const v = heap.pop(); const kv = heap.topKey; if (kv > vdist[v]) continue; for (const [v2] of vNeighbors(v)) { if (vdist[v2] !== Infinity) continue; const k2 = Math.max(vElev(v2), kv) + 1e-7 * (++seq % 1000); vdist[v2] = k2; vpar[v2] = v; heap.push(k2, v2); } } }
const river = new Uint8Array(N), riverStr = new Uint8Array(N), vOn = new Uint8Array(NV);
function trace(sv, str, minLen) {
  const p = [sv]; let v = sv; while (!vWater(v) && !vOn[v] && vpar[v] >= 0 && p.length < 3000) { v = vpar[v]; p.push(v); }
  if (p.length - 1 < minLen) return 0; if (str === 1 && p.length - 1 >= 60) str = 2;
  for (let k = 0; k + 1 < p.length; k++) { const e = vNeighbors(p[k]).find((x) => x[0] === p[k + 1]); if (!e) continue; const [, h, d] = e, h2 = nb(h, d); river[h] |= 1 << d; riverStr[h] = Math.max(riverStr[h], str); if (h2 >= 0) { river[h2] |= 1 << OPP[d]; riverStr[h2] = Math.max(riverStr[h2], str); } vOn[p[k]] = 1; }
  return p.length - 1;
}
for (const rv of D.rivers) { const i = rv.pts[0][1] * W + rv.pts[0][0]; if (land[i]) trace(i * 2, 3, 0); }
{ const cand = []; for (let i = 0; i < N; i++) if (land[i] && terrain[i] !== T.DESERT && terrain[i] !== T.TUNDRA && elev[i] >= 0.33 && moist[i] >= 0.42) cand.push([elev[i] * moist[i] * (0.4 + hash3(i, 7, S)), i]);
  cand.sort((a, b) => b[0] - a[0] || a[1] - b[1]); const taken = []; let c = 0;
  for (const [, i] of cand) { if (c >= 45) break; const q = i % W, r = (i / W) | 0; if (taken.some(([a, b]) => Math.abs(a - q) < 14 && Math.abs(b - r) < 14)) continue; taken.push([q, r]); if (trace(i * 2 + 1, 1, 10)) c++; } }

// ── 高山と峠 (本土と同じ割合・決まり。候補地の中には置かない) ──
const pass = new Uint8Array(N), passes = [];
{ const me = []; for (let i = 0; i < N; i++) if (terrain[i] === T.MOUNTAIN) me.push(elev[i]); me.sort((a, b) => a - b);
  const th = me.length ? me[Math.floor(me.length * 0.62)] : 9;
  for (let i = 0; i < N; i++) if (terrain[i] === T.MOUNTAIN && elev[i] >= th && riverStr[i] < 2 && !zone[i]) terrain[i] = T.HIGH;
  for (const rg of D.ranges) {
    const P = rg.pts.map(([q, r]) => [q, cy(r)]); let L = 0; for (let k = 0; k + 1 < P.length; k++) L += Math.hypot(P[k + 1][0] - P[k][0], P[k + 1][1] - P[k][1]);
    const n = Math.max(1, Math.round(L / 30));
    for (let k = 0; k < n; k++) {
      // 稜線の上の点 (長さの割合で) と、そこを横切る短い線
      let t = L * (k + 0.5) / n, s = 0; while (s < P.length - 2 && t > Math.hypot(P[s + 1][0] - P[s][0], P[s + 1][1] - P[s][1])) { t -= Math.hypot(P[s + 1][0] - P[s][0], P[s + 1][1] - P[s][1]); s++; }
      const l = Math.hypot(P[s + 1][0] - P[s][0], P[s + 1][1] - P[s][1]), tx = (P[s + 1][0] - P[s][0]) / l, ty = (P[s + 1][1] - P[s][1]) / l;
      const px = P[s][0] + tx * t, py = P[s][1] + ty * t, half = rg.w * 1.45 + 6;
      const seg = [[px - ty * half, (py + tx * half) / 0.8660254], [px + ty * half, (py - tx * half) / 0.8660254]];
      let made = 0, best = -1, bd = 1e9; const touched = [];
      for (let r = Math.max(0, Math.floor((py - half) / 0.866) - 2); r <= Math.min(H - 1, Math.ceil((py + half) / 0.866) + 2); r++) for (let q = Math.max(0, Math.floor(px - half) - 2); q <= Math.min(W - 1, Math.ceil(px + half) + 2); q++) {
        const i = r * W + q; if (terrain[i] !== T.HIGH && terrain[i] !== T.MOUNTAIN) continue;
        if (distPolyline(cx(q, r), cy(r), seg) > 1.3) continue;
        if (terrain[i] === T.HIGH) { terrain[i] = T.MOUNTAIN; made++; } if (!pass[i]) { pass[i] = 1; touched.push(i); }
        const dc = Math.hypot(cx(q, r) - px, cy(r) - py); if (dc < bd) { bd = dc; best = i; }
      }
      if (!made) { for (const i of touched) pass[i] = 0; continue; }
      passes.push({ name: `${rg.name.replace(/(山地|の背骨|の火山)$/, '')}${n > 1 ? ['西の', '東の', '第3の'][k] || '' : ''}峠`, range: rg.name, q: best % W, r: (best / W) | 0, opened: made, kind: 'range' });
    }
  }
}

// ── 食料・人口・水力・首都と町・資源 ──
const food = new Uint8Array(N), pop = new Uint8Array(N), hydro = new Uint8Array(N), site = new Uint8Array(N), deposit = new Uint8Array(N);
const FOOD = { [T.PLAIN]: 3, [T.FOREST]: 1, [T.HILL]: 1, [T.JUNGLE]: 1 };
const nat = Object.fromEntries(D.nations.map((n) => [n.id, n])), zz = Object.fromEntries(D.zones.map((z) => [z.id, z]));
for (let i = 0; i < N; i++) {
  if (!land[i]) continue; const tt = terrain[i]; let f = FOOD[tt] ?? 0;
  if (river[i] && (tt === T.PLAIN || tt === T.HILL || tt === T.DESERT)) f++; if (temp[i] < 0.28 && f > 0) f--; food[i] = Math.min(3, f);
  if (river[i] && tt !== T.HIGH && (tt === T.HILL || tt === T.MOUNTAIN || elev[i] > 0.33)) hydro[i] = 1;
  const dev = owner[i] ? nat[owner[i]].dev : zone[i] ? zz[zone[i]].dev : 0.1;
  pop[i] = Math.max(0, Math.min(255, Math.round((food[i] + (river[i] ? 1.2 : 0) + (coast[i] <= 2 ? 1 : 0)) * dev * (0.6 + 0.8 * fbm(i % W, (i / W) | 0, 15, S + 11, 3)) * 38)));
}
const sites = [];
const hd = (a, b) => Math.hypot(cx(a % W, (a / W) | 0) - cx(b % W, (b / W) | 0), cy((a / W) | 0) - cy((b / W) | 0));
for (const n of D.nations) {
  let best = -1, bs = -1e9; const [q0, r0] = n.cap;
  for (let r = r0 - 20; r <= r0 + 20; r++) for (let q = q0 - 20; q <= q0 + 20; q++) { if (q < 0 || q >= W || r < 0 || r >= H) continue; const i = r * W + q; if (owner[i] !== n.id || terrain[i] === T.HIGH || Math.floor(q / STRIP) !== Math.floor(q0 / STRIP)) continue; const d = Math.hypot(q - q0, (r - r0) * 0.866); const sc = -d + (d <= 6 ? 3 * (river[i] ? 1 : 0) + 2 * (coast[i] <= 1 ? 1 : 0) : 0); if (sc > bs) { bs = sc; best = i; } }
  if (best < 0) continue; site[best] = 3; sites.push({ kind: 'capital', nation: n.id, name: n.capital, q: best % W, r: (best / W) | 0 });
  const cand = []; for (let i = 0; i < N; i++) if (owner[i] === n.id && terrain[i] !== T.HIGH) cand.push(i); cand.sort((a, b) => pop[b] - pop[a] || a - b);
  const hexes = cand.length, placed = [best]; let c = 0, t = 0; const nC = Math.max(1, Math.round(hexes / 900)), nT = Math.max(2, Math.round(hexes / 350));
  for (const i of cand) { if (c >= nC) break; if (site[i] || placed.some((p) => hd(p, i) < 20)) continue; site[i] = 2; placed.push(i); c++; sites.push({ kind: 'city', nation: n.id, q: i % W, r: (i / W) | 0 }); }
  for (const i of cand) { if (t >= nT) break; if (site[i] || placed.some((p) => hd(p, i) < 9)) continue; site[i] = 1; placed.push(i); t++; sites.push({ kind: 'town', nation: n.id, q: i % W, r: (i / W) | 0 }); }
}
// 町の名前 (北はノルド風、南の島はアルカシ風)。国を小さくしたあとに付ける
function nameSites() { const used = new Set(D.nations.map((n) => n.capital)); for (const st of sites) { if (st.name) continue; const lang = F.NAME_LANGS[st.nation === 26 ? 'arkasi' : 'nordic']; let k = 0, nm; const i = st.r * W + st.q; do { nm = lang.pre[Math.floor(hash3(i, k, S + 50) * lang.pre.length)] + lang.suf[Math.floor(hash3(i, k, S + 51) * lang.suf.length)]; k++; } while ((used.has(nm) || F.NAME_BLOCK.includes(nm)) && k < 40); used.add(nm); st.name = nm; } }
// 資源の産地 (陸の 2.6%。本土と同じ置き方を短くしたもの)
const CODE = { iron: 1, coal: 2, oil: 3, rubber: 4, alu: 5 };
{ let landN = 0; for (let i = 0; i < N; i++) landN += land[i];
  const budget = { iron: 0.008, coal: 0.007, oil: 0.004, rubber: 0.004, alu: 0.003 };
  const all = [];
  for (let i = 0; i < N; i++) { if (!land[i] || terrain[i] === T.HIGH) continue; const q = i % W, r = (i / W) | 0, tt = terrain[i];
    for (const ty of Object.keys(CODE)) { if (ty === 'rubber' && tt !== T.JUNGLE) continue; let w = 0.4; for (const z of D.resources) if (z.type === ty) w += z.w * 0.35 * Math.min(1, ell(q, r, z) * 1.6); if (ty === 'iron' && (tt === T.HILL || tt === T.MOUNTAIN)) w *= 2; if (ty === 'oil' && tt === T.MOUNTAIN) w = 0; all.push({ i, ty, w, p: w * (0.25 + hash3(i, CODE[ty], S + 13)) }); } }
  all.sort((a, b) => b.p - a.p || a.i - b.i);
  const used = {}; const free = (i) => { if (deposit[i]) return false; for (let d = 0; d < 6; d++) { const k = nb(i, d); if (k < 0) continue; if (deposit[k]) return false; for (let e = 0; e < 6; e++) { const k2 = nb(k, e); if (k2 >= 0 && deposit[k2]) return false; } } return true; };
  for (const c of all) { if ((used[c.ty] || 0) >= Math.round(budget[c.ty] * landN)) continue; if (!free(c.i)) continue; used[c.ty] = (used[c.ty] || 0) + 1; deposit[c.i] = CODE[c.ty] | ((c.w > 2.5 ? 3 : c.w > 1 ? 2 : 1) << 3); }
  // 光鉱 (候補地のまわり 15 マスには置かない。隠れた資源)
  const zn = new Uint8Array(N); { let fr = []; for (let i = 0; i < N; i++) if (zone[i]) { zn[i] = 1; fr.push(i); } for (let d = 0; d < 15; d++) { const nx = []; for (const c of fr) for (let k = 0; k < 6; k++) { const m = nb(c, k); if (m >= 0 && !zn[m]) { zn[m] = 1; nx.push(m); } } fr = nx; } }
  for (const lo of D.lightOre) { let best = -1, bd = 1e9; for (let i = 0; i < N; i++) { if (!land[i] || terrain[i] === T.HIGH || deposit[i] || site[i] || zn[i]) continue; const d = Math.hypot((i % W) - lo.at[0], (((i / W) | 0) - lo.at[1]) * 0.866); if (d < bd && d < 40) { bd = d; best = i; } } if (best >= 0) deposit[best] = 6 | (lo.size << 3) | 32; }
}
// 港に向く所
const portOk = new Uint8Array(N); for (let i = 0; i < N; i++) { if (!land[i] || terrain[i] === T.HIGH) continue; for (let d = 0; d < 6; d++) { const k = nb(i, d); if (k >= 0 && (terrain[k] === T.DEEP || terrain[k] === T.SHALLOW)) { portOk[i] = 1; break; } } }

// ── コンピューターの国も小さな国から (ユーザーの決定 11/13 00:3x。本土の gen.mjs 9b と同じ smalllib.mjs) ──
const colony = new Uint8Array(N);
const SMALL = process.env.BIG_NATIONS !== '1';
const capSite = Object.fromEntries(sites.filter((s) => s.kind === 'capital').map((s) => [s.nation, s]));
const small = SMALL
  ? shrinkNations({ W, H, nb, wrap: false, terrain, river, riverStr, hydro, deposit }, { owner, colony, site, sites, nations: D.nations.map((n) => ({ ...n, capHex: [capSite[n.id].q, capSite[n.id].r] })), allowed: (n) => (i) => owner[i] === n.id && land[i] && Math.floor((i % W) / STRIP) >= Math.floor(capSite[n.id].q / STRIP) })
  : null;
nameSites();

// ── 段階 2: はじめの建物・経済の性格・良い港 (本土と同じ stage2.mjs)、はじめの道路・鉄道 (本土と同じ roadlib.mjs) ──
const nationInfo = D.nations.map((n) => ({ ...n, hexes: owner.reduce((a, o) => a + (o === n.id ? 1 : 0), 0), colonyHexes: 0 }));
const st2 = buildStage2({ W, H, T, nb, terrain, land, owner, colony, deposit, hydro, site, sites, pop, food, nations: nationInfo, river, riverStr, plans: small?.plans });
const goodHarbor = st2.goodHarbor;
const flagsG = new Uint8Array(N); for (let i = 0; i < N; i++) flagsG[i] = (hydro[i] << 1) | ((riverStr[i] & 3) << 3) | (portOk[i] << 5) | (goodHarbor[i] << 6) | (pass[i] << 7);
const rd = buildRoads({ W, H, nb, wrap: false, terrain, owner, flags: flagsG, river, sites, nations: nationInfo, extra: small ? st2.startBuildings : [] });

// ── 書き出す (帯 1 本ずつ。層の並びは本土の map.bin.gz と同じ) ──
const LAYERS = ['terrain', 'elevation', 'owner', 'flags', 'zone', 'river', 'deposit', 'population', 'food', 'site'];
const outDir = path.join(WORLD_DIR, 'data', 'strips'); fs.mkdirSync(outDir, { recursive: true });
const strips = [];
for (let k = 0; k < 3; k++) {
  const n = STRIP * H, L = Object.fromEntries(LAYERS.map((x) => [x, new Uint8Array(n)]));
  for (let r = 0; r < H; r++) for (let x = 0; x < STRIP; x++) {
    const i = r * W + k * STRIP + x, j = r * STRIP + x;
    L.terrain[j] = terrain[i]; L.elevation[j] = land[i] ? Math.min(255, Math.round(elev[i] * 200)) : 0; L.owner[j] = owner[i];
    L.flags[j] = flagsG[i]; L.zone[j] = zone[i];
    // 帯の境目の川の辺: となりの帯にまたがる辺もそのまま残す (となりの帯にも反対向きのビットがある)
    L.river[j] = river[i]; L.deposit[j] = deposit[i]; L.population[j] = pop[i]; L.food[j] = food[i]; L.site[j] = site[i];
  }
  const bin = Buffer.concat(LAYERS.map((x) => Buffer.from(L[x].buffer)));
  const file = `dawn_${k + 1}.bin.gz`; fs.writeFileSync(path.join(outDir, file), zlib.gzipSync(bin, { level: 9 }));
  let landN = 0; for (let j = 0; j < n; j++) if (L.terrain[j] >= 2 && L.terrain[j] !== 10 && L.terrain[j] !== 11) landN++;
  const R2 = new Uint8Array(2 * n); for (let r = 0; r < H; r++) for (let x = 0; x < STRIP; x++) { const i = r * W + k * STRIP + x, j = r * STRIP + x; R2[j] = rd.roads[i]; R2[n + j] = rd.rails[i]; }
  const roadsFile = `dawn_${k + 1}_roads.bin.gz`; fs.writeFileSync(path.join(outDir, roadsFile), zlib.gzipSync(Buffer.from(R2.buffer), { level: 9 }));
  strips.push({ n: k + 1, file, width: STRIP, height: H, sha256: crypto.createHash('sha256').update(bin).digest('hex'), landHexes: landN, roadsFile, roadsSha256: crypto.createHash('sha256').update(R2).digest('hex') });
}
const loc = (q, r) => ({ strip: Math.floor(q / STRIP) + 1, q: q % STRIP, r });
const tcount = {}; for (let i = 0; i < N; i++) tcount[terrain[i]] = (tcount[terrain[i]] || 0) + 1;
const dcount = {}; for (let i = 0; i < N; i++) if (deposit[i]) dcount[deposit[i] & 7] = (dcount[deposit[i] & 7] || 0) + 1;
const meta = {
  note: '足していく土地 (帯) — 暁の大陸 (世界づくり部、HISTORY.md 4-2)。帯 1 本 = 横 100 列 × 縦 500 行。層の並び・番号は本土の map_meta.json と同じ (flags は bit0 植民地なし / bit1 水力 / bit3-4 川の太さ / bit5 港に向く / bit6 良い港 / bit7 峠)。帯 1 本目を本土の東の嵐の岸 (列 950 の手前、ハルダの東) に差し込み、2・3 本目をその東に続ける。各帯の q は帯の中の列 0〜99。帯の西の端 10 列は浅い海、東の端 10 列は深い海 (3 本目の東の端だけ。1・2 本目の東の端は次の帯へ続く)',
  name: '暁の大陸', order: ['東の岸', 1, 2, 3], version: 1, seed: S, layers: LAYERS, strips,
  nations: D.nations.map((n) => ({ id: n.id, key: n.key, name: n.name, capital: n.capital, gov: n.gov, color: n.color, persona: n.persona, econ: n.econ, hexes: owner.reduce((a, o) => a + (o === n.id ? 1 : 0), 0) })),
  zones: D.zones.map((z) => ({ id: z.id, name: z.name, danger: z.danger, dev: z.dev, hexes: zone.reduce((a, o) => a + (o === z.id ? 1 : 0), 0) })),
  sites: sites.map((s) => ({ ...s, ...loc(s.q, s.r) })), passes: passes.map((p) => ({ ...p, ...loc(p.q, p.r) })),
  terrain: tcount, deposits: dcount,
};
fs.writeFileSync(path.join(outDir, 'dawn_meta.json'), JSON.stringify(meta, null, 2));
// ── 本土と同じ形のファイル (q は帯の中の列 0〜99、strip = 帯の番号。本土の nations / sites / start_buildings / nation_profiles / roads に合わせた) ──
const stripOf = (q) => Math.floor(q / STRIP) + 1;
const capOf = Object.fromEntries(sites.filter((s) => s.kind === 'capital').map((s) => [s.nation, s]));
const dawnNations = nationInfo.map((n) => ({ id: n.id, key: n.key, name: n.name, capital: n.capital, capitalHex: [capOf[n.id].q % STRIP, capOf[n.id].r], gov: n.gov, color: n.color, hexes: n.hexes, colonyHexes: 0,
  capitalStrip: stripOf(capOf[n.id].q), strips: [1, 2, 3].filter((k) => owner.some((o, i) => o === n.id && stripOf(i % W) === k)),
  hexesByStrip: Object.fromEntries([1, 2, 3].map((k) => [k, owner.reduce((a, o, i) => a + (o === n.id && stripOf(i % W) === k ? 1 : 0), 0)])) }));
fs.writeFileSync(path.join(outDir, 'dawn_nations.json'), JSON.stringify(dawnNations));
fs.writeFileSync(path.join(outDir, 'dawn_sites.json'), JSON.stringify(sites.map((s) => ({ kind: s.kind, nation: s.nation, name: s.name, q: s.q % STRIP, r: s.r, strip: stripOf(s.q) }))));
const localB = st2.startBuildings.map((b) => {
  const o = { nation: b.nation, key: b.key, q: b.q % STRIP, r: b.r, strip: stripOf(b.q) };
  if (b.line) { o.dir = b.dir; o.line = b.line.map(([q, r]) => [q % STRIP, r, stripOf(q)]); }
  if (b.small) o.small = true;
  return o;
});
const crossAir = localB.filter((b) => b.line && b.line.some((x) => x[2] !== b.strip));
fs.writeFileSync(path.join(outDir, 'dawn_start_buildings.json'), JSON.stringify({ _note: '暁の大陸の国のはじめの建物 (世界づくり部 strip.mjs、本土の start_buildings.json と同じ決まり・同じ形)。q は帯の中の列 0〜99、strip = 帯の番号。帯を足すとき、その帯の分だけを置く。空港の line は [q, r, strip]', buildings: localB }));
fs.writeFileSync(path.join(outDir, 'dawn_profiles.json'), JSON.stringify({ _note: '暁の大陸の国の経済の性格・はじめの在庫 (仮)。本土の nation_profiles.json と同じ形。数は国まるごと (帯 2・3 本目を足し終えたとき) の分', profiles: st2.profiles }, null, 2));
fs.writeFileSync(path.join(outDir, 'dawn_roads_meta.json'), JSON.stringify({ note: 'はじめの道路・鉄道 (本土の roads.bin.gz と同じ形・同じ決まり)。帯ごとに dawn_N_roads.bin.gz: 2 層 (roads・rails) × 100 × 500 バイト、並びは 行 × 100 + 帯の中の列。下 6 ビット = その向きの辺に道。帯の境目をまたぐ辺は、両側の帯に反対向きの印がある (となりの帯がまだないあいだは、片側だけの印になる)', layers: ['roads', 'rails'], totals: { roadEdges: rd.roadEdges, railEdges: rd.railEdges }, nations: rd.perNation, routes: rd.routes, problems: rd.problems }, null, 1));


// ── 絵 (3 本をつなげた地形の絵。国の色をうすく重ねる) ──
const C = (h) => hex2rgb(h), mix = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);
const P = { 0: C('#22415a'), 1: C('#31607e'), 2: C('#a4b77b'), 3: C('#6a8c58'), 4: C('#98a172'), 5: C('#8b8075'), 6: C('#6f8f80'), 7: C('#e2cb93'), 8: C('#aeb1a3'), 9: C('#3e6e44'), 10: C('#e9eef1'), 12: C('#e9e6e0') };
const sc = 4;
const img = raster(sc, 0, 0, W, H, W, H, (i, dx, dy) => {
  let c = P[terrain[i]] || [255, 0, 255];
  if (terrain[i] === T.FOREST && temp[i] < 0.45) c = C('#567562');
  if (land[i] && owner[i]) c = mix(c, C(nat[owner[i]].color), 0.35);
  if (land[i] && zone[i]) c = mix(c, C('#f4e6bd'), 0.45);
  if (pass[i]) c = mix(c, C('#e0a23a'), 0.7);
  if (river[i]) for (let d = 0; d < 6; d++) if (river[i] & (1 << d)) { const nv = [[1, 0], [0.5, -0.866], [-0.5, -0.866], [-1, 0], [-0.5, 0.866], [0.5, 0.866]][d]; if (sc / 2 - (dx * nv[0] + dy * nv[1]) < (riverStr[i] >= 3 ? 0.9 : 0.5)) { c = C('#4f86b0'); break; } }
  for (const [arr, col] of [[rd.roads, C('#8a5a2b')], [rd.rails, [20, 20, 20]]]) if (arr[i]) for (let d = 0; d < 6; d++) if (arr[i] & (1 << d)) { const nv = [[1, 0], [0.5, -0.866], [-0.5, -0.866], [-1, 0], [-0.5, 0.866], [0.5, 0.866]][d]; const t = dx * nv[0] + dy * nv[1]; if (t >= -0.3 && t <= sc * 0.87 && Math.abs(-dx * nv[1] + dy * nv[0]) < 0.55) c = col; }
  if (site[i] && Math.hypot(dx, dy) < sc * 0.45) c = site[i] === 3 ? [250, 250, 250] : [30, 30, 30];
  if (deposit[i] && Math.hypot(dx, dy) < 1.2) c = { 1: C('#c0392b'), 2: C('#2f2f2f'), 3: C('#7d3c98'), 4: C('#1e8449'), 5: C('#2471a3'), 6: C('#d4a017') }[deposit[i] & 7];
  return c;
});
// 帯の境目に細い線
for (let y = 0; y < img.height; y++) for (const b of [STRIP, 2 * STRIP]) { const x = Math.round(b * sc); const o = (y * img.width + x) * 3; if (y % 6 < 3) { img.buf[o] = 255; img.buf[o + 1] = 255; img.buf[o + 2] = 255; } }
fs.writeFileSync(path.join(WORLD_DIR, 'preview', 'strip_dawn.png'), encodePNG(img.width, img.height, img.buf));
console.log('暁の大陸', JSON.stringify(strips.map((s) => [s.file, s.landHexes, s.sha256.slice(0, 8)])), '国', JSON.stringify(meta.nations.map((n) => [n.name, n.hexes])), '候補地', JSON.stringify(meta.zones.map((z) => [z.name, z.hexes])), '峠', passes.length, '町', sites.length, '高山', tcount[T.HIGH] || 0, '産地', JSON.stringify(dcount));
console.log('はじめの建物', localB.length, '帯をまたぐ空港', crossAir.length, '道路', rd.roadEdges, '鉄道', rd.railEdges, JSON.stringify(rd.perNation.map((p) => [p.name, p.sites, p.linkedToCapital, p.separateNets])), rd.problems.join(' / '), JSON.stringify(dawnNations.map((n) => [n.name, n.capitalStrip, n.hexesByStrip])), JSON.stringify(st2.profiles.map((p) => [p.name, p.buildings, p.dailyFromBuildings.power, p.dailyFromBuildings.money])));
