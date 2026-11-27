// 世界づくり部: 段階 2 で地図に要るもの
//   - 港に向く所 / 良い港 (flags bit5 / bit6)
//   - コンピューターの国のはじめの建物 (start_buildings.json)
//   - 国ごとの経済の性格・はじめの在庫 (nation_profiles.json)
// 建物の名前は開発部の data/json/stage2/buildings.json の key と同じ。数の目安は GAME_RULES 3 章「1 日の目安」(中くらいの国 3,000 マス)
import * as F from './features.mjs';

export function buildStage2(ctx) {
  const { W, H, T, nb, terrain, land, owner, colony, deposit, hydro, site, sites, pop, food, nations, river, riverStr, plans } = ctx;
  // plans (smalllib.mjs の shrinkNations) があるときは、はじめの建物と在庫を遊ぶ人の建国と同じ決まりで置く (11/13 小さな国から)
  const N = W * H;
  const isWater = (t) => t === T.DEEP || t === T.SHALLOW;
  const qr = (i) => [i % W, (i / W) | 0];

  // ── 港に向く所 ──
  const portOk = new Uint8Array(N), goodHarbor = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (!land[i]) continue;
    let w = 0, sh = 0;
    for (let d = 0; d < 6; d++) { const k = nb(i, d); if (k >= 0 && isWater(terrain[k])) { w++; if (terrain[k] === T.SHALLOW) sh++; } }
    if (w === 0 || terrain[i] === T.HIGH) continue;
    portOk[i] = 1;
    if (sh === 0) continue;
    // 良い港: まわり 3 マスの中の水が 12〜38% (入り江・湾の奥。まっすぐな海岸はおよそ半分、岬はもっと多い)
    let tot = 0, wat = 0; const seen = new Set([i]); let fr = [i];
    for (let d = 0; d < 3; d++) { const nx = []; for (const c of fr) for (let k = 0; k < 6; k++) { const m = nb(c, k); if (m >= 0 && !seen.has(m)) { seen.add(m); nx.push(m); tot++; if (isWater(terrain[m])) wat++; } } fr = nx; }
    const f = wat / tot;
    if (f >= 0.12 && f <= 0.38) goodHarbor[i] = 1;
  }

  // ── はじめの建物 ──
  const bld = new Uint8Array(N); // 0 空き / 1 使用中 (町・都市・建物)
  for (let i = 0; i < N; i++) if (site[i]) bld[i] = 1;
  const out = [];
  const put = (i, key, nation) => { bld[i] = 1; const [q, r] = qr(i); out.push({ nation, key, q, r }); };
  // 町・都市からの距離 (自国の陸だけを歩く。5 マスまで)
  function ringsFrom(seeds, pred, maxD) {
    const dist = new Map(); let frontier = [];
    for (const s of seeds) { dist.set(s, 0); frontier.push(s); }
    for (let d = 1; d <= maxD; d++) {
      const next = [];
      for (const c of frontier) for (let k = 0; k < 6; k++) { const n = nb(c, k); if (n >= 0 && !dist.has(n) && pred(n)) { dist.set(n, d); next.push(n); } }
      frontier = next;
    }
    return dist;
  }
  const notRough = (i) => terrain[i] !== T.MOUNTAIN && terrain[i] !== T.MARSH && terrain[i] !== T.HIGH;
  const DEP_KEY = { 1: 'iron', 2: 'coal', 3: 'oil', 4: 'rubber', 5: 'aluminium', 6: 'lightOre' };
  const DEP_OUT = [0, 10, 20, 35];
  const profiles = [];

  for (const n of nations) {
    const econ = n.econ ?? F.NATION_ECON[n.id], per = n.persona ?? F.PERSONA[n.id]; // 帯の国は自分の econ・persona を持つ
    const mine = (i) => owner[i] === n.id && land[i];
    const core = (i) => mine(i) && !colony[i];
    const mySites = sites.filter((s) => s.nation === n.id).map((s) => ({ ...s, i: s.r * W + s.q }));
    const weight = { capital: 3, city: 2, town: 1 };
    mySites.sort((a, b) => weight[b.kind] - weight[a.kind] || a.i - b.i);
    const coreSites = mySites.filter((s) => !colony[s.i]);
    const S = Math.min(4, n.hexes / 3000);
    const scale = econ.ind * Math.sqrt(S);
    const counts = { armsFactory: 0, civFactory: 0, shipyard: 0, powerThermal: 0, powerHydro: 0, extractor: 0, port: 0, airport: 0, trainingGround: 0, ...(plans ? { lab: 0, workshop: 0 } : {}) };
    const add = (i, key) => { put(i, key, n.id); counts[key]++; };
    const milShare = n.gov === 'council' ? 0.6 : Math.min(0.7, 0.35 + 0.04 * per[0]);
    let supply = 0, need = 0;
    if (plans) {
      const p = plans.get(n.id);
      for (const b of p.buildings) add(b.i, b.key);
      need = counts.armsFactory * 10 + counts.civFactory * 6 + counts.extractor * 2;
      supply = counts.powerHydro * 80 + counts.powerThermal * 60;
    } else {

    // 工場: 町・都市のまわり (近い順、人の多い順)
    const totalF = Math.round(30 * scale) + 2;
    const nMil = Math.round(totalF * milShare), nCiv = totalF - nMil;
    const near = ringsFrom(coreSites.map((s) => s.i), (i) => core(i), 5);
    const factoryCand = [...near.entries()].filter(([i, d]) => d > 0 && !bld[i] && !deposit[i] && notRough(i))
      .sort((a, b) => a[1] - b[1] || pop[b[0]] - pop[a[0]] || a[0] - b[0]).map(([i]) => i);
    let fc = 0;
    for (let k = 0; k < nMil + nCiv && fc < factoryCand.length; fc++) {
      const i = factoryCand[fc]; if (bld[i]) continue;
      add(i, k % 2 === 0 && counts.armsFactory < nMil ? 'armsFactory' : counts.civFactory < nCiv ? 'civFactory' : 'armsFactory'); k++;
    }

    // 港: 海に面した首都・都市はすべて、町は海好きの割合で。植民地の海沿いの町・都市にも
    const portSites = mySites.filter((s) => {
      for (let d = 0; d < 6; d++) { const k = nb(s.i, d); if (k >= 0 && portOk[k] && !bld[k] && owner[k] === n.id) return true; }
      return false;
    });
    let townPorts = 0;
    const portHexes = [];
    for (const s of portSites) {
      if (s.kind === 'town' && !colony[s.i] && townPorts >= Math.round(per[4] / 2)) continue;
      let best = -1, bs = -1;
      for (let d = 0; d < 6; d++) { const k = nb(s.i, d); if (k < 0 || !portOk[k] || bld[k] || owner[k] !== n.id) continue; const sc = goodHarbor[k] * 2 + 1; if (sc > bs) { bs = sc; best = k; } }
      if (best >= 0) { add(best, 'port'); portHexes.push(best); if (s.kind === 'town') townPorts++; }
    }
    // 港が少ない国 (町・都市が海から少し離れている国) は、町・都市に近い海岸に足す
    const wantPorts = Math.min(4, 1 + Math.round(per[4] / 3));
    if (portHexes.length < wantPorts) {
      const ring = ringsFrom(mySites.map((s) => s.i), (i) => mine(i), 8);
      const cand = [...ring.entries()].filter(([i]) => portOk[i] && !bld[i]).sort((a, b) => a[1] - b[1] || goodHarbor[b[0]] - goodHarbor[a[0]] || a[0] - b[0]);
      for (const [i] of cand) {
        if (portHexes.length >= wantPorts) break;
        if (portHexes.some((p) => Math.abs((p % W) - (i % W)) + Math.abs(((p / W) | 0) - ((i / W) | 0)) < 20)) continue;
        add(i, 'port'); portHexes.push(i);
      }
    }
    // 造船所: 海好きと工業の強さで。港のとなりの海に面した陸
    const nYard = portHexes.length ? Math.max(per[4] >= 5 ? 1 : 0, Math.round((per[4] / 3) * Math.min(econ.ind, 1.6))) : 0;
    for (const p of portHexes) {
      if (counts.shipyard >= nYard) break;
      for (let d = 0; d < 6; d++) { const k = nb(p, d); if (k >= 0 && portOk[k] && !bld[k] && core(k)) { add(k, 'shipyard'); break; } }
    }

    // 鉱山・油井・採取場: 種類ごとに、量の多い順・町に近い順。隠れた資源には建てない
    const perType = Math.round(3 * scale) + 1;
    const nearAll = ringsFrom(mySites.map((s) => s.i), (i) => mine(i), 40);
    for (const code of [1, 2, 3, 4, 5]) {
      const cand = [];
      for (let i = 0; i < N; i++) if (mine(i) && !bld[i] && (deposit[i] & 7) === code && !(deposit[i] & 32)) cand.push(i);
      cand.sort((a, b) => ((deposit[b] >> 3) & 3) - ((deposit[a] >> 3) & 3) || (nearAll.get(a) ?? 99) - (nearAll.get(b) ?? 99) || a - b);
      for (const i of cand.slice(0, perType + (code === 4 && n.colonyHexes ? 2 : 0))) add(i, 'extractor');
    }

    // 空港: 首都 + 都市の数 × 工業の強さ
    const nAir = 1 + Math.round(coreSites.filter((s) => s.kind === 'city').length * Math.min(1, econ.ind) * 0.6);
    // 空港は一直線の 3 マス (設計部 21:46・22:08): 平地か砂漠だけ、3 マスのあいだに大河 (太さ 3) がないこと。町・都市から 12 マス以内で探す
    const flat = (i) => terrain[i] === T.PLAIN || terrain[i] === T.DESERT;
    const bigRiver = (a, d) => (river[a] & (1 << d)) !== 0 && Math.max(riverStr[a], riverStr[nb(a, d)]) >= 3;
    const airLine = (c) => { for (const d of [0, 1, 2]) { const b = nb(c, d); if (b < 0) continue; const e = nb(b, d); if (e < 0) continue; if ([c, b, e].every((x) => core(x) && !bld[x] && flat(x)) && !bigRiver(c, d) && !bigRiver(b, d)) return [d, [c, b, e]]; } return null; };
    for (const s of coreSites) {
      if (counts.airport >= nAir) break;
      const ring = ringsFrom([s.i], core, 12);
      const cand = [...ring.entries()].filter(([i, d]) => d > 0).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
      let done = false;
      for (const [i] of cand) { const L3 = airLine(i); if (!L3) continue; add(i, 'airport'); const [d, hs] = L3; for (const h of hs) bld[h] = 1; Object.assign(out[out.length - 1], { dir: d, line: hs.map(qr) }); done = true; break; }
      if (!done) for (let d = 0; d < 6; d++) { const k = nb(s.i, d); if (k >= 0 && core(k) && !bld[k] && notRough(k)) { add(k, 'airport'); out[out.length - 1].small = true; counts.smallAirfield = (counts.smallAirfield || 0) + 1; break; } }
    }
    // 訓練場: 攻めっ気 6 以上の国は首都のそばに 1 つ
    if (per[0] >= 6 && coreSites.length) {
      const c = coreSites[0].i;
      const ring = ringsFrom([c], core, 4);
      const cand = [...ring.keys()].filter((i) => !bld[i] && notRough(i)).sort((a, b) => ring.get(a) - ring.get(b) || a - b);
      if (cand.length) add(cand[0], 'trainingGround');
    }

    // 発電所: 使う電力の 105% を、水力 (水力に向く所) → 火力 (石炭の産地や町のそば) の順に
    need = counts.armsFactory * 10 + counts.civFactory * 6 + counts.shipyard * 12 + counts.extractor * 2;
    const hydroCand = [];
    for (let i = 0; i < N; i++) if (core(i) && hydro[i] && !bld[i]) hydroCand.push(i);
    hydroCand.sort((a, b) => (nearAll.get(a) ?? 99) - (nearAll.get(b) ?? 99) || a - b);
    for (const i of hydroCand) { if (supply >= need * 0.5) break; add(i, 'powerHydro'); supply += 80; }
    const thermalCand = factoryCand.filter((i) => !bld[i]);
    for (const i of thermalCand) { if (supply >= need * 1.05) break; add(i, 'powerThermal'); supply += 60; }
    }

    // 1 日の出入りの目安 (建物だけ。税・食料は設計部の式で)
    const daily = { power: supply - need, iron: 0, coal: -6 * counts.powerThermal, oil: -counts.airport, rubber: 0, aluminium: 0, production: 10 * counts.armsFactory, money: 25 * counts.civFactory - 5 * counts.armsFactory - 8 * counts.shipyard - 3 * counts.extractor - 4 * counts.port - 4 * counts.airport - 2 * counts.trainingGround };
    for (const b of out) if (b.nation === n.id && b.key === 'extractor') { const i = b.r * W + b.q; daily[DEP_KEY[deposit[i] & 7]] += DEP_OUT[(deposit[i] >> 3) & 3]; }
    // 国の中にある産地 (隠れたものを除く) と、足りないもの
    const have = { iron: 0, coal: 0, oil: 0, rubber: 0, aluminium: 0 };
    for (let i = 0; i < N; i++) if (mine(i) && deposit[i] && !(deposit[i] & 32)) have[DEP_KEY[deposit[i] & 7]] += (deposit[i] >> 3) & 3;
    const lacks = Object.keys(have).filter((k) => have[k] === 0 || daily[k] < 0);
    const surplus = Object.keys(have).filter((k) => have[k] >= 30);
    let foodSum = 0, popSum = 0; for (let i = 0; i < N; i++) if (mine(i)) { foodSum += [0, 0.5, 1, 2][food[i]]; popSum += pop[i]; }
    // はじめの在庫 (仮): 60 日分 + 少し。足りない資源は 30 日分の輸入があった体 (300)
    const stock = plans ? plans.get(n.id).stock : { money: Math.max(3000, 60 * Math.max(0, daily.money) + 2000), food: Math.round(3000 + 30 * foodSum), ammo: 500 + 60 * counts.armsFactory };
    if (!plans) for (const k of ['iron', 'coal', 'oil', 'rubber', 'aluminium']) stock[k] = Math.max(300, 60 * Math.max(0, daily[k]));
    profiles.push({
      id: n.id, key: n.key, name: n.name,
      persona: { aggression: per[0], caution: per[1], economy: per[2], alliance: per[3], navy: per[4], grudge: per[5] },
      industry: econ.ind, armsShare: +milShare.toFixed(2), researchFocus: econ.focus,
      landMix: { infantry: econ.mix[0], armor: econ.mix[1], artillery: econ.mix[2], other: econ.mix[3] },
      buildings: counts, dailyFromBuildings: daily, depositsInLand: have, lacks, surplus,
      mapFoodPerDay: Math.round(foodSum), mapPopulationSum: popSum, startStock: stock,
    });
  }
  return { portOk, goodHarbor, startBuildings: out, profiles };
}
