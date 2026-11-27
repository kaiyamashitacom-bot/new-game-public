// 世界づくり部: コンピューターの国も、遊ぶ人の建国と同じ小さな国で始める (ユーザーの決定 11/13 00:3x、総合受付の頼み)
// 決まりは sim の建国 (app/packages/sim/src/found.ts の foundTerritory・foundingPlan・foundStartBuildings) と同じ。
// 数は app/packages/data/src/json/found.json と terrain.json から読む (読むだけ。数を決めるのは設計部)
//  - 領土: 首都から移動の重さの近い順に、もとの自国の陸 (植民地を除く) を territory.size マス。同じ重さは番号の小さいマス。
//    海・湖・氷原・高山・大河 (太さ 3) の辺は越えない。首都から territory.maxDistance マスまで。首都を含む
//  - 町 2: 首都から townMinDistance マス以上、山・湿地でない所を 平地 4・川沿い 2・海沿い 1 の点の高い順に。町どうしは 3 マス以上。
//    領土が海に面していて海沿いの町がなければ、2 つ目を海沿いの点の高い所に替える
//  - はじめの建物: 軍需 1・民需 1・研究所 1・作業所 1・発電所 1 (水力に向く所があれば水力)・鉱山など最大 startMines・港 (海沿いの町)
//  - 残りの土地はどの国も持たない (無主地)。開拓・自動の開拓で広げる
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const JSON_DIR = path.resolve(here, '..', '..', 'app', 'packages', 'data', 'src', 'json');
export const FOUND = JSON.parse(fs.readFileSync(path.join(JSON_DIR, 'found.json'), 'utf8'));
const TERRAINS = JSON.parse(fs.readFileSync(path.join(JSON_DIR, 'terrain.json'), 'utf8')).terrain;
const MOVE = TERRAINS.map((t) => Math.round(t.moveCost * 1000)); // sim と同じ 1000 倍の整数
const LAND_OK = TERRAINS.map((t) => !t.water && t.passable);
const WATER = TERRAINS.map((t) => t.water);
const TT = { PLAIN: 2, FOREST: 3, HILL: 4, MOUNTAIN: 5, MARSH: 6, DESERT: 7 };
const LAB_OK = new Set([TT.PLAIN, TT.HILL, TT.FOREST]);
const WORKSHOP_OK = new Set([TT.PLAIN, TT.HILL, TT.FOREST, TT.DESERT]);

export const SMALL_RULES = [
  `領土: 首都から移動の重さの近い順に、もとの自国の陸 (植民地を除く) を ${FOUND.territory.size} マス (首都から ${FOUND.territory.maxDistance} マスまで。海・高山・大河の辺は越えない)。遊ぶ人の建国 (found.ts foundTerritory) と同じ`,
  `町 ${2}: 首都から ${FOUND.territory.townMinDistance} マス以上、平地・川沿い・海沿いの点の高い所 (foundingPlan と同じ)。都市はない`,
  `はじめの建物: 軍需・民需・研究所・作業所・発電所 1 ずつ、鉱山など ${FOUND.startMines} まで、港 (海沿いの町) (foundStartBuildings と同じ)`,
  '残りの土地 (もとの国の土地・植民地) はどの国も持たない。開拓・自動の開拓で広げる',
];

/**
 * ctx: { W, H, nb, wrap, terrain, river, riverStr, hydro, deposit }
 * 戻り値: 道具 { hexDist, territory(cap, allowed), towns(cap, territory), buildings(cap, territory, towns) }
 */
export function smallTools(ctx) {
  const { W, nb, wrap, terrain, river, riverStr, hydro, deposit } = ctx;
  const T = FOUND.territory;
  const cube = (i) => { const q = i % W, r = (i / W) | 0; return [q - (r - (r & 1)) / 2, r]; };
  const hexDist = (a, b) => {
    const [ax, az] = cube(a), [bx0, bz] = cube(b);
    let best = Infinity;
    for (const s of wrap ? [-W, 0, W] : [0]) {
      const dx = bx0 + s - ax, dz = bz - az;
      best = Math.min(best, Math.max(Math.abs(dx), Math.abs(dz), Math.abs(dx + dz)));
    }
    return best;
  };
  const coastal = (i) => { for (let d = 0; d < 6; d++) { const k = nb(i, d); if (k >= 0 && WATER[terrain[k]]) return true; } return false; };
  const riverEdge = (a, d) => { if (!(river[a] & (1 << d))) return 0; const b = nb(a, d); const s = Math.max(riverStr[a], b >= 0 ? riverStr[b] : 0); return s === 0 ? 1 : s; };

  /** foundTerritory と同じ。allowed(i) = 取ってよいマス (もとの自国の陸) */
  function territory(cap, allowed) {
    const free = (i) => i >= 0 && LAND_OK[terrain[i]] && allowed(i);
    if (!free(cap)) return [];
    const best = new Map([[cap, 0]]), done = new Set(), out = [];
    const open = [[0, cap]]; // 小さいので並べて取り出す (重さ → 番号の小さい順)
    while (out.length < T.size && open.length) {
      let m = 0;
      for (let k = 1; k < open.length; k++) if (open[k][0] < open[m][0] || (open[k][0] === open[m][0] && open[k][1] < open[m][1])) m = k;
      const [pc, pick] = open.splice(m, 1)[0];
      if (done.has(pick) || pc !== best.get(pick)) continue;
      done.add(pick); out.push(pick);
      for (let d = 0; d < 6; d++) {
        const n = nb(pick, d);
        if (n < 0 || done.has(n) || !free(n)) continue;
        if (hexDist(cap, n) > T.maxDistance) continue;
        if (riverEdge(pick, d) === 3) continue;
        const c = pc + MOVE[terrain[n]];
        if (c < (best.get(n) ?? Infinity)) { best.set(n, c); open.push([c, n]); }
      }
    }
    return out;
  }

  /** foundingPlan の町 2 つと同じ */
  function towns(cap, terr) {
    const cand = terr
      .filter((h) => hexDist(cap, h) >= T.townMinDistance && terrain[h] !== TT.MOUNTAIN && terrain[h] !== TT.MARSH)
      .map((h) => ({ h, s: (terrain[h] === TT.PLAIN ? 4 : 0) + (river[h] ? 2 : 0) + (coastal(h) ? 1 : 0) }))
      .sort((a, b) => b.s - a.s || a.h - b.h);
    const out = [];
    for (const { h } of cand) {
      if (out.length >= 2) break;
      if (out.some((t) => hexDist(t, h) < 3)) continue;
      out.push(h);
    }
    if (terr.some(coastal) && !out.some(coastal)) {
      const port = cand.find(({ h }) => coastal(h) && !out.includes(h));
      if (port) out[Math.min(1, out.length)] = port.h;
    }
    return out;
  }

  /** foundStartBuildings と同じ (建物の key と マス) */
  function buildings(cap, terr, tws) {
    const used = new Set([cap, ...tws]), inT = new Set(terr), out = [];
    const score = (h) => (terrain[h] === TT.PLAIN ? 3 : terrain[h] === TT.HILL ? 2 : terrain[h] === TT.FOREST ? 1 : 0);
    const around = [0, 1, 2, 3, 4, 5].map((d) => nb(cap, d)).filter((h) => h >= 0 && inT.has(h)).sort((a, b) => score(b) - score(a) || a - b);
    const order = [...around, ...terr.filter((h) => !around.includes(h))];
    const nextFree = () => order.find((h) => !used.has(h)) ?? -1;
    const take = (key, h) => { if (h === undefined || h < 0) return; used.add(h); out.push({ i: h, key }); };
    take('armsFactory', nextFree());
    take('civFactory', nextFree());
    take('lab', order.find((h) => !used.has(h) && LAB_OK.has(terrain[h])));
    take('workshop', order.find((h) => !used.has(h) && WORKSHOP_OK.has(terrain[h])));
    const hy = terr.find((h) => !used.has(h) && hydro[h]);
    if (hy !== undefined) take('powerHydro', hy); else take('powerThermal', nextFree());
    const deps = terr.filter((h) => !used.has(h) && deposit[h] & 7 && !(deposit[h] & 32))
      .sort((a, b) => ((deposit[b] >> 3) & 3) - ((deposit[a] >> 3) & 3) || (deposit[a] & 7) - (deposit[b] & 7) || a - b)
      .slice(0, FOUND.startMines);
    for (const h of deps) take('extractor', h);
    const portTown = tws.find(coastal);
    if (portTown !== undefined) out.push({ i: portTown, key: 'port' });
    return out;
  }

  /** はじめの在庫: 遊ぶ人の建国と同じ (found.startStock。火力だけで石炭の鉱山がなければ石炭、見える産地がなければ鉄を足す) */
  function startStock(terr, blds) {
    const s = { ...FOUND.startStock };
    const hasCoal = blds.some((b) => b.key === 'extractor' && (deposit[b.i] & 7) === 2);
    const hasDep = terr.some((h) => deposit[h] & 7 && !(deposit[h] & 32));
    if (blds.some((b) => b.key === 'powerThermal') && !hasCoal) s.coal += FOUND.startStockExtra.coalIfThermalNoCoal;
    if (!hasDep) s.iron += FOUND.startStockExtra.ironIfNoDeposit;
    return s;
  }
  return { hexDist, coastal, territory, towns, buildings, startStock };
}

/**
 * 国を小さくする (owner・colony・site・sites をその場で書きかえる)。
 * nations: [{ id, name, capHex: [q, r] }]、allowed(n) → (i) => bool
 * 戻り値: { plans: Map(id → { cap, territory, towns, buildings, stock }), report: [...] }
 */
export function shrinkNations(ctx, { owner, colony, site, sites, nations, allowed }) {
  const { W, H } = ctx;
  const N = W * H;
  const tools = smallTools(ctx);
  const keep = new Uint8Array(N);
  const plans = new Map(), report = [];
  for (const n of nations) {
    const cap = n.capHex[1] * W + n.capHex[0];
    const terr = tools.territory(cap, allowed(n));
    const tws = tools.towns(cap, terr);
    const blds = tools.buildings(cap, terr, tws);
    for (const h of terr) keep[h] = n.id;
    plans.set(n.id, { cap, territory: terr, towns: tws, buildings: blds, stock: tools.startStock(terr, blds) });
    report.push({ id: n.id, name: n.name, hexes: terr.length, towns: tws.length, coastal: terr.some(tools.coastal), portTown: tws.some(tools.coastal), buildings: blds.length, ok: terr.length >= FOUND.territory.min });
  }
  for (let i = 0; i < N; i++) { owner[i] = keep[i]; colony[i] = 0; site[i] = 0; } // はじめは植民地もない
  const capName = new Map(sites.filter((s) => s.kind === 'capital').map((s) => [s.nation, s.name]));
  sites.length = 0;
  for (const n of nations) {
    const p = plans.get(n.id);
    site[p.cap] = 3;
    sites.push({ kind: 'capital', nation: n.id, name: capName.get(n.id) ?? n.capital, q: p.cap % W, r: (p.cap / W) | 0 });
    for (const t of p.towns) { site[t] = 1; sites.push({ kind: 'town', nation: n.id, q: t % W, r: (t / W) | 0 }); }
  }
  return { plans, report, tools };
}
