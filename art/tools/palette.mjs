// 見た目部: 色の表 (STYLE.md と同じ値)。描き比べの道具 render.mjs とアイコンの道具 icons.mjs が使う。
// 国の 32 色は OKLCH (人の目に近い明るさの色の表し方) で「明るさをそろえて色相を等しく分ける」形で作る。
// node art/tools/palette.mjs で表を出し、ゲームの「似すぎた色」の決まり (RGB の差の合計 48 未満) を確かめる。

export const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
export const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

export function oklchToSrgb(L, C, hDeg) {
  const h = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(h), b = C * Math.sin(h);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return lin.map((x) => {
    const v = x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(Math.max(x, 0), 1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(v * 255)));
  });
}

/** 国の 32 色 (案)。OKLCH の 明るさ 0.50〜0.74・鮮やかさ 0.07〜0.115 の中から、
 *  「いちばん近い 2 色の差 (RGB の差の合計) がいちばん大きくなる」ように 32 色を選び、色相の順に並べた。
 *  どの 2 色も差 59 以上 (ゲームの「似すぎた色」の線 48 を超える) なので、どの色を選んでも別の色を塞がない。
 *  明るさ (輝度) は 90〜165 にそろう (暗い背景・白い字・暗い国境線のどれとも見分けられる)。 */
export const NATION32 = '#ac5853 #924f26 #ca874e #a97e2c #b8a369 #7e6f08 #696634 #8a9444 #5a805b #77b779 #2b7440 #4ea06e #1b8864 #5fa89e #399187 #30b4ad #059eb1 #06707e #51b3d0 #4097bd #2d74aa #74a7e8 #6885c3 #585aa0 #a498e5 #7b6b98 #9579ab #c087c2 #864a81 #b36f84 #98636f #de898f'.split(' ');

/** 地形 (案)。暗い画面に合わせて少し落とし、種類どうしの差をはっきり */
export const TERRAIN_NEW = {
  deepSea: '#122030',
  shallowSea: '#1a2e40',
  plain: '#8c976b',
  forest: '#5d7652',
  hill: '#9c8f69',
  mountain: '#837a70',
  marsh: '#66786a',
  desert: '#b9a77b',
  tundra: '#a3aaa4',
  jungle: '#47684a',
  ice: '#a3adb4',
  storm: '#181c28',
  highMountain: '#bdb8b0', // 高山 (登れない山)。山より明るい岩と雪。寄ると斜めの筋で「入れない」と分かる
};
/** 海の深さの帯 (岸からの距離 1, 2, 3, 4 以上)。浅い海だけに使う */
export const SEA_BANDS = ['#24394c', '#1f3346', '#1b2e40', '#172a3b'];
export const LAKE = '#28465c';
export const RIVER = '#5b8fb4';
export const SURF = '#3b5a73';
export const LINE_DARK = '#0c1117';
export const BG = '#0e131a';

/** 味方・敵など (地図の上の線と札のふち) */
export const REL = {
  self: '#e2b85a', // 自国 (画面の強調色と同じ金)
  ally: '#6fb4ff', // 同盟 (段階 4)
  enemy: '#e2603f', // 戦争中の敵
  neutral: '#0c1117',
  select: '#ffffff', // 選んだ物
  front: '#e2603f', // 前線
};

// いまの値 (app/web/src/map/colors.ts と同じ。比べる用)
export const TERRAIN_NOW = {
  deepSea: [24, 42, 66], shallowSea: [38, 70, 100], plain: [146, 158, 114], forest: [94, 120, 84], hill: [154, 144, 110],
  mountain: [126, 118, 112], marsh: [108, 126, 108], desert: [192, 174, 130], tundra: [170, 178, 172], jungle: [64, 102, 72],
  ice: [214, 222, 228], storm: [30, 34, 50], highMountain: [126, 118, 112] /* いまの画面には高山の色がない (山と同じで描いた) */,
};
export const TERRAIN_KEYS = ['deepSea', 'shallowSea', 'plain', 'forest', 'hill', 'mountain', 'marsh', 'desert', 'tundra', 'jungle', 'ice', 'storm', 'highMountain'];

export const dist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

/** いまの 24 か国の色を、32 色のうち近いものへ (同じ色は 2 度使わない) */
export function mapNations(nowColors) {
  const used = new Set();
  return nowColors.map((c) => {
    let best = -1, bd = 1e9;
    NATION32.forEach((p, i) => {
      if (used.has(i)) return;
      const d = dist(rgb(c), rgb(p));
      if (d < bd) (bd = d), (best = i);
    });
    used.add(best);
    return NATION32[best];
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let min = 1e9, pair = '';
  for (let i = 0; i < 32; i++)
    for (let j = i + 1; j < 32; j++) {
      const d = dist(rgb(NATION32[i]), rgb(NATION32[j]));
      if (d < min) (min = d), (pair = `${i}-${j}`);
    }
  console.log(NATION32.join(' '));
  console.log('いちばん近い 2 色の差', min, pair, '(ゲームの決まりは 48 以上)');
}
