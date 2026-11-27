// 見た目部: 地図の描き比べ。世界づくり部の地図 (world/data/map.bin.gz) を読み、
//   「いま」= app/web/src/map/shader.ts と atlas.ts の colorRow をそのまま JS に写したもの
//   「案」  = art/STYLE.md の決まり
// を同じ枠で PNG に描く。地図の上の字と部隊の札は mockups の HTML が重ねるので、その位置を JSON に書く。
// 使い方: node art/tools/render.mjs  (約 1 分。art/mockups/img/ に書く)
// 外の部品は使わない (PNG は node の zlib で書く)。

import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as P from './palette.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'art/mockups/img');
fs.mkdirSync(OUT, { recursive: true });

// ---------- 地図 ----------
const COLS = 1000, ROWS = 500, N = COLS * ROWS;
const buf = zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'world/data/map.bin.gz')));
const layer = (k) => buf.subarray(k * N, (k + 1) * N);
const TERR = layer(0), ELEV = layer(1), OWNER = layer(2), FLAGS = layer(3), RIVER = layer(5), SITE = layer(9);
const nations = JSON.parse(fs.readFileSync(path.join(ROOT, 'world/data/nations.json'), 'utf8'));
const sites = JSON.parse(fs.readFileSync(path.join(ROOT, 'world/data/sites.json'), 'utf8'));
const WATER = new Set([0, 1, 10 /* 氷原は陸でも海でもないが、岸の線は水と同じ扱い */, 11].filter((t) => t <= 1)); // 水 = 深い海・浅い海
const isWater = (t) => t === 0 || t === 1;

// 国の色: いま (nations.json) と案 (32 色から近いもの)
const natNow = [[0, 0, 0]], natNew = [[0, 0, 0]];
const mapped = P.mapNations(nations.map((n) => n.color));
nations.forEach((n, i) => {
  natNow[n.id] = P.rgb(n.color);
  natNew[n.id] = P.rgb(mapped[i]);
});
fs.writeFileSync(
  path.join(OUT, 'nation_colors.json'),
  JSON.stringify(nations.map((n, i) => ({ id: n.id, name: n.name, now: n.color, new: mapped[i] })), null, 1),
);

// 占領・前線を見せるため、寄った絵だけ「支配」を持ち主と別に持てる
const CTRL = new Uint8Array(OWNER);
// 段階 2 の見本: 道路・鉄道 (辺の 6 ビット、向きは地図の番号)・補給の届き具合 (0〜100)・建国できる所・付く領土
const ROADS = new Uint8Array(N), RAILS = new Uint8Array(N), SUPPLY = new Uint8Array(N), FOUND = new Uint8Array(N), TERRITORY = new Uint8Array(N);
const OPT = { roads: false, supply: false, found: false, fog: false };
const VIS = new Uint8Array(N), SELVIS = new Uint8Array(N);
let SELF = 0;

// ---------- 六角形の計算 (shader.ts と同じ) ----------
const S3 = Math.sqrt(3), IN = 0.8660254;
const DIRS = [[1, 0], [0.5, IN], [-0.5, IN], [-1, 0], [-0.5, -IN], [0.5, -IN]]; // 画面の 東, 南東, 南西, 西, 北西, 北東
const DIR_BIT = [0, 5, 4, 3, 2, 1]; // 画面の向き → 地図の向きのビット
const wrap = (c) => ((c % COLS) + COLS) % COLS;
function toCell(x, y) {
  const q = (S3 / 3) * x - y / 3, r = (2 / 3) * y;
  let rx = Math.round(q), ry = Math.round(-q - r), rz = Math.round(r);
  const dx = Math.abs(rx - q), dy = Math.abs(ry - (-q - r)), dz = Math.abs(rz - r);
  if (dx > dy && dx > dz) rx = -ry - rz;
  else if (dy > dz) ry = -rx - rz;
  else rz = -rx - ry;
  const row = rz;
  return [rx + (row - (row & 1)) / 2, row];
}
const center = (c, r) => [c * S3 + (r & 1) * S3 * 0.5, r * 1.5];
const idx = (c, r) => (r < 0 || r >= ROWS ? -1 : r * COLS + wrap(c));

// 6 つのとなり (odd-r)。向きは地図の番号 0 東 1 北東 2 北西 3 西 4 南西 5 南東
const NB_EVEN = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]];
const NB_ODD = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];
const nbIdx = (i, d) => {
  const r = Math.floor(i / COLS), c = i % COLS;
  const o = (r & 1 ? NB_ODD : NB_EVEN)[d];
  return idx(c + o[0], r + o[1]);
};

// ---------- 前もって作る物 (案): 高さの陰 16 段、海の岸からの距離 ----------
// 高さの陰は 1 マス 4 ビット。ゲームでは stat の R (地形 0〜11 は 4 ビットで足りる) の上 4 ビットに入れる案 (HANDOFF_UI 2 章)
const SHADE = new Uint8Array(N);
{
  const sm = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let s = ELEV[i], n = 1;
    for (let d = 0; d < 6; d++) {
      const j = nbIdx(i, d);
      if (j >= 0) (s += ELEV[j]), n++;
    }
    sm[i] = s / n;
  }
  const e = (i, d) => {
    const j = nbIdx(i, d);
    return j < 0 ? sm[i] : sm[j];
  };
  for (let i = 0; i < N; i++) {
    if (isWater(TERR[i])) {
      SHADE[i] = 8;
      continue;
    }
    // 東西の傾きと、南北の傾き (画面の下が +)
    const gx = (e(i, 0) - e(i, 3)) / (2 * S3);
    const gy = (e(i, 4) + e(i, 5) - e(i, 1) - e(i, 2)) / (4 * 1.5);
    // 光は左上 (北西) から。北西を向いた坂 (南東へ上る) が明るい
    const s = ((gx + gy) / Math.SQRT2) * 1.4;
    SHADE[i] = Math.max(0, Math.min(15, Math.round(8 + s)));
  }
}
const SEA_D = new Uint8Array(N).fill(255);
{
  let front = [];
  for (let i = 0; i < N; i++)
    if (!isWater(TERR[i]) && TERR[i] !== 11) {
      for (let d = 0; d < 6; d++) {
        const j = nbIdx(i, d);
        if (j >= 0 && isWater(TERR[j]) && SEA_D[j] === 255) {
          SEA_D[j] = 1;
          front.push(j);
        }
      }
    }
  for (let k = 2; k <= 4; k++) {
    const next = [];
    for (const i of front)
      for (let d = 0; d < 6; d++) {
        const j = nbIdx(i, d);
        if (j >= 0 && isWater(TERR[j]) && SEA_D[j] === 255) {
          SEA_D[j] = k;
          next.push(j);
        }
      }
    front = next;
  }
}

// ---------- 小さな道具 ----------
const ss = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const segDist = (px, py, bx, by) => {
  const h = Math.max(0, Math.min(1, (px * bx + py * by) / (bx * bx + by * by)));
  return Math.hypot(px - bx * h, py - by * h);
};
function star(px, py, r) {
  const k1 = [0.809016994375, -0.587785252292], k2 = [-0.809016994375, -0.587785252292];
  py = -py;
  px = Math.abs(px);
  let d = Math.max(k1[0] * px + k1[1] * py, 0);
  px -= 2 * d * k1[0];
  py -= 2 * d * k1[1];
  d = Math.max(k2[0] * px + k2[1] * py, 0);
  px -= 2 * d * k2[0];
  py -= 2 * d * k2[1];
  px = Math.abs(px);
  py -= r;
  const ba = [0.45 * -k1[1] - 0, 0.45 * k1[0] - 1];
  const hh = Math.max(0, Math.min(r, (px * ba[0] + py * ba[1]) / (ba[0] * ba[0] + ba[1] * ba[1])));
  return Math.hypot(px - ba[0] * hh, py - ba[1] * hh) * Math.sign(py * ba[0] - px * ba[1]);
}
const sdBox = (px, py, b) => {
  const dx = Math.abs(px) - b, dy = Math.abs(py) - b;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0);
};

const TN = P.TERRAIN_KEYS.map((k) => P.TERRAIN_NOW[k]);
const TW = P.TERRAIN_KEYS.map((k) => P.rgb(P.TERRAIN_NEW[k]));
const BANDS = P.SEA_BANDS.map(P.rgb);
const C = (h) => P.rgb(h);
const BG_NOW = [0.055 * 255, 0.07 * 255, 0.095 * 255];

// ---------- 引いたとき用の色 (1 マス 1 画素) ----------
function farNow(i) {
  const t = TERR[i], o = OWNER[i];
  let c = TN[t] ?? [0, 0, 0];
  if (o) {
    c = mix(c, natNow[o], 0.55);
    const r = Math.floor(i / COLS), col = i % COLS;
    const right = OWNER[r * COLS + wrap(col + 1)], down = r + 1 < ROWS ? OWNER[i + COLS] : o;
    if (right !== o || down !== o) c = mul(c, 0.5);
  }
  return c;
}
function landBase(i) {
  const t = TERR[i];
  if (isWater(t)) {
    if (FLAGS[i] & 4) return C(P.LAKE);
    if (t === 1 && SEA_D[i] <= 4) return BANDS[SEA_D[i] - 1];
    return t === 1 ? BANDS[3] : TW[0];
  }
  return mul(TW[t], 0.84 + (SHADE[i] / 15) * 0.32);
}
function farNew(i) {
  const t = TERR[i], o = OWNER[i];
  let c = landBase(i);
  if (isWater(t)) return c;
  if (o) {
    // 国の色を平らに塗り、地形は明るさ (高さの陰) だけ残す。地形の色は 12% だけ
    c = mix(mul(natNew[o], 0.72 + (SHADE[i] / 15) * 0.36), c, 0.14);
    const r = Math.floor(i / COLS), col = i % COLS;
    const right = OWNER[r * COLS + wrap(col + 1)], down = r + 1 < ROWS ? OWNER[i + COLS] : o;
    const rw = isWater(TERR[r * COLS + wrap(col + 1)]), dw = r + 1 < ROWS ? isWater(TERR[i + COLS]) : true;
    if ((right !== o && !rw) || (down !== o && !dw)) c = mul(c, 0.5);
  } else if (t !== 10 && t !== 11) {
    // 無主地: 色を抜いて、国がある所と分ける
    const g = (c[0] + c[1] + c[2]) / 3;
    c = mix(c, [g, g, g], 0.55);
  }
  return c;
}
function makeFar(fn) {
  const a = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const c = fn(i);
    a[i * 3] = c[0];
    a[i * 3 + 1] = c[1];
    a[i * 3 + 2] = c[2];
  }
  return a;
}
const FAR_NOW = makeFar(farNow), FAR_NEW = makeFar(farNew);
function sampleFar(F, wx, wy, bg) {
  // shader の ouv と同じ。線形の補間 (東西は回り込み)
  const u = (wx / S3 + 0.25) / COLS, v = (wy / 1.5 + 0.5) / ROWS;
  if (v < 0 || v > 1) return bg;
  const x = u * COLS - 0.5, y = v * ROWS - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const g = (c, r) => {
    const k = (Math.max(0, Math.min(ROWS - 1, r)) * COLS + wrap(c)) * 3;
    return [F[k], F[k + 1], F[k + 2]];
  };
  return mix(mix(g(x0, y0), g(x0 + 1, y0), fx), mix(g(x0, y0 + 1), g(x0 + 1, y0 + 1), fx), fy);
}

// ---------- 1 画素 ----------
function cellInfo(c, r) {
  const i = idx(c, r);
  if (i < 0) return null;
  return { i, t: TERR[i], o: OWNER[i], ct: CTRL[i], river: RIVER[i], site: SITE[i], rs: (FLAGS[i] >> 3) & 3, roads: ROADS[i], rails: RAILS[i] };
}

function pixelNow(wx, wy, fcx, fcy, scale) {
  const hexPx = scale * S3, px = 1 / scale;
  const far = sampleFar(FAR_NOW, wx, wy, BG_NOW);
  const k = ss(2.5, 5, hexPx);
  if (k <= 0) return far;
  const [hc, hr] = toCell(wx, wy);
  const c = cellInfo(hc, hr);
  if (!c) return mix(far, BG_NOW, k);
  const water = isWater(c.t);
  let col = TN[c.t];
  if (c.o > 0) col = mix(col, natNow[c.o], 0.45);
  if (c.ct > 0 && c.ct !== c.o) {
    const st = ((fcx + fcy) / 9) % 1;
    if (st >= 0.5) col = mix(col, natNow[c.ct], 0.75);
  }
  const [cx, cy] = center(hc, hr);
  const p = [wx - cx, wy - cy];
  const d = [p[0], p[0] * 0.5 + p[1] * IN, p[0] * -0.5 + p[1] * IN];
  const ad = d.map(Math.abs);
  let axis, m;
  if (ad[0] >= ad[1] && ad[0] >= ad[2]) (axis = 0), (m = d[0]);
  else if (ad[1] >= ad[2]) (axis = 1), (m = d[1]);
  else (axis = 2), (m = d[2]);
  const dir = m >= 0 ? axis : axis + 3;
  const edgePx = (IN - Math.abs(m)) * scale;
  const [nx, ny] = toCell(cx + DIRS[dir][0] * S3, cy + DIRS[dir][1] * S3);
  const nb = cellInfo(nx, ny);
  const nbWater = nb ? isWater(nb.t) : true;
  col = mix(col, mul(col, 0.78), ss(6, 18, hexPx) * (1 - ss(0, 1, edgePx)));
  if (water !== nbWater) col = mix(col, mul(col, 0.55), 1 - ss(0, 1.2, edgePx));
  if (!water && (c.river >> DIR_BIT[dir]) & 1) {
    const size = Math.max(1, Math.max(c.rs, nb ? nb.rs : 0));
    const rw = Math.max(0.8 + 0.4 * size, (0.04 + 0.03 * size) * scale);
    col = mix(col, [0.3 * 255, 0.5 * 255, 0.66 * 255], 1 - ss(rw - 1, rw, edgePx));
  }
  if (!water && !nbWater && nb) {
    const bw = Math.max(1.2, 0.07 * scale);
    if (nb.ct !== c.ct) col = mix(col, mul(col, 0.3), 1 - ss(bw - 1, bw, edgePx));
    else if (nb.o !== c.o) col = mix(col, mul(col, 0.6), 1 - ss(0, 1, edgePx));
  }
  if (c.site > 0 && hexPx > 4) {
    const a = ss(4, 7, hexPx);
    let s;
    if (c.site === 3) s = star(p[0], p[1], Math.max(0.42, 6 * px));
    else if (c.site === 2) s = sdBox(p[0], p[1], Math.max(0.24, 3 * px));
    else s = Math.hypot(p[0], p[1]) - Math.max(0.16, 2 * px);
    col = mix(col, [245, 242, 235], a * (1 - ss(-1, 0, (s - 1.4 * px) * scale)));
    col = mix(col, c.site === 3 ? [217, 51, 38] : [31, 31, 36], a * (1 - ss(-1, 0, s * scale)));
  }
  return mix(far, col, k);
}

// 案の地形の印 (寄ったとき、色の濃淡だけで描く小さな記号)。p はマスの中の位置 (マスの半径 = 1)
function terrainMark(t, p, scale) {
  const lw = 1.1 / scale; // 1.1 px の線
  let dd = 1e9, dark = 0.86;
  const seg = (ax, ay, bx, by) => segDist(p[0] - ax, p[1] - ay, bx - ax, by - ay);
  switch (t) {
    case 3: // 森: 小さな三角の木 3 本 (塗り)
    case 9: {
      // 密林: 4 本で濃く
      const trees = t === 3 ? [[-0.32, 0.12], [0.3, 0.16], [0, -0.28]] : [[-0.34, 0.1], [0.32, 0.12], [-0.05, -0.3], [0.05, 0.42]];
      for (const [tx, ty] of trees) {
        const qx = Math.abs(p[0] - tx), qy = p[1] - ty;
        // 上がとがった三角 (高さ 0.3、幅 0.22)
        const inside = qy <= 0.12 && qy >= -0.2 && qx <= ((qy + 0.2) / 0.32) * 0.13;
        if (inside) dd = -1;
      }
      dark = t === 3 ? 0.88 : 0.85;
      break;
    }
    case 4: // 丘: 上に向いた弧 2 つ
      for (const [ox, oy] of [[-0.25, 0.2], [0.28, -0.12]]) {
        const qx = p[0] - ox, qy = p[1] - oy;
        if (qy < 0.02) dd = Math.min(dd, Math.abs(Math.hypot(qx, qy - 0.02) - 0.2));
      }
      dd -= lw * 0.5;
      dark = 0.88;
      break;
    case 5: // 山: とがった山の形 (塗り) + 明るい雪の頭
      {
        const qx = Math.abs(p[0]), qy = p[1];
        const inside = qy <= 0.3 && qy >= -0.36 && qx <= ((qy + 0.36) / 0.66) * 0.42;
        if (inside) dd = -1;
        if (inside && qy < -0.16) return 1.12; // 雪の頭は少し明るく
        // 左の小さな峰
        const rx = Math.abs(p[0] + 0.42), ry = p[1];
        if (ry <= 0.3 && ry >= -0.08 && rx <= ((ry + 0.08) / 0.38) * 0.22) dd = -1;
      }
      dark = 0.85;
      break;
    case 6: // 湿地: 短い横線 3 本
      dd = Math.min(seg(-0.4, 0.05, -0.05, 0.05), seg(0.05, 0.05, 0.4, 0.05), seg(-0.2, 0.3, 0.2, 0.3), seg(-0.2, -0.2, 0.2, -0.2)) - lw * 0.5;
      dark = 0.88;
      break;
    case 7: // 砂漠: 点 3 つ
      for (const [ox, oy] of [[-0.25, 0.15], [0.25, 0.1], [0, -0.22]]) dd = Math.min(dd, Math.hypot(p[0] - ox, p[1] - oy) - 1.3 / scale);
      dark = 0.88;
      break;
    case 8: // 凍土: 点線
      dd = Math.min(seg(-0.35, 0, -0.15, 0), seg(0.05, 0, 0.25, 0), seg(-0.15, 0.28, 0.05, 0.28), seg(-0.1, -0.28, 0.1, -0.28)) - lw * 0.5;
      dark = 0.88;
      break;
    default:
      return 1;
  }
  const a = 1 - ss(-0.5, 0.5, dd * scale);
  return 1 + (dark - 1) * a;
}

// 戦争中の 2 か国 (寄った絵で作る)。前線の線はこの 2 か国の間だけ
const WAR = new Set();
const atWar = (a, b) => a > 0 && b > 0 && (WAR.has(`${a},${b}`) || WAR.has(`${b},${a}`));
const COAST_IN = 0.55, BORDER_LINE = C(P.LINE_DARK), FRONT = C(P.REL.front);
function pixelNew(wx, wy, fcx, fcy, scale) {
  const hexPx = scale * S3, px = 1 / scale;
  const bg = C(P.BG);
  const far = sampleFar(FAR_NEW, wx, wy, bg);
  const k = ss(2.5, 5, hexPx);
  if (k <= 0) return far;
  const [hc, hr] = toCell(wx, wy);
  const c = cellInfo(hc, hr);
  if (!c) return mix(far, bg, k);
  const water = isWater(c.t);
  let col = landBase(c.i);
  const [cx, cy] = center(hc, hr);
  const p = [wx - cx, wy - cy];
  // 寄ったときの地形の印
  if (!water && hexPx >= 22) col = mul(col, 1 + (terrainMark(c.t, p, scale) - 1) * ss(22, 34, hexPx));
  // 高山 (入れない): 画面で 6 px おきの斜めの筋 (占領地の斜線と逆の向き)
  if (c.t === 12) {
    const st = (((fcx - fcy) / 6) % 1 + 1) % 1;
    col = mul(col, 1 - 0.14 * ss(4, 8, hexPx) * (st < 0.38 ? 1 : 0));
  }
  // 国の色: 引くほど強く、寄るほど地形を見せる
  if (!water && c.o > 0) col = mix(col, natNew[c.o], 0.5 - 0.3 * ss(5, 24, hexPx));
  else if (!water && c.t !== 10 && c.t !== 11) {
    const g = (col[0] + col[1] + col[2]) / 3;
    col = mix(col, [g, g, g], 0.45);
  }
  // 占領地: 支配している国の色の斜線 (画面で 9 px おき、太さ 3 px)
  if (!water && c.ct > 0 && c.ct !== c.o) {
    const st = (((fcx + fcy) / 9) % 1 + 1) % 1;
    col = mix(col, natNew[c.ct], 0.55 * (1 - ss(0.3, 0.36, st)));
  }
  // いちばん近い辺と 2 番目に近い辺を見る (国境の内側の帯をすき間なく塗るため)
  const d6 = DIRS.map((v) => p[0] * v[0] + p[1] * v[1]);
  const order = [0, 1, 2, 3, 4, 5].sort((a, b) => d6[b] - d6[a]);
  const edges = order.slice(0, 2).map((dir) => {
    const edgePx = (IN - d6[dir]) * scale;
    const [nx, ny] = toCell(cx + DIRS[dir][0] * S3, cy + DIRS[dir][1] * S3);
    return { dir, edgePx, nb: cellInfo(nx, ny) };
  });
  const e0 = edges[0];
  const nbWater = e0.nb ? isWater(e0.nb.t) : true;
  // マス目 (寄ったときだけ、うすく。海はもっとうすく)
  col = mix(col, mul(col, water ? 0.92 : 0.87), ss(12, 22, hexPx) * (1 - ss(0, 1, e0.edgePx)));
  // 国境の内側の帯 (国の色を濃く)
  if (!water && c.o > 0) {
    const band = Math.max(2, Math.min(7, hexPx * 0.14));
    for (const e of edges) {
      if (!e.nb || isWater(e.nb.t) || e.nb.o === c.o) continue;
      col = mix(col, natNew[c.o], 0.6 * (1 - ss(band - 1, band, e.edgePx)) * k);
    }
  }
  // 川 (辺の上)。引いたときは中くらい以上の川だけ
  if (!water && (c.river >> DIR_BIT[e0.dir]) & 1) {
    const size = Math.max(1, Math.max(c.rs, e0.nb ? e0.nb.rs : 0));
    const show = size >= 2 ? 1 : ss(4, 7, hexPx);
    const rw = Math.max(0.6 + 0.5 * size, (0.03 + 0.025 * size) * scale);
    col = mix(col, C(P.RIVER), show * (1 - ss(rw - 1, rw, e0.edgePx)));
  }
  // 道路・鉄道 (中心から、つながる辺の真ん中へ。STYLE 3-3)
  if (OPT.roads && !water && (c.roads | c.rails) && hexPx > 7) {
    let road = 1e9, rail = 1e9;
    for (let k2 = 0; k2 < 6; k2++) {
      const b = DIR_BIT[k2];
      const sd = segDist(p[0], p[1], DIRS[k2][0] * IN, DIRS[k2][1] * IN);
      if ((c.rails >> b) & 1) rail = Math.min(rail, sd);
      else if ((c.roads >> b) & 1) road = Math.min(road, sd);
    }
    const a = ss(7, 12, hexPx);
    const roadW = Math.max(1.2, 0.06 * scale), railW = Math.max(1.2, 0.05 * scale);
    col = mix(col, mul(col, 0.6), a * (1 - ss(roadW, roadW + 1, road * scale)));
    col = mix(col, [122, 106, 82], a * (1 - ss(roadW - 1, roadW, road * scale)));
    col = mix(col, [38, 42, 48], a * (1 - ss(railW - 1, railW, rail * scale)));
    const tie = (((Math.hypot(p[0], p[1]) * 7) % 1) > 0.55 ? 1 : 0) * ss(20, 30, hexPx);
    col = mix(col, [38, 42, 48], a * tie * (1 - ss(railW * 2.4 - 1, railW * 2.4, rail * scale)));
  }
  // 補給の重ね色 (段階 1 と同じ赤 → 黄 → 緑、60%)
  if (OPT.supply && !water && c.ct === SELF) {
    const t = SUPPLY[c.i] / 100;
    const sc = t < 0.5 ? [200, 60 + 140 * (t / 0.5), 50] : [200 - 120 * ((t - 0.5) / 0.5), 200, 50 + 30 * ((t - 0.5) / 0.5)];
    col = mix(col, sc, 0.5);
  }
  // 建国できる所は明るく、ほかは暗く。付く領土は金の薄い色
  if (OPT.found) {
    if (TERRITORY[c.i]) col = mix(col, [226, 184, 90], 0.38);
    else col = mul(col, FOUND[c.i] ? 1.12 : 0.42);
  }
  // 岸: 陸の側に暗い線、海の側に明るい波打ちぎわ
  if (water !== nbWater) {
    if (water) col = mix(col, C(P.SURF), 1 - ss(0, 1.6, e0.edgePx));
    else col = mix(col, mul(col, COAST_IN), 1 - ss(0, 1.1, e0.edgePx));
  }
  // 高山のふち (入れない所の縁を暗く)
  if (c.t === 12 && e0.nb && e0.nb.t !== 12 && !isWater(e0.nb.t)) col = mix(col, BORDER_LINE, 0.5 * (1 - ss(0.4, 1.6, e0.edgePx)));
  // 霧: 見えないマスは少し暗く・色を抜く (真っ黒にしない)。選んだ監視塔の見える範囲は明るい線で囲む
  if (OPT.fog) {
    if (!VIS[c.i]) {
      const g = (col[0] + col[1] + col[2]) / 3;
      col = mul(mix(col, [g, g, g], 0.3), 0.62);
    }
    if (e0.nb && SELVIS[c.i] !== SELVIS[e0.nb.i]) col = mix(col, [232, 236, 240], 0.8 * (1 - ss(0.5, 1.5, e0.edgePx)));
  }
  // 国境 (細い暗い線) と前線 (支配が違う: 赤みの太い線)
  if (!water && !nbWater && e0.nb) {
    if (e0.nb.ct !== c.ct && atWar(c.ct, e0.nb.ct)) {
      const fw = Math.max(1.6, Math.min(3.5, 0.08 * scale));
      col = mix(col, FRONT, 1 - ss(fw - 1, fw, e0.edgePx));
    } else if (e0.nb.o !== c.o) {
      const bw = Math.max(0.9, Math.min(1.8, 0.04 * scale));
      col = mix(col, BORDER_LINE, 0.8 * (1 - ss(bw - 0.8, bw, e0.edgePx)));
    }
  }
  // 町・都市・首都の印 (中くらいから)。首都は字の層が星を描くので、ここでは丸い台だけ
  if (c.site > 0 && hexPx > 4) {
    const a = ss(4, 7, hexPx);
    const r = c.site === 3 ? 4.6 : c.site === 2 ? 3.4 : 2.1; // px
    const R = Math.max(r * px, (c.site === 3 ? 0.36 : c.site === 2 ? 0.26 : 0.15) * Math.min(1, 40 / hexPx) * 1.0);
    const s = c.site === 2 ? sdBox(p[0], p[1], R * 0.86) - R * 0.14 : Math.hypot(p[0], p[1]) - R;
    col = mix(col, BORDER_LINE, a * (1 - ss(-0.5, 0.5, (s - 1.3 * px) * scale)));
    col = mix(col, [236, 231, 220], a * (1 - ss(-0.5, 0.5, s * scale)));
    if (c.site === 3) col = mix(col, BORDER_LINE, a * (1 - ss(-0.5, 0.5, (Math.hypot(p[0], p[1]) - R * 0.42) * scale)));
  }
  return mix(far, col, k);
}

// ---------- PNG ----------
const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (b) => {
  let c = -1;
  for (const v of b) c = CRC[(c ^ v) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) raw[y * (w * 3 + 1) + 1 + x * 3 + k] = rgba[(y * w + x) * 3 + k];
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- 枠 ----------
function render(view, style, dpr = 2) {
  const { W, H, hexPx, col, row } = view;
  const scale = hexPx / S3;
  const [cwx, cwy] = center(col, row);
  const w = Math.round(W * dpr), h = Math.round(H * dpr);
  const out = new Uint8Array(w * h * 3);
  const fn = style === 'now' ? pixelNow : pixelNew;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const fcx = (x + 0.5) / dpr, fcy = (y + 0.5) / dpr;
      const wx = cwx + (fcx - W / 2) / scale, wy = cwy + (fcy - H / 2) / scale;
      const c = fn(wx, wy, fcx, fcy, scale);
      const o = (y * w + x) * 3;
      out[o] = Math.max(0, Math.min(255, c[0]));
      out[o + 1] = Math.max(0, Math.min(255, c[1]));
      out[o + 2] = Math.max(0, Math.min(255, c[2]));
    }
  return png(w, h, out);
}
function toScreen(view, c, r) {
  const scale = view.hexPx / S3;
  const [cwx, cwy] = center(view.col, view.row);
  let [x, y] = center(c, r);
  let dx = x - cwx;
  const ww = COLS * S3;
  dx -= Math.round(dx / ww) * ww;
  return [view.W / 2 + dx * scale, view.H / 2 + (y - cwy) * scale];
}

// 国名の位置 (LabelLayer の countryCentroids と同じ: 円の上の平均)
function centroids() {
  const acc = new Map();
  for (let r = 0; r < ROWS; r += 2)
    for (let c = 0; c < COLS; c += 2) {
      const o = OWNER[r * COLS + c];
      if (!o) continue;
      const a = (c / COLS) * Math.PI * 2;
      const e = acc.get(o) ?? { sx: 0, sy: 0, r: 0, n: 0 };
      e.sx += Math.cos(a);
      e.sy += Math.sin(a);
      e.r += r;
      e.n++;
      acc.set(o, e);
    }
  const out = [];
  for (const [id, e] of acc) {
    let a = Math.atan2(e.sy, e.sx);
    if (a < 0) a += Math.PI * 2;
    out.push({ id, col: Math.round((a / (Math.PI * 2)) * COLS) % COLS, row: Math.round(e.r / e.n), size: e.n * 4 });
  }
  return out;
}
const CENT = centroids();

// 寄った絵に置く場所を探す: 国境・川・町がそろう所
function findCloseSpot(c0, r0, radius) {
  let best = null, bs = -1;
  for (let r = r0 - radius; r <= r0 + radius; r += 2)
    for (let c = c0 - radius * 2; c <= c0 + radius * 2; c += 2) {
      let border = 0, river = 0, town = 0, water = 0, land = 0;
      const owners = new Set();
      for (let y = r - 8; y <= r + 8; y++)
        for (let x = c - 14; x <= c + 14; x++) {
          const i = idx(x, y);
          if (i < 0) continue;
          if (isWater(TERR[i])) water++;
          else {
            land++;
            if (OWNER[i]) owners.add(OWNER[i]);
          }
          if (RIVER[i]) river++;
          if (SITE[i]) town++;
          const j = nbIdx(i, 0);
          if (j >= 0 && OWNER[i] && OWNER[j] && OWNER[i] !== OWNER[j]) border++;
        }
      if (owners.size !== 2 || land < 300) continue;
      const s = Math.min(border, 25) * 3 + Math.min(river, 40) + Math.min(town, 6) * 8 + (water > 20 && water < 150 ? 40 : 0);
      if (s > bs) (bs = s), (best = [c, r, [...owners]]);
    }
  return best;
}

// ---------- 枠を決めて描く ----------
const zira = nations.find((n) => n.id === 16).capitalHex;
const spot = findCloseSpot(zira[0] + 10, zira[1] + 10, 30);
const [scol, srow, pair] = spot;
const VIEWS = {
  world: { W: 1200, H: 620, hexPx: 1.2, col: 500, row: 250 },
  region: { W: 1200, H: 700, hexPx: 6, col: scol, row: srow - 6 },
  close: { W: 1200, H: 700, hexPx: 40, col: scol, row: srow },
  phone: { W: 390, H: 640, hexPx: 34, col: scol, row: srow },
};

// 寄った絵: 2 か国が戦争中として、A が B の一部を占領した形を作る
const [A, B] = pair;
WAR.add(`${A},${B}`);
const cl = VIEWS.close;
const occupied = [];
{
  // 国境に接する B のマスから 2 マス分を A の支配に (絵の左半分だけ)
  const edgeB = [];
  for (let y = cl.row - 9; y <= cl.row + 9; y++)
    for (let x = cl.col - 15; x <= cl.col + 15; x++) {
      const i = idx(x, y);
      if (i < 0 || OWNER[i] !== B || isWater(TERR[i])) continue;
      for (let d = 0; d < 6; d++) {
        const j = nbIdx(i, d);
        if (j >= 0 && OWNER[j] === A) {
          edgeB.push(i);
          break;
        }
      }
    }
  const sx = (i) => toScreen(cl, i % COLS, Math.floor(i / COLS))[0];
  let ring = edgeB.filter((i) => sx(i) < cl.W * 0.55);
  for (const i of ring) (CTRL[i] = A), occupied.push(i);
  const ring2 = [];
  for (const i of ring)
    for (let d = 0; d < 6; d++) {
      const j = nbIdx(i, d);
      if (j >= 0 && OWNER[j] === B && CTRL[j] === B && !isWater(TERR[j]) && sx(j) < cl.W * 0.5) ring2.push(j);
    }
  for (const j of ring2) (CTRL[j] = A), occupied.push(j);
}

// 部隊の置き場所 (寄った絵・スマホの絵)
function placeUnits(view) {
  const units = [];
  const used = new Set();
  const inView = (c, r) => {
    const [x, y] = toScreen(view, c, r);
    return x > 30 && y > 40 && x < view.W - 30 && y < view.H - 30;
  };
  // 前線の両側
  for (let y = view.row - 12; y <= view.row + 12; y++)
    for (let x = view.col - 20; x <= view.col + 20; x++) {
      const i = idx(x, y);
      if (i < 0 || isWater(TERR[i]) || !inView(x, y)) continue;
      let front = false;
      for (let d = 0; d < 6; d++) {
        const j = nbIdx(i, d);
        if (j >= 0 && !isWater(TERR[j]) && CTRL[j] && CTRL[j] !== CTRL[i] && CTRL[i]) front = true;
      }
      if (!front) continue;
      if ((x * 7 + y * 13) % 3 !== 0) continue;
      let near = false;
      for (const u of used) {
        const [uc, ur] = u.split(',').map(Number);
        if (Math.abs(uc - x) + Math.abs(ur - y) < 3) near = true;
      }
      if (near) continue;
      used.add(`${x},${y}`);
      const side = CTRL[i];
      const n = units.length;
      units.push({ col: x, row: y, country: side, kind: [0, 3, 0, 4, 1, 5, 0, 2][n % 8], count: [1, 2, 1, 3, 1, 1, 2, 1][n % 8], rank: [1, 2, 0, 1, 3, 1, 0, 2][n % 8], str: [0.92, 0.64, 0.81, 0.4, 1, 0.73, 0.55, 0.88][n % 8], org: [0.7, 0.35, 0.9, 0.2, 0.95, 0.6, 0.45, 0.8][n % 8] });
    }
  // 輸送船: 岸に近い海
  outer: for (let y = view.row - 10; y <= view.row + 10; y++)
    for (let x = view.col - 18; x <= view.col + 18; x++) {
      const i = idx(x, y);
      if (i >= 0 && TERR[i] === 1 && SEA_D[i] === 2 && inView(x, y)) {
        units.push({ col: x, row: y, country: A, kind: 6, count: 1, rank: 1, str: 1, org: 0.85 });
        break outer;
      }
    }
  return units.map((u) => ({ ...u, xy: toScreen(view, u.col, u.row) }));
}

function overlay(view, name) {
  const pad = 80;
  const on = ([x, y]) => x > -pad && y > -pad && x < view.W + pad && y < view.H + pad;
  const caps = sites
    .filter((s) => s.kind === 'capital')
    .map((s) => ({ name: s.name, nation: s.nation, xy: toScreen(view, s.q, s.r) }))
    .filter((s) => on(s.xy));
  const cities = sites
    .filter((s) => s.kind !== 'capital' && s.name)
    .map((s) => ({ name: s.name, kind: s.kind, nation: s.nation, xy: toScreen(view, s.q, s.r) }))
    .filter((s) => on(s.xy));
  const countries = CENT.map((c) => {
    const n = nations.find((x) => x.id === c.id);
    return { id: c.id, name: n.name, size: c.size, xy: toScreen(view, c.col, c.row), colorNow: n.color, colorNew: mapped[nations.indexOf(n)] };
  }).filter((c) => on(c.xy));
  const o = { view, name, hexPx: view.hexPx, caps, cities, countries };
  if (name === 'close' || name === 'phone') {
    o.units = placeUnits(view);
    o.self = A;
    o.enemy = B;
    // 戦場: 占領地の外側 (B が守っているマスで A の部隊ととなり合う所) を 1 つ
    const bu = o.units.find((u) => u.country === B);
    if (bu) o.battles = [{ xy: bu.xy, attacker: A }];
  }
  return o;
}

const meta = {};
for (const [name, v] of Object.entries(VIEWS)) {
  const t0 = Date.now();
  for (const style of ['now', 'new']) fs.writeFileSync(path.join(OUT, `${name}_${style}.png`), render(v, style));
  meta[name] = overlay(v, name);
  console.log(name, `${Date.now() - t0} ms`);
}
meta.nations = nations.map((n, i) => ({ id: n.id, name: n.name, now: n.color, new: mapped[i] }));
fs.writeFileSync(path.join(OUT, 'overlay.js'), `// render.mjs が書いた。地図の上の字と札の位置\nwindow.OVERLAY = ${JSON.stringify(meta)};\n`);
console.log('寄った絵の場所', scol, srow, '国', A, B);

// ======================= 段階 2 と横向きの見本 =======================
SELF = A;
const DEP = layer(6), ZONE = layer(4);
const land = (i) => i >= 0 && !isWater(TERR[i]) && TERR[i] !== 10 && TERR[i] !== 11 && TERR[i] !== 12;
function hexPath(a, b, ok, maxN = 4000) {
  const prev = new Map([[a, -1]]);
  let q = [a];
  while (q.length && prev.size < maxN) {
    const nq = [];
    for (const i of q) {
      if (i === b) {
        const out = [];
        for (let k = b; k !== -1; k = prev.get(k)) out.push(k);
        return out.reverse();
      }
      for (let d = 0; d < 6; d++) {
        const j = nbIdx(i, d);
        if (j >= 0 && !prev.has(j) && ok(j)) (prev.set(j, i), nq.push(j));
      }
    }
    q = nq;
  }
  return null;
}
function link(pth, arr) {
  for (let k = 0; k + 1 < pth.length; k++)
    for (let d = 0; d < 6; d++)
      if (nbIdx(pth[k], d) === pth[k + 1]) {
        arr[pth[k]] |= 1 << d;
        arr[pth[k + 1]] |= 1 << ((d + 3) % 6);
      }
}
const cv = VIEWS.close;
const near = (i, R) => {
  const c = i % COLS, r = Math.floor(i / COLS);
  return Math.abs(r - cv.row) <= R && Math.abs(((c - cv.col + COLS * 1.5) % COLS) - COLS / 2) <= R * 1.6;
};
const sitesIn = (who) => {
  const out = [];
  for (let i = 0; i < N; i++) if (SITE[i] && OWNER[i] === who && near(i, 22)) out.push(i);
  return out;
};
const sitesA = sitesIn(A), sitesB = sitesIn(B);
const okOwn = (who) => (j) => land(j) && OWNER[j] === who && near(j, 30);
// 鉄道: 自国の町を順につなぐ。道路: どの町も近い町へ
const rails = [];
const byX = (arr) => [...arr].sort((a, b) => toScreen(cv, a % COLS, Math.floor(a / COLS))[0] - toScreen(cv, b % COLS, Math.floor(b / COLS))[0]);
{
  const sa = byX(sitesA);
  for (let k = 0; k + 1 < sa.length; k++) {
    const pt = hexPath(sa[k], sa[k + 1], okOwn(A));
    if (pt) (link(pt, RAILS), rails.push(pt));
  }
  for (const list of [sitesA, sitesB]) {
    const who = OWNER[list[0]];
    for (const a of list) {
      let best = null;
      for (const b of list) {
        if (a === b) continue;
        const pt = hexPath(a, b, okOwn(who), 1500);
        if (pt && (!best || pt.length < best.length)) best = pt;
      }
      if (best) link(best, ROADS);
    }
  }
}
// 補給: 自国の町・都市と鉄道の上から、支配しているマスへ。遠いほど弱い
{
  const dist = new Int16Array(N).fill(-1);
  let q = [];
  for (let i = 0; i < N; i++) if (CTRL[i] === A && (SITE[i] || RAILS[i]) && near(i, 40)) (dist[i] = 0), q.push(i);
  for (let k = 1; q.length && k < 30; k++) {
    const nq = [];
    for (const i of q)
      for (let d = 0; d < 6; d++) {
        const j = nbIdx(i, d);
        if (j >= 0 && dist[j] < 0 && land(j) && CTRL[j] === A) (dist[j] = k), nq.push(j);
      }
    q = nq;
  }
  for (let i = 0; i < N; i++) if (CTRL[i] === A) SUPPLY[i] = dist[i] < 0 ? 5 : Math.max(5, 100 - dist[i] * 9);
}
// 建国: 候補地 1 つの真ん中に首都を置き、無主地を 60 マス
const zoneId = 1;
let zc = null;
{
  const zs = [];
  for (let i = 0; i < N; i++) if (ZONE[i] === zoneId && land(i)) zs.push(i);
  const cx = zs.reduce((a, i) => a + (i % COLS), 0) / zs.length, cy = zs.reduce((a, i) => a + Math.floor(i / COLS), 0) / zs.length;
  zc = zs.reduce((b, i) => (Math.hypot((i % COLS) - cx, Math.floor(i / COLS) - cy) < Math.hypot((b % COLS) - cx, Math.floor(b / COLS) - cy) ? i : b), zs[0]);
  for (let i = 0; i < N; i++) if (land(i) && OWNER[i] === 0) FOUND[i] = 1;
  let q = [zc], n = 1;
  TERRITORY[zc] = 1;
  while (q.length && n < 60) {
    const nq = [];
    for (const i of q)
      for (let d = 0; d < 6 && n < 60; d++) {
        const j = nbIdx(i, d);
        if (j >= 0 && FOUND[j] && !TERRITORY[j]) (TERRITORY[j] = 1), n++, nq.push(j);
      }
    q = nq;
  }
}

const V2 = {
  stage2: { ...VIEWS.close },
  land: { W: 852, H: 393, hexPx: 18, col: cv.col, row: cv.row },
  land_world: { W: 852, H: 393, hexPx: 1.7, col: 500, row: 200 },
  found: { W: 852, H: 393, hexPx: 9, col: zc % COLS, row: Math.floor(zc / COLS) },
};
const xyOf = (v, i) => toScreen(v, i % COLS, Math.floor(i / COLS));
const inV = (v, i, m = 20) => {
  const [x, y] = xyOf(v, i);
  return x > m && y > m && x < v.W - m && y < v.H - m;
};
function stage2Overlay(v) {
  const o = overlay(v, 'close');
  // 資源の産地
  o.deposits = [];
  for (let i = 0; i < N; i++) if ((DEP[i] & 7) && !(DEP[i] & 32) && near(i, 20) && inV(v, i)) o.deposits.push({ xy: xyOf(v, i), kind: DEP[i] & 7, amount: (DEP[i] >> 3) & 3, i });
  // 建物: 自国の町・都市のとなりに工場・発電所、産地に鉱山・油井、岸の町に港、空港
  const used = new Set(o.units.map((u) => idx(u.col, u.row)));
  const put = (i, key) => {
    if (i < 0 || used.has(i) || !land(i) || !inV(v, i, 30)) return false;
    used.add(i);
    o.buildings.push({ xy: xyOf(v, i), key, i });
    return true;
  };
  o.buildings = [];
  const keys = ['munitions_factory', 'civilian_factory', 'power_thermal', 'airfield', 'training_ground'];
  let kk = 0;
  for (const s of [...sitesA, ...sitesB]) {
    if (!inV(v, s)) continue;
    for (let d = 0; d < 6 && kk < keys.length * 2; d++) if (put(nbIdx(s, (d + kk) % 6), keys[kk % keys.length])) { kk++; break; }
    // 港: 岸の町
    for (let d = 0; d < 6; d++) {
      const j = nbIdx(s, d);
      if (j >= 0 && isWater(TERR[j])) { o.buildings.push({ xy: xyOf(v, s), key: 'port', i: s, onSite: true }); break; }
    }
  }
  for (const dp of o.deposits) if (OWNER[dp.i] && dp.amount >= 2) put(dp.i, dp.kind === 3 ? 'oil_well' : dp.kind === 4 ? 'plantation' : 'mine');
  // 防御物: 敵 (B) の側、前線の 2 マス後ろに防壁の列・塹壕・トーチカ・地雷原、岸に沿岸砲台
  o.defenses = [];
  const frontB = [];
  for (let i = 0; i < N; i++) {
    if (!near(i, 20) || CTRL[i] !== B || !land(i) || !inV(v, i, 30)) continue;
    let dd = 9;
    for (let d = 0; d < 6; d++) { const j = nbIdx(i, d); if (j >= 0 && CTRL[j] === A) dd = 1; }
    if (dd === 1) frontB.push(i);
  }
  const ring2 = new Set();
  for (const i of frontB) for (let d = 0; d < 6; d++) { const j = nbIdx(i, d); if (j >= 0 && CTRL[j] === B && land(j) && !frontB.includes(j)) ring2.add(j); }
  const wallCells = byX([...ring2]).slice(0, 7);
  const isWall = new Set(wallCells);
  for (const i of wallCells) {
    const conn = [];
    for (let d = 0; d < 6; d++) if (isWall.has(nbIdx(i, d))) conn.push(d);
    o.defenses.push({ xy: xyOf(v, i), key: conn.length ? 'wall' : 'wall_tower', conn, i });
  }
  // 離れた塔を 1 つ
  const lone = [...ring2].find((i) => !isWall.has(i) && ![...isWall].some((w) => { for (let d = 0; d < 6; d++) if (nbIdx(w, d) === i) return true; return false; }) && !used.has(i));
  if (lone !== undefined) o.defenses.push({ xy: xyOf(v, lone), key: 'wall_tower', conn: [], i: lone });
  const other = ['trench', 'pillbox', 'minefield', 'tank_trap', 'barbed_wire', 'gun_battery', 'aa_battery'];
  let ok = 0;
  for (const i of frontB) {
    if (ok >= other.length) break;
    if (used.has(i) || isWall.has(i)) continue;
    if ((i * 7) % 3) continue;
    o.defenses.push({ xy: xyOf(v, i), key: other[ok++], conn: [], i });
  }
  // 沿岸砲台: 自国の岸
  for (let i = 0; i < N && !o.defenses.some((d) => d.key === 'coastal_battery'); i++) {
    if (!near(i, 20) || CTRL[i] !== A || !land(i) || !inV(v, i, 40) || used.has(i)) continue;
    for (let d = 0; d < 6; d++) { const j = nbIdx(i, d); if (j >= 0 && isWater(TERR[j])) { o.defenses.push({ xy: xyOf(v, i), key: 'coastal_battery', conn: [], i }); break; } }
  }
  // 船: 岸から 2〜3 マスの海に 2 つ (艦隊と輸送船)
  o.ships = [];
  for (let i = 0; i < N && o.ships.length < 2; i++) {
    if (!near(i, 20) || TERR[i] !== 1 || SEA_D[i] !== 3 || !inV(v, i, 40)) continue;
    if (o.ships.some((s) => Math.hypot(s.xy[0] - xyOf(v, i)[0], s.xy[1] - xyOf(v, i)[1]) < 120)) continue;
    o.ships.push({ xy: xyOf(v, i), kind: o.ships.length ? 'units/20_transport' : 'units/17_battleship', count: o.ships.length ? 1 : 3, rank: 2, str: 0.95, org: 0.9, country: A });
  }
  // 補給の幹線 (鉄道) と拠点
  o.trunks = rails.map((pt, k) => ({ pts: pt.map((i) => xyOf(v, i)), load: [0.45, 0.85, 1.1][k % 3] }));
  o.depots = sitesA.filter((i) => inV(v, i)).map((i, k) => ({ xy: xyOf(v, i), stock: [0.8, 0.35, 0.12, 0.6][k % 4] }));
  // 届いていない部隊 (占領地の奥)
  o.units.forEach((u) => { if (u.country === A && SUPPLY[idx(u.col, u.row)] < 40) u.lack = ['fuel', 'ammo']; });
  if (!o.units.some((u) => u.lack)) { const u = o.units.find((u) => u.country === A); if (u) u.lack = ['fuel']; }
  return o;
}
const meta2 = {};
const r2 = (name, v, opt) => {
  Object.assign(OPT, { roads: false, supply: false, found: false }, opt);
  fs.writeFileSync(path.join(OUT, `${name}.png`), render(v, 'new'));
};
r2('stage2_new', V2.stage2, { roads: true });
r2('stage2_supply', V2.stage2, { roads: true, supply: true });
meta2.stage2 = stage2Overlay(V2.stage2);
r2('land_new', V2.land, { roads: true });
meta2.land = { ...overlay(V2.land, 'close'), units: placeUnits(V2.land), self: A, enemy: B };
r2('land_world_new', V2.land_world, {});
meta2.land_world = overlay(V2.land_world, 'world');
r2('found_new', V2.found, { found: true });
meta2.found = overlay(V2.found, 'world');
meta2.found.capital = xyOf(V2.found, zc);
meta2.found.deposits = [];
for (let i = 0; i < N; i++) if (TERRITORY[i] && (DEP[i] & 7) && !(DEP[i] & 32)) meta2.found.deposits.push({ xy: xyOf(V2.found, i), kind: DEP[i] & 7 });
// ---------- 高山・峠・霧と監視塔 ----------
const cube = (i) => { const r = Math.floor(i / COLS), c = i % COLS; const x = c - (r - (r & 1)) / 2; return [x, -x - r, r]; };
const hexDist = (a, b) => {
  const A = cube(a), B = cube(b);
  let dx = A[0] - B[0];
  // 東西の回り込み (列で 1000)
  if (Math.abs(dx) > COLS / 2) dx -= Math.sign(dx) * COLS;
  const dz = A[2] - B[2], dy = -dx - dz;
  return Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz));
};
const losClear = (a, b) => {
  const n = hexDist(a, b);
  const [ax, ay] = center(a % COLS, Math.floor(a / COLS)), [bx0, by] = center(b % COLS, Math.floor(b / COLS));
  let bx = bx0;
  const ww = COLS * S3;
  bx -= Math.round((bx - ax) / ww) * ww;
  for (let k = 1; k < n; k++) {
    const t = k / n, [c2, r2] = toCell(ax + (bx - ax) * t + 1e-6, ay + (by - ay) * t + 1e-6);
    const j = idx(c2, r2);
    if (j >= 0 && TERR[j] === 12) return false;
  }
  return true;
};
function see(src, R, out) {
  const r0 = Math.floor(src / COLS), c0 = src % COLS;
  for (let y = r0 - R; y <= r0 + R; y++)
    for (let x = c0 - R - 1; x <= c0 + R + 1; x++) {
      const j = idx(x, y);
      if (j >= 0 && hexDist(src, j) <= R && losClear(src, j)) out[j] = 1;
    }
}
const PASS = [275, 146];
const passI = idx(PASS[0], PASS[1]);
const V3 = {
  alpine: { W: 1200, H: 700, hexPx: 9, col: PASS[0], row: PASS[1] },
  fog: { W: 1200, H: 700, hexPx: 24, col: PASS[0], row: PASS[1] },
  fog_land: { W: 852, H: 393, hexPx: 20, col: PASS[0], row: PASS[1] },
};
// 見る側 = 峠の持ち主。相手 = 峠のまわりのとなりの国
const FSELF = OWNER[passI] || OWNER[nbIdx(passI, 0)];
let FENEMY = 0;
{
  const cnt = new Map();
  for (let y = PASS[1] - 12; y <= PASS[1] + 12; y++) for (let x = PASS[0] - 18; x <= PASS[0] + 18; x++) { const o = OWNER[idx(x, y)]; if (o && o !== FSELF) cnt.set(o, (cnt.get(o) || 0) + 1); }
  FENEMY = [...cnt].sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
}
CTRL.set(OWNER);
WAR.clear();
WAR.add(`${FSELF},${FENEMY}`);
const fv = V3.fog;
const inFog = (i, m = 30) => inV(fv, i, m);
// 監視塔: 高山のとなりの山 (峠に近い順)
let tower = -1;
{
  let bd = 1e9;
  for (let y = PASS[1] - 8; y <= PASS[1] + 8; y++)
    for (let x = PASS[0] - 12; x <= PASS[0] + 12; x++) {
      const i = idx(x, y);
      if (i < 0 || TERR[i] !== 5 || OWNER[i] !== FSELF || !inFog(i, 60)) continue;
      let adjHigh = false;
      for (let d = 0; d < 6; d++) if (TERR[nbIdx(i, d)] === 12) adjHigh = true;
      const dd = hexDist(i, passI);
      if (adjHigh && dd > 1 && dd < bd) (bd = dd), (tower = i);
    }
}
const towerR = 6 + 2 + 1; // 基準 6・山 +2・高山のとなり +1 (GAME_RULES 10 章)
// 自国の部隊 (峠と、そのまわりの自国の陸)
const fogUnits = [];
{
  const cand = [];
  for (let y = PASS[1] - 10; y <= PASS[1] + 10; y++) for (let x = PASS[0] - 16; x <= PASS[0] + 16; x++) { const i = idx(x, y); if (land(i) && inFog(i)) cand.push(i); }
  const mine = cand.filter((i) => OWNER[i] === FSELF && i !== tower).sort((a, b) => hexDist(a, passI) - hexDist(b, passI));
  const theirs = cand.filter((i) => OWNER[i] === FENEMY).sort((a, b) => hexDist(a, passI) - hexDist(b, passI));
  const pick = (list, n, gap) => { const out = []; for (const i of list) { if (out.length >= n) break; if (out.every((j) => hexDist(i, j) >= gap)) out.push(i); } return out; };
  pick(mine, 4, 3).forEach((i, k) => fogUnits.push({ i, country: FSELF, kind: [0, 1, 0, 3][k], rank: [1, 2, 1, 1][k], str: 0.9, org: 0.85, count: [2, 1, 1, 1][k], sight: [2, 2, 2, 1][k] }));
  pick(theirs, 7, 2).forEach((i, k) => fogUnits.push({ i, country: FENEMY, kind: [0, 3, 0, 4, 1, 0, 2][k], rank: [1, 1, 2, 1, 0, 1, 1][k], str: 0.8, org: 0.7, count: 1 }));
}
// 見える所: 自国のマス +1・町 2・都市 3・部隊 (種類ごと)・監視塔
{
  for (let y = PASS[1] - 30; y <= PASS[1] + 30; y++)
    for (let x = PASS[0] - 40; x <= PASS[0] + 40; x++) {
      const i = idx(x, y);
      if (i < 0 || OWNER[i] !== FSELF) continue;
      VIS[i] = 1;
      for (let d = 0; d < 6; d++) { const j = nbIdx(i, d); if (j >= 0) VIS[j] = 1; }
      if (SITE[i]) see(i, SITE[i] === 1 ? 2 : 3, VIS);
    }
  for (const u of fogUnits) if (u.country === FSELF) see(u.i, u.sight + (TERR[u.i] === 4 ? 1 : TERR[u.i] === 5 ? 2 : 0), VIS);
  if (tower >= 0) (see(tower, towerR, VIS), see(tower, towerR, SELVIS));
}
// 隠れる地形 (森・密林・山・都市) の敵は、監視塔かとなりのマスからだけ
const hiddenTerr = (i) => TERR[i] === 3 || TERR[i] === 9 || TERR[i] === 5 || SITE[i] >= 2;
const seenEnemy = (i) => VIS[i] && (!hiddenTerr(i) || SELVIS[i] || fogUnits.some((u) => u.country === FSELF && hexDist(u.i, i) <= 1));
const r3 = (name, v, opt) => {
  Object.assign(OPT, { roads: false, supply: false, found: false, fog: false }, opt);
  fs.writeFileSync(path.join(OUT, `${name}.png`), render(v, opt.style || 'new'));
};
r3('alpine_now', V3.alpine, { style: 'now' });
r3('alpine_new', V3.alpine, {});
r3('fog_new', V3.fog, { fog: true });
r3('fog_land_new', V3.fog_land, { fog: true });
const passes = [];
for (let i = 0; i < N; i++) if (FLAGS[i] & 128) passes.push(i);
const fogMeta = (v, name) => {
  const o = overlay(v, 'world');
  o.passHexes = passes.filter((i) => inV(v, i, 0)).map((i) => xyOf(v, i));
  o.passName = { name: 'グラウ東の峠', xy: xyOf(v, passI) };
  o.tower = tower >= 0 ? { xy: xyOf(v, tower), r: towerR } : null;
  o.units = fogUnits.filter((u) => inV(v, u.i, 20)).map((u) => ({ ...u, xy: xyOf(v, u.i), visible: u.country === FSELF || seenEnemy(u.i) }));
  // 最後に見た所: 見えていない敵を 1 つ
  const g = o.units.find((u) => !u.visible);
  if (g) g.ghost = 3;
  o.self = FSELF;
  o.enemy = FENEMY;
  return o;
};
meta2.alpine = fogMeta(V3.alpine, 'alpine');
meta2.fog = fogMeta(V3.fog, 'fog');
meta2.fog_land = fogMeta(V3.fog_land, 'fog_land');
console.log('霧', '自国', FSELF, '相手', FENEMY, '塔', tower, '見える敵', meta2.fog.units.filter((u) => u.country === FENEMY && u.visible).length, '/', meta2.fog.units.filter((u) => u.country === FENEMY).length, '峠のマス', passes.length);
meta2.nations = meta.nations;
meta2.self = A;
fs.writeFileSync(path.join(OUT, 'overlay2.js'), `// render.mjs が書いた (段階 2 と横向き)\nwindow.OVERLAY2 = ${JSON.stringify(meta2)};\n`);
console.log('段階 2', meta2.stage2.buildings.length, '建物', meta2.stage2.defenses.length, '防御物', meta2.stage2.deposits.length, '産地', rails.length, '鉄道', meta2.stage2.ships.length, '船');

// ---------- 城門の見本 (gate.html) の下の地図: 1 マス 64 px、横向き 852×393 ----------
Object.assign(OPT, { roads: false, supply: false, found: false, fog: false });
CTRL.set(OWNER);
fs.writeFileSync(path.join(OUT, 'gate_base.png'), render({ W: 852, H: 393, hexPx: 64, col: 475, row: 228 }, 'new'));
console.log('城門の下の地図');
