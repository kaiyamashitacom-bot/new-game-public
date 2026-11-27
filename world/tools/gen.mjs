// 世界づくり部: 下書き (sketch.txt + features.mjs) から 1000 × 500 の六角形地図を作る
// 使い方:  node world/tools/gen.mjs
// 出力:    world/data/ (地図データ) と world/preview/ (プレビュー画像と見る用のページ)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import * as L from './lib.mjs';
import * as F from './features.mjs';
import { renderAll } from './render.mjs';
import { writeGeography } from './describe.mjs';
import { buildStage2 } from './stage2.mjs';
import { shrinkNations, SMALL_RULES } from './smalllib.mjs';

const { W, H, nb, OPP, fbm, hash3, ellipse, distPolyline, cx, cy } = L;
const N = W * H;
const S = F.SEED;
const here = path.dirname(fileURLToPath(import.meta.url));
const WORLD_DIR = path.resolve(here, '..');
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

// 地形の番号 (GAME_RULES 2 章の 10 種 + 氷原 + 嵐の帯)
export const T = { DEEP: 0, SHALLOW: 1, PLAIN: 2, FOREST: 3, HILL: 4, MOUNTAIN: 5, MARSH: 6, DESERT: 7, TUNDRA: 8, JUNGLE: 9, ICE: 10, STORM: 11, HIGH: 12 };
const isWaterT = (t) => t === T.DEEP || t === T.SHALLOW || t === T.STORM || t === T.ICE;

// ── 1. 下書きを読む ──
const sketch = fs.readFileSync(path.join(here, 'sketch.txt'), 'utf8').split('\n').filter((l) => l.length >= 100);
if (sketch.length !== 25) throw new Error('sketch.txt は 25 行 × 100 文字');
const SK = (cxI, cyI) => sketch[Math.max(0, Math.min(24, cyI))][((cxI % 100) + 100) % 100];
const isLandCh = (c) => !'~#*'.includes(c);

const nationByCh = Object.fromEntries(F.NATIONS.map((n) => [n.ch, n]));
const nationById = Object.fromEntries(F.NATIONS.map((n) => [n.id, n]));

// ── 2. 陸と海・持ち主 (下書きをゆがめて読む) ──
const terrain = new Uint8Array(N);
const land = new Uint8Array(N);
const owner = new Uint8Array(N);
const colony = new Uint8Array(N);
const zone = new Uint8Array(N);
const ice = new Uint8Array(N);
const LAND_TH = +(process.env.LAND_TH || 0.62);
// 楕円の決めごと (高原・気候・資源) は少しゆがめて読む (形が楕円に見えないように)
const fw = (q, r) => [q + 24 * (fbm(q, r, 30, S + 21, 3) - 0.5), r + 20 * (fbm(q, r, 30, S + 22, 3) - 0.5)];
const ellW = (q, r, e) => { const [a, b] = fw(q, r); return ellipse(a, b, e); };

for (let r = 0; r < H; r++) for (let q = 0; q < W; q++) {
  const i = r * W + q;
  if (q < 50 || q >= 950) { terrain[i] = T.STORM; continue; }
  const wx = q + 16 * (fbm(q, r, 45, S + 1, 3) - 0.5) + 8 * (fbm(q, r, 12, S + 2, 2) - 0.5);
  const wy = r + 18 * (fbm(q, r, 45, S + 3, 3) - 0.5) + 8 * (fbm(q, r, 12, S + 4, 2) - 0.5);
  // 陸らしさ: 下書きの文字の中心どうしを補間 + ノイズ
  const u = wx / 10 - 0.5, v = wy / 20 - 0.5;
  const i0 = Math.floor(u), j0 = Math.floor(v), fu = u - i0, fv = v - j0;
  const lv = (a, b) => (isLandCh(SK(a, b)) ? 1 : 0);
  let field = lv(i0, j0) * (1 - fu) * (1 - fv) + lv(i0 + 1, j0) * fu * (1 - fv) + lv(i0, j0 + 1) * (1 - fu) * fv + lv(i0 + 1, j0 + 1) * fu * fv;
  field += (fbm(q, r, 26, S + 5, 5) - 0.5) * 0.7 + (fbm(q, r, 7, S + 32, 3) - 0.5) * 0.3;
  for (const st of F.STRAITS) if (distPolyline(cx(q, r), cy(r), st.pts) < st.w) field = 0;
  for (const sea of F.SEAS) if (ellW(q, r, sea) > 0) field = 0;
  const chHere = SK(Math.floor(wx / 10), Math.floor(wy / 20));
  const iceN = Math.floor(14 * fbm(q, r, 30, S + 31, 3));
  if (r < 8 + iceN || r >= 492 - iceN) { ice[i] = 1; terrain[i] = T.ICE; continue; }
  if (field <= LAND_TH) { terrain[i] = T.DEEP; continue; }
  land[i] = 1;
  // 持ち主: ゆがめた位置の文字。海の文字なら近くの陸の文字
  const ox = q + 34 * (fbm(q, r, 40, S + 33, 4) - 0.5) + 10 * (fbm(q, r, 9, S + 34, 2) - 0.5);
  const oy = r + 34 * (fbm(q, r, 40, S + 35, 4) - 0.5) + 10 * (fbm(q, r, 9, S + 36, 2) - 0.5);
  let ch = SK(Math.floor(ox / 10), Math.floor(oy / 20));
  if (!isLandCh(ch)) {
    let best = 1e9;
    const ci = Math.floor(ox / 10), cj = Math.floor(oy / 20);
    for (let b = cj - 2; b <= cj + 2; b++) for (let a = ci - 2; a <= ci + 2; a++) {
      const c = SK(a, b); if (!isLandCh(c)) continue;
      const dx = ox - (a + 0.5) * 10, dy = (oy - (b + 0.5) * 20) * 0.5;
      const d = dx * dx + dy * dy; if (d < best) { best = d; ch = c; }
    }
  }
  if (nationByCh[ch]) owner[i] = nationByCh[ch].id;
  else if (F.COLONIES[ch]) { owner[i] = F.COLONIES[ch]; colony[i] = 1; }
  else if (/[0-9]/.test(ch)) zone[i] = ch === '0' ? 10 : +ch;
}
log('陸と海');

// ── 3. 小さな島と小さな水たまりを整える ──
function components(pred) {
  const comp = new Int32Array(N).fill(-1); const sizes = [];
  const stack = new Int32Array(N);
  for (let s = 0; s < N; s++) {
    if (comp[s] !== -1 || !pred(s)) continue;
    const id = sizes.length; let n = 0, sp = 0; stack[sp++] = s; comp[s] = id;
    while (sp) { const c = stack[--sp]; n++; for (let d = 0; d < 6; d++) { const k = nb(c, d); if (k >= 0 && comp[k] === -1 && pred(k)) { comp[k] = id; stack[sp++] = k; } } }
    sizes.push(n);
  }
  return { comp, sizes };
}
{
  const lc = components((i) => land[i] === 1);
  for (let i = 0; i < N; i++) if (land[i] && lc.sizes[lc.comp[i]] < 12) { land[i] = 0; owner[i] = 0; zone[i] = 0; colony[i] = 0; terrain[i] = T.DEEP; }
  const wc = components((i) => !land[i] && terrain[i] !== T.STORM);
  const lake = new Uint8Array(N);
  let big = 0; for (let k = 0; k < wc.sizes.length; k++) if (wc.sizes[k] > wc.sizes[big]) big = k;
  for (let i = 0; i < N; i++) {
    if (land[i] || terrain[i] === T.STORM || ice[i]) continue;
    const sz = wc.sizes[wc.comp[i]];
    if (wc.comp[i] === big) continue;
    if (sz < 60) {
      // まわりの陸の持ち主を引き継いで陸にする
      land[i] = 1;
      for (let d = 0; d < 6; d++) { const k = nb(i, d); if (k >= 0 && land[k] && (owner[k] || zone[k])) { owner[i] = owner[k]; colony[i] = colony[k]; zone[i] = zone[k]; break; } }
    } else lake[i] = 1;
  }
  globalThis.__lake = lake;
}
const lake = globalThis.__lake;
log('島と湖');

// 持ち主の上書き (飛び地など)
for (const o of F.OWNER_OVERRIDES) for (let i = 0; i < N; i++) {
  if (!land[i]) continue;
  if (ellipse(i % W, (i / W) | 0, o) > 0) { owner[i] = o.owner; colony[i] = 0; zone[i] = 0; }
}
// ── 4. 海岸からの距離 ──
const coast = new Int16Array(N).fill(-1);
const waterDist = new Int16Array(N).fill(-1);
{
  const qu = new Int32Array(N); let h = 0, t = 0;
  for (let i = 0; i < N; i++) if (!land[i]) { coast[i] = 0; qu[t++] = i; }
  while (h < t) { const c = qu[h++]; for (let d = 0; d < 6; d++) { const k = nb(c, d); if (k >= 0 && coast[k] === -1) { coast[k] = coast[c] + 1; qu[t++] = k; } } }
  h = 0; t = 0;
  for (let i = 0; i < N; i++) if (land[i]) { waterDist[i] = 0; qu[t++] = i; }
  while (h < t) { const c = qu[h++]; for (let d = 0; d < 6; d++) { const k = nb(c, d); if (k >= 0 && waterDist[k] === -1) { waterDist[k] = waterDist[c] + 1; qu[t++] = k; } } }
}
log('海岸からの距離');

// ── 5. 高さ ──
const elev = new Float32Array(N);
const valley = new Float32Array(N);
for (let r = 0; r < H; r++) for (let q = 0; q < W; q++) {
  const i = r * W + q;
  if (!land[i]) continue;
  const x = cx(q, r), y = cy(r);
  let e = 0.08 + 0.16 * fbm(q, r, 70, S + 6, 4) + 0.05 * Math.min(1, coast[i] / 30);
  e += Math.max(0, fbm(q, r, 22, S + 7, 4) - 0.6) * 1.1;
  for (const p of F.PLATEAUS) { const k = ellW(q, r, p); if (k > 0) e += p.add * Math.min(1, k * 2.2); }
  let m = 0;
  const ridge = 1 - Math.abs(2 * fbm(q, r, 11, S + 8, 3) - 1);
  const rx = x + 10 * (fbm(q, r, 16, S + 23, 2) - 0.5), ry = y + 10 * (fbm(q, r, 16, S + 24, 2) - 0.5);
  for (const rg of F.RANGES) {
    const d = distPolyline(rx, ry, rg.pts);
    const w = rg.w * 1.45;
    if (d < w) { const k = rg.h * Math.pow(1 - d / w, 1.0) * (0.45 + 0.55 * ridge); if (k > m) m = k; }
  }
  e += m;
  let vv = 0;
  const vx = x + 14 * (fbm(q, r, 14, S + 25, 3) - 0.5), vy = y + 14 * (fbm(q, r, 14, S + 26, 3) - 0.5);
  for (const rv of F.RIVERS) { const d = distPolyline(vx, vy, rv.pts); if (d < 3) vv = Math.max(vv, 1 - d / 3); }
  valley[i] = vv;
  e *= 1 - 0.35 * vv;
  if (coast[i] <= 1) e *= 0.85;
  elev[i] = Math.min(1.25, e);
}
log('高さ');

// ── 6. 気候と地形 ──
const BAND = [[0, 0.95], [10, 0.85], [17, 0.5], [24, 0.18], [32, 0.3], [42, 0.55], [55, 0.66], [70, 0.48], [90, 0.3]];
const band = (lat) => { for (let k = 1; k < BAND.length; k++) if (lat <= BAND[k][0]) { const [a, va] = BAND[k - 1], [b, vb] = BAND[k]; return va + (vb - va) * (lat - a) / (b - a); } return 0.3; };
const temp = new Float32Array(N), moist = new Float32Array(N);
for (let r = 0; r < H; r++) for (let q = 0; q < W; q++) {
  const i = r * W + q;
  if (!land[i]) {
    if (terrain[i] === T.DEEP && !ice[i]) terrain[i] = lake[i] || waterDist[i] <= 1 + Math.floor(5 * fbm(q, r, 20, S + 27, 2)) ? T.SHALLOW : T.DEEP;
    continue;
  }
  // 気候の帯がまっすぐにならないよう、緯度をゆらす
  const lat = Math.abs(r + 36 * (fbm(q, r, 60, S + 37, 3) - 0.5) - 249.5) / 250 * 90;
  const e = elev[i];
  const t = 1 - lat / 90 - 0.3 * Math.max(0, e - 0.2) + (fbm(q, r, 40, S + 14, 3) - 0.5) * 0.2;
  let m = band(lat) + 0.22 * Math.exp(-coast[i] / 18) - 0.15 * Math.min(1, coast[i] / 120) + (fbm(q, r, 35, S + 9, 4) - 0.5) * 0.6;
  for (const c of F.CLIMATE) { const k = ellW(q, r, c); if (k > 0) m += c.moist * Math.min(1, k * 1.8); }
  let marshZ = 0; for (const z of F.MARSHES) marshZ = Math.max(marshZ, ellW(q, r, z));
  temp[i] = t; moist[i] = m;
  let tt;
  if (e >= 0.62) tt = T.MOUNTAIN;
  else if (e >= 0.40) tt = T.HILL;
  else if (t < 0.24) tt = T.TUNDRA;
  else if (marshZ > 0.2 && fbm(q, r, 6, S + 12, 2) > 0.38) tt = T.MARSH;
  else if (m < 0.22) tt = T.DESERT;
  else if (t > 0.72 && m > 0.68) tt = T.JUNGLE;
  else if (e < 0.15 && m > 0.62 && fbm(q, r, 8, S + 10, 2) > 0.72) tt = T.MARSH;
  else if (m > 0.56 || (t < 0.42 && m > 0.42)) tt = T.FOREST;
  else tt = T.PLAIN;
  terrain[i] = tt;
}
log('地形');

// ── 7. 川 (マスとマスの辺に引く。頂点をたどって海へ) ──
// 頂点 v = マス × 2 + (0: 上の角 / 1: 下の角)
const NV = N * 2;
function vHexes(v) { const i = v >> 1; return v & 1 ? [i, nb(i, 4), nb(i, 5)] : [i, nb(i, 2), nb(i, 1)]; }
// となりの頂点と、その辺がどのマスのどの向きの辺か
function vNeighbors(v) {
  const i = v >> 1, out = [];
  if ((v & 1) === 0) {
    const nw = nb(i, 2), ne = nb(i, 1);
    if (nw >= 0) out.push([nw * 2 + 1, i, 2]);
    if (ne >= 0) out.push([ne * 2 + 1, i, 1]);
    if (nw >= 0) { const x = nb(nw, 1); if (x >= 0) out.push([x * 2 + 1, nw, 0]); }
  } else {
    const sw = nb(i, 4), se = nb(i, 5);
    if (sw >= 0) out.push([sw * 2, i, 4]);
    if (se >= 0) out.push([se * 2, i, 5]);
    if (sw >= 0) { const y = nb(sw, 5); if (y >= 0) out.push([y * 2, sw, 0]); }
  }
  return out;
}
const vWater = (v) => vHexes(v).some((h) => h < 0 || !land[h]);
// 川の流れ: 海から「低い順」に広げる (priority-flood)。平地では小さなノイズで蛇行させる
const rnoise = new Float32Array(N);
for (let i = 0; i < N; i++) { const q = i % W, r = (i / W) | 0; rnoise[i] = 0.7 * fbm(q, r, 14, S + 15, 3) + 0.3 * fbm(q, r, 4, S + 16, 2); }
const vElev = (v) => { let es = 0, vv = 0, rn = 0; for (const h of vHexes(v)) { if (h < 0) continue; es += elev[h]; vv = Math.max(vv, valley[h]); rn += rnoise[h]; } return es / 3 + 0.12 * (rn / 3) - 0.45 * vv; };
const vdist = new Float64Array(NV).fill(Infinity);
const vpar = new Int32Array(NV).fill(-1);
{
  const heap = new L.Heap(1 << 20);
  for (let v = 0; v < NV; v++) if (vWater(v)) { vdist[v] = -1; heap.push(-1, v); }
  let seq = 0;
  while (heap.n) {
    const v = heap.pop(); const kv = heap.topKey;
    if (kv > vdist[v]) continue;
    for (const [v2] of vNeighbors(v)) {
      if (vdist[v2] !== Infinity) continue;
      const k2 = Math.max(vElev(v2), kv) + 1e-7 * (++seq % 1000);
      vdist[v2] = k2; vpar[v2] = v; heap.push(k2, v2);
    }
  }
}
const river = new Uint8Array(N);      // 6 辺それぞれに川があるか (6 ビット)
const riverStr = new Uint8Array(N);   // 川の太さ 1〜3 (絵のため)
const vOnRiver = new Uint8Array(NV);
const riverList = [];
function traceRiver(startV, strength, minLen, name) {
  const path = [startV]; let v = startV;
  while (!vWater(v) && !vOnRiver[v] && vpar[v] >= 0 && path.length < 3000) { v = vpar[v]; path.push(v); }
  if (path.length - 1 < minLen) return 0;
  // 自動の川のうち長いもの (60 辺以上) は中くらいの川 (太さ 2。設計部 D3)
  if (strength === 1 && path.length - 1 >= 60) strength = 2;
  for (let k = 0; k + 1 < path.length; k++) {
    const a = path[k], b = path[k + 1];
    const e = vNeighbors(a).find((x) => x[0] === b); if (!e) continue;
    const [, h, d] = e; const h2 = nb(h, d);
    river[h] |= 1 << d; riverStr[h] = Math.max(riverStr[h], strength);
    if (h2 >= 0) { river[h2] |= 1 << OPP[d]; riverStr[h2] = Math.max(riverStr[h2], strength); }
    vOnRiver[a] = 1;
  }
  riverList.push({ name, len: path.length - 1, strength });
  return path.length - 1;
}
const hexAt = (q, r) => r * W + ((q % W) + W) % W;
for (const rv of F.RIVERS) {
  const [q, r] = rv.pts[0]; let i = hexAt(q, r);
  if (!land[i]) { log('川の源が海:', rv.name); continue; }
  traceRiver(i * 2, 3, 0, rv.name);
}
{
  const cand = [];
  for (let i = 0; i < N; i++) {
    if (!land[i] || terrain[i] === T.DESERT || terrain[i] === T.TUNDRA) continue;
    if (elev[i] < 0.33 || moist[i] < 0.42) continue;
    cand.push([elev[i] * moist[i] * (0.4 + hash3(i, 7, S)), i]);
  }
  cand.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const taken = []; let count = 0;
  for (const [, i] of cand) {
    if (count >= 320) break;
    const q = i % W, r = (i / W) | 0;
    if (taken.some(([a, b]) => Math.abs(L.dq(a, q)) < 14 && Math.abs(b - r) < 14)) continue;
    taken.push([q, r]);
    if (traceRiver(i * 2 + 1, 1, 10, null)) count++;
  }
}
log('川', riverList.length, '本');

// ── 7b. 高山 (登れない山。陸の部隊は入れない) と峠 ──
// 山のマスのうち高い方の約 4 割を高山にし、山脈ごとに峠 (通れる山のマス) を開ける。大きな川の谷 (太さ 2 以上) は高山にしない
const HIGH_SHARE = +(process.env.HIGH_SHARE || 0.38);
const pass = new Uint8Array(N);
const passes = [];
const preAdj = new Set();
{
  const me = []; for (let i = 0; i < N; i++) if (terrain[i] === T.MOUNTAIN) me.push(elev[i]);
  me.sort((a, b) => a - b);
  const th = me[Math.floor(me.length * (1 - HIGH_SHARE))];
  // 高山を足す前に、陸でとなりだった国の組を覚えておく (設計部の決まり ②)
  for (let i = 0; i < N; i++) { if (!land[i] || !owner[i]) continue; for (let d = 0; d < 3; d++) { const k = nb(i, d); if (k >= 0 && land[k] && owner[k] && owner[k] !== owner[i]) preAdj.add(Math.min(owner[i], owner[k]) * 100 + Math.max(owner[i], owner[k])); } }
  // 建国の候補地の中には高山を置かない (60 マスの領土がとれるように)
  for (let i = 0; i < N; i++) if (terrain[i] === T.MOUNTAIN && elev[i] >= th && riverStr[i] < 2 && !zone[i]) terrain[i] = T.HIGH;
  // ぽつんとした小さな高山 (4 マス未満) は普通の山に戻す
  const hc = components((i) => terrain[i] === T.HIGH);
  for (let i = 0; i < N; i++) if (terrain[i] === T.HIGH && hc.sizes[hc.comp[i]] < 4) terrain[i] = T.MOUNTAIN;
  // 山脈ごとの峠: 稜線の長さ 45 マスごとに 1 つ (少なくとも 1 つ)。稜線を横切る幅 3 マスほどの道
  for (const rg of F.RANGES) {
    if (rg.h < 0.75) continue;
    const P = rg.pts.map(([q, r]) => [q, cy(r)]);
    const segL = []; let Ltot = 0;
    for (let k = 0; k + 1 < P.length; k++) { const l = Math.hypot(P[k + 1][0] - P[k][0], P[k + 1][1] - P[k][1]); segL.push(l); Ltot += l; }
    const n = Math.max(1, Math.round(Ltot / 30)); // 30 マスごとに 1 つ (設計部の決まり ③)
    const ew = Math.abs(P[P.length - 1][0] - P[0][0]) >= Math.abs(P[P.length - 1][1] - P[0][1]);
    const LAB = n > 5 ? Array.from({ length: n }, (_, k) => `第${k + 1}の`) : { 1: [''], 2: ew ? ['西の', '東の'] : ['北の', '南の'], 3: ew ? ['西の', '中の', '東の'] : ['北の', '中の', '南の'], 4: ew ? ['西の', '中西の', '中東の', '東の'] : ['北の', '中北の', '中南の', '南の'], 5: ew ? ['西の', '中西の', '中の', '中東の', '東の'] : ['北の', '中北の', '中の', '中南の', '南の'] }[n];
    const base = rg.name.replace(/(山脈|山地|の峰|の山|の丘|の背骨|丘陵)$/, '');
    for (let k = 0; k < n; k++) {
      let t = Ltot * (k + 0.5) / n, sI = 0; while (sI < segL.length - 1 && t > segL[sI]) { t -= segL[sI]; sI++; }
      const [ax, ay] = P[sI], [bx, by] = P[sI + 1]; const f = t / segL[sI];
      const px = ax + (bx - ax) * f, py = ay + (by - ay) * f;
      const tx = (bx - ax) / segL[sI], ty = (by - ay) / segL[sI];
      const half = rg.w * 1.45 + 6;
      const seg = [[px - ty * half, (py + tx * half) / 0.8660254], [px + ty * half, (py - tx * half) / 0.8660254]];
      let made = 0, best = -1, bd = 1e9; const touched = [];
      const r0 = Math.floor((py - half) / 0.8660254) - 2, r1 = Math.ceil((py + half) / 0.8660254) + 2;
      for (let r = Math.max(0, r0); r <= Math.min(H - 1, r1); r++) for (let q = Math.floor(px - half) - 2; q <= Math.ceil(px + half) + 2; q++) {
        const i = hexAt(q, r);
        if (terrain[i] !== T.HIGH && terrain[i] !== T.MOUNTAIN) continue;
        const d = distPolyline(cx(((q % W) + W) % W, r), cy(r), seg);
        if (d > 1.3) continue;
        if (terrain[i] === T.HIGH) { terrain[i] = T.MOUNTAIN; made++; }
        if (!pass[i]) { pass[i] = 1; touched.push(i); }
        const dc = Math.hypot(cx(((q % W) + W) % W, r) - px, cy(r) - py); if (dc < bd) { bd = dc; best = i; }
      }
      // 高山がもともと無かった所は峠にしない (どこからでも越えられるので)
      if (made === 0) { for (const i of touched) pass[i] = 0; continue; }
      if (best >= 0) passes.push({ name: `${base}${LAB[k]}峠`, range: rg.name, q: best % W, r: (best / W) | 0, opened: made, kind: 'range' });
    }
  }
}
log('高山', terrain.reduce((a, t) => a + (t === T.HIGH ? 1 : 0), 0), '峠', passes.length);

// ── 8. 首都・食料・人口・水力 ──
const food = new Uint8Array(N), pop = new Uint8Array(N), hydro = new Uint8Array(N);
const FOOD = { [T.PLAIN]: 3, [T.FOREST]: 1, [T.HILL]: 1, [T.JUNGLE]: 1, [T.MARSH]: 0, [T.DESERT]: 0, [T.TUNDRA]: 0, [T.MOUNTAIN]: 0 };
const devOf = (i) => owner[i] ? (colony[i] ? 0.4 : nationById[owner[i]].dev) : zone[i] ? F.ZONES[zone[i] - 1].dev : 0.1;
for (let r = 0; r < H; r++) for (let q = 0; q < W; q++) {
  const i = r * W + q; if (!land[i]) continue;
  const tt = terrain[i];
  let f = FOOD[tt] ?? 0;
  if (river[i] && (tt === T.PLAIN || tt === T.HILL || tt === T.DESERT)) f += 1;
  if (temp[i] < 0.28 && f > 0) f -= 1;
  food[i] = Math.min(3, f);
  if (river[i] && tt !== T.HIGH && (tt === T.HILL || tt === T.MOUNTAIN || elev[i] > 0.33)) hydro[i] = 1;
  const suit = food[i] + (river[i] ? 1.2 : 0) + (coast[i] <= 2 ? 1 : 0) + (tt === T.MOUNTAIN ? 0.2 : 0) + (tt === T.TUNDRA ? 0.1 : 0);
  pop[i] = Math.max(0, Math.min(255, Math.round(suit * devOf(i) * (0.6 + 0.8 * fbm(q, r, 15, S + 11, 3)) * 38)));
}
const qr = (i) => [i % W, (i / W) | 0];
const hdist = (a, b) => { const [qa, ra] = qr(a), [qb, rb] = qr(b); const x = L.dq(cx(qa, ra), cx(qb, rb)), y = cy(ra) - cy(rb); return Math.sqrt(x * x + y * y); };
const site = new Uint8Array(N); // 0 なし / 1 町 / 2 都市 / 3 首都
const sites = [];
const nationInfo = F.NATIONS.map((n) => ({ ...n, hexes: 0, colonyHexes: 0 }));
for (let i = 0; i < N; i++) if (owner[i]) { const ni = nationInfo[owner[i] - 1]; if (colony[i]) ni.colonyHexes++; else ni.hexes++; }
for (const n of nationInfo) {
  // 首都: 決めた点の近く (6 マス以内) で、川・海に近い自国のマス
  const [q0, r0] = n.cap; let best = -1, bs = -1e9;
  for (let r = r0 - 20; r <= r0 + 20; r++) for (let q = q0 - 20; q <= q0 + 20; q++) {
    if (r < 0 || r >= H) continue; const i = hexAt(q, r);
    if (owner[i] !== n.id || colony[i] || terrain[i] === T.HIGH) continue;
    const d = Math.hypot(L.dq(q, q0), (r - r0) * 0.866);
    const sc = -d + (d <= 6 ? 3 * (river[i] ? 1 : 0) + 2 * (coast[i] <= 1 ? 1 : 0) + pop[i] / 100 : 0);
    if (sc > bs) { bs = sc; best = i; }
  }
  if (best < 0) { log('首都が置けない:', n.name); continue; }
  site[best] = 3; n.capHex = qr(best);
  sites.push({ kind: 'capital', nation: n.id, name: n.capital, q: n.capHex[0], r: n.capHex[1] });
}
function placeSites(pred, nCity, nTown, nationId) {
  const cand = []; for (let i = 0; i < N; i++) if (pred(i) && terrain[i] !== T.HIGH) cand.push(i);
  cand.sort((a, b) => pop[b] - pop[a] || a - b);
  const placed = sites.filter((s) => s.nation === nationId).map((s) => hexAt(s.q, s.r));
  let c = 0, t = 0;
  for (const i of cand) {
    if (c >= nCity) break;
    if (site[i] || placed.some((p) => hdist(p, i) < 20)) continue;
    site[i] = 2; placed.push(i); c++; sites.push({ kind: 'city', nation: nationId, q: i % W, r: (i / W) | 0 });
  }
  for (const i of cand) {
    if (t >= nTown) break;
    if (site[i] || placed.some((p) => hdist(p, i) < 9)) continue;
    site[i] = 1; placed.push(i); t++; sites.push({ kind: 'town', nation: nationId, q: i % W, r: (i / W) | 0 });
  }
}
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
for (const n of nationInfo) {
  placeSites((i) => owner[i] === n.id && !colony[i] && land[i], clamp(Math.round(n.hexes / 900), 2, 8), clamp(Math.round(n.hexes / 350), 3, 15), n.id);
  if (n.colonyHexes) placeSites((i) => owner[i] === n.id && colony[i] === 1, Math.floor(n.colonyHexes / 2000), clamp(Math.round(n.colonyHexes / 500), 2, 8), n.id);
}
// 都市・町の名前 (国ごとの響きで組み合わせる。重ならないように)。国を小さくしたあと (9b) に付ける
function nameSites() {
  const used = new Set(F.NATIONS.map((n) => n.capital));
  for (const st of sites) {
    if (st.name) continue;
    const i = hexAt(st.q, st.r);
    const lang = F.NAME_LANGS[colony[i] ? 'urunga' : F.NATION_LANG[st.nation] || 'north'];
    let k = 0, nm;
    do {
      const h1 = Math.floor(hash3(i, k, S + 50) * lang.pre.length), h2 = Math.floor(hash3(i, k, S + 51) * lang.suf.length);
      nm = lang.pre[h1] + lang.suf[h2];
      if (k > 20) nm += ['北', '南', '東', '西', '新'][k % 5];
      k++;
    } while ((used.has(nm) || F.NAME_BLOCK.includes(nm) || nm.includes('ンン') || F.NATIONS.some((n) => n.name.startsWith(nm))) && k < 60);
    used.add(nm); st.name = nm;
  }
}
log('都市と町 (もとの国の大きさ)', sites.length);

// 高山の決まり (設計部 22:01): ① どの国も国の中が陸で切れない ② 高山の前に陸でとなりだった国どうしは峠でつながる
const highCheck = { pockets: 0, nationLinks: 0, borderLinks: 0 };
{
  const passable = (i) => land[i] && terrain[i] !== T.HIGH;
  const rangeBase = (q, r) => { let nm = '名もない', bd = 1e9; for (const rg of F.RANGES) { const d = distPolyline(cx(q, r), cy(r), rg.pts); if (d < bd) { bd = d; nm = rg.name.replace(/(山脈|山地|の峰|の山|の丘|の背骨|丘陵)$/, ''); } } return nm; };
  // from の集まりから、target を満たす通れるマスまで、高山を通る数がいちばん少ない道を開ける
  function carve(from, isTarget, allowed, kind, nations) {
    const dist = new Float64Array(N).fill(Infinity), par = new Int32Array(N).fill(-1);
    const heap = new L.Heap(1 << 14);
    for (const f of from) { dist[f] = 0; heap.push(0, f); }
    let goal = -1;
    while (heap.n) {
      const c = heap.pop(); const dc = heap.topKey; if (dc > dist[c]) continue;
      if (dc > 0 && passable(c) && isTarget(c)) { goal = c; break; }
      for (let d = 0; d < 6; d++) { const k = nb(c, d); if (k < 0 || !land[k] || !allowed(k)) continue; const nd = dc + (terrain[k] === T.HIGH ? 1000 : 1); if (nd < dist[k]) { dist[k] = nd; par[k] = c; heap.push(nd, k); } }
    }
    if (goal < 0) return false;
    const opened = []; for (let c = goal; c >= 0 && dist[c] > 0; c = par[c]) if (terrain[c] === T.HIGH) { terrain[c] = T.MOUNTAIN; pass[c] = 1; opened.push(c); }
    if (opened.length) { const m = opened[opened.length >> 1]; const [q, r] = qr(m); passes.push({ name: `${rangeBase(q, r)}の${kind === 'border' ? '国境の' : '小'}峠`, range: null, q, r, opened: opened.length, kind, nations }); }
    return true;
  }
  // ① 国の中: 同じ陸のかたまりの中で、高山に囲まれて切れた所をつなぐ (小さな袋 (15 マス未満・町がない) は高山にする)
  for (const n of nationInfo) {
    const own = (i) => owner[i] === n.id && land[i];
    const A = components(own), B = components((i) => own(i) && passable(i));
    const groups = new Map(); // A の番号 → [B の番号, 大きさ]
    for (let i = 0; i < N; i++) if (B.comp[i] >= 0) { const a = A.comp[i]; const bset = groups.get(a) ?? new Map(); bset.set(B.comp[i], (bset.get(B.comp[i]) || 0) + 1); groups.set(a, bset); }
    for (const [, bset] of groups) {
      if (bset.size < 2) continue;
      const list = [...bset.entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0]);
      const main = list[0][0]; const mainHexes = []; for (let i = 0; i < N; i++) if (B.comp[i] === main) mainHexes.push(i);
      for (const [bid, size] of list.slice(1)) {
        const hexes = []; for (let i = 0; i < N; i++) if (B.comp[i] === bid) hexes.push(i);
        if (size < 15 && !hexes.some((i) => site[i])) { for (const i of hexes) terrain[i] = T.HIGH; highCheck.pockets++; continue; }
        if (carve(mainHexes, (i) => B.comp[i] === bid, own, 'link', [n.id])) highCheck.nationLinks++;
      }
    }
  }
  // ② となりの国どうし: 通れるマスどうしで接していなければ、国境に峠を開ける
  for (const key of preAdj) {
    const o1 = Math.floor(key / 100), o2 = key % 100;
    let ok = false;
    for (let i = 0; i < N && !ok; i++) { if (owner[i] !== o1 || !passable(i)) continue; for (let d = 0; d < 6; d++) { const k = nb(i, d); if (k >= 0 && owner[k] === o2 && passable(k)) { ok = true; break; } } }
    if (ok) continue;
    const from = []; for (let i = 0; i < N; i++) if (owner[i] === o1 && passable(i)) from.push(i);
    if (carve(from, (i) => owner[i] === o2, (i) => owner[i] === o1 || owner[i] === o2, 'border', [o1, o2])) highCheck.borderLinks++;
  }
  // 名前が重なった峠は番号を付ける
  const cnt = {}; for (const p of passes) cnt[p.name] = (cnt[p.name] || 0) + 1;
  const seen = {}; for (const p of passes) if (cnt[p.name] > 1) { seen[p.name] = (seen[p.name] || 0) + 1; p.name = `${p.name}${['', '一', '二', '三', '四', '五', '六', '七', '八', '九'][seen[p.name]] || seen[p.name]}`; }
  log('高山の決まり', JSON.stringify(highCheck));
}

// ── 9. 資源の産地 ──
const TYPES = ['iron', 'coal', 'oil', 'rubber', 'alu', 'lightOre'];
const SAMPLE_TYPES = TYPES.slice(0, 5); // 光鉱は手で置く (下)
const TCODE = { iron: 1, coal: 2, oil: 3, rubber: 4, alu: 5 };
const TF = {
  iron: { [T.HILL]: 2, [T.MOUNTAIN]: 1.6, [T.DESERT]: 0.8, def: 0.6 },
  coal: { [T.HILL]: 1.8, [T.PLAIN]: 1, [T.FOREST]: 1, [T.MOUNTAIN]: 0.8, [T.MARSH]: 0.6, def: 0.3 },
  oil: { [T.PLAIN]: 1.2, [T.DESERT]: 1.6, [T.MARSH]: 1.2, [T.JUNGLE]: 1, [T.FOREST]: 0.8, [T.TUNDRA]: 0.7, [T.HILL]: 0.5, [T.MOUNTAIN]: 0, def: 0.5 },
  rubber: { [T.JUNGLE]: 1, def: 0 },
  alu: { [T.HILL]: 1.8, [T.JUNGLE]: 1, [T.PLAIN]: 0.8, [T.FOREST]: 0.8, [T.MOUNTAIN]: 0.6, def: 0.4 },
};
const ALVEN = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9]);
const deposit = new Uint8Array(N);
const weightOf = (i, ty) => {
  const q = i % W, r = (i / W) | 0, tt = terrain[i];
  if (tt === T.HIGH) return { w: 0, hidden: false };
  let tf = TF[ty][tt] ?? TF[ty].def;
  if (ty === 'rubber' && tt === T.FOREST && temp[i] > 0.72) tf = 0.4;
  if (ty === 'alu') tf *= temp[i] > 0.55 ? 1 : 0.4;
  let base = 0.5, zw = 0, hw = 0;
  if (ty === 'oil' && owner[i] && !colony[i] && ALVEN.has(owner[i])) base = 0.004;
  // 産地の地帯は、まだらにする (楕円の形が見えないように)
  const patch = Math.max(0.15, Math.min(1, (fbm(q, r, 9, S + 40 + TCODE[ty], 3) - 0.38) * 3.2));
  const [rq2, rr2] = [q + 36 * (fbm(q, r, 24, S + 41, 3) - 0.5), r + 30 * (fbm(q, r, 24, S + 42, 3) - 0.5)];
  for (const z of F.RESOURCE_ZONES) { if (z.type !== ty) continue; const k = ellipse(rq2, rr2, z) * patch; if (k > 0) { const w = z.w * 0.35 * Math.min(1, k * 1.6); if (z.hidden) hw += w; else zw += w; } }
  return { w: (base + zw + hw) * tf, hidden: hw > zw + base };
};
{
  const all = [];
  for (let i = 0; i < N; i++) {
    if (!land[i]) continue;
    for (const ty of SAMPLE_TYPES) { const { w, hidden } = weightOf(i, ty); if (w <= 0) continue; all.push({ i, ty, w, hidden, p: w * (0.25 + hash3(i, TCODE[ty], S + 13)) }); }
  }
  all.sort((a, b) => b.p - a.p || a.i - b.i || TCODE[a.ty] - TCODE[b.ty]);
  const used = Object.fromEntries(SAMPLE_TYPES.map((t) => [t, []]));
  // となりと、そのまたとなりには置かない (産地が固まりすぎないように)
  const free = (i) => { if (deposit[i]) return false; for (let d = 0; d < 6; d++) { const k = nb(i, d); if (k < 0) continue; if (deposit[k]) return false; for (let e = 0; e < 6; e++) { const k2 = nb(k, e); if (k2 >= 0 && deposit[k2]) return false; } } return true; };
  for (const c of all) {
    if (used[c.ty].length >= F.DEPOSIT_BUDGET[c.ty]) continue;
    if (!free(c.i)) continue;
    deposit[c.i] = TCODE[c.ty] | (c.hidden ? 32 : 0); used[c.ty].push(c);
  }
  for (const ty of SAMPLE_TYPES) {
    const lst = used[ty].slice().sort((a, b) => b.w - a.w || a.i - b.i);
    lst.forEach((c, k) => { const size = k < lst.length * 0.15 ? 3 : k < lst.length * 0.5 ? 2 : 1; deposit[c.i] |= size << 3; });
  }
  // アルヴェン大陸の石油は 3 つまで
  const alvOil = []; for (let i = 0; i < N; i++) if ((deposit[i] & 7) === 3 && owner[i] && !colony[i] && ALVEN.has(owner[i])) alvOil.push(i);
  alvOil.sort((a, b) => ((deposit[b] >> 3) & 3) - ((deposit[a] >> 3) & 3) || a - b).slice(3).forEach((i) => { deposit[i] = 0; });
  // 候補地の最低限: 鉄 1 つ以上、石炭か水力
  for (const z of F.ZONES) {
    const hexes = []; for (let i = 0; i < N; i++) if (zone[i] === z.id && land[i]) hexes.push(i);
    const has = (code) => hexes.some((i) => (deposit[i] & 7) === code);
    const add = (ty) => {
      let best = -1, bw = -1; for (const i of hexes) { if (deposit[i]) continue; const { w } = weightOf(i, ty); const ww = w + hash3(i, 99, S) * 1e-3; if (ww > bw) { bw = ww; best = i; } }
      if (best >= 0) deposit[best] = TCODE[ty] | (2 << 3);
    };
    if (!has(1)) add('iron');
    if (!has(2) && !hexes.some((i) => hydro[i])) add('coal');
  }
}
// 光鉱 (種類 6、はじめは隠れた資源)。候補地のまわり 15 マスと、高山・ほかの産地・町の上には置かない。1 つの国の本土に 2 つまで
const lightOre = [];
{
  const zoneNear = new Uint8Array(N); { let fr = []; for (let i = 0; i < N; i++) if (zone[i]) { zoneNear[i] = 1; fr.push(i); } for (let d = 0; d < 15; d++) { const nx = []; for (const c of fr) for (let k = 0; k < 6; k++) { const m = nb(c, k); if (m >= 0 && !zoneNear[m]) { zoneNear[m] = 1; nx.push(m); } } fr = nx; } }
  const perNation = {};
  for (const lo of F.LIGHT_ORE) {
    const [q0, r0] = lo.at; let best = -1, bd = 1e9;
    for (let r = Math.max(0, r0 - 25); r <= Math.min(H - 1, r0 + 25); r++) for (let q = q0 - 25; q <= q0 + 25; q++) {
      const i = hexAt(q, r);
      if (!land[i] || terrain[i] === T.HIGH || deposit[i] || site[i] || zoneNear[i]) continue;
      if (owner[i] && !colony[i] && (perNation[owner[i]] || 0) >= 2) continue;
      const d = Math.hypot(L.dq(q, q0), (r - r0) * 0.866) + hash3(i, 61, S) * 0.5;
      if (d < bd) { bd = d; best = i; }
    }
    if (best < 0) { log('光鉱が置けない:', lo.kind, lo.at); continue; }
    deposit[best] = 6 | (lo.size << 3) | 32;
    if (owner[best] && !colony[best]) perNation[owner[best]] = (perNation[owner[best]] || 0) + 1;
    const [q, r] = qr(best); lightOre.push({ q, r, size: lo.size, kind: lo.kind, owner: owner[best], colony: colony[best] });
  }
  log('光鉱', lightOre.length);
}
log('資源の産地');

// ── 9b. コンピューターの国も小さな国から (ユーザーの決定 11/13 00:3x) ──
// 地形・川・高山・資源は、もとの国の形のまま作ってある (地図はもとと同じ)。ここで国の土地を、遊ぶ人の建国と同じ
// 決まり (smalllib.mjs、found.json) の首都 1・町 2・60 マスにし、残りは無主地にする。人口の層はもとの国の形のまま (人の住む土地)
const SMALL = process.env.BIG_NATIONS !== '1'; // BIG_NATIONS=1 で前の大きな国のまま作れる (比べる用)
const small = SMALL
  ? shrinkNations({ W, H, nb, wrap: true, terrain, river, riverStr, hydro, deposit }, { owner, colony, site, sites, nations: nationInfo, allowed: (n) => (i) => owner[i] === n.id && !colony[i] && land[i] })
  : null;
if (small) {
  for (const n of nationInfo) { n.hexes = 0; n.colonyHexes = 0; }
  for (let i = 0; i < N; i++) if (owner[i]) nationInfo[owner[i] - 1].hexes++;
  const bad = small.report.filter((r) => !r.ok);
  log('小さな国', small.report.map((r) => `${r.name} ${r.hexes}`).join(' / '), bad.length ? `40 マスに足りない国: ${bad.map((r) => r.name).join('・')}` : '');
}
nameSites();
log('都市と町', sites.length);

// ── 10. 数える ──
const TNAME = ['深い海', '浅い海', '平地', '森', '丘', '山', '湿地', '砂漠', '凍土', '密林', '氷原', '嵐の帯', '高山'];
const stats = { seed: S, size: [W, H], terrain: {}, land: 0, landPct: 0, rivers: riverList.length, midRivers: riverList.filter((r) => r.strength === 2).length, namedRivers: riverList.filter((r) => r.name).map((r) => ({ name: r.name, edges: r.len })), deposits: {}, hiddenOil: 0, hydro: 0, nations: [], zones: [], unclaimedHexes: 0, sites: { capital: 0, city: 0, town: 0 } };
for (let i = 0; i < N; i++) {
  stats.terrain[TNAME[terrain[i]]] = (stats.terrain[TNAME[terrain[i]]] || 0) + 1;
  if (land[i]) { stats.land++; if (!owner[i] && !zone[i]) stats.unclaimedHexes++; }
  if (deposit[i]) { const ty = TYPES[(deposit[i] & 7) - 1]; stats.deposits[ty] = (stats.deposits[ty] || 0) + 1; if ((deposit[i] & 32) && (deposit[i] & 7) === 3) stats.hiddenOil++; }
  if (hydro[i]) stats.hydro++;
}
stats.landPct = +(stats.land / N * 100).toFixed(1);
stats.lightOre = lightOre; stats.passes = passes; stats.passHexes = pass.reduce((a, b) => a + b, 0); stats.highCheck = highCheck;
for (const s of sites) stats.sites[s.kind]++;
const sumOver = (pred) => { const o = { hexes: 0, pop: 0, food: 0, iron: 0, coal: 0, oil: 0, rubber: 0, alu: 0, lightOre: 0, hydro: 0 }; for (let i = 0; i < N; i++) { if (!pred(i)) continue; o.hexes++; o.pop += pop[i]; o.food += food[i]; if (deposit[i]) { const ty = TYPES[(deposit[i] & 7) - 1]; o[ty] += (deposit[i] >> 3) & 3; } o.hydro += hydro[i]; } return o; };
for (const n of nationInfo) {
  const core = sumOver((i) => owner[i] === n.id && !colony[i]);
  stats.nations.push({ id: n.id, name: n.name, hexes: n.hexes, colonyHexes: n.colonyHexes, capital: n.capHex, ...core });
}
for (const z of F.ZONES) stats.zones.push({ id: z.id, name: z.name, ...sumOver((i) => zone[i] === z.id) });
log('陸', stats.landPct + '%');

// ── 10b. 段階 2: 港に向く所・はじめの建物・経済の性格 ──
const st2 = buildStage2({ W, H, T, nb, terrain, land, owner, colony, deposit, hydro, site, sites, pop, food, nations: nationInfo, river, riverStr, plans: small?.plans });
stats.smallNations = small ? { rules: SMALL_RULES, nations: small.report } : null;
stats.startBuildings = st2.startBuildings.length;
stats.portOk = st2.portOk.reduce((a, b) => a + b, 0); stats.goodHarbor = st2.goodHarbor.reduce((a, b) => a + b, 0);
log('段階 2 のはじめの建物', st2.startBuildings.length);
stats.stage2 = st2.profiles.map((p) => ({ name: p.name, b: p.buildings, daily: p.dailyFromBuildings, lacks: p.lacks }));

// ── 11. 書き出す ──
const LAYERS = ['terrain', 'elevation', 'owner', 'flags', 'zone', 'river', 'deposit', 'population', 'food', 'site'];
const flags = new Uint8Array(N); for (let i = 0; i < N; i++) flags[i] = colony[i] | (hydro[i] << 1) | (lake[i] << 2) | ((riverStr[i] & 3) << 3) | (st2.portOk[i] << 5) | (st2.goodHarbor[i] << 6) | (pass[i] << 7);
const elev8 = new Uint8Array(N); for (let i = 0; i < N; i++) elev8[i] = land[i] ? Math.min(255, Math.round(elev[i] * 200)) : 0;
const layerData = { terrain, elevation: elev8, owner, flags, zone, river, deposit, population: pop, food, site };
fs.mkdirSync(path.join(WORLD_DIR, 'data'), { recursive: true });
const bin = Buffer.concat(LAYERS.map((k) => Buffer.from(layerData[k].buffer, layerData[k].byteOffset, layerData[k].byteLength)));
fs.writeFileSync(path.join(WORLD_DIR, 'data', 'map.bin.gz'), zlib.gzipSync(bin, { level: 9 }));
const MAP_VERSION = 5; // 2: flags bit5-6 (港に向く・良い港) / 3: 地形 12 高山と flags bit7 峠 / 4: 高山の決まり (設計部 22:01)・光鉱 (deposit 6) / 5: 国は小さな国から (11/13。owner・site・flags bit0 が変わった。地形・川・資源は 4 と同じ)
const sha256 = (await import('node:crypto')).createHash('sha256').update(bin).digest('hex');
fs.writeFileSync(path.join(WORLD_DIR, 'data', 'map_meta.json'), JSON.stringify({
  note: '世界づくり部の地図データ (下書きから自動で作ったもの)。gzip を解くと、下の順にレイヤーが 1 マス 1 バイトで並ぶ。1 レイヤー = 1000 × 500 バイト、マスの並びは 行 × 1000 + 列 (odd-r、先がとがった六角形、東西はつながる)。',
  version: MAP_VERSION, sha256, seed: S,
  width: W, height: H, layers: LAYERS, layerBytes: W * H,
  hexOrder: 'index = row * 1000 + col / odd-r (奇数の行が半マス右) / 先がとがった六角形 / 東西はつながる / 向き 0 東 1 北東 2 北西 3 西 4 南西 5 南東',
  codes: {
    terrain: TNAME,
    elevation: '0〜250 (高さ × 200。海は 0)',
    owner: '国の id (nations.json)。0 = 持ち主なし',
    flags: 'bit0 植民地 / bit1 水力に向く / bit2 湖 / bit3-4 川の太さ (0〜3) / bit5 港に向く (海か湖に面した陸) / bit6 良い港 (入り江・湾の奥) / bit7 峠 (山脈を越えられる山のマス)',
    zone: '建国の候補地の番号 1〜10。0 = 候補地ではない',
    river: '6 ビット: その向きの辺に川がある (bit0 東 / bit1 北東 / bit2 北西 / bit3 西 / bit4 南西 / bit5 南東)',
    deposit: 'bit0-2 種類 (1 鉄 / 2 石炭 / 3 石油 / 4 ゴム / 5 アルミ / 6 光鉱) / bit3-4 量 (1 少 / 2 中 / 3 多) / bit5 隠れた資源 (光鉱はすべて隠れている)',
    population: '0〜255 (人の多さの目安)',
    food: '0〜3 (食料の取れ具合)',
    site: '0 なし / 1 町 / 2 都市 / 3 首都',
  },
}, null, 2));
fs.writeFileSync(path.join(WORLD_DIR, 'data', 'nations.json'), JSON.stringify(nationInfo.map((n) => ({ id: n.id, key: n.key, name: n.name, capital: n.capital, capitalHex: n.capHex, gov: n.gov, color: n.color, hexes: n.hexes, colonyHexes: n.colonyHexes })), null, 2));
fs.writeFileSync(path.join(WORLD_DIR, 'data', 'zones.json'), JSON.stringify(F.ZONES, null, 2));
fs.writeFileSync(path.join(WORLD_DIR, 'data', 'passes.json'), JSON.stringify({ _note: '峠 (世界づくり部)。kind: range = 山脈ごとに開けた峠 / link = 国の町・都市を首都とつなぐために足した峠。q, r は峠の真ん中のマス。峠のマスは map.bin.gz の flags bit7', passes }, null, 2));
fs.writeFileSync(path.join(WORLD_DIR, 'data', 'sites.json'), JSON.stringify(sites));
fs.writeFileSync(path.join(WORLD_DIR, 'data', 'stats.json'), JSON.stringify(stats, null, 2));
fs.writeFileSync(path.join(WORLD_DIR, 'data', 'start_buildings.json'), JSON.stringify({ _note: 'コンピューターの国のはじめの建物 (世界づくり部、段階 2)。key は開発部 data/json/stage2/buildings.json と同じ。町・都市は sites.json。はじめの道路・鉄道は roads.bin.gz (tools/roads.mjs、roads_meta.json に説明)', buildings: st2.startBuildings }));
fs.writeFileSync(path.join(WORLD_DIR, 'data', 'nation_profiles.json'), JSON.stringify({ _note: '国ごとの経済の性格・研究の好み・作る部隊の割合・はじめの建物の数・建物からの 1 日の出入り・はじめの在庫 (仮)。世界づくり部、段階 2。数は設計部・開発部が遊んで直してよい', profiles: st2.profiles }, null, 2));
log('データを書いた');
writeGeography(WORLD_DIR, stats);
log('GEOGRAPHY.md を書いた');

renderAll({ pass, passes, W, H, T, terrain, land, owner, colony, zone, elev, temp, moist, river, riverStr, deposit, pop, food, hydro, site, sites, nations: nationInfo, zones: F.ZONES, places: F.PLACES, ranges: F.RANGES, rivers: F.RIVERS, outDir: path.join(WORLD_DIR, 'preview'), log });
await import('./roads.mjs'); // はじめの道路・鉄道 (map.bin.gz と sites.json を書いたあとに読む)
log('おわり');
