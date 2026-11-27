// 建て終わった道路・鉄道は、区画ごとの ownership の知らせで届く (開き直さずに描ける。11/13 ユーザー「道路の反映がアプリを落とすことでしかできない」。総合受付)
import { describe, expect, it } from 'vitest';
import { chunkOf, CHUNK_STRIDE } from '@game/sim';
import { ownershipMsg } from '../src/views';
import { realWorld } from './helpers';

describe('道路・鉄道の差分', () => {
  it('ownership に roads・rails が区画ごとに入る', { timeout: 60_000 }, () => {
    const w = realWorld(1);
    const h = [...w.map.chunks.keys()][0] * CHUNK_STRIDE + 100;
    w.map.hex.roads[h] = 0b000101;
    w.map.hex.rails[h] = 0b000010;
    const m = ownershipMsg(w, [chunkOf(h)]) as unknown as { chunkIds: number[]; roads: Uint8Array; rails: Uint8Array };
    const at = m.chunkIds.indexOf(chunkOf(h)) * 625 + (h % CHUNK_STRIDE);
    expect(m.roads[at]).toBe(0b000101);
    expect(m.rails[at]).toBe(0b000010);
    expect(m.roads).toHaveLength(m.chunkIds.length * 625);
  });
});
