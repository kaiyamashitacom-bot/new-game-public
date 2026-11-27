// 整数だけのノイズ (値ノイズを数段重ねる)。横は width で回り込む。
import { hash32 } from '@game/sim';

/** 格子 cell の値ノイズ。戻り値 0..1023。x は period で回り込む */
export function valueNoise(x: number, y: number, cell: number, period: number, seed: number): number {
  const cols = Math.max(1, Math.floor(period / cell));
  const gx = Math.floor(x / cell);
  const gy = Math.floor(y / cell);
  const fx = x - gx * cell;
  const fy = y - gy * cell;
  const wx0 = ((gx % cols) + cols) % cols;
  const wx1 = (wx0 + 1) % cols;
  const a = hash32(wx0, gy, seed) & 1023;
  const b = hash32(wx1, gy, seed) & 1023;
  const c = hash32(wx0, gy + 1, seed) & 1023;
  const d = hash32(wx1, gy + 1, seed) & 1023;
  // なめらかにする重み (3t² − 2t³ を整数で)。t = f / cell を 0..1024 で
  const tx = smooth(Math.floor((fx * 1024) / cell));
  const ty = smooth(Math.floor((fy * 1024) / cell));
  const top = a * (1024 - tx) + b * tx;
  const bot = c * (1024 - tx) + d * tx;
  return Math.floor((top * (1024 - ty) + bot * ty) / (1024 * 1024));
}

function smooth(t: number): number {
  // t: 0..1024 → 0..1024
  return Math.floor((t * t * (3 * 1024 - 2 * t)) / (1024 * 1024));
}

/** 数段重ねたノイズ。戻り値 0..1023 くらい */
export function fbm(
  x: number,
  y: number,
  baseCell: number,
  octaves: number,
  period: number,
  seed: number,
): number {
  let sum = 0;
  let wsum = 0;
  let cell = baseCell;
  let w = 1024;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(x, y, cell, period, seed + o * 7919) * w;
    wsum += w;
    cell = Math.max(2, cell >> 1);
    w >>= 1;
  }
  return Math.floor(sum / wsum);
}
