// 世界づくり部: 地図データからプレビュー画像 (PNG) と見る用のページを作る
import fs from 'node:fs';
import path from 'node:path';
import { encodePNG, hex2rgb, nb, ellipse } from './lib.mjs';

const SQ3 = Math.sqrt(3);
const NVEC = [[1, 0], [0.5, -0.8660254], [-0.5, -0.8660254], [-1, 0], [-0.5, 0.8660254], [0.5, 0.8660254]];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const C = (h) => hex2rgb(h);

// 1 マスの横幅 s ピクセルで、範囲 [q0, q0+wq) × [r0, r0+hr) を描く。r0 は偶数
export function raster(s, q0, r0, wq, hr, W, H, colorFn) {
  const R = s / SQ3;
  const width = Math.round(wq * s + s / 2), height = Math.round(1.5 * R * (hr - 1) + 2 * R);
  const buf = Buffer.alloc(width * height * 3);
  for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
    const x = px + 0.5 - s / 2, y = py + 0.5 - R;
    let fq = (SQ3 / 3 * x - y / 3) / R, fr = (2 / 3 * y) / R, fs = -fq - fr;
    let rq = Math.round(fq), rr = Math.round(fr), rs = Math.round(fs);
    const dqq = Math.abs(rq - fq), drr = Math.abs(rr - fr), dss = Math.abs(rs - fs);
    if (dqq > drr && dqq > dss) rq = -rr - rs; else if (drr > dss) rr = -rq - rs;
    const row = rr, col = rq + (row - (row & 1)) / 2;
    const gr = r0 + row, gq = ((q0 + col) % W + W) % W;
    let c;
    if (gr < 0 || gr >= H || row < 0 || row >= hr) c = [235, 235, 235];
    else {
      const ccx = s * (col + 0.5 * (row & 1)) + s / 2, ccy = 1.5 * R * row + R;
      c = colorFn(gr * W + gq, px + 0.5 - ccx, py + 0.5 - ccy, px, py);
    }
    const o = (py * width + px) * 3; buf[o] = c[0]; buf[o + 1] = c[1]; buf[o + 2] = c[2];
  }
  return { width, height, buf, R };
}
// 辺までの距離 (ピクセル)
const edgeDist = (s, dx, dy, d) => s / 2 - (dx * NVEC[d][0] + dy * NVEC[d][1]);

function stampCircle(img, x, y, rad, col, ring = false) {
  const { width, height, buf } = img;
  for (let py = Math.floor(y - rad - 1); py <= Math.ceil(y + rad + 1); py++) for (let px = Math.floor(x - rad - 1); px <= Math.ceil(x + rad + 1); px++) {
    if (px < 0 || py < 0 || px >= width || py >= height) continue;
    const d = Math.hypot(px + 0.5 - x, py + 0.5 - y);
    const inside = ring ? Math.abs(d - rad) < 0.6 : d <= rad;
    if (!inside) continue;
    const o = (py * width + px) * 3; buf[o] = col[0]; buf[o + 1] = col[1]; buf[o + 2] = col[2];
  }
}
function stampSquare(img, x, y, half, col, inner) {
  const { width, buf } = img;
  for (let py = Math.round(y - half); py <= Math.round(y + half); py++) for (let px = Math.round(x - half); px <= Math.round(x + half); px++) {
    if (px < 0 || py < 0 || px >= width || py >= img.height) continue;
    const edge = Math.abs(px - Math.round(x)) === Math.round(half) || Math.abs(py - Math.round(y)) === Math.round(half);
    const c = inner && !edge ? inner : col;
    const o = (py * width + px) * 3; buf[o] = c[0]; buf[o + 1] = c[1]; buf[o + 2] = c[2];
  }
}

export function renderAll(st) {
  const { W, H, T, terrain, land, owner, colony, zone, elev, temp, moist, river, riverStr, deposit, pop, food, hydro, site, sites, nations, zones, outDir, log, pass, passes } = st;
  fs.mkdirSync(outDir, { recursive: true });
  const N = W * H;

  // 陰影 (北西から光)
  const shade = new Float32Array(N).fill(1);
  for (let i = 0; i < N; i++) {
    if (!land[i]) continue;
    const e = (d) => { const k = nb(i, d); return k >= 0 && land[k] ? elev[k] : 0; };
    const g = (e(3) - e(0)) + 0.5 * (e(2) + e(1) - e(4) - e(5));
    shade[i] = Math.max(0.72, Math.min(1.3, 1 + 1.5 * g));
  }
  // 地形の色
  const tcol = new Array(N);
  const P = {
    deep: C('#22415a'), shallow: C('#31607e'), storm: C('#3b404b'), storm2: C('#2f333c'), ice: C('#e9eef1'),
    steppe: C('#cdbf8c'), green: C('#a4b77b'), forest: C('#6a8c58'), taiga: C('#567562'), hillDry: C('#b9a57a'), hillGreen: C('#98a172'),
    mountain: C('#8b8075'), snow: C('#e2ded7'), marsh: C('#6f8f80'), desert: C('#e2cb93'), rockDesert: C('#cdb07e'), tundra: C('#aeb1a3'), jungle: C('#3e6e44'), high: C('#5e554f'), highSnow: C('#f4f2ee'), pass: C('#e0a23a'),
  };
  for (let i = 0; i < N; i++) {
    const t = terrain[i]; const m = moist[i];
    let c;
    switch (t) {
      case T.DEEP: c = P.deep; break;
      case T.SHALLOW: c = P.shallow; break;
      case T.STORM: c = P.storm; break;
      case T.ICE: c = P.ice; break;
      case T.PLAIN: c = mix(P.steppe, P.green, Math.max(0, Math.min(1, (m - 0.25) / 0.35))); break;
      case T.FOREST: c = temp[i] < 0.45 ? P.taiga : P.forest; break;
      case T.HILL: c = mix(P.hillDry, P.hillGreen, Math.max(0, Math.min(1, (m - 0.3) / 0.3))); break;
      case T.MOUNTAIN: c = elev[i] > 1.02 || temp[i] < 0.12 ? P.snow : mix(P.mountain, P.snow, Math.max(0, Math.min(0.5, (elev[i] - 0.75) * 1.5))); break;
      case T.MARSH: c = P.marsh; break;
      case T.DESERT: c = elev[i] > 0.3 ? P.rockDesert : P.desert; break;
      case T.TUNDRA: c = P.tundra; break;
      case T.JUNGLE: c = P.jungle; break;
      case T.HIGH: c = elev[i] > 0.95 || temp[i] < 0.3 ? P.highSnow : P.high; break;
      default: c = [255, 0, 255];
    }
    if (land[i]) c = c.map((v) => Math.min(255, v * shade[i]));
    tcol[i] = c;
  }
  const ownerKey = (i) => (!land[i] ? -1 : owner[i] ? owner[i] * 2 + colony[i] : zone[i] ? 1000 + zone[i] : 0);
  const nationCol = Object.fromEntries(nations.map((n) => [n.id, C(n.color)]));
  const RIVER = C('#4f86b0');

  function drawRivers(s, i, dx, dy, c, widthBig, widthSmall, col = RIVER) {
    if (!river[i]) return c;
    for (let d = 0; d < 6; d++) if (river[i] & (1 << d)) {
      const w = riverStr[i] >= 3 ? widthBig : widthSmall;
      if (edgeDist(s, dx, dy, d) < w) return col;
    }
    return c;
  }
  function drawBorders(s, i, dx, dy, c, w, col, coastCol) {
    const k0 = ownerKey(i);
    for (let d = 0; d < 6; d++) {
      const k = nb(i, d); if (k < 0) continue;
      const k1 = ownerKey(k);
      if (k0 === k1) continue;
      if (edgeDist(s, dx, dy, d) < w) {
        if (k0 === -1 || k1 === -1) return coastCol || c;
        return col;
      }
    }
    return c;
  }
  const PNGS = {};
  const out = (name, img) => { const png = encodePNG(img.width, img.height, img.buf); PNGS[name] = png; fs.writeFileSync(path.join(outDir, name), png); log('画像', name, img.width + '×' + img.height); };

  const s = 2; // 世界全体: 1 マス = 2 ピクセル
  const cap = (img, scale, q0 = 0, r0 = 0) => {
    const R = scale / SQ3;
    const pos = (q, r) => [scale * (q - q0 + 0.5 * ((r - r0) & 1)) + scale / 2, 1.5 * R * (r - r0) + R];
    for (const st2 of sites) {
      const [x, y] = pos(st2.q, st2.r);
      if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
      if (st2.kind === 'capital') stampSquare(img, x, y, Math.max(2, scale * 0.6), [20, 20, 20], [250, 250, 250]);
      else if (st2.kind === 'city') stampCircle(img, x, y, Math.max(1.2, scale * 0.38), [30, 30, 30]);
      else if (scale >= 4) stampCircle(img, x, y, scale * 0.22, [60, 60, 60]);
    }
  };

  // 1) 地形
  {
    const img = raster(s, 0, 0, W, H, W, H, (i, dx, dy, px, py) => {
      let c = tcol[i];
      if (terrain[i] === T.STORM && (px + py) % 9 < 3) c = P.storm2;
      if (pass[i]) c = P.pass;
      return drawRivers(s, i, dx, dy, c, 0.55, 0.32);
    });
    out('terrain.png', img);
  }
  // 2) 国
  {
    const SEA = C('#c3d3de'), DEEPSEA = C('#b4c7d5'), WASTE = C('#d9d3c3'), ZONE = C('#f4e6bd'), ZONE2 = C('#e8c27e'), PAPER = C('#efe9da');
    const img = raster(s, 0, 0, W, H, W, H, (i, dx, dy, px, py) => {
      let c;
      if (!land[i]) c = terrain[i] === T.STORM ? ((px + py) % 9 < 3 ? C('#8a929d') : C('#9aa2ad')) : terrain[i] === T.ICE ? C('#f3f5f6') : terrain[i] === T.DEEP ? DEEPSEA : SEA;
      else if (owner[i]) c = colony[i] ? mix(nationCol[owner[i]], PAPER, 0.55) : mix(nationCol[owner[i]], [255, 255, 255], 0.12);
      else if (zone[i]) c = (px - py + 4000) % 8 < 2 ? ZONE2 : ZONE;
      else c = WASTE;
      if (land[i]) c = c.map((v) => Math.min(255, v * (0.88 + 0.12 * shade[i])));
      c = drawRivers(s, i, dx, dy, c, 0.4, 0.0, C('#7fa3bf'));
      return drawBorders(s, i, dx, dy, c, 0.45, C('#2b2b2b'), C('#6f808c'));
    });
    cap(img, s);
    out('political.png', img);
  }
  // 3) 資源 (鉄・石炭・石油・ゴム・アルミ・水力)
  const DEPCOL = { 1: C('#c0392b'), 2: C('#2f2f2f'), 3: C('#7d3c98'), 4: C('#1e8449'), 5: C('#2471a3'), 6: C('#d4a017') };
  {
    const BASE = C('#e6e2d8'), SEA = C('#dbe4ea');
    const img = raster(s, 0, 0, W, H, W, H, (i, dx, dy) => {
      let c = land[i] ? mix(tcol[i], BASE, 0.72) : terrain[i] === T.STORM ? C('#c9ced5') : terrain[i] === T.ICE ? C('#f3f5f6') : SEA;
      return drawBorders(s, i, dx, dy, c, 0.3, C('#a39e94'), C('#9aa9b4'));
    });
    const R = s / SQ3;
    for (let i = 0; i < N; i++) {
      const q = i % W, r = (i / W) | 0;
      const x = s * (q + 0.5 * (r & 1)) + s / 2, y = 1.5 * R * r + R;
      if (hydro[i] && !deposit[i]) stampCircle(img, x, y, 0.9, C('#17a2b8'));
    }
    for (let i = 0; i < N; i++) {
      if (!deposit[i]) continue;
      const q = i % W, r = (i / W) | 0;
      const x = s * (q + 0.5 * (r & 1)) + s / 2, y = 1.5 * R * r + R;
      const size = (deposit[i] >> 3) & 3, rad = [0, 1.3, 1.9, 2.7][size];
      stampCircle(img, x, y, rad, DEPCOL[deposit[i] & 7], (deposit[i] & 32) !== 0);
    }
    out('resources.png', img);
  }
  // 4) 人口と都市
  {
    const stops = [[0, C('#f4f1ea')], [50, C('#f0dcae')], [130, C('#e0905a')], [255, C('#8e2a1e')]];
    const ramp = (v) => { for (let k = 1; k < stops.length; k++) if (v <= stops[k][0]) return mix(stops[k - 1][1], stops[k][1], (v - stops[k - 1][0]) / (stops[k][0] - stops[k - 1][0])); return stops[stops.length - 1][1]; };
    const img = raster(s, 0, 0, W, H, W, H, (i, dx, dy) => {
      const c = land[i] ? ramp(pop[i]) : terrain[i] === T.STORM ? C('#c9ced5') : terrain[i] === T.ICE ? C('#f3f5f6') : C('#dfe6eb');
      return drawBorders(s, i, dx, dy, c, 0.3, C('#9c958a'), C('#9aa9b4'));
    });
    cap(img, s);
    out('population.png', img);
  }
  // 5) 食料
  {
    const FC = [C('#ece6d8'), C('#d6e0ad'), C('#a7c878'), C('#5c9c48')];
    const img = raster(s, 0, 0, W, H, W, H, (i, dx, dy) => {
      const c = land[i] ? FC[food[i]] : terrain[i] === T.STORM ? C('#c9ced5') : terrain[i] === T.ICE ? C('#f3f5f6') : C('#dfe6eb');
      return drawBorders(s, i, dx, dy, c, 0.3, C('#9c958a'), C('#9aa9b4'));
    });
    out('food.png', img);
  }
  // 6) 寄った図: アルヴェン大陸とヴェスナ盆地 (1 マス = 6 ピクセル)
  const DETAIL = [
    { file: 'detail_alven.png', q0: 50, r0: 30, wq: 400, hr: 180, title: 'アルヴェン大陸とヴェスナ盆地' },
    { file: 'detail_kazal_east.png', q0: 560, r0: 90, wq: 400, hr: 140, title: 'カザル東部 (天柱山脈・ヨーシャン・ハルダ)' },
  ];
  for (const D of DETAIL) {
    const sd = 6;
    const img = raster(sd, D.q0, D.r0, D.wq, D.hr, W, H, (i, dx, dy, px, py) => {
      let c = tcol[i];
      if (terrain[i] === T.STORM && (px + py) % 9 < 3) c = P.storm2;
      // 国ごとに薄く色をのせる
      if (land[i] && owner[i]) c = mix(c, nationCol[owner[i]], colony[i] ? 0.12 : 0.22);
      if (pass[i]) c = mix(c, P.pass, 0.7);
      if (terrain[i] === T.HIGH && (px + py) % 7 === 0) c = c.map((v) => v * 0.75);
      c = drawRivers(sd, i, dx, dy, c, 1.3, 0.8);
      // マスの線 (うすく)
      let me = 9; for (let d = 0; d < 6; d++) me = Math.min(me, edgeDist(sd, dx, dy, d));
      if (me < 0.35 && land[i]) c = c.map((v) => v * 0.9);
      // 資源の印
      if (deposit[i] && Math.hypot(dx, dy) < 1.6) c = DEPCOL[deposit[i] & 7];
      return drawBorders(sd, i, dx, dy, c, 0.9, C('#1d1d1d'), null);
    });
    cap(img, sd, D.q0, D.r0);
    out(D.file, img);
  }

  // 見る用のページ
  const R2 = s / SQ3, imgW = Math.round(W * s + s / 2), imgH = Math.round(1.5 * R2 * (H - 1) + 2 * R2);
  const pct = (q, r) => [((s * (q + 0.5 * (r & 1)) + s / 2) / imgW * 100).toFixed(2), ((1.5 * R2 * r + R2) / imgH * 100).toFixed(2)];
  const labels = [];
  for (const n of nations) if (n.capHex) { const [x, y] = pct(n.capHex[0], n.capHex[1]); labels.push({ x, y, t: n.name, k: 'nation' }); }
  for (const z of zones) {
    let sq = 0, sr = 0, c = 0; for (let i = 0; i < N; i++) if (zone[i] === z.id) { sq += i % W; sr += (i / W) | 0; c++; }
    if (c) { const [x, y] = pct(Math.round(sq / c), Math.round(sr / c)); labels.push({ x, y, t: `候補地 ${z.id}`, k: 'zone' }); }
  }
  for (const p of st.places) { const [x, y] = pct(p.at[0], p.at[1]); labels.push({ x, y, t: p.name, k: 'place' }); }
  for (const p of passes.filter((x) => x.kind === 'range')) { const [x, y] = pct(p.q, p.r); labels.push({ x, y, t: '▲' + p.name, k: 'pass' }); }
  for (const rg of st.ranges.filter((r) => r.h >= 0.8 && r.pts.length >= 3)) { const m = rg.pts[Math.floor(rg.pts.length / 2)]; const [x, y] = pct(m[0], m[1]); labels.push({ x, y, t: rg.name, k: 'range' }); }
  // 画像をページに埋め込む (index.html 1 つだけで見られるように)
  const uri = (n) => 'data:image/png;base64,' + PNGS[n].toString('base64');
  fs.writeFileSync(path.join(outDir, 'index.html'), pageHtml(labels, imgW, imgH, DETAIL, uri));
  log('ページ index.html');
}

function pageHtml(labels, imgW, imgH, detail, uri) {
  const tabs = [
    ['terrain', '地形', [['#a4b77b', '平地 (湿った)'], ['#cdbf8c', '平地 (乾いた草原)'], ['#6a8c58', '森'], ['#567562', '針葉樹の森 (タイガ)'], ['#3e6e44', '密林'], ['#98a172', '丘'], ['#8b8075', '山 (通れる)'], ['#e9e6e0', '高山 (白と濃い灰。陸の部隊は入れない)'], ['#e0a23a', '峠 (山脈を越えられる所)'], ['#6f8f80', '湿地'], ['#e2cb93', '砂漠'], ['#aeb1a3', '凍土'], ['#e9eef1', '氷原'], ['#31607e', '浅い海'], ['#22415a', '深い海'], ['#3b404b', '嵐の帯 (入れない)'], ['#4f86b0', '川']]],
    ['political', '国', [['#f4e6bd', '建国の候補地 (しま模様)'], ['#d9d3c3', '無主地 (荒れ地)'], ['#efe9da', '植民地は本国の色をうすく'], ['#ffffff', '■ 首都 / ● 都市']]],
    ['resources', '資源', [['#c0392b', '鉄'], ['#2f2f2f', '石炭'], ['#7d3c98', '石油 (輪だけ = 隠れた石油)'], ['#1e8449', 'ゴム'], ['#2471a3', 'アルミ (ボーキサイト)'], ['#d4a017', '光鉱 (輪だけ。はじめは隠れている)'], ['#17a2b8', '水力に向く所 (電力)'], ['#ffffff', '点が大きいほど量が多い (少・中・多)']]],
    ['population', '人口', [['#f4f1ea', 'ほとんどいない'], ['#f0dcae', '少ない'], ['#e0905a', '多い'], ['#8e2a1e', 'とても多い'], ['#ffffff', '■ 首都 / ● 都市 (お金は都市と港から)']]],
    ['food', '食料', [['#ece6d8', '0 取れない'], ['#d6e0ad', '1 少し'], ['#a7c878', '2 普通'], ['#5c9c48', '3 多い (平地 + 川)']]],
  ];
  const det = detail.map((d) => `<figure><img src="${uri(d.file)}" alt="${d.title}" loading="lazy"><figcaption>${d.title} (1 マス = 6 ピクセル。国の色をうすく重ね、太い線が国境、色の点が資源の産地)</figcaption></figure>`).join('\n');
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>世界の地図 (下書き)</title>
<style>
:root { --bg:#f6f5f2; --fg:#1f2328; --muted:#5d636b; --card:#ffffff; --line:#d9d6cf; --accent:#3d5a80; }
@media (prefers-color-scheme: dark) { :root { --bg:#16181b; --fg:#e8e6e1; --muted:#a3a7ad; --card:#202328; --line:#353a41; --accent:#8fb3df; } }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--fg); font: 15px/1.6 system-ui, -apple-system, "Hiragino Sans", sans-serif; }
header, main { max-width: 1400px; margin: 0 auto; padding: 16px; }
h1 { font-size: 20px; margin: 8px 0 2px; } p.sub { margin:0; color:var(--muted); font-size:13px; }
.tabs { display:flex; gap:6px; flex-wrap:wrap; margin: 12px 0; }
.tabs button { border:1px solid var(--line); background:var(--card); color:var(--fg); padding:6px 14px; border-radius:999px; cursor:pointer; font:inherit; }
.tabs button[aria-pressed=true] { background:var(--accent); border-color:var(--accent); color:#fff; }
.tabs label { margin-left:auto; color:var(--muted); font-size:13px; display:flex; align-items:center; gap:6px; }
.map { position:relative; width:100%; aspect-ratio:${imgW}/${imgH}; border:1px solid var(--line); border-radius:8px; overflow:hidden; background:#ccc; }
.map img { width:100%; height:100%; display:block; image-rendering: pixelated; }
.lb { position:absolute; transform: translate(-50%, -135%); font-size: clamp(8px, 0.8vw, 12px); white-space:nowrap; color:#111; background: rgba(255,255,255,.78); padding: 0 4px; border-radius:3px; pointer-events:none; }
.lb.zone { background: rgba(255,236,190,.92); color:#5a3d00; font-weight:600; }
.lb.place { background: rgba(60,60,60,.75); color:#fff; transform: translate(-50%, 35%); }
.lb.pass { background: rgba(224,162,58,.9); color:#3a2500; font-size: clamp(7px, 0.65vw, 10px); transform: translate(-50%, 30%); }
.lb.range { background: transparent; color:#3b2f22; font-style: italic; transform: translate(-50%, -50%); }
.hide-labels .lb { display:none; }
.legend { display:flex; flex-wrap:wrap; gap:6px 16px; margin:10px 0 18px; font-size:13px; color:var(--muted); }
.legend span i { display:inline-block; width:12px; height:12px; border-radius:2px; margin-right:5px; vertical-align:-1px; border:1px solid rgba(0,0,0,.2); }
figure { margin: 18px 0; } figure img { width:100%; border:1px solid var(--line); border-radius:8px; image-rendering: pixelated; }
figcaption { color:var(--muted); font-size:13px; }
.note { color:var(--muted); font-size:13px; }
</style></head><body>
<header><h1>世界の地図 (下書きから自動で作ったもの)</h1>
<p class="sub">1000 × 500 マス (六角形・1 マス約 20 km)。名前はすべて仮。作り方は world/MAPGEN.md、中身は world/WORLD.md。</p></header>
<main>
<div class="tabs" id="tabs">${tabs.map(([k, n], j) => `<button data-k="${k}" aria-pressed="${j === 0}">${n}</button>`).join('')}
<label><input type="checkbox" id="lbl" checked> 名前を出す</label></div>
<div class="map" id="map"><img id="img" src="${uri('terrain.png')}" alt="世界の地図">
${labels.map((l) => `<div class="lb ${l.k}" style="left:${l.x}%;top:${l.y}%">${l.t}</div>`).join('\n')}
</div>
<div class="legend" id="legend"></div>
<p class="note">画像をクリックすると、その画像だけを大きく開きます。</p>
<h2 style="font-size:17px">寄った図</h2>
${det}
</main>
<script>
const TABS = ${JSON.stringify(Object.fromEntries(tabs.map(([k, , lg]) => [k, lg])))};
const IMGS = ${JSON.stringify(Object.fromEntries(tabs.map(([k]) => [k, uri(k + '.png')])))};
const img = document.getElementById('img'), legend = document.getElementById('legend');
function show(k) {
  img.src = IMGS[k];
  document.querySelectorAll('#tabs button').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === k));
  legend.innerHTML = TABS[k].map(([c, t]) => '<span><i style="background:' + c + '"></i>' + t + '</span>').join('');
}
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => show(b.dataset.k));
document.getElementById('lbl').onchange = (e) => document.getElementById('map').classList.toggle('hide-labels', !e.target.checked);
img.onclick = () => { const w = window.open(); if (w) w.document.write('<img src="' + img.src + '" style="max-width:none">'); };
show('terrain');
</script>
</body></html>`;
}
