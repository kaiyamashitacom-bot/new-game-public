// 1000 倍の整数の計算。割り算のあとは必ず切り捨て (Math.floor) に統一する。
// 途中の数は 2^53 を超えないこと (ふつうの数値なら 1000 × 1000 × 100000 でも 10^11 で十分小さい)。

export const ONE = 1000;

/** a × b ÷ 1000 (1000 倍どうしの掛け算) */
export function mul(a: number, b: number): number {
  return Math.floor((a * b) / ONE);
}

/** a × b ÷ c (切り捨て)。c が 0 なら 0 */
export function mulDiv(a: number, b: number, c: number): number {
  if (c === 0) return 0;
  return Math.floor((a * b) / c);
}

/** a ÷ b を 1000 倍で (例: 3 ÷ 2 = 1500)。b が 0 なら 0 */
export function ratio(a: number, b: number): number {
  if (b === 0) return 0;
  return Math.floor((a * ONE) / b);
}

/** (1000 + 増減) を掛ける。増減 200 = +20% */
export function bonus(a: number, delta: number): number {
  return Math.floor((a * (ONE + delta)) / ONE);
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

/** 整数のハッシュ (決まった計算。乱数の代わり、同点の崩しなどに) */
export function hash32(a: number, b: number, c: number): number {
  let h = (Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** 種つきの乱数 (mulberry32)。worldgen 用。sim の中のルールでは使わない (運なし) */
export function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}
