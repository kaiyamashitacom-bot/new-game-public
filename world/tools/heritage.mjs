// 世界づくり部 (開発部が代わりに書いた、11/16 STAGE5 S5-08): 世界遺産 30 か所を地形から決める。
// 入力: data/map.bin.gz・data/sites.json・features.mjs (名前のある山脈・川・湖・海峡)。地図は 1 マスも変えない。
// 出力: data/heritage.json  [{ id, kind, name, q, r }]。同じ地図なら毎回同じ (運は使わない。同じなら番号の小さい方)。
//   node world/tools/heritage.mjs
// 決まり (design/STAGE5_NEW_RULES.md 8 章):
//   古都の跡 6・石柱の野 3・大滝 4・白峰 4・鏡の湖 3・千年の森 3・岩の門 3・浮き島 2・氷の回廊 2。
//   どの 2 つも 30 マス以上離す (近いものは順の後の方を外して次の候補)。足りない種類は古都の跡で埋める。
//   名前 = 40 マス以内でいちばん近い名前つきの地物 (大河・山脈・湖・海峡・町・都市) + 種類の語。なければ近い国の響きで作る。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { W, H, idx, nb, cx, cy, dq, distPolyline, hash3 } from './lib.mjs';
import * as F from './features.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(here, '..', 'data');
const N = W * H;
const bytes = zlib.gunzipSync(fs.readFileSync(path.join(DATA, 'map.bin.gz')));
const layer = (k) => bytes.subarray(k * N, (k + 1) * N);
const terrain = layer(0), elev = layer(1), flags = layer(3), river = layer(5), pop = layer(7);
const sites = JSON.parse(fs.readFileSync(path.join(DATA, 'sites.json'), 'utf8'));

// 地形の番号 (map_meta.json の codes.terrain の順)
const T = { DEEP: 0, SHALLOW: 1, PLAIN: 2, FOREST: 3, HILL: 4, MOUNTAIN: 5, MARSH: 6, DESERT: 7, TUNDRA: 8, JUNGLE: 9, ICE: 10, STORM: 11, HIGH: 12 };
const isWater = (i) => terrain[i] === T.DEEP || terrain[i] === T.SHALLOW;
const isLake = (i) => isWater(i) && (flags[i] & 4) !== 0;
const isSea = (i) => isWater(i) && !isLake(i);
const isLand = (i) => !isWater(i) && terrain[i] !== T.STORM && terrain[i] !== T.ICE;
const riverSize = (i) => (flags[i] >> 3) & 3;
const qOf = (i) => i % W, rOf = (i) => (i / W) | 0;

/** マスの距離 (odd-r → cube。東西はつながる) */
function hexDist(a, b) {
  const ra = rOf(a), rb = rOf(b);
  let best = 1e9;
  for (const shift of [0, W, -W]) {
    const qa = qOf(a), qb = qOf(b) + shift;
    const xa = qa - (ra - (ra & 1)) / 2, xb = qb - (rb - (rb & 1)) / 2;
    const za = ra, zb = rb;
    const d = Math.max(Math.abs(xa - xb), Math.abs(za - zb), Math.abs(-xa - za - (-xb - zb)));
    if (d < best) best = d;
  }
  return best;
}

/** つながったまとまり (6 方向)。pred を満たすマスの組 */
function components(pred) {
  const seen = new Uint8Array(N);
  const out = [];
  for (let i = 0; i < N; i++) {
    if (seen[i] || !pred(i)) continue;
    const list = [i];
    seen[i] = 1;
    for (let k = 0; k < list.length; k++)
      for (let d = 0; d < 6; d++) {
        const j = nb(list[k], d);
        if (j >= 0 && !seen[j] && pred(j)) {
          seen[j] = 1;
          list.push(j);
        }
      }
    out.push(list);
  }
  return out;
}
/** まとまりの重心 (東西の回り込みは円の上の平均) にいちばん近いマス (同じなら番号の小さい方) */
function nearCentroid(list, from = list) {
  let sx = 0, sy = 0, sr = 0;
  for (const i of list) {
    const a = (qOf(i) / W) * Math.PI * 2;
    sx += Math.cos(a);
    sy += Math.sin(a);
    sr += rOf(i);
  }
  let a = Math.atan2(sy, sx);
  if (a < 0) a += Math.PI * 2;
  const q0 = (a / (Math.PI * 2)) * W, r0 = sr / list.length;
  let best = -1, bd = 1e18;
  for (const i of [...from].sort((x, y) => x - y)) {
    const ddx = dq(qOf(i), q0), ddy = rOf(i) - r0;
    const d = ddx * ddx + ddy * ddy;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}
const byIndex = (a, b) => a - b;

// ── 種類ごとの候補 (順のいい方から) ──
const siteHexes = sites.map((s) => idx(s.q, s.r));
const cand = {};

// 古都の跡: 平地・丘で人口の値が高く、もとからある国の首都・都市・町から 15 マス以上離れた所
{
  const list = [];
  for (let i = 0; i < N; i++) {
    if (terrain[i] !== T.PLAIN && terrain[i] !== T.HILL) continue;
    if (!pop[i]) continue;
    list.push(i);
  }
  // 首都・都市・町からの距離 (15 マスまで数える)
  const near = new Int32Array(N).fill(-1);
  const queue = [...siteHexes];
  for (const h of queue) near[h] = 0;
  for (let k = 0; k < queue.length; k++) {
    if (near[queue[k]] >= 14) continue;
    for (let d = 0; d < 6; d++) {
      const j = nb(queue[k], d);
      if (j >= 0 && near[j] < 0) {
        near[j] = near[queue[k]] + 1;
        queue.push(j);
      }
    }
  }
  list.sort((a, b) => pop[b] - pop[a] || a - b);
  cand.ancientCity = list.filter((i) => near[i] < 0);
}
// 石柱の野: 砂漠・凍土の大きなまとまりの、重心にいちばん近い陸のマス
{
  const comps = [...components((i) => terrain[i] === T.DESERT), ...components((i) => terrain[i] === T.TUNDRA)];
  comps.sort((a, b) => b.length - a.length || a[0] - b[0]);
  cand.stonePillars = comps.filter((c) => c.length >= 30).map((c) => nearCentroid(c));
}
// 大滝: 川の太さ 2 以上の辺で、両側の高さの差がいちばん大きい所 (差 20 以上)。高い方の陸のマス
{
  const list = [];
  for (let i = 0; i < N; i++) {
    if (!isLand(i) || riverSize(i) < 2) continue;
    for (let d = 0; d < 6; d++) {
      if (!(river[i] & (1 << d))) continue;
      const j = nb(i, d);
      if (j < 0 || !isLand(j) || riverSize(j) < 2 || elev[i] <= elev[j]) continue;
      const diff = elev[i] - elev[j];
      if (diff >= 20) list.push([i, diff]);
    }
  }
  list.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  cand.greatFalls = [...new Set(list.map((x) => x[0]))];
}
// 白峰: 高山のまとまりごとのいちばん高いマス。高い順
{
  const comps = components((i) => terrain[i] === T.HIGH);
  const tops = comps.map((c) => [...c].sort((a, b) => elev[b] - elev[a] || a - b)[0]);
  tops.sort((a, b) => elev[b] - elev[a] || a - b);
  cand.whitePeak = tops;
}
// 鏡の湖: 湖のまとまりの大きい順。岸の陸のマス (重心にいちばん近い岸)
{
  const comps = components(isLake);
  comps.sort((a, b) => b.length - a.length || a[0] - b[0]);
  const out = [];
  for (const c of comps) {
    const shore = new Set();
    for (const i of c)
      for (let d = 0; d < 6; d++) {
        const j = nb(i, d);
        if (j >= 0 && isLand(j)) shore.add(j);
      }
    if (shore.size) out.push(nearCentroid(c, shore));
  }
  cand.mirrorLake = out;
}
// 千年の森: 森・密林のまとまりの大きい順。重心にいちばん近いマス
{
  const comps = components((i) => terrain[i] === T.FOREST || terrain[i] === T.JUNGLE);
  comps.sort((a, b) => b.length - a.length || a[0] - b[0]);
  cand.ancientForest = comps.filter((c) => c.length >= 20).map((c) => nearCentroid(c));
}
// 岩の門: 海岸の丘・山で、3 方向以上が海。海の向きの多い順 → 高い順
{
  const list = [];
  for (let i = 0; i < N; i++) {
    if (terrain[i] !== T.HILL && terrain[i] !== T.MOUNTAIN && terrain[i] !== T.HIGH) continue;
    let sea = 0;
    for (let d = 0; d < 6; d++) {
      const j = nb(i, d);
      if (j >= 0 && isSea(j)) sea++;
    }
    if (sea >= 3) list.push([i, sea]);
  }
  list.sort((a, b) => b[1] - a[1] || elev[b[0]] - elev[a[0]] || a[0] - b[0]);
  cand.rockGate = list.map((x) => x[0]);
}
// 浮き島: 50 マス以下の島で、大陸からいちばん遠い順。島の重心のマス。
// この地図にはいちばん小さい島でも 431 マスあり 50 マス以下の島がないので、2,000 マスより小さい島を「島」、それより大きいまとまりを「大陸」とした (設計書からの変え)
{
  const comps = components(isLand);
  const dist = new Int32Array(N).fill(-1);
  const queue = [];
  for (const c of comps)
    if (c.length > 2000)
      for (const i of c) {
        dist[i] = 0;
        queue.push(i);
      }
  for (let k = 0; k < queue.length; k++)
    for (let d = 0; d < 6; d++) {
      const j = nb(queue[k], d);
      if (j >= 0 && dist[j] < 0) {
        dist[j] = dist[queue[k]] + 1;
        queue.push(j);
      }
    }
  const small = comps.some((c) => c.length <= 50) ? 50 : 2000;
  // 国の首都・都市・町のある島は「浮き島」にしない (人の住む本拠の島)
  const siteSet = new Set(siteHexes);
  const isles = comps.filter((c) => c.length <= small && !c.some((i) => siteSet.has(i))).map((c) => ({ c, far: Math.min(...c.map((i) => dist[i])) }));
  isles.sort((a, b) => b.far - a.far || a.c[0] - b.c[0]);
  cand.farIsland = isles.map((x) => nearCentroid(x.c));
}
// 氷の回廊: 氷原に接する凍土。東西にいちばん離れた 2 つ (西の端・東の端 → その内側を交互に)。
// この地図の凍土は氷原から 21 マス以上離れていて接する所がないので、氷原にいちばん近い凍土 (いちばん近い距離 + 3 マスまで) にした (設計書からの変え)
{
  const iceDist = new Int32Array(N).fill(-1);
  const queue = [];
  for (let i = 0; i < N; i++)
    if (terrain[i] === T.ICE) {
      iceDist[i] = 0;
      queue.push(i);
    }
  for (let k = 0; k < queue.length; k++)
    for (let d = 0; d < 6; d++) {
      const j = nb(queue[k], d);
      if (j >= 0 && iceDist[j] < 0) {
        iceDist[j] = iceDist[queue[k]] + 1;
        queue.push(j);
      }
    }
  let min = 1e9;
  for (let i = 0; i < N; i++) if (terrain[i] === T.TUNDRA && iceDist[i] >= 0) min = Math.min(min, iceDist[i]);
  const list = [];
  for (let i = 0; i < N; i++) if (terrain[i] === T.TUNDRA && iceDist[i] >= 0 && iceDist[i] <= min + 3) list.push(i);
  list.sort((a, b) => qOf(a) - qOf(b) || a - b);
  const out = [];
  for (let lo = 0, hi = list.length - 1; lo <= hi; lo++, hi--) {
    out.push(list[lo]);
    if (hi !== lo) out.push(list[hi]);
  }
  cand.iceCorridor = out;
}

if (process.env.DEBUG) for (const k of Object.keys(cand)) console.log(k, cand[k].length, cand[k].slice(0, 8).map((i) => `(${qOf(i)},${rOf(i)})`).join(" "));
// ── 選ぶ (表の順に。どの 2 つも 30 マス以上) ──
const KINDS = [
  ['ancientCity', 6],
  ['stonePillars', 3],
  ['greatFalls', 4],
  ['whitePeak', 4],
  ['mirrorLake', 3],
  ['ancientForest', 3],
  ['rockGate', 3],
  ['farIsland', 2],
  ['iceCorridor', 2],
];
const TOTAL = KINDS.reduce((a, k) => a + k[1], 0);
const chosen = [];
const far = (i) => chosen.every((c) => hexDist(c.hex, i) >= 30);
const take = (kind, want) => {
  let n = 0;
  for (const i of cand[kind] ?? []) {
    if (n >= want) break;
    if (i < 0 || !far(i)) continue;
    chosen.push({ kind, hex: i });
    n++;
  }
  return n;
};
for (const [kind, want] of KINDS) {
  const got = take(kind, want);
  if (got < want) console.log(`${kind}: ${got}/${want} (足りない分は古都の跡で埋める)`);
}
if (chosen.length < TOTAL) take('ancientCity', TOTAL - chosen.length);

// ── 名前 ──
const WORD = {
  ancientCity: ['古都', 'の都の跡'],
  stonePillars: ['の石柱群'],
  greatFalls: ['大滝'],
  whitePeak: ['の白峰'],
  mirrorLake: ['の鏡'],
  ancientForest: ['の千年林'],
  rockGate: ['の岩門'],
  farIsland: ['の浮島'],
  iceCorridor: ['の氷廊'],
};
// 名前つきの地物: 大河・山脈 (折れ線)、湖・湾・湿地 (楕円の中心)、海峡、町・都市・首都
const LINES = [...F.RIVERS, ...F.RANGES, ...F.STRAITS].map((f) => ({ name: f.name, pts: f.pts }));
// 湖・湾・湿地は楕円の縁からの距離 (中は 0)
const POINTS = [
  ...F.SEAS.map((s) => ({ name: s.name, q: s.c[0], r: s.c[1], rad: Math.min(s.rad[0], s.rad[1]) })),
  ...F.MARSHES.map((s) => ({ name: s.name, q: s.c[0], r: s.c[1], rad: Math.min(s.rad[0], s.rad[1]) })),
  ...sites.filter((s) => s.name).map((s) => ({ name: s.name, q: s.q, r: s.r, rad: 0 })),
];
function featureName(i) {
  const x = cx(qOf(i), rOf(i)), y = cy(rOf(i));
  let best, bd = 40;
  for (const f of LINES) {
    const d = distPolyline(x, y, f.pts);
    if (d < bd) {
      bd = d;
      best = f.name;
    }
  }
  for (const p of POINTS) {
    const d = Math.max(0, hexDist(idx(p.q, p.r), i) - p.rad);
    if (d < bd) {
      bd = d;
      best = p.name;
    }
  }
  return best;
}
/** 近い国の響きで作る (首都にいちばん近い国の言葉。止める名前は避ける) */
function madeName(i) {
  let lang = 'north', bd = 1e9;
  for (const n of F.NATIONS) {
    const d = hexDist(idx(n.cap[0], n.cap[1]), i);
    if (d < bd) {
      bd = d;
      lang = F.NATION_LANG[n.id] ?? 'north';
    }
  }
  const L = F.NAME_LANGS[lang];
  for (let k = 0; k < 50; k++) {
    const a = L.pre[Math.floor(hash3(i, k, F.SEED) * L.pre.length)];
    const b = L.suf[Math.floor(hash3(k, i, F.SEED + 7) * L.suf.length)];
    const s = a + b;
    if (!F.NAME_BLOCK.some((x) => s.includes(x))) return s;
  }
  return L.pre[0] + L.suf[0];
}
const kindNo = {};
for (const c of chosen) {
  const base = featureName(c.hex) ?? madeName(c.hex);
  const words = WORD[c.kind];
  const k = (kindNo[c.kind] = (kindNo[c.kind] ?? -1) + 1);
  c.name = base + words[k % words.length];
}
// 同じ名前は方角を前に付けて分ける (2 つなら北・南 / 西・東の差の大きい方)
const groups = new Map();
for (const c of chosen) groups.set(c.name, [...(groups.get(c.name) ?? []), c]);
for (const [, g] of groups) {
  if (g.length < 2) continue;
  const mq = g.reduce((a, c) => a + qOf(c.hex), 0) / g.length, mr = g.reduce((a, c) => a + rOf(c.hex), 0) / g.length;
  const used = new Set();
  for (const c of g) {
    const ddq = dq(qOf(c.hex), mq), ddr = rOf(c.hex) - mr;
    let dir = Math.abs(ddr) >= Math.abs(ddq) ? (ddr < 0 ? '北' : '南') : ddq < 0 ? '西' : '東';
    if (used.has(dir)) dir = ['北', '南', '西', '東'].find((x) => !used.has(x)) ?? dir;
    used.add(dir);
    c.name = dir + c.name;
  }
}

const out = chosen.map((c, k) => ({ id: k + 1, kind: c.kind, name: c.name, q: qOf(c.hex), r: rOf(c.hex) }));
fs.writeFileSync(path.join(DATA, 'heritage.json'), JSON.stringify(out, null, 1) + '\n');
const count = {};
for (const c of out) count[c.kind] = (count[c.kind] ?? 0) + 1;
console.log(`世界遺産 ${out.length} か所`, count);
for (const c of out) console.log(`  ${c.id}. ${c.name} (${c.kind}) (${c.q}, ${c.r})`);
