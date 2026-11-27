import { describe, expect, it } from 'vitest';
import { CHUNK_STRIDE, createLayout, hexAt, neighbor, opposite } from '@game/sim';
import { chunksTouchedByFortChange, wallBits, wallBitsForChunks } from './walls';

const WALL = 6;

function setup() {
  const layout = createLayout(2, 2); // 区画 2 × 2 (50 × 50 マス)
  const n = layout.capacity * CHUNK_STRIDE;
  const fort = new Uint8Array(n);
  const controller = new Uint16Array(n);
  return { layout, fort, controller, wallKind: WALL };
}

describe('防壁のつながり', () => {
  it('1 つだけの防壁は 0 (塔)、防壁でないマスも 0', () => {
    const w = setup();
    const h = hexAt(w.layout, 10, 10);
    w.fort[h] = WALL;
    w.controller[h] = 3;
    expect(wallBits(w, h)).toBe(0);
    expect(wallBits(w, hexAt(w.layout, 11, 10))).toBe(0);
  });

  it('3 つ並べると 1 本: 両端は 1 辺、真ん中は 2 辺。向かい合う辺がそろう', () => {
    const w = setup();
    const a = hexAt(w.layout, 10, 10);
    const b = neighbor(w.layout, a, 0);
    const c = neighbor(w.layout, b, 0);
    for (const h of [a, b, c]) {
      w.fort[h] = WALL;
      w.controller[h] = 3;
    }
    expect(wallBits(w, a)).toBe(1 << 0);
    expect(wallBits(w, b)).toBe((1 << 0) | (1 << opposite(0)));
    expect(wallBits(w, c)).toBe(1 << opposite(0));
  });

  it('ほかの国の防壁・ほかの防御物とはつながらない', () => {
    const w = setup();
    const a = hexAt(w.layout, 10, 10);
    const b = neighbor(w.layout, a, 1);
    const c = neighbor(w.layout, a, 2);
    w.fort[a] = WALL;
    w.controller[a] = 3;
    w.fort[b] = WALL;
    w.controller[b] = 4;
    w.fort[c] = 1; // 塹壕
    w.controller[c] = 3;
    expect(wallBits(w, a)).toBe(0);
  });

  it('区画の境をまたいでもつながる (区画ごとの配列でも同じ)', () => {
    const w = setup();
    const a = hexAt(w.layout, 24, 10); // 区画 0 の右端
    const b = neighbor(w.layout, a, 0); // 区画のとなり
    expect(Math.floor(a / CHUNK_STRIDE)).not.toBe(Math.floor(b / CHUNK_STRIDE));
    for (const h of [a, b]) {
      w.fort[h] = WALL;
      w.controller[h] = 3;
    }
    const ca = Math.floor(a / CHUNK_STRIDE), cb = Math.floor(b / CHUNK_STRIDE);
    const out = wallBitsForChunks(w, [ca, cb]);
    expect(out[a - ca * CHUNK_STRIDE]).toBe(1 << 0);
    expect(out[625 + (b - cb * CHUNK_STRIDE)]).toBe(1 << opposite(0));
    expect(chunksTouchedByFortChange(w.layout, [a]).has(cb)).toBe(true);
  });
});
