// 高さの陰と海の深さ (見た目部 HANDOFF_UI 3 章・STYLE 3-2、art/tools/render.mjs の SHADE / SEA_D と同じ作り方)。
// 世界づくり部の地図 (map.bin) の高さから、読み込みのときに 1 回だけ作る。sim は変えない (見た目だけ)。
// 1 マス 4 ビット: 陸 = 陰 0〜15 (8 が平ら、左上から光)、海 = 岸からの距離 1〜4 (それ以上 4)、湖 = 15。
import { worldMeta } from '@game/data';
import { hexAt, type MapLayout } from '@game/sim';

const NB_EVEN = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]];
const NB_ODD = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];
const S3 = Math.sqrt(3);
const LAKE = 1 << 2; // flags bit2

/** map.bin (解いたバイト列) から、マスの番号で引く 4 ビットの値を作る。地図にないマス (広げた帯) は 8 */
export function shadeByHex(bytes: Uint8Array, layout: MapLayout): Uint8Array {
  const W = worldMeta.width, H = worldMeta.height, N = worldMeta.layerBytes;
  const L = (name: string) => worldMeta.layers.indexOf(name) * N;
  const T = L('terrain'), E = L('elevation'), F = L('flags');
  if (E < 0 || bytes.length < worldMeta.layers.length * N) return new Uint8Array(layout.capacity * 1024).fill(8);
  const wrap = (c: number) => ((c % W) + W) % W;
  const nb = (i: number, d: number) => {
    const r = Math.floor(i / W), c = i % W;
    const o = (r & 1 ? NB_ODD : NB_EVEN)[d];
    const rr = r + o[1];
    return rr < 0 || rr >= H ? -1 : rr * W + wrap(c + o[0]);
  };
  const isWater = (i: number) => bytes[T + i] === 0 || bytes[T + i] === 1;
  // となり 6 マスでならした高さ
  const sm = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    let s = bytes[E + i], n = 1;
    for (let d = 0; d < 6; d++) {
      const j = nb(i, d);
      if (j >= 0) {
        s += bytes[E + j];
        n++;
      }
    }
    sm[i] = s / n;
  }
  const e = (i: number, d: number) => {
    const j = nb(i, d);
    return j < 0 ? sm[i] : sm[j];
  };
  const v = new Uint8Array(W * H).fill(4);
  for (let i = 0; i < W * H; i++) {
    if (isWater(i)) continue;
    const gx = (e(i, 0) - e(i, 3)) / (2 * S3);
    const gy = (e(i, 4) + e(i, 5) - e(i, 1) - e(i, 2)) / (4 * 1.5);
    v[i] = Math.max(0, Math.min(15, Math.round(8 + ((gx + gy) / Math.SQRT2) * 1.4)));
  }
  // 海: 岸からの距離 (嵐の帯 11 は岸に数えない)
  const seen = new Uint8Array(W * H);
  let front: number[] = [];
  for (let i = 0; i < W * H; i++) {
    if (isWater(i) || bytes[T + i] === 11) continue;
    for (let d = 0; d < 6; d++) {
      const j = nb(i, d);
      if (j >= 0 && isWater(j) && !seen[j]) {
        seen[j] = 1;
        v[j] = 1;
        front.push(j);
      }
    }
  }
  for (let k = 2; k <= 4; k++) {
    const next: number[] = [];
    for (const i of front)
      for (let d = 0; d < 6; d++) {
        const j = nb(i, d);
        if (j >= 0 && isWater(j) && !seen[j]) {
          seen[j] = 1;
          v[j] = k;
          next.push(j);
        }
      }
    front = next;
  }
  for (let i = 0; i < W * H; i++) if (isWater(i) && bytes[F + i] & LAKE) v[i] = 15;
  // マスの番号へ
  const out = new Uint8Array(layout.capacity * 1024).fill(8);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const h = hexAt(layout, x, y);
      if (h >= 0 && h < out.length) out[h] = v[y * W + x];
    }
  return out;
}
