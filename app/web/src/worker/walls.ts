// 防壁のつながり (STAGE2 S2-12、21:08 JST ユーザーの決定、GAME_RULES 6 章)。
// 防壁のマスが、となりの防壁のマスと辺 1 つで接していたら、その辺のビットを立てる (6 辺それぞれ。sim の方向の番号)。
// 同じ国が支配する防壁どうしだけ。ビットが 0 の防壁は短い塔として描く。
// **見た目だけ**: 戦いの強さは sim がそのマスの防御物だけで決める。sim には足さない (画面が Worker の中で作る)。
import { CHUNK_HEXES, CHUNK_STRIDE, neighbor, type MapLayout } from '@game/sim';

export type WallInput = {
  layout: MapLayout;
  /** マスの番号で引く防御物の種類 (0 なし)。sim の hex.fort */
  fort: ArrayLike<number>;
  /** マスの番号で引く支配する国。sim の hex.controller */
  controller: ArrayLike<number>;
  /** 防壁の種類の番号 (fortifications.json の順) */
  wallKind: number;
  /** 城門の種類の番号 (城門も壁の一部としてつなぐ。11/12 API_STAGE2 11 章) */
  gateKind?: number;
};
const isWall = (inp: WallInput, f: number) => f === inp.wallKind || (inp.gateKind !== undefined && f === inp.gateKind);

/** 1 マスの 6 辺のつながり (ビット d = 方向 d のとなりも同じ国の防壁)。防壁でなければ 0 */
export function wallBits(inp: WallInput, hex: number): number {
  const { layout, fort, controller } = inp;
  if (!isWall(inp, fort[hex])) return 0;
  const me = controller[hex];
  let bits = 0;
  for (let d = 0; d < 6; d++) {
    const n = neighbor(layout, hex, d);
    if (n >= 0 && isWall(inp, fort[n]) && controller[n] === me) bits |= 1 << d;
  }
  return bits;
}

/**
 * 区画ごとのつながり (区画の中の位置で引く 625 個)。区画の端はとなりの区画のマスも見る。
 * Worker が見えている区画分を作って画面へ送る (区画 1 つ 625 バイト)。
 */
export function wallBitsForChunks(inp: WallInput, chunkIds: number[]): Uint8Array {
  const out = new Uint8Array(chunkIds.length * CHUNK_HEXES);
  chunkIds.forEach((id, k) => {
    const base = id * CHUNK_STRIDE;
    for (let i = 0; i < CHUNK_HEXES; i++) {
      const h = base + i;
      if (isWall(inp, inp.fort[h])) out[k * CHUNK_HEXES + i] = wallBits(inp, h);
    }
  });
  return out;
}

/** となりのマスの防壁が変わると、こちらのつながりも変わる。描き直す区画 (変わったマスの区画 + となりのマスの区画) */
export function chunksTouchedByFortChange(layout: MapLayout, changedHexes: Iterable<number>): Set<number> {
  const s = new Set<number>();
  for (const h of changedHexes) {
    s.add(Math.floor(h / CHUNK_STRIDE));
    for (let d = 0; d < 6; d++) {
      const n = neighbor(layout, h, d);
      if (n >= 0) s.add(Math.floor(n / CHUNK_STRIDE));
    }
  }
  return s;
}
