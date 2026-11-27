// 地図の色 (画面が持つ)。平らな色、地形はおさえめ、背景は夜のように暗め (PLAN「重い空気、見やすい画面」)。
import { terrains } from '@game/data';
import type { Rgb } from './atlas';

/** 地形の鍵 (data/terrain.json の key) → 色 (見た目部 STYLE 2-2、21:50 決定) */
const TERRAIN_RGB: Record<string, Rgb> = {
  deepSea: hex('#122030'),
  shallowSea: hex('#1a2e40'),
  plain: hex('#8c976b'),
  forest: hex('#5d7652'),
  hill: hex('#9c8f69'),
  mountain: hex('#837a70'),
  marsh: hex('#66786a'),
  desert: hex('#b9a77b'),
  tundra: hex('#a3aaa4'),
  jungle: hex('#47684a'),
  ice: hex('#a3adb4'),
  storm: hex('#181c28'),
  // 高山 (地形 12、世界づくり部の地図の版 3。見た目部 HANDOFF_UI 9 章)。terrain.json の key が決まったらどちらかに合う
  highMountain: hex('#bdb8b0'),
  alpine: hex('#bdb8b0'),
};
/** 表にない地形 (data が先に入ったとき)。目立たない灰 */
const FALLBACK: Rgb = hex('#8a8580');

/** 地形の番号の順に並べた色 */
export function terrainColors(): Rgb[] {
  const out = terrains.map((t) => TERRAIN_RGB[t.key] ?? FALLBACK);
  // 地図の版 3 の高山 (12) が terrain.json より先に来ても黒くならないように
  while (out.length < 13) out.push(out.length === 12 ? TERRAIN_RGB.highMountain : FALLBACK);
  return out;
}

/** 水の地形のビット (シェーダー用) */
export function waterMask(): number {
  return terrains.reduce((m, t) => (t.water ? m | (1 << t.id) : m), 0);
}

export const MAP_BG: Rgb = [0.055, 0.07, 0.095];

function hex(s: string): Rgb {
  const n = parseInt(s.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
/** 0〜1 の色 (シェーダーの uniform 用) */
const unit = (s: string): Rgb => {
  const [r, g, b] = hex(s);
  return [r / 255, g / 255, b / 255];
};

/** 地図の線と水の色 (STYLE 2-3・2-5・3-3)。シェーダーに渡す */
export const MAP_INK = {
  river: unit('#5b8fb4'),
  surf: unit('#3b5a73'),
  line: unit('#0c1117'),
  front: unit('#e2603f'),
  road: unit('#7a6a52'),
  rail: unit('#262a30'),
  select: unit('#ffffff'),
};
/** 地形の key → 番号 */
export function terrainId(key: string): number {
  return terrains.find((t) => t.key === key)?.id ?? -1;
}

/** 浅い海の岸からの距離 1 / 2 / 3 / 4 マス以上の色 (STYLE 2-3) と湖 */
export const SEA_BANDS: Rgb[] = ['#24394c', '#1f3346', '#1b2e40', '#172a3b'].map(hex);
export const LAKE_RGB: Rgb = hex('#28465c');
