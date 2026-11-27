// 無主地に建てた防壁は、建てた国には霧の中でも送る (11/13 ユーザー「壁が建築が終わったら消えてしまう」。総合受付)
import { describe, expect, it } from 'vitest';
import { chunkOf, CHUNK_STRIDE } from '@game/sim';
import { stage2Tables } from '@game/data';
import type { Fog } from '../src/fog';
import { infraMsg } from '../src/views';
import { realWorld } from './helpers';

describe('無主地の防壁と霧', () => {
  it('建てた国には霧の中でも送り、ほかの国には霧の中なら送らない', { timeout: 60_000 }, () => {
    const w = realWorld(1);
    const hx = w.map.hex;
    let h = -1;
    for (let i = 0; i < hx.controller.length; i++)
      if (hx.controller[i] === 0 && hx.owner[i] === 0 && hx.terrain[i] !== 0) {
        h = i;
        break;
      }
    expect(h).toBeGreaterThanOrEqual(0);
    const wall = stage2Tables.forts.find((f) => f.key === 'wall')!;
    hx.fort[h] = wall.id;
    hx.fortHp[h] = 100;
    w.freeForts = { [h]: 1 };
    const dark = { isVisible: () => false } as unknown as Fog;
    const at = (m: ReturnType<typeof infraMsg>) => {
      const x = m as unknown as { chunkIds: number[]; fort: Uint8Array };
      return x.fort[x.chunkIds.indexOf(chunkOf(h)) * 625 + (h % CHUNK_STRIDE)];
    };
    expect(at(infraMsg(w, [chunkOf(h)], 1, dark))).toBe(wall.id);
    expect(at(infraMsg(w, [chunkOf(h)], 2, dark))).toBe(0);
  });
});
