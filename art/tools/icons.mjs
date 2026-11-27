// 見た目部: アイコンを SVG で書き出す。node art/tools/icons.mjs → art/icons/**.svg と art/icons/index.html
// 決まり (STYLE.md 6 章):
//   - 32×32 の枠。形は 1 色 (fill="currentColor")。色は使う側が決める (PixiJS は白で作って tint、HTML は CSS の color)
//   - 部隊の形は横から見た形 (陸・海) と上から見た形 (空)。実在の軍の記号・記章・国旗は使わない
//   - 線は 1.6 以上、すき間は 1.2 以上 (22 px に縮めてもつぶれない)
//   - 部隊の札 (counter.svg) は国の色を var(--nation)、味方・敵のふちを var(--rel) で差し替える
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NATION32, REL } from './palette.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'art/icons');

// ---------- 部品 ----------
const r = (x, y, w, h, rx = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}"${rx ? ` rx="${rx}"` : ''}/>`;
const c = (cx, cy, rr) => `<circle cx="${cx}" cy="${cy}" r="${rr}"/>`;
const p = (pts) => `<polygon points="${pts}"/>`;
const d = (dd, eo = false) => `<path d="${dd}"${eo ? ' fill-rule="evenodd"' : ''}/>`;
const ring = (cx, cy, ro, ri) =>
  d(`M${cx - ro} ${cy}a${ro} ${ro} 0 1 0 ${ro * 2} 0a${ro} ${ro} 0 1 0 ${-ro * 2} 0Z M${cx - ri} ${cy}a${ri} ${ri} 0 1 1 ${ri * 2} 0a${ri} ${ri} 0 1 1 ${-ri * 2} 0Z`, true);
const line = (pts, w = 1.8) => `<polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const rot = (deg, cx, cy, inner) => `<g transform="rotate(${deg} ${cx} ${cy})">${inner}</g>`;
const svg = (inner, title) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="currentColor"><title>${title}</title>${inner}</svg>\n`;

// 上から見た飛行機 (機首が上)
const plane = ({ span = 26, wingY = 13, wingH = 3.2, body = 2.6, len = 24, tail = 10, engines = [] , taper = 2}) => {
  const x0 = 16 - span / 2, x1 = 16 + span / 2, top = 16 - len / 2;
  let s = r(16 - body / 2, top, body, len, body / 2);
  s += p(`${x0},${wingY + wingH} ${16},${wingY - taper} ${x1},${wingY + wingH} ${x1},${wingY + wingH + 1.6} ${16},${wingY + wingH} ${x0},${wingY + wingH + 1.6}`);
  s += p(`${16 - tail / 2},${top + len - 1} 16,${top + len - 4.5} ${16 + tail / 2},${top + len - 1} ${16 + tail / 2},${top + len + 0.4} ${16 - tail / 2},${top + len + 0.4}`);
  for (const ex of engines) s += r(ex - 1.5, wingY - 1.5, 3, 5.5, 1.2);
  return s;
};
// 横から見た船体 (水線 y=24)
const hull = (x0, x1, top, bow = 3, stern = 2) => p(`${x0},${top} ${x1},${top} ${x1 - bow},24.5 ${x0 + stern},24.5`);

// ---------- 部隊 27 種 (GAME_RULES 5 章の番号) ----------
const UNITS = [
  // 陸 13
  ['01_infantry', '歩兵師団', d('M6.5 20C6.5 12.5 10.5 8 16 8s9.5 4.5 9.5 12Z') + r(3.5, 19.5, 25, 3.2, 1.6)],
  ['02_mountain', '山岳師団', p('2,25 11,9 14.5,14.5 19,8.5 30,25') + d('M8.4 13.6 11 9l2.6 4.6-1.3-.9-1.3 1.3-1.3-1.3Z')],
  ['03_cavalry', '騎兵師団', d('M9 26l2.4-8.6c-2.3-1.6-2.9-5.2-.4-7.9L13.4 6l2.1 3.2c4.6.1 8.7 2.9 10.2 7.1l-2.6 2.2-3.4-2.8L19 26Z')],
  ['04_motorized', '自動車化歩兵師団', r(2.5, 9, 16, 11, 1) + d('M20 12h5l3.5 4.5V20H20Z') + c(8, 23.2, 2.8) + c(23.5, 23.2, 2.8)],
  ['05_mechanized', '機械化歩兵師団', p('4,19.5 7.5,11.5 22,11.5 28.5,16.5 28.5,19.5') + r(3.5, 21, 25.5, 5.2, 2.6)],
  ['06_light_tank', '軽戦車師団', r(5, 18.5, 22, 6, 3) + r(9, 15, 14, 3) + r(12, 10.5, 8, 4.5, 1) + r(20, 11.8, 7, 2)],
  ['07_medium_tank', '中戦車師団', r(3, 18.5, 26, 7, 3.5) + p('5,18.5 8,14 24,14 27,18.5') + r(10.5, 8.5, 11, 5.5, 1.2) + r(21.5, 10, 9, 2.2)],
  ['08_heavy_tank', '重戦車師団', r(1.5, 18.5, 29, 8, 4) + p('3,18.5 6,13 26,13 29,18.5') + r(8.5, 6, 14, 7, 1.2) + r(22.5, 8, 8.5, 2.6) + r(29.5, 7.4, 1.5, 3.8)],
  ['09_artillery', '砲兵旅団', ring(11, 21.5, 5, 2.4) + p('12,17.5 28.5,8.5 29.8,10.6 13.6,20.2') + p('10,23 2.5,26.5 3.3,28 11,25')],
  ['10_anti_tank', '対戦車旅団', r(8, 10.5, 6, 11, 1) + r(13, 14, 17.5, 2.4) + ring(11, 24, 3.2, 1.4) + p('9,25 3,27.5 3.6,29 9.8,26.8')],
  ['11_anti_air', '高射砲旅団', p('5,26 27,26 23,20 9,20') + p('14,20.5 24,5 26.2,6.4 16.6,21.5') + p('9.5,20.5 17,7.5 18.8,8.6 12,20.5')],
  ['12_engineer', '工兵旅団', d('M2.5 13h27v2.6h-27Z M3.5 15.6h3.2V25H3.5Z M25.3 15.6h3.2V25h-3.2Z M6.7 15.6h18.6v2.2c-5 .3-8.6 2.8-9.3 7.2-.7-4.4-4.3-6.9-9.3-7.2Z')],
  ['13_paratrooper', '空挺師団', d('M3.5 14C3.5 7.5 9 4 16 4s12.5 3.5 12.5 10Z') + line('5,14 16,23.5 27,14', 1.5) + line('11,14 16,23.5 21,14', 1.5) + c(16, 25.5, 2.6)],
  // 海 8
  ['14_destroyer', '駆逐艦戦隊', hull(2, 30.5, 19.5, 4, 2) + r(12, 15.5, 7, 4) + r(19.5, 12.5, 2.6, 7) + r(6.5, 16.8, 3.5, 2.7)],
  ['15_light_cruiser', '軽巡洋艦', hull(1, 31, 19, 4, 2) + p('11,19 11,14.5 14,14.5 14,11.5 18,11.5 18,14.5 21,14.5 21,19') + r(4.5, 15.8, 4.5, 3.2) + r(23, 15.8, 4.5, 3.2)],
  ['16_heavy_cruiser', '重巡洋艦', hull(1, 31, 18.5, 4, 2) + p('12,18.5 12,13 14.5,13 14.5,9 17.5,9 17.5,13 21,13 21,18.5') + r(3, 15, 4, 3.5) + r(7.5, 14, 4, 4.5) + r(23, 14.5, 5, 4)],
  ['17_battleship', '戦艦', hull(1, 31, 17.5, 4, 2.5) + p('12.5,17.5 12.5,10 14.5,10 14.5,5.5 17.5,5.5 17.5,10 20,10 20,17.5') + r(3, 13.5, 7, 4, 1) + r(22.5, 13.5, 7, 4, 1) + r(1, 14.3, 2.5, 1.6) + r(29, 14.3, 2.5, 1.6)],
  ['18_carrier', '空母', r(1, 14.5, 30, 2.8) + hull(3, 29, 17.3, 3, 2) + r(20.5, 9, 4.5, 5.5, 0.8) + r(22.2, 6, 1.2, 3)],
  ['19_submarine', '潜水艦戦隊', r(1.5, 17.5, 29, 6.5, 3.25) + r(12.5, 12, 6, 6, 1.2) + r(15, 7.5, 1.4, 4.5) + r(15, 7.5, 3.5, 1.3)],
  ['20_transport', '輸送船団', hull(2, 30, 18.5, 3.5, 2) + r(6, 12.5, 5.5, 5.5, 0.6) + r(12.5, 12.5, 5.5, 5.5, 0.6) + r(21, 10, 5.5, 8.5, 0.8)],
  ['21_minesweeper', '掃海艇戦隊', hull(4.5, 27.5, 19.5, 3, 2) + r(11.5, 15.5, 6.5, 4) + c(26, 9.5, 3) + r(25.3, 4.5, 1.4, 10) + r(21, 8.8, 10, 1.4)],
  // 空 6
  ['22_fighter', '戦闘機航空団', plane({ span: 24, wingY: 13, len: 24, tail: 10 })],
  ['23_tac_bomber', '戦術爆撃機航空団', plane({ span: 28, wingY: 12.5, len: 25, tail: 11, body: 3.4, engines: [9.5, 22.5] })],
  ['24_heavy_bomber', '重爆撃機航空団', plane({ span: 31, wingY: 12, len: 26, tail: 12, body: 3.8, taper: 0.8, engines: [5.5, 10.5, 21.5, 26.5] })],
  ['25_naval_aircraft', '艦上機航空団', plane({ span: 22, wingY: 11.5, len: 21, tail: 9 }) + r(3, 28.2, 26, 1.8, 0.9)],
  ['26_transport_air', '輸送機航空団', plane({ span: 30, wingY: 11, wingH: 3.6, len: 25, tail: 12, body: 5.5, taper: 0.5, engines: [9, 23] })],
  ['27_recon', '偵察機航空団', plane({ span: 22, wingY: 14, len: 22, tail: 9, body: 2.2 }) + ring(25.5, 6.5, 4, 2.2)],
  // 兵器の木で増えた 4 種 (GAME_RULES 8 章。番号は 28〜31)
  ['28_assault_gun', '突撃砲師団', r(2, 18.5, 28, 7, 3.5) + p('3,18.5 6,11.5 24,11.5 28,18.5') + r(23.5, 13, 7.5, 2.6)],
  ['29_tank_destroyer', '駆逐戦車師団', r(2, 18.5, 28, 7, 3.5) + p('3,18.5 7,12.5 21,12.5 25,18.5') + r(18, 13.5, 13.5, 2) + p('29,12 31.5,12 31.5,16.5 29,16.5')],
  ['30_sp_artillery', '自走砲旅団', r(3, 19, 26, 6.5, 3.25) + r(5, 14, 16, 5) + p('15,14 28,5.5 29.4,7.6 17,15.6')],
  ['32_construction', '建設隊 (戦わない。GAME_RULES 5 章の陸 14 番)', r(9, 14, 15, 7, 1) + p('15,14 15,8 22,8 24,14') + r(3, 21, 24, 5.5, 2.75) + p('24,10 30,16 30,26 27,26 27,17 24,14')],
  ['31_armored_car', '装甲車連隊', p('3,20 6,12 22,12 28.5,16.5 28.5,20') + r(10, 8.5, 7, 3.5, 1) + r(16.5, 9.4, 7, 1.6) + c(8, 22.5, 3) + c(16, 22.5, 3) + c(24, 22.5, 3)],
];

// ---------- 部隊のレベル 4 段 (GAME_RULES 16 章: なし / 1 本線 / 2 本線 / 3 本線) ----------
const chev = (y) => p(`4,${y + 4} 16,${y} 28,${y + 4} 28,${y + 7.5} 16,${y + 3.5} 4,${y + 7.5}`);
const RANKS = [
  ['rank_0_recruit', '新兵 (印なし。札には出さない。一覧や説明で使う薄い輪)', ring(16, 16, 6, 4.4)],
  ['rank_1_regular', '正規 (1 本線)', chev(12)],
  ['rank_2_veteran', '熟練 (2 本線)', chev(7) + chev(16)],
  ['rank_3_elite', '精鋭 (3 本線)', chev(3) + chev(12) + chev(21)],
];

// ---------- 建物 (GAME_RULES 4 章) ----------
const factory = d('M2 27V14l6.5 4v-4l6.5 4v-4l6.5 4V6h4.5v8.5L30 18v9Z');
const bolt = (x, y, s = 1) => p([[6, 0], [1, 9], [4.5, 9], [2.5, 17], [9, 6.5], [5.5, 6.5], [8, 0]].map(([a, b]) => `${x + a * s},${y + b * s}`).join(' '));
const BUILDINGS = [
  // 軍需工場 = 工場 + 左に立つ砲弾。民需工場 = 工場 + 大きな丸い穴 (お金)。小さくしても見分けられるよう、形の外側で分ける
  ['munitions_factory', '軍需工場', d('M9 27V15l5.5 3.5V15l5.5 3.5V15l5.5 3.5V6H29v21Z') + d('M2 27V13.5c0-3 1.3-5.5 2.75-7 1.45 1.5 2.75 4 2.75 7V27Z')],
  ['civilian_factory', '民需工場', d('M2 27V14l6.5 4v-4l6.5 4v-4l6.5 4V6h4.5v8.5L30 18v9Z M11.6 22.4a4 4 0 1 0 8 0a4 4 0 1 0-8 0Z', true)],
  ['shipyard', '造船所', r(6, 3.5, 2.4, 18) + r(6, 3.5, 20, 2.4) + r(21, 5.9, 1.2, 7) + d('M19.6 12.9h4v1.6h-4Z') + hull(3, 29, 21.5, 3, 2) + r(3, 26.5, 26, 1.6)],
  ['power_thermal', '発電所 (火力)', r(3, 15, 17, 12, 1) + r(6, 5, 3.5, 10) + r(12, 8, 3.5, 7) + bolt(20.5, 7.5, 1.05)],
  ['power_hydro', '発電所 (水力)', p('3,6 11,6 15,27 3,27') + line('17,13 20,11.5 23,13 26,11.5 29,13', 1.8) + line('17,19 20,17.5 23,19 26,17.5 29,19', 1.8) + bolt(19, 20, 0.6)],
  ['mine', '鉱山 (鉄・石炭・アルミ)', rot(45, 16, 16, r(14.8, 6, 2.4, 22, 1)) + d('M5 9.5C9 5 15 3.5 21 5.5l-1 2.2C15 6.3 10.5 7.6 7.6 11Z') + rot(-45, 16, 16, r(14.8, 12, 2.4, 16, 1)) + rot(-45, 16, 16, r(12.2, 5, 7.6, 6, 1))],
  ['oil_well', '油井', line('9,27 16,4 23,27', 2.2) + line('11.5,19 20.5,19', 1.8) + line('13.5,12 18.5,12', 1.8) + r(5, 26, 22, 2.4, 1) + d('M26 6c0 0-3.2 3.8-3.2 6a3.2 3.2 0 0 0 6.4 0c0-2.2-3.2-6-3.2-6Z')],
  ['plantation', '採取場 (ゴム)', r(14.8, 14, 2.4, 13) + c(16, 10, 7.5) + d('M24 15.5c0 0-2.6 3-2.6 4.8a2.6 2.6 0 0 0 5.2 0c0-1.8-2.6-4.8-2.6-4.8Z') + r(6, 26, 20, 2, 1)],
  ['port', '港', ring(16, 6.5, 3.2, 1.6) + r(14.8, 9.5, 2.4, 16) + r(10, 12, 12, 2.2, 1) + d('M4.5 17.5h3.2c0 4.3 3.5 7.6 8.3 7.6s8.3-3.3 8.3-7.6h3.2c0 6-5 10.6-11.5 10.6S4.5 23.5 4.5 17.5Z')],
  ['airfield', '空港', r(3, 25, 26, 3, 1) + r(6, 26, 3, 1, 0) + plane({ span: 20, wingY: 11, len: 16, tail: 8, body: 2.4 }).replace(/(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)/g, (m, a, b) => `${a},${(+b - 2).toFixed(2)}`)],
  ['town', '町', p('3,27 3,16 9,10.5 15,16 15,27') + p('16.5,27 16.5,19 22.5,13.5 28.5,19 28.5,27')],
  ['city', '都市', d('M2 27V13h7v14Z M10.5 27V5h8v22Z M20 27V10h4V7h3v3h2v17Z M12.5 8h1.6v1.6h-1.6Z M15 8h1.6v1.6H15Z M12.5 11.5h1.6v1.6h-1.6Z M15 11.5h1.6v1.6H15Z', true)],
  ['training_ground', '訓練場', ring(16, 16, 12, 9.6) + ring(16, 16, 7.4, 5) + c(16, 16, 2.8)],
  ['supply_depot', '補給拠点 (前線の倉庫)', d('M4 11.5 16 5l12 6.5V27H4Z M8 15v9h16v-9Z', true) + r(8, 18.6, 16, 1.8)],
  ['road', '道路 (凡例用。地図では辺の線)', r(3, 13, 26, 6, 1) + d('M5 15.4h5v1.2H5Z M13.5 15.4h5v1.2h-5Z M22 15.4h5v1.2h-5Z').replace('<path', '<path fill="#000" opacity=".55"')],
  ['rail', '鉄道 (凡例用。地図では辺の線)', r(2, 15, 28, 2.2) + r(5, 11, 2.4, 10) + r(11, 11, 2.4, 10) + r(17, 11, 2.4, 10) + r(23, 11, 2.4, 10)],
  // 21:46〜22:02 の決定で増えた物
  ['watchtower', '監視塔 (見える範囲 6、丘 +1・山 +2)', p('13,8 19,8 21,28 11,28') + r(10, 4, 12, 4.5, 1) + r(14.5, 13, 3, 3).replace('<rect', '<rect fill="#000" opacity=".5"') + r(7, 27, 18, 2.4, 1)],
  ['airfield_small', '小さな飛行場 (1 マス)', r(5, 14.5, 22, 4, 1) + r(14, 9, 4, 14, 1)],
  ['power_oil', '発電所 (火力・石油)', r(3, 15, 17, 12, 1) + r(6, 5, 3.5, 10) + d('M14.5 6.5s-3 3.6-3 5.6a3 3 0 0 0 6 0c0-2-3-5.6-3-5.6Z') + bolt(20.5, 7.5, 1.05)],
  ['power_hydro_large', '大型水力発電所', d('M2 6h28l-4 21H6Z M8 10l2.6 13h10.8L24 10Z', true) + bolt(13, 9, 0.75)],
  ['power_wind', '風力発電所', r(15, 13, 2.2, 15, 1) + rot(0, 16, 12, r(15, 2, 2, 10, 1)) + rot(120, 16, 12, r(15, 2, 2, 10, 1)) + rot(240, 16, 12, r(15, 2, 2, 10, 1)) + c(16, 12, 2.2) + r(9, 27, 14, 2, 1)],
  ['power_solar', '太陽発電所', p('3,24 9,12 29,12 23,24') + r(15, 24, 2, 4) + r(9, 27, 14, 2, 1) + c(26, 5, 3)],
  ['power_nuclear', '原子力発電所 (丸屋根)', d('M4 27v-9a8 8 0 0 1 16 0v9Z') + p('21,27 23,9 29,9 31,27') + bolt(9, 9, 0.55)],
  ['munitions_factory_large', '大型軍需工場', d('M8 27V12l5 3v-3l5 3v-3l5 3v-3l5 3V4h3v23Z') + d('M1 27V12c0-3 1.2-5.5 2.6-7 1.4 1.5 2.6 4 2.6 7v15Z') + r(1, 25, 30, 2.4)],
  ['synth_fuel', '合成燃料工場 (石炭 → 石油)', r(3, 13, 14, 14, 1) + r(6, 5, 3, 8) + d('M24 9s-5 6-5 9.5a5 5 0 0 0 10 0C29 15 24 9 24 9Z')],
  ['synth_rubber', '合成ゴム工場 (石炭 → ゴム)', r(3, 13, 14, 14, 1) + r(6, 5, 3, 8) + d('M24 6c-4 3-4.8 9.5 0 16 4.8-6.5 4-13 0-16Z')],
  ['workshop', '作業所 (1 つごとに建設の速さ ×1.2。研究所と並ぶ形)', d('M3 27V14L16 5l13 9v13Z M10 27v-8h12v8Z', true) + rot(0, 16, 22, r(14.8, 19.5, 2.4, 7.5, 1)) + rot(90, 16, 23, r(14.8, 19.5, 2.4, 7, 1))],
  ['lab', '研究所 (1 つごとに研究の速さ ×1.2。特殊研究所とは形も色も別)', d('M4 27V17a12 10 0 0 1 24 0v10Z M8 23h16v2H8Z', true) + d('M14 3h4v1.5h-1v4l3.5 5.5h-9L15 8.5v-4h-1Z')],
  ['port_large', '大きな港 (港 + 陸 2 マス)', ring(16, 5.5, 3, 1.5) + r(14.8, 8.5, 2.4, 13) + r(10.5, 11, 11, 2, 1) + d('M6 15h2.6c0 3.6 3.3 6.4 7.4 6.4s7.4-2.8 7.4-6.4H26c0 5-4.5 9-10 9S6 20 6 15Z') + r(2, 27, 6, 3) + r(13, 27, 6, 3) + r(24, 27, 6, 3)],
  ['shipyard_small', '小さな造船所 (1 マス)', r(8, 6, 2.2, 14) + r(8, 6, 13, 2.2) + r(18, 8.2, 1, 5) + hull(5, 27, 22, 2.5, 1.5)],
  ['special_lab', '特殊研究所 (1 国 1 つ)', d('M12 4h8v2h-1.5v6.5L26 25a2.6 2.6 0 0 1-2.2 4H8.2A2.6 2.6 0 0 1 6 25l7.5-12.5V6H12Z M11 20l-2.8 5h15.6L21 20Z', true)],
];

// ---------- 防御物 (GAME_RULES 6 章) ----------
const DEFENSES = [
  ['trench', '塹壕', line('2,20 7,12 12,20 17,12 22,20 27,12 30,16', 3.4)],
  ['barbed_wire', '鉄条網', line('4,8 10,24', 2) + line('10,8 4,24', 2) + line('22,8 28,24', 2) + line('28,8 22,24', 2) + ring(13, 16, 3.6, 2.4) + ring(19, 16, 3.6, 2.4)],
  ['tank_trap', '対戦車障害物', rot(30, 16, 17, r(4, 15.5, 24, 3.2, 0.6)) + rot(-30, 16, 17, r(4, 15.5, 24, 3.2, 0.6)) + r(14.4, 4, 3.2, 24, 0.6)],
  ['minefield', '地雷原', d('M7 22a9 9 0 0 1 18 0Z') + r(5, 22, 22, 3, 1) + r(15, 8, 2, 5) + rot(-45, 16, 22, r(15, 8, 2, 5)) + rot(45, 16, 22, r(15, 8, 2, 5)) + c(4, 9, 1.6) + c(28, 9, 1.6)],
  ['pillbox', 'トーチカ', d('M3 26C3 15.5 8.5 9 16 9s13 6.5 13 17Z M9 16.5h14v2.6H9Z', true) + r(1.5, 26, 29, 2.4, 1)],
  ['wall', '防壁 (となりと辺で接したら線でつなぐ。ひとつだけなら塔の形)', d('M3 28V9h4v3.5h3.5V9h4v3.5h3V9h4v3.5h3.5V9h4v19Z M6 18h6v2H6Z M14.5 18h6v2h-6Z M23 18h3v2h-3Z M9.5 23h6v2h-6Z M18 23h6v2h-6Z', true)],
  ['wall_tower', '防壁 (ひとつだけ・塔)', d('M8 28V8h3.4v3.4h3V8h3.2v3.4h3V8H24v20Z M13.6 17h4.8v5h-4.8Z', true)],
  ['wall_gate', '城門 (壁の列の中の 1 マス。硬さは壁と同じ・同盟国と補給は通る)', d('M3 28V8h5v3h3V8h10v3h3V8h5v20H20v-7a4 4 0 0 0-8 0v7Z')],
  ['gun_battery', '砲台 (陸)', r(3, 22, 26, 5, 1) + d('M7 22a9 9 0 0 1 18 0Z') + p('17,15 29.5,8 30.8,10.2 18.4,17.4')],
  ['coastal_battery', '沿岸砲台', r(3, 17, 22, 4.5, 1) + d('M6 17a7.5 7.5 0 0 1 15 0Z') + r(19, 11, 11, 2.6) + line('2,25.5 6,23.5 10,25.5 14,23.5 18,25.5 22,23.5 26,25.5 30,23.5', 1.8)],
  ['aa_battery', '高射砲陣地', r(3, 22, 26, 5, 1) + d('M8 22a8 8 0 0 1 16 0Z') + p('14,16 21,3.5 23.2,4.8 16.4,17') + p('17.5,17 24.5,5 26.6,6.3 19.8,18')],
  ['fortress', '大要塞', d('M16 2 20 8.5 27.5 6.5 25.5 13.5 30 16 25.5 18.5 27.5 25.5 20 23.5 16 30 12 23.5 4.5 25.5 6.5 18.5 2 16 6.5 13.5 4.5 6.5 12 8.5Z M12 12h8v8h-8Z', true)],
];

// ---------- 地図の印 ----------
const starPts = (cx, cy, ro, ri) =>
  Array.from({ length: 10 }, (_, i) => {
    const a = (Math.PI / 5) * i - Math.PI / 2, rr = i % 2 ? ri : ro;
    return `${(cx + rr * Math.cos(a)).toFixed(2)},${(cy + rr * Math.sin(a)).toFixed(2)}`;
  }).join(' ');
const MAP = [
  ['capital', '首都 (輪 + 星。輪は国の色にできる)', ring(16, 16, 14, 11.6) + p(starPts(16, 16.6, 9.5, 4))],
  ['city', '都市 (角の丸い四角)', r(7, 7, 18, 18, 4)],
  ['town', '町 (丸)', c(16, 16, 6.5)],
  ['battle', '戦場 (交わった 2 本の刃)', ring(16, 16, 14.5, 12.4) + rot(45, 16, 16, r(14.9, 5.5, 2.2, 17, 1) + r(11.5, 20, 9, 2, 1) + r(14.9, 22, 2.2, 3.5, 1)) + rot(-45, 16, 16, r(14.9, 5.5, 2.2, 17, 1) + r(11.5, 20, 9, 2, 1) + r(14.9, 22, 2.2, 3.5, 1))],
  ['pass', '峠 (山脈を越えられる所。1 マス 4 px から)', d('M6 4c5 4 6.5 8 6.5 12S11 24 6 28h3.4c4.6-4 6.6-8 6.6-12S14 8 9.4 4Z') + d('M26 4c-5 4-6.5 8-6.5 12s1.5 8 6.5 12h-3.4c-4.6-4-6.6-8-6.6-12S18 8 22.6 4Z')],
  ['high_mountain', '高山 (入れない。凡例用)', p('2,27 11,8 15,14 19,6 30,27') + d('M11 8l-3 6h2l1-1.5 1.5 2 1.4-1.6Z M19 6l-3.2 6.5 1.8-.6 1.4 1.6 1.6-1.6 1.8.6Z').replace('<path', '<path fill="#000" opacity=".35"')],
  ['last_seen', '最後に見た所 (薄い札に「○日前」)', d('M16 6C9 6 4 12 2 16c2 4 7 10 14 10s12-6 14-10C28 12 23 6 16 6Z M16 10.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z', true) + c(16, 16, 2.4)],
  ['siege', '首都が陥落しかけ (砂時計)', d('M8 4h16v3l-6 9 6 9v3H8v-3l6-9-6-9Z M11 7l5 7.5L21 7Z M11.5 25h9L16 19Z', true)],
  ['res_iron', '資源: 鉄', p('4,22 9,11 23,11 28,22')],
  ['res_coal', '資源: 石炭', p('5,22 8,13 14,9 21,10 27,15 27,22')],
  ['res_oil', '資源: 石油', d('M16 3s-9 10.5-9 16.5a9 9 0 0 0 18 0C25 13.5 16 3 16 3Z')],
  ['res_rubber', '資源: ゴム', d('M16 3C8 8 7 18 16 29c9-11 8-21 0-26Z M15.2 9h1.6v16h-1.6Z', true)],
  ['res_aluminium', '資源: アルミ', d('M16 4 27 10v12l-11 6-11-6V10Z M16 9.2 9.5 12.6v6.8L16 23l6.5-3.6v-6.8Z', true)],
];

// ---------- 補給 (GAME_RULES 7-2: 届いていない部隊の札に出す印) ----------
const SUPPLY = [
  ['lack_fuel', '燃料が足りない', d('M7 6h11v20H7Z M10 9v5h5V9Z', true) + d('M18 10h3l4 4v9a2.5 2.5 0 0 1-5 0v-6h-2v-2h4v8h1v-8.2L20.6 12H18Z')],
  ['lack_ammo', '弾薬が足りない', d('M6 26V13c0-4 1.6-7 3-8.5 1.4 1.5 3 4.5 3 8.5v13Z') + d('M13 26V13c0-4 1.6-7 3-8.5 1.4 1.5 3 4.5 3 8.5v13Z') + d('M20 26V13c0-4 1.6-7 3-8.5 1.4 1.5 3 4.5 3 8.5v13Z')],
  ['lack_food', '糧食が足りない', r(14.8, 6, 2.4, 22, 1) + [9, 14, 19].map((y) => rot(-35, 16, y, r(16.5, y - 2, 6, 4, 2)) + rot(35, 16, y, r(9.5, y - 2, 6, 4, 2))).join('') + d('M14.5 3.5h3l-1.5 3Z')],
  ['depot_stock', '拠点の在庫 (札の下のバーの見本)', r(3, 12, 26, 8, 2) + d('M5 14h14v4H5Z').replace('<path', '<path fill="#000" opacity=".45"')],
  ['wasteland', '荒れ地 (灰色の斜線の見本。地図ではシェーダーの斜線)', d('M2 30 30 2h3L5 30Z M10 30 30 10v3L13 30Z M2 22 22 2h3L2 25Z M18 30 30 18v3L21 30Z M2 14 14 2h3L2 17Z', true)],
  ['wmd', '灰燼弾の保有 (平らな丸い印。むごい絵にしない)', ring(16, 16, 13, 10.5) + c(16, 16, 4.5) + [0, 120, 240].map((a) => rot(a, 16, 16, d('M14 3.5h4l-.8 6.5h-2.4Z'))).join('')],
];
// ---------- 新時代の部隊 (S2-28。実在の兵器の形をそのまま描かない、平らな記号) ----------
const NEWERA = [
  ['n01_jet_fighter', '噴進戦闘機', p('16,2 18.5,11 29,20 29,22.5 18,19 17.5,25 21,28 21,29.5 16,28.5 11,29.5 11,28 14.5,25 14,19 3,22.5 3,20 13.5,11')],
  ['n02_jet_bomber', '噴進爆撃機', p('16,2 18,9 30,22 30,24.5 18,20 17.8,26 22,29 22,30 16,29 10,30 10,29 14.2,26 14,20 2,24.5 2,22 14,9') + r(14, 10, 4, 10, 2)],
  ['n03_attack_heli', '回転翼攻撃機', r(2, 7, 28, 1.8, 0.9) + r(15, 7, 2, 4) + d('M6 14h14c3 0 5 2 5 4.5S23 23 20 23H10L6 19Z') + r(3, 14, 5, 2.2) + r(24, 18, 6, 1.6) + r(9, 25, 14, 1.8, 0.9)],
  ['n04_transport_heli', '回転翼輸送機', r(1, 6, 13, 1.8, 0.9) + r(18, 6, 13, 1.8, 0.9) + r(6.5, 7, 2, 4) + r(23.5, 7, 2, 4) + r(4, 11, 24, 11, 4) + r(7, 24, 18, 1.8, 0.9)],
  ['n05_mbt', '主力戦車', r(1.5, 18.5, 29, 7.5, 3.75) + p('3,18.5 7,13.5 25,13.5 29,18.5') + p('9,13.5 11,8.5 21,8.5 23,13.5') + r(22, 10, 9.5, 2) + c(8, 22.3, 1.4).replace('<circle', '<circle fill="#000" opacity=".45"') + c(24, 22.3, 1.4).replace('<circle', '<circle fill="#000" opacity=".45"')],
  ['n06_armored_inf', '装甲歩兵', p('3,20 6,11 24,11 29,16 29,20') + r(2.5, 21, 27, 5, 2.5) + r(13, 7.5, 6, 3.5, 1) + r(19, 8.6, 7, 1.4)],
  ['n07_missile', '誘導弾 (地対地)', d('M16 2c2.4 2.4 3.2 5 3.2 8v12l3.3 4v3.5l-4.5-2.2v1.7h-4v-1.7l-4.5 2.2V26l3.3-4V10c0-3 .8-5.6 3.2-8Z')],
  ['n08_sam', '防空誘導弾', r(3, 23, 26, 5, 1) + rot(-30, 12, 22, d('M12 4c1.6 1.6 2.2 3.4 2.2 5.5V22h-4.4V9.5c0-2.1.6-3.9 2.2-5.5Z')) + rot(-30, 20, 22, d('M20 4c1.6 1.6 2.2 3.4 2.2 5.5V22h-4.4V9.5c0-2.1.6-3.9 2.2-5.5Z'))],
  ['n09_missile_destroyer', '誘導弾駆逐艦', hull(1.5, 30.5, 19.5, 4, 2) + p('11,19.5 12.5,13 21,13 22,19.5') + r(15.5, 8.5, 2, 4.5) + r(5, 16, 5, 3.5, 0.6) + r(23.5, 16, 4.5, 3.5, 0.6)],
];
// ---------- 旗の形 8 (3 色を --f1 --f2 --f3 で差し替える。48×32) と紋章 24 (1 色) ----------
const FLAG = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 32"><style>.a{fill:var(--f1,#2d74aa)}.b{fill:var(--f2,#e6e1d4)}.c{fill:var(--f3,#ac5853)}</style>${inner}</svg>\n`;
const FLAGS = [
  ['f1_plain', '一色', '<rect class="a" width="48" height="32"/>'],
  ['f2_two_h', '上下に 2 色', '<rect class="a" width="48" height="16"/><rect class="b" y="16" width="48" height="16"/>'],
  ['f3_three_h', '横に 3 本', '<rect class="a" width="48" height="11"/><rect class="b" y="11" width="48" height="10"/><rect class="c" y="21" width="48" height="11"/>'],
  ['f4_three_v', '縦に 3 本', '<rect class="a" width="16" height="32"/><rect class="b" x="16" width="16" height="32"/><rect class="c" x="32" width="16" height="32"/>'],
  ['f5_canton', '左上に四角', '<rect class="a" width="48" height="32"/><rect class="b" width="20" height="16"/>'],
  ['f6_diagonal', '斜めに 2 色', '<rect class="a" width="48" height="32"/><polygon class="b" points="48,0 48,32 0,32"/>'],
  ['f7_band', '真ん中に太い帯', '<rect class="a" width="48" height="32"/><rect class="b" y="10" width="48" height="12"/><rect class="c" x="0" y="13" width="48" height="6"/>'],
  ['f8_frame', '縁どり', '<rect class="b" width="48" height="32"/><rect class="a" x="4" y="4" width="40" height="24"/>'],
];
const EMBLEMS = [
  ['e01_star', '星', p(starPts(16, 17, 13, 5.2))], ['e02_ring', '輪', ring(16, 16, 12, 8)], ['e03_disc', '円', c(16, 16, 11)],
  ['e04_diamond', 'ひし形', p('16,3 28,16 16,29 4,16')], ['e05_triangle', '三角', p('16,4 29,27 3,27')], ['e06_chevron', '山形', p('3,22 16,9 29,22 29,27 16,14 3,27')],
  ['e07_two_bars', '2 本の棒', r(5, 9, 22, 5, 1) + r(5, 18, 22, 5, 1)], ['e08_tower', '塔', d('M9 29V9h3v3h3V9h2v3h3V9h3v20Z')], ['e09_gear', '歯車', ring(16, 16, 9, 4) + [0, 45, 90, 135, 180, 225, 270, 315].map((a) => rot(a, 16, 16, r(14, 3, 4, 5))).join('')],
  ['e10_leaf', '葉', d('M6 26C6 13 13 5 27 5c0 14-8 21-21 21Z')], ['e11_wheat', '麦の穂', r(15, 12, 2, 18) + [6, 11, 16].map((y) => rot(-30, 16, y, r(16.5, y - 2, 6, 4, 2)) + rot(30, 16, y, r(9.5, y - 2, 6, 4, 2))).join('')], ['e12_anchor', '錨', ring(16, 6, 3, 1.5) + r(15, 9, 2, 17) + r(10, 12, 12, 2) + d('M5 18h3c0 4 3.5 7 8 7s8-3 8-7h3c0 6-5 10-11 10S5 24 5 18Z')],
  ['e13_wing', '翼', d('M3 20C9 11 18 7 29 7c-2 4-5 6-9 7 3 0 5 1 7 2-3 3-7 4-11 4 2 1 3 2 4 4-7 1-12-1-17-4Z')], ['e14_crown', '冠', p('4,25 4,10 10,16 16,7 22,16 28,10 28,25')], ['e15_sword', '剣', r(15, 3, 2, 19) + r(10, 21, 12, 2.4, 1) + r(14.8, 23, 2.4, 6, 1)],
  ['e16_key', '鍵', ring(16, 8, 5, 2.5) + r(15, 12, 2, 16) + r(17, 21, 5, 2) + r(17, 25, 4, 2)], ['e17_mountain', '山', p('2,27 12,9 17,17 21,12 30,27')], ['e18_wave', '波', line('3,12 8,8 13,12 18,8 23,12 28,8', 2.6) + line('3,20 8,16 13,20 18,16 23,20 28,16', 2.6)],
  ['e19_tree', '木', p('16,3 27,19 5,19') + r(14.5, 19, 3, 9)], ['e20_bolt', '稲妻', bolt(9, 3, 1.6)], ['e21_sun', '日輪', c(16, 16, 7) + [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((a) => rot(a, 16, 16, r(15, 1.5, 2, 5, 1))).join('')],
  ['e22_compass', '方位', p('16,2 19,13 30,16 19,19 16,30 13,19 2,16 13,13')], ['e23_shield', '盾', d('M5 5h22v10c0 7-5 11.5-11 14C10 26.5 5 22 5 15Z')], ['e24_hex', '六角', p('16,3 27.3,9.5 27.3,22.5 16,29 4.7,22.5 4.7,9.5')],
];

// ---------- 札の印 (art/mockups/units.html。札の上に小さく重ねる) ----------
const BADGES = [
  ['designed', '自分で設計した型 (ひし形)', p('16,4 28,16 16,28 4,16')],
  ['moving', '動いている (進む向きの矢)', p('4,12 18,12 18,5 29,16 18,27 18,20 4,20')],
  ['in_battle', '戦っている (交わった刃)', rot(45, 16, 16, r(14.8, 3, 2.4, 26, 1.2)) + rot(-45, 16, 16, r(14.8, 3, 2.4, 26, 1.2))],
  ['entrenched', '掘り込んでいる (塹壕の線)', line('3,22 9,14 15,22 21,14 27,22', 3.2)],
  ['retreating', '退いている (戻る矢)', p('28,12 14,12 14,5 3,16 14,27 14,20 28,20')],
  ['wmd_carrier', '灰燼弾を積んでいる', ring(16, 16, 13, 10) + c(16, 16, 4.5)],
  ['working', '働いている (工具の印。建設隊・工兵)', rot(45, 16, 16, r(14.8, 6, 2.4, 22, 1.2)) + rot(45, 16, 16, d('M11 4h10v6H11Z')) + rot(-45, 16, 16, r(14.8, 9, 2.4, 19, 1.2)) + rot(-45, 16, 16, d('M12.5 3.5a3.5 3.5 0 0 0 7 0V6h-7Z'))],
  ['alone_warning', '注意 (建設隊だけで敵に近い)', d('M16 3 30 28H2Z M14.6 11h2.8v9h-2.8Z M14.6 22.5h2.8v2.8h-2.8Z', true)],
  ['wait_money', 'お金待ち (建設の列)', ring(16, 16, 12, 9.5) + d('M14.8 8h2.4v2.2c2 .4 3.4 1.6 3.6 3.4h-2.4c-.2-.8-1-1.4-2.4-1.4-1.6 0-2.4.6-2.4 1.4 0 .9 1 1.2 2.8 1.6 2.6.6 4.6 1.4 4.6 3.8 0 1.9-1.5 3.2-3.8 3.6V24h-2.4v-1.4c-2.3-.4-3.8-1.8-3.9-3.8h2.4c.2 1 1.1 1.6 2.7 1.6s2.6-.6 2.6-1.5c0-.9-.9-1.2-2.9-1.7-2.4-.6-4.5-1.4-4.5-3.7 0-1.8 1.4-3.1 3.6-3.5Z')],
  ['wait_labor', '人手待ち (建設の列)', c(16, 9, 5) + d('M6 28c0-6 4.5-10 10-10s10 4 10 10Z')],
  ['undetected', '見つかっていない (潜水艦)', d('M16 7C9 7 4 12 2 16c2 4 7 9 14 9s12-5 14-9C28 12 23 7 16 7Z M16 11a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z', true) + r(3, 15, 26, 2.4).replace('<rect', '<rect transform="rotate(-35 16 16)"')],
];

// ---------- 書き出し ----------
function write(dir, list) {
  fs.mkdirSync(path.join(OUT, dir), { recursive: true });
  for (const [name, title, inner] of list) fs.writeFileSync(path.join(OUT, dir, `${name}.svg`), svg(inner, title));
}
write('units', UNITS);
write('rank', RANKS);
write('buildings', BUILDINGS);
write('defenses', DEFENSES);
write('map', MAP);
write('supply', SUPPLY);
write('badges', BADGES);
write('newera', NEWERA);
write('emblems', EMBLEMS);
fs.mkdirSync(path.join(OUT, 'flags'), { recursive: true });
for (const [name, title, inner] of FLAGS) fs.writeFileSync(path.join(OUT, 'flags', `${name}.svg`), FLAG(`<title>${title}</title>` + inner));

// 部隊の札の形 (40×28)。国の色・味方/敵のふち・兵力・結束を CSS の変数で差し替える
const glyph0 = UNITS[0][2];
const counter = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-3 -3 46 34" width="92" height="68">
  <title>部隊の札 (案)。CSS の変数で差し替える: --nation 国の色 / --rel ふちの色 (自国 ${REL.self}・戦争中の敵 ${REL.enemy}・ほか ${REL.neutral}) / --str 兵力 0〜1 / --org 結束 0〜1</title>
  <style>
    .plate { fill: var(--nation, #5a805b); stroke: var(--rel, #0c1117); stroke-width: 1.5; }
    .track { fill: #0c1117; opacity: .55; }
    .bar { transform-box: fill-box; transform-origin: left center; }
    .str { fill: #f4f1ea; transform: scaleX(var(--str, 1)); }
    .org { fill: #e9b44c; transform: scaleX(var(--org, 1)); }
  </style>
  <rect class="plate" x="0" y="0" width="40" height="28" rx="4"/>
  <!-- 種類の形 (units/*.svg の中身) を 20×20 で真ん中の上に。ここは歩兵 -->
  <g transform="translate(10 0.5) scale(0.625)" fill="#f4f1ea">${glyph0}</g>
  <!-- 段の印 (rank/*.svg) は左上に 8×8、重なりの数は右上の外に丸い札 -->
  <rect class="track" x="4" y="21" width="32" height="2.2" rx="1.1"/>
  <rect class="bar str" x="4" y="21" width="32" height="2.2" rx="1.1"/>
  <rect class="track" x="4" y="24.2" width="32" height="2.2" rx="1.1"/>
  <rect class="bar org" x="4" y="24.2" width="32" height="2.2" rx="1.1"/>
</svg>
`;
fs.writeFileSync(path.join(OUT, 'counter.svg'), counter);

// 一覧のページ (国の色の札の上・暗いタイルの上・小さい大きさで確かめる)
const groups = [
  ['部隊 31 種 (段階 1 で使うのは 01 02 04 07 09 10 と 20)', 'units', UNITS],
  ['部隊のレベル 4 段', 'rank', RANKS],
  ['建物', 'buildings', BUILDINGS],
  ['防御物', 'defenses', DEFENSES],
  ['地図の印・資源', 'map', MAP],
  ['補給の印・荒れ地・灰燼弾', 'supply', SUPPLY],
  ['札の印 (型・状態)', 'badges', BADGES],
  ['新時代の部隊 (隠しの時代、S2-28)', 'newera', NEWERA],
  ['旗の紋章 24 (建国画面)', 'emblems', EMBLEMS],
];
const STAGE1 = new Set(['01_infantry', '02_mountain', '04_motorized', '07_medium_tank', '09_artillery', '10_anti_tank', '20_transport', 'capital', 'city', 'town', 'battle']);
const nationSample = [NATION32[0], NATION32[10], NATION32[20], NATION32[26]];
let body = '';
for (const [h, dir, list] of groups) {
  body += `<h2>${h}</h2><div class="grid">`;
  list.forEach(([name, title, inner], i) => {
    const s = svg(inner, title);
    const nat = nationSample[i % nationSample.length];
    const onPlate = dir === 'units';
    body += `<figure class="${STAGE1.has(name) ? 's1' : ''}">
      <div class="row">
        <span class="${onPlate ? 'plate' : 'tile'}" style="--nation:${nat}">${s}</span>
        <span class="small ${onPlate ? 'plate' : 'tile'}" style="--nation:${nat}">${s}</span>
        <span class="big">${s}</span>
      </div>
      <figcaption>${title}<br><code>${dir}/${name}.svg</code></figcaption></figure>`;
  });
  body += '</div>';
}
const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>アイコン一覧</title>
<style>
:root { --bg:#0e131a; --panel:#151c25; --line:#263140; --text:#e6ebf0; --muted:#8d99a6; --accent:#d9b25a; color-scheme: dark; }
body { margin:0; background:var(--bg); color:var(--text); font:14px/1.6 system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif; }
main { max-width:1200px; margin:0 auto; padding:16px; }
h1 { font-size:20px; margin:8px 0; } h2 { font-size:15px; margin:28px 0 10px; color:var(--muted); font-weight:600; }
p { color:var(--muted); margin:4px 0; }
.grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(170px,1fr)); gap:10px; }
figure { margin:0; background:var(--panel); border:1px solid var(--line); border-radius:10px; padding:10px; }
figure.s1 { border-color: var(--accent); }
.row { display:flex; align-items:center; gap:10px; }
.plate, .tile { display:inline-grid; place-items:center; color:#f4f1ea; }
.plate { width:40px; height:28px; border-radius:4px; background:var(--nation); box-shadow: inset 0 0 0 1.5px #0c1117; }
.plate svg { width:24px; height:24px; }
.plate.small { width:30px; height:21px; } .plate.small svg { width:18px; height:18px; }
.tile { width:28px; height:28px; border-radius:7px; background:#141a22; box-shadow: inset 0 0 0 1px #2a3542; }
.tile svg { width:20px; height:20px; }
.tile.small { width:20px; height:20px; border-radius:5px; } .tile.small svg { width:14px; height:14px; }
.big svg { width:48px; height:48px; color:var(--text); }
figcaption { font-size:12px; color:var(--muted); margin-top:6px; } code { font-size:11px; color:#6f7c8a; }
</style></head><body><main>
<h1>アイコン一覧 (見た目部の案)</h1>
<p>金のふちは段階 1 で使うもの。左から: 札・タイルの上 (地図の大きさ)、小さく、大きく。形は 1 色で、色は使う側が決める。</p>
${body}
<h2>旗の形 8 (3 色を差し替える)</h2><div class="grid">${FLAGS.map(([n, t, inner]) => `<figure><div class="row"><span style="width:72px;height:48px;display:inline-block">${FLAG(inner).replace('<svg ', '<svg width="72" height="48" ')}</span></div><figcaption>${t}<br><code>flags/${n}.svg</code></figcaption></figure>`).join('')}</div>
</main></body></html>`;
fs.writeFileSync(path.join(OUT, 'index.html'), html);
console.log('書いた:', UNITS.length, RANKS.length, BUILDINGS.length, DEFENSES.length, MAP.length);

// 見本のページ (art/mockups) から使うため、中身を JS にも書く
const all = {};
for (const [, dir, list] of groups) for (const [name, , inner] of list) all[`${dir}/${name}`] = inner;
fs.writeFileSync(path.join(OUT, 'icons.js'), `// icons.mjs が書いた。アイコンの中身 (32×32、fill=currentColor)\nwindow.ICONS = ${JSON.stringify(all)};\n`);
