// 世界づくり部: はじめから敷いてある道路・鉄道 (設計部 2 代目 DQ29 の頼み、11/12 20:04)
// 入力: data/map.bin.gz (地形・持ち主・川・峠) と data/sites.json。地図は 1 マスも変えない。
// 出力: data/roads.bin.gz (2 層 × 1000 × 500: roads・rails。6 ビット = その向きの辺に道がある)、
//       data/roads_meta.json (決まり・道すじの一覧・数)、preview/roads.png
// 決まりは roadlib.mjs (帯の strip.mjs と同じ)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { W, H, nb, encodePNG, hex2rgb } from './lib.mjs';
import { buildRoads, ROAD_RULES, TCOST } from './roadlib.mjs';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const WORLD = path.join(DIR, '..');
const DATA = path.join(WORLD, 'data');
const N = W * H;

const meta = JSON.parse(fs.readFileSync(path.join(DATA, 'map_meta.json'), 'utf8'));
const bytes = zlib.gunzipSync(fs.readFileSync(path.join(DATA, 'map.bin.gz')));
const L = (name) => bytes.subarray(meta.layers.indexOf(name) * N, (meta.layers.indexOf(name) + 1) * N);
const terrain = L('terrain'), owner = L('owner'), flags = L('flags'), river = L('river');
const sites = JSON.parse(fs.readFileSync(path.join(DATA, 'sites.json'), 'utf8'));
const nations = JSON.parse(fs.readFileSync(path.join(DATA, 'nations.json'), 'utf8'));
const extra = JSON.parse(fs.readFileSync(path.join(DATA, 'start_buildings.json'), 'utf8')).buildings; // はじめの建物にも道路 (11/13)

const at = (s) => s.r * W + s.q;
const { roads, rails, routes, perNation, problems, roadEdges, railEdges } = buildRoads({ W, H, nb, wrap: true, terrain, owner, flags, river, sites, nations, extra });

// ── 書き出し ──
const out = Buffer.concat([Buffer.from(roads), Buffer.from(rails)]);
const gz = zlib.gzipSync(out, { level: 9 });
fs.writeFileSync(path.join(DATA, 'roads.bin.gz'), gz);
const sha = crypto.createHash('sha256').update(out).digest('hex');
const rmeta = {
  note: 'はじめから敷いてある道路・鉄道 (世界づくり部 tools/roads.mjs。設計部 DQ29 の頼み)。gzip を解くと 2 層 (roads・rails) が 1 マス 1 バイトで並ぶ。並びは map.bin.gz と同じ (行 × 1000 + 列)。6 ビット = その向きの辺に道路 / 鉄道がある (bit0 東 / bit1 北東 / bit2 北西 / bit3 西 / bit4 南西 / bit5 南東、river 層と同じ)。辺は両側のマスに印がある。鉄道の辺には roads の印を付けていない (鉄道は道路としても数える)',
  version: 1,
  mapVersion: meta.version,
  mapSha256: meta.sha256,
  sha256: sha,
  layers: ['roads', 'rails'],
  layerBytes: N,
  rules: ROAD_RULES,
  totals: { roadEdges, railEdges, routes: routes.filter((r) => r.kind !== 'start').length },
  nations: perNation,
  routes,
  problems,
};
fs.writeFileSync(path.join(DATA, 'roads_meta.json'), JSON.stringify(rmeta, null, 1));

// ── 絵 (国の色の上に線) ──
const S = 3, OUTW = 1000;
const img = Buffer.alloc(OUTW * S * H * S * 3);
const colOf = new Map(nations.map((n) => [n.id, hex2rgb(n.color)]));
for (let r = 0; r < H; r++) for (let q = 0; q < W; q++) {
  const i = r * W + q;
  let c = TCOST[terrain[i]] < 0 ? (terrain[i] === 12 ? [150, 140, 130] : [205, 215, 225]) : owner[i] ? colOf.get(owner[i]).map((v) => Math.round(v * 0.45 + 255 * 0.55)) : [232, 228, 215];
  const ox = Math.round((q + 0.5 * (r & 1)) * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const px = (ox + x) % (OUTW * S), py = r * S + y;
    const o = (py * OUTW * S + px) * 3; img[o] = c[0]; img[o + 1] = c[1]; img[o + 2] = c[2];
  }
}
const plot = (fx, fy, c) => {
  const px = ((Math.round(fx) % (OUTW * S)) + OUTW * S) % (OUTW * S), py = Math.round(fy);
  if (py < 0 || py >= H * S) return;
  const o = (py * OUTW * S + px) * 3; img[o] = c[0]; img[o + 1] = c[1]; img[o + 2] = c[2];
};
const centre = (i) => { const q = i % W, r = (i / W) | 0; return [(q + 0.5 * (r & 1)) * S + S / 2, r * S + S / 2]; };
for (const [arr, c] of [[roads, [150, 95, 40]], [rails, [30, 30, 30]]])
  for (let i = 0; i < N; i++) for (let d = 0; d < 3; d++) {
    if (!(arr[i] & (1 << [0, 1, 5][d]))) continue;
    const [x0, y0] = centre(i);
    const dx = [S, S / 2, S / 2][d], dy = [0, -S, S][d];
    for (let t = 0; t <= 6; t++) plot(x0 + (dx * t) / 6, y0 + (dy * t) / 6, c);
  }
for (const s of sites) {
  const [x, y] = centre(at(s));
  const rad = s.kind === 'capital' ? 2 : 1;
  for (let a = -rad; a <= rad; a++) for (let b = -rad; b <= rad; b++) plot(x + a, y + b, s.kind === 'town' ? [255, 255, 255] : [200, 20, 20]);
}
fs.writeFileSync(path.join(WORLD, 'preview', 'roads.png'), encodePNG(OUTW * S, H * S, img));

console.log(`道路 ${roadEdges} 辺・鉄道 ${railEdges} 辺・道すじ ${rmeta.totals.routes}`);
for (const p of perNation) console.log(`${p.name}: 町・都市 ${p.sites} のうち首都とつながる ${p.linkedToCapital} / 鉄道 ${p.railEdges} / 道路 ${p.roadEdges}${p.separateNets.length ? ' / 別の網: ' + p.separateNets.join('・') : ''}`);
if (problems.length) console.log('問題:', problems.join(' / '));
console.log('sha256', sha);
