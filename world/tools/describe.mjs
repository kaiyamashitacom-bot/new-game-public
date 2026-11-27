// 世界づくり部: features.mjs と地図の数字 (stats) から world/GEOGRAPHY.md を書き出す
import fs from 'node:fs';
import path from 'node:path';
import * as F from './features.mjs';

const TYPE_JA = { iron: '鉄', coal: '石炭', oil: '石油', rubber: 'ゴム', alu: 'アルミ', lightOre: '光鉱' };
const pts = (p) => p.map(([q, r]) => `(${q}, ${r})`).join(' → ');
const hgt = (h) => (h >= 1 ? 'とても高い' : h >= 0.8 ? '高い' : h >= 0.6 ? '中くらい' : '低い (丘)');

export function writeGeography(worldDir, stats) {
  const L = [];
  const p = (s = '') => L.push(s);
  p('# GEOGRAPHY — 地形と資源の場所 (地図データから自動で書き出した一覧)');
  p('');
  p(`> 世界づくり部。\`node world/tools/gen.mjs\` を動かすたびに書き直される (手で直さない。直すときは \`world/tools/features.mjs\` か \`world/tools/sketch.txt\`)。`);
  p('> 座標は (列 q, 行 r)。列 0〜999 (西→東)、行 0〜499 (北→南)。1 マス 約 20 km。名前はすべて仮。');
  p('> 絵で見るには `world/preview/index.html` をブラウザで開く。');
  p('');
  p('## 1. 全体の数字');
  p('');
  p('| 項目 | 値 |');
  p('|---|---|');
  p(`| 陸 | ${stats.land.toLocaleString()} マス (${stats.landPct}%) |`);
  for (const [k, v] of Object.entries(stats.terrain)) p(`| ${k} | ${v.toLocaleString()} マス |`);
  p(`| 川 | ${stats.rivers} 本 (大河 = 太さ 3: ${stats.namedRivers.length} 本 / 中 = 太さ 2: ${stats.midRivers} 本 / ほかは小 = 太さ 1) |`);
  p(`| 水力に向く所 | ${stats.hydro.toLocaleString()} マス |`);
  p(`| 首都・都市・町 | ${stats.sites.capital}・${stats.sites.city}・${stats.sites.town} |`);
  p(`| 無主地 (候補地を除く荒れ地) | ${stats.unclaimedHexes.toLocaleString()} マス |`);
  p('');
  p('## 2. 山脈');
  p('');
  p('| 名前 | 稜線 (q, r) | 幅 | 高さ |');
  p('|---|---|---|---|');
  for (const r of F.RANGES) p(`| ${r.name} | ${pts(r.pts)} | ${r.w} | ${hgt(r.h)} |`);
  p('');
  if (stats.passes) {
    p('### 高山と峠');
    p('');
    p(`山の高い方 (山と高山を合わせたうちの ${Math.round(100 * (stats.terrain['高山'] || 0) / ((stats.terrain['高山'] || 0) + (stats.terrain['山'] || 0)))}%) を**高山** (陸の部隊は入れない。飛行機は上を飛べる) にした。高山 ${(stats.terrain['高山'] || 0).toLocaleString()} マス、峠 ${stats.passes.length} か所 (峠のマス ${stats.passHexes.toLocaleString()})。峠は山脈を越えられる山のマス (map.bin.gz の flags bit7)。大きな川の谷 (太さ 2 以上) は高山にしていない。首都から自国の町・都市へ歩いて行けない所には「小峠」を足した。`);
    p('');
    p('| 峠 | 山脈 | 真ん中 (q, r) | 種類 |');
    p('|---|---|---|---|');
    for (const x of stats.passes) p(`| ${x.name} | ${x.range || '—'} | (${x.q}, ${x.r}) | ${x.kind === 'range' ? '山脈の峠' : '町をつなぐ小峠'} |`);
    p('');
  }
  p('## 3. 高原');
  p('');
  p('| 名前 | 中心 (q, r) | 広さ (列×行の半径) |');
  p('|---|---|---|');
  for (const x of F.PLATEAUS) p(`| ${x.name} | (${x.c[0]}, ${x.c[1]}) | ${x.rad[0]} × ${x.rad[1]} |`);
  p('');
  p('## 4. 大河');
  p('');
  p('| 名前 | 源 → 河口の目安 | できた長さ (辺の数) |');
  p('|---|---|---|');
  for (const r of F.RIVERS) { const s = stats.namedRivers.find((x) => x.name === r.name); p(`| ${r.name} | ${pts(r.pts)} | ${s ? s.edges : '—'} |`); }
  p('');
  p('- 川はマスとマスの**辺**に引いてある (設計部 GAME_RULES 2 章)。小さな川は山から海へ自動で流した。');
  p('');
  p('## 5. 砂漠・草原・密林・湿地 (気候の決めごと)');
  p('');
  p('| 名前 | 中心 (q, r) | 半径 | 乾く / 湿る |');
  p('|---|---|---|---|');
  for (const c of F.CLIMATE) p(`| ${c.name} | (${c.c[0]}, ${c.c[1]}) | ${c.rad[0]} × ${c.rad[1]} | ${c.moist < 0 ? '乾く' : '湿る'} (${c.moist > 0 ? '+' : ''}${c.moist}) |`);
  for (const m of F.MARSHES) p(`| ${m.name} (湿地) | (${m.c[0]}, ${m.c[1]}) | ${m.rad[0]} × ${m.rad[1]} | 湿地にしやすい |`);
  p('');
  p('- ほかの場所の森・平地・凍土・密林は、緯度 (行)・高さ・海からの距離で自動で決めた (WORLD.md 1 章の気候の表)。');
  p('');
  p('## 6. 湖・湾・海峡');
  p('');
  p('| 名前 | 場所 |');
  p('|---|---|');
  for (const s of F.SEAS) p(`| ${s.name} | 中心 (${s.c[0]}, ${s.c[1]})、半径 ${s.rad[0]} × ${s.rad[1]} |`);
  for (const s of F.STRAITS) p(`| ${s.name} (海峡) | ${pts(s.pts)}、幅 ${s.w * 2} |`);
  p('');
  p('## 7. 資源の濃い所');
  p('');
  p(`産地の数: ${Object.entries(stats.deposits).map(([k, v]) => `${TYPE_JA[k]} ${v}`).join('・')} (隠れた石油 ${stats.hiddenOil})。量は 少・中・多 の 3 段階。`);
  p('');
  p('| 資源 | 地帯 | 中心 (q, r) | 濃さ | 隠れている |');
  p('|---|---|---|---|---|');
  for (const z of F.RESOURCE_ZONES) p(`| ${TYPE_JA[z.type]} | ${z.name} | (${z.c[0]}, ${z.c[1]}) | ${z.w} | ${z.hidden ? '○' : ''} |`);
  p('');
  p('- **電力**: 地図には「水力に向く所」(川があり、丘か山) を印にした。火力は石炭・石油から (設計部の建物)。');
  p('- **食料**: マスごとに 0〜3 (平地 3、森・丘・密林 1、川沿いの平地・丘 +1、寒い所 −1)。');
  p('- **人口**: マスごとに 0〜255 の目安 (食料・川・海岸 × 国の開発の度合い)。都市と町はここから選んだ。');
  p('- **お金**: 地図の資源ではなく、都市・町・港から出る (設計部 GAME_RULES 3 章)。人口の多い所 = お金の多い所。');
  p('');
  p('## 8. 国ごとの数字');
  p('');
  p('量は「少 1・中 2・多 3」を足した数。食料と人口はマスの値の合計。');
  p('');
  p('| 国 | 本土 (マス) | 植民地 | 鉄 | 石炭 | 石油 | ゴム | アルミ | 水力 | 食料 | 人口 |');
  p('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const n of stats.nations) p(`| ${n.name} | ${n.hexes.toLocaleString()} | ${n.colonyHexes ? n.colonyHexes.toLocaleString() : '—'} | ${n.iron} | ${n.coal} | ${n.oil} | ${n.rubber} | ${n.alu} | ${n.hydro} | ${n.food.toLocaleString()} | ${n.pop.toLocaleString()} |`);
  p('');
  p('## 9. 建国の候補地の数字');
  p('');
  p('| # | 候補地 | マス | 鉄 | 石炭 | 石油 | ゴム | アルミ | 水力 | 食料 |');
  p('|---|---|---|---|---|---|---|---|---|---|');
  for (const z of stats.zones) p(`| ${z.id} | ${z.name} | ${z.hexes.toLocaleString()} | ${z.iron} | ${z.coal} | ${z.oil} | ${z.rubber} | ${z.alu} | ${z.hydro} | ${z.food.toLocaleString()} |`);
  p('');
  if (stats.stage2) {
    const J = { iron: '鉄', coal: '石炭', oil: '石油', rubber: 'ゴム', aluminium: 'アルミ' };
    p('## 10. 段階 2: コンピューターの国のはじめの建物');
    p('');
    p(`はじめの建物 ${stats.startBuildings} 個 (\`data/start_buildings.json\`)。港に向く陸 ${stats.portOk.toLocaleString()} マス、そのうち良い港 (入り江) ${stats.goodHarbor.toLocaleString()} マス (map.bin.gz の flags bit5・bit6)。国ごとの性格・研究の好み・はじめの在庫は \`data/nation_profiles.json\`。`);
    p('「1 日」は建物だけの出入り (税・食料・部隊の維持は入れていない)。');
    p('');
    p('| 国 | 軍需 | 民需 | 造船 | 火力 | 水力 | 鉱山など | 港 | 空港 | 訓練場 | 電力の余り | お金/日 | 鉄/日 | 石炭/日 | 石油/日 | 足りない |');
    p('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const x of stats.stage2) { const b = x.b, d = x.daily; p(`| ${x.name} | ${b.armsFactory} | ${b.civFactory} | ${b.shipyard} | ${b.powerThermal} | ${b.powerHydro} | ${b.extractor} | ${b.port} | ${b.airport} | ${b.trainingGround} | ${d.power} | ${d.money} | ${d.iron} | ${d.coal} | ${d.oil} | ${x.lacks.map((k) => J[k]).join('・') || '—'} |`); }
    p('');
  }
  fs.writeFileSync(path.join(worldDir, 'GEOGRAPHY.md'), L.join('\n'));
}
