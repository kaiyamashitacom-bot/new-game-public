// 世界づくり部: はじめから敷いてある道路・鉄道を引く (本土 roads.mjs と帯 strip.mjs で同じ決まり)
// 決まり:
//  - 道は自分の国のマスだけを通る (植民地も同じ国)。海・氷・嵐・高山は通らない。峠は通れる (山の費用)
//  - 鉄道: 首都 → 都市。首都に近い都市から順に、いまある鉄道の網へいちばん安くつなぐ (枝分かれの形になる)
//  - 道路: 鉄道につながらなかった都市 → 町 の順に、いまある道路・鉄道の網へいちばん安くつなぐ
//    (島や植民地で網に届かないときは、その都市・町が新しい網の始まりになる)
//  - 順はみな「首都からの距離 → マスの番号」で決まる。運は使わない
import { OPP, Heap } from './lib.mjs';

// 1 マスに入る重さ (10 = 平地)。-1 は通れない
//                   深海 浅海 平地 森  丘  山  湿地 砂漠 凍土 密林 氷 嵐 高山
export const TCOST = [-1, -1, 10, 15, 20, 40, 30, 15, 15, 25, -1, -1, -1];
const PASS_COST = 30;
const BRIDGE = [0, 6, 10, 16]; // 川を渡る辺の足し (川の太さ 1〜3)
const REUSE_EDGE = 0.25; // もう道のある辺

export const ROAD_RULES = [
  '自分の国のマスだけを通る (植民地もその国のマス)。海・氷原・嵐の帯・高山は通らない。峠は通る',
  '鉄道: 首都 → 都市。首都に近い都市から順に、いまある鉄道の網へいちばん安くつなぐ (枝分かれ)',
  '道路: 鉄道につながらなかった都市 → 町 の順に、いまある道路・鉄道の網へいちばん安くつなぐ',
  '島・植民地で網に届かない所は、そこの最初の都市・町から別の網を始める (kind: start)',
  'はじめの建物 (start_buildings.json) も、町のあとに首都に近い順で道路の網へつなぐ (kind: building。遊ぶ人の建国で建物へ道路が引かれるのと同じ)',
  '重さ: 平地 10・森 15・砂漠 15・凍土 15・丘 20・密林 25・湿地 30・山 40・峠 30、川を渡る辺 +6/+10/+16 (川の太さ)、もう道のある辺 ×0.25',
];

/**
 * ctx: { W, H, nb, wrap, terrain, owner, flags, river, sites: [{kind, nation, name, q, r}], nations: [{id, name}], extra?: [{nation, key, q, r}] }
 * extra = はじめの建物 (遊ぶ人の建国と同じく、町のあとに道路の網へつなぐ。届かなければつながない)
 * 戻り値: { roads, rails (Uint8Array、6 ビット), routes, perNation, problems, roadEdges, railEdges }
 */
export function buildRoads(ctx) {
  const { W, H, nb, wrap, terrain, owner, flags, river, sites, nations, extra = [] } = ctx;
  const N = W * H;
  const RIVER_STR = (i) => (flags[i] >> 3) & 3;
  const stepCost = (a, b, d, net) => {
    let c = TCOST[terrain[b]];
    if (c < 0) return -1;
    if (terrain[b] === 5 && flags[b] & 128) c = PASS_COST;
    if (river[a] & (1 << d)) c += BRIDGE[Math.max(RIVER_STR(a), RIVER_STR(b), 1)];
    if (net[a] & (1 << d)) c *= REUSE_EDGE;
    return c;
  };
  const roads = new Uint8Array(N), rails = new Uint8Array(N), anyNet = new Uint8Array(N);
  const routes = [], problems = [];
  const dist = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1), touched = [];
  // from から、goal(i) が true のマスまでいちばん安い道 (自国のマスだけ)。見つからなければ null
  function search(from, nation, net, goal) {
    for (const i of touched) { dist[i] = Infinity; prev[i] = -1; }
    touched.length = 0;
    const hp = new Heap(1024);
    dist[from] = 0; touched.push(from); hp.push(0, from);
    while (hp.n) {
      const i = hp.pop(); const k = hp.topKey;
      if (k > dist[i]) continue;
      if (i !== from && goal(i)) {
        const p = [i];
        for (let j = i; prev[j] >= 0; j = prev[j]) p.push(prev[j]);
        return p.reverse();
      }
      for (let d = 0; d < 6; d++) {
        const j = nb(i, d);
        if (j < 0 || owner[j] !== nation) continue;
        const c = stepCost(i, j, d, net);
        if (c < 0) continue;
        const nd = k + c;
        if (nd < dist[j]) {
          if (dist[j] === Infinity) touched.push(j);
          dist[j] = nd; prev[j] = i; hp.push(nd, j);
        }
      }
    }
    return null;
  }
  const lay = (p, arr) => {
    for (let k = 0; k + 1 < p.length; k++) {
      const a = p[k], b = p[k + 1];
      for (let d = 0; d < 6; d++) if (nb(a, d) === b) { arr[a] |= 1 << d; arr[b] |= 1 << OPP[d]; }
    }
  };
  const at = (s) => s.r * W + s.q;
  const dq = (a, b) => { let d = a - b; if (wrap) { if (d > W / 2) d -= W; if (d < -W / 2) d += W; } return d; };
  const hexDist = (a, b) => {
    const ax = a.q - (a.r - (a.r & 1)) / 2, bx = a.q + dq(b.q, a.q) - (b.r - (b.r & 1)) / 2;
    const dx = bx - ax, dz = b.r - a.r;
    return Math.max(Math.abs(dx), Math.abs(dz), Math.abs(dx + dz));
  };
  const nameAt = new Map(sites.map((s) => [at(s), s.name]));
  const nameOf = (i) => nameAt.get(i) || `(${i % W}, ${(i / W) | 0})`;

  for (const n of nations) {
    const mine = sites.filter((s) => s.nation === n.id);
    const cap = mine.find((s) => s.kind === 'capital');
    if (!cap) { problems.push(`${n.name}: 首都がない`); continue; }
    for (const s of mine) if (owner[at(s)] !== n.id) problems.push(`${s.name}: 持ち主が ${owner[at(s)]}`);
    const order = (a, b) => hexDist(cap, a) - hexDist(cap, b) || at(a) - at(b);
    const cities = mine.filter((s) => s.kind === 'city').sort(order);
    const towns = mine.filter((s) => s.kind === 'town').sort(order);
    // 鉄道の網 (首都から)
    const onRail = new Set([at(cap)]);
    const railed = new Set();
    for (const c of cities) {
      const p = search(at(c), n.id, rails, (i) => onRail.has(i));
      if (!p) continue;
      lay(p, rails); lay(p, anyNet);
      for (const i of p) onRail.add(i);
      railed.add(c);
      routes.push({ nation: n.id, kind: 'rail', from: c.name, to: nameOf(p[p.length - 1]), edges: p.length - 1 });
    }
    // 道路の網 (鉄道の網も含む)。島などで届かないときは新しい網を始める
    const onNet = new Set(onRail);
    for (const s of [...cities.filter((c) => !railed.has(c)), ...towns]) {
      const h = at(s);
      if (onNet.has(h)) continue;
      const p = search(h, n.id, anyNet, (i) => onNet.has(i));
      if (!p) { onNet.add(h); routes.push({ nation: n.id, kind: 'start', from: s.name, to: null, edges: 0 }); continue; }
      lay(p, roads); lay(p, anyNet);
      for (const i of p) onNet.add(i);
      routes.push({ nation: n.id, kind: 'road', from: s.name, to: nameOf(p[p.length - 1]), edges: p.length - 1 });
    }
    // はじめの建物 (首都からの距離 → マスの番号の順)
    for (const b of extra.filter((b) => b.nation === n.id).sort(order)) {
      const h = at(b);
      if (onNet.has(h)) continue;
      const p = search(h, n.id, anyNet, (i) => onNet.has(i));
      if (!p) continue;
      lay(p, roads); lay(p, anyNet);
      for (const i of p) onNet.add(i);
      routes.push({ nation: n.id, kind: 'building', from: b.key, to: nameOf(p[p.length - 1]), edges: p.length - 1 });
    }
  }
  // 鉄道の辺には道路の印を付けない (sim は鉄道の辺を道路としても数える。GAME_RULES 7-2)
  for (let i = 0; i < N; i++) roads[i] &= ~rails[i];

  // ── 確かめ ──
  let roadEdges = 0, railEdges = 0, bad = 0;
  const pc = (x) => { let c = 0; while (x) { c += x & 1; x >>= 1; } return c; };
  for (let i = 0; i < N; i++) {
    roadEdges += pc(roads[i]); railEdges += pc(rails[i]);
    for (let d = 0; d < 6; d++) {
      const m = 1 << d;
      if (!((roads[i] | rails[i]) & m)) continue;
      const j = nb(i, d);
      const okA = TCOST[terrain[i]] >= 0, okB = j >= 0 && TCOST[terrain[j]] >= 0;
      const sym = j >= 0 && (roads[j] & (1 << OPP[d])) === (roads[i] & m ? 1 << OPP[d] : 0) && (rails[j] & (1 << OPP[d])) === (rails[i] & m ? 1 << OPP[d] : 0);
      if (!okA || !okB || !sym || owner[i] !== owner[j] || !owner[i]) bad++;
    }
  }
  roadEdges /= 2; railEdges /= 2;
  if (bad) problems.push(`おかしな辺 ${bad}`);
  // 首都から道だけで行ける町・都市
  const perNation = [];
  for (const n of nations) {
    const mine = sites.filter((s) => s.nation === n.id);
    const cap = mine.find((s) => s.kind === 'capital');
    if (!cap) continue;
    const seen = new Uint8Array(N); const q = [at(cap)]; seen[at(cap)] = 1;
    while (q.length) { const i = q.pop(); for (let d = 0; d < 6; d++) if ((roads[i] | rails[i]) & (1 << d)) { const j = nb(i, d); if (!seen[j]) { seen[j] = 1; q.push(j); } } }
    const rs = routes.filter((r) => r.nation === n.id);
    perNation.push({
      id: n.id, name: n.name, sites: mine.length, linkedToCapital: mine.filter((s) => seen[at(s)]).length,
      railEdges: rs.filter((r) => r.kind === 'rail').reduce((a, r) => a + r.edges, 0),
      roadEdges: rs.filter((r) => r.kind === 'road' || r.kind === 'building').reduce((a, r) => a + r.edges, 0),
      separateNets: rs.filter((r) => r.kind === 'start').map((r) => r.from),
    });
  }
  return { roads, rails, routes, perNation, problems, roadEdges, railEdges };
}
