// 海峡・運河を地形から見つける (設計部 STAGE5_NEW_RULES 7-1 章。開発部 11/16、世界づくり部の道具の形で)
//   node world/tools/straits.mjs → world/data/straits.json (地図の版は変えない。sim はこの表を読む)
// 決まり:
//   海峡: 海のマス (深い・浅い、湖を除く) で、向かい合う方向の組のどれかが両方とも陸に近く、水の幅 7 マス以下 (両側 4 歩以内に陸) → 挟まれた水。
//         つないで 2 マス以上のまとまり S。S を通れなくして、まわりの水が 2,000 マス以上の海 2 つ以上に分かれる
//         → 海を分ける海峡 (gain 9999)。分かれなければ、両側の最短の海路が 60 マス以上長くなる → 近道の海峡。
//         世界で 12 か所まで (分ける物が先、次に gain の大きい順、同じならマスの番号の小さい順)。
//         features.mjs の STRAITS (ザルド海峡) は必ず入れる (幅 7 マスで「3 マス以内」に当たらないことがあるため、線から足す)。
//   運河: 陸のマスで、向かい合う方向の組のどれかが両方とも海に近く、陸の幅 5 マス以下 (両側 3 歩以内に海) → 地峡の候補。両側の海が別の海か、
//         最短の海路が 150 マス以上。まとまりにして、海路の縮む量の大きい順に 3 か所。いちばん効く 1 か所が運河 (はじめから)、
//         残りは isthmus (掘れる所)。
//   名前: features.mjs の PLACES に近ければその名前。なければいちばん近い町・都市 + 「海峡」/「運河」/「地峡」。重なれば方角を前に。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { W, H, nb, OPP, cx, cy, dq } from './lib.mjs';
import { PLACES, STRAITS } from './features.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(here, '..', 'data');
const N = W * H;
const bytes = zlib.gunzipSync(fs.readFileSync(path.join(DATA, 'map.bin.gz')));
const terrain = bytes.subarray(0, N);
const flags = bytes.subarray(3 * N, 4 * N);
const sites = JSON.parse(fs.readFileSync(path.join(DATA, 'sites.json'), 'utf8'));

const STORM = 11;
const isSea = (i) => (terrain[i] === 0 || terrain[i] === 1) && !(flags[i] & 4);
const isLand = (i) => terrain[i] >= 2 && terrain[i] !== STORM;

/** i から向き d へ k マス以内に pred のマスがあるか */
function within(i, d, k, pred) {
  let j = i;
  for (let s = 0; s < k; s++) {
    j = nb(j, d);
    if (j < 0) return false;
    if (pred(j)) return true;
  }
  return false;
}

/** 挟まれているか (向かい合う 3 組のどれか) */
const pinched = (i, k, pred) => [0, 1, 2].some((d) => within(i, d, k, pred) && within(i, OPP[d], k, pred));

/** pred のマスを 6 方向でつないだまとまり (小さい順のマス番号) */
function clusters(mask) {
  const seen = new Uint8Array(N);
  const out = [];
  for (let i = 0; i < N; i++) {
    if (!mask[i] || seen[i]) continue;
    const c = [i];
    seen[i] = 1;
    for (let k = 0; k < c.length; k++)
      for (let d = 0; d < 6; d++) {
        const j = nb(c[k], d);
        if (j >= 0 && mask[j] && !seen[j]) {
          seen[j] = 1;
          c.push(j);
        }
      }
    out.push(c.sort((a, b) => a - b));
  }
  return out;
}

// 海の上の道さがし (印 stamp で配列を使い回す)
const dist = new Int32Array(N);
const mark = new Uint32Array(N);
let stamp = 0;
const queue = new Int32Array(N);
/** from から海を歩く (blocked を通らない)。stop に着いたら止める (stop が null なら全部)。着いたマスの数 */
function seaBfs(from, blocked, stop, limit = Infinity) {
  stamp++;
  let h = 0, t = 0;
  for (const f of from) {
    if (mark[f] === stamp) continue;
    mark[f] = stamp;
    dist[f] = 0;
    queue[t++] = f;
  }
  while (h < t) {
    const i = queue[h++];
    if (stop && stop.has(i)) return { n: t, hit: i, d: dist[i] };
    if (dist[i] >= limit) continue;
    for (let d = 0; d < 6; d++) {
      const j = nb(i, d);
      if (j < 0 || mark[j] === stamp || !isSea(j) || blocked.has(j)) continue;
      mark[j] = stamp;
      dist[j] = dist[i] + 1;
      queue[t++] = j;
    }
  }
  return { n: t, hit: -1, d: -1 };
}
const reached = (i) => mark[i] === stamp;

const neighborsOf = (set, pred) => {
  const out = new Set();
  for (const i of set)
    for (let d = 0; d < 6; d++) {
      const j = nb(i, d);
      if (j >= 0 && !set.has(j) && pred(j)) out.add(j);
    }
  return [...out].sort((a, b) => a - b);
};

// ---------------------------------------------------------------- 海峡
const pinchW = new Uint8Array(N);
for (let i = 0; i < N; i++) if (isSea(i) && pinched(i, 4, isLand)) pinchW[i] = 1;
const forced = STRAITS.map((s) => {
  const out = [];
  for (let r = 0; r < H; r++)
    for (let q = 0; q < W; q++) {
      const i = r * W + q;
      if (!isSea(i)) continue;
      for (let k = 0; k + 1 < s.pts.length; k++) {
        const [ax, ay] = [cx(s.pts[k][0], s.pts[k][1]), cy(s.pts[k][1])];
        const [bx, by] = [cx(s.pts[k + 1][0], s.pts[k + 1][1]), cy(s.pts[k + 1][1])];
        const px = ax + dq(cx(q, r), ax), py = cy(r);
        const vx = bx - ax, vy = by - ay;
        const u = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy)));
        if (Math.hypot(px - ax - u * vx, py - ay - u * vy) <= s.w + 3) {
          out.push(i);
          break;
        }
      }
    }
  return { name: s.name, hexes: out };
});

const SEA_BIG = 2000;
const found = [];
const forcedSet = new Set(forced.flatMap((f) => f.hexes));
const pinchedClusters = clusters(pinchW);
// 決まった海峡 (ザルド) に当たるまとまりが 1 つもなければ、線のまわりの水を足す
for (const f of forced)
  if (!pinchedClusters.some((S) => S.length >= 2 && S.some((h) => f.hexes.includes(h)))) {
    for (const i of f.hexes) pinchW[i] = 1;
    pinchedClusters.splice(0, pinchedClusters.length, ...clusters(pinchW));
  }
for (const S of pinchedClusters) {
  if (S.length < 2) continue;
  const set = new Set(S);
  const around = neighborsOf(set, isSea);
  if (around.length < 2) continue;
  // S を通れなくして、まわりの水がいくつの大きな海に分かれるか
  const comps = [];
  const left = new Set(around);
  while (left.size) {
    const a = left.values().next().value;
    const r = seaBfs([a], set, null);
    const members = [...left].filter(reached);
    for (const m of members) left.delete(m);
    comps.push({ n: r.n, members });
  }
  const big = comps.filter((c) => c.n >= SEA_BIG);
  let gain = 0;
  let sides;
  if (big.length >= 2) {
    gain = 9999;
    sides = [big[0].members, big[1].members];
  } else {
    // 1 つにつながっている: いちばん離れる両側の組の伸び
    const a = comps[0].members[0];
    seaBfs([a], set, null, 4000);
    const without = new Map(around.map((j) => [j, reached(j) ? dist[j] : Infinity]));
    seaBfs([a], new Set(), null, S.length + 8);
    let best = 0, bestB = -1;
    for (const b of around) {
      if (!reached(b)) continue;
      const g = (without.get(b) ?? Infinity) - dist[b];
      if (g > best && Number.isFinite(g)) {
        best = g;
        bestB = b;
      }
    }
    gain = best;
    if (bestB >= 0) {
      // 両側: a の側 (S なしで a に近い) と b の側
      seaBfs([a], set, null, 30);
      const sideA = around.filter((j) => reached(j));
      sides = [sideA, around.filter((j) => !sideA.includes(j))];
    }
  }
  const isForced = S.some((h) => forcedSet.has(h));
  if (process.env.DEBUG && (isForced || gain >= 30)) console.log('まとまり', S.length, gain, S[0] % W, (S[0] / W) | 0, isForced);
  if (gain < 60 && !isForced) continue;
  found.push({ S, set, gain, sides: sides ?? [around, []], forced: isForced });
}
found.sort((a, b) => b.gain - a.gain || a.S[0] - b.S[0]);
let straits = found.slice(0, 12);
for (const f of found.filter((x) => x.forced)) if (!straits.includes(f)) straits = [...straits.slice(0, 11), f].sort((a, b) => b.gain - a.gain || a.S[0] - b.S[0]);

// ---------------------------------------------------------------- 地峡・運河
const pinchL = new Uint8Array(N);
for (let i = 0; i < N; i++) if (isLand(i) && pinched(i, 3, isSea)) pinchL[i] = 1;
const isthmi = [];
for (const L of clusters(pinchL)) {
  const set = new Set(L);
  const around = neighborsOf(set, isSea);
  if (around.length < 2) continue;
  // 渡る長さ (まとまりの差し渡し) と、両側の海路
  const a = around[0];
  seaBfs([a], new Set(), null, 160);
  const far = around.filter((j) => !reached(j));
  if (!far.length) continue; // 海で 150 マスより近い
  const r = seaBfs([a], new Set(), new Set(far));
  const seaPath = r.hit < 0 ? 9999 : r.d;
  if (seaPath < 150) continue;
  const gain = seaPath === 9999 ? 9999 : seaPath - Math.min(L.length + 2, 12);
  const sideA = (seaBfs([a], new Set(), null, 30), around.filter((j) => reached(j)));
  isthmi.push({ S: L, set, gain, sides: [sideA, around.filter((j) => !sideA.includes(j))] });
}
isthmi.sort((a, b) => b.gain - a.gain || a.S[0] - b.S[0]);
const canals = isthmi.slice(0, 3);

// ---------------------------------------------------------------- 名前
const towns = sites.filter((s) => s.kind === 'town' || s.kind === 'city' || s.kind === 'capital');
const center = (hs) => {
  const q0 = hs[0] % W;
  let x = 0, y = 0;
  for (const h of hs) {
    x += q0 + dq(h % W, q0) + 0.5 * (((h / W) | 0) & 1);
    y += cy((h / W) | 0);
  }
  return [x / hs.length, y / hs.length];
};
const used = new Map();
function nameOf(hs, suffix) {
  const [x, y] = center(hs);
  const place = PLACES.find((p) => Math.hypot(dq(x, cx(p.at[0], p.at[1])), y - cy(p.at[1])) < 30 && p.name.endsWith(suffix));
  let base;
  if (place) base = place.name.slice(0, -suffix.length);
  else {
    let best = Infinity;
    for (const t of towns) {
      const d = Math.hypot(dq(x, cx(t.q, t.r)), y - cy(t.r));
      if (d < best) {
        best = d;
        base = t.name;
      }
    }
  }
  let name = base + suffix;
  if (used.has(name)) {
    const [ox, oy] = used.get(name);
    const dir = Math.abs(y - oy) >= Math.abs(dq(x, ox)) ? (y < oy ? '北' : '南') : dq(x, ox) < 0 ? '西' : '東';
    name = dir + name;
  }
  used.set(name, [x, y]);
  return name;
}

const shoresOf = (set) => neighborsOf(set, isLand);
const out = [
  ...straits.map((s) => ({
    kind: 'strait',
    name: forced.find((f) => f.hexes.some((h) => s.set.has(h)))?.name ?? nameOf(s.S, '海峡'),
    water: s.S,
    shores: shoresOf(s.set),
    sides: s.sides,
    gain: s.gain,
  })),
  ...canals.map((c, k) => ({
    kind: k === 0 ? 'canal' : 'isthmus',
    name: nameOf(c.S, k === 0 ? '運河' : '地峡'),
    water: c.S,
    shores: [],
    sides: c.sides,
    gain: c.gain,
  })),
].map((x, id) => ({ id: id + 1, ...x }));

fs.writeFileSync(
  path.join(DATA, 'straits.json'),
  JSON.stringify(
    {
      _note: '海峡・運河 (STAGE5 7-1、world/tools/straits.mjs)。マスは 行 × 1000 + 列。kind: strait 海峡 / canal 運河 (陸のマスのまま船が通れる) / isthmus 運河を掘れる地峡。water = 海峡の水マス・運河のマス、shores = 海峡の両岸の陸、sides = 両側の水、gain = 近くなる海路のマス数 (分ける海峡は 9999)',
      straits: out,
    },
    null,
    0,
  ).replace(/\{"id"/g, '\n{"id"') + '\n',
);
for (const s of out) console.log(s.id, s.kind, s.name, `水 ${s.water.length}・岸 ${s.shores.length}・伸び ${s.gain}`, `(${s.water[0] % W}, ${(s.water[0] / W) | 0})`);
console.log(`挟まれた水のまとまり ${found.length} (うち 12)、地峡 ${isthmi.length} (うち 3)`);
