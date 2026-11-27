// DQ30: はじめの部隊は補給の届く所 (末端 20 以内) にだけ置く
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { supplyReach } from '@game/sim';
import { generateWorldFromData } from '../src/index';

const bytes = new Uint8Array(
  gunzipSync(readFileSync(fileURLToPath(new URL('../../data/world/map.bin.gz', import.meta.url)))),
);

describe('DQ30 はじめの部隊の置き場所', () => {
  it('もとからある国の部隊は全部 補給の届くマスにいる (海の向こうの植民地で拠点がないときを除く)', () => {
    const w = generateWorldFromData(bytes);
    let out = 0;
    for (const c of w.countries) {
      if (!c) continue;
      const ok = supplyReach(w, c.id);
      for (const u of w.units.values()) if (u.country === c.id && !u.atSea && !ok(u.hex)) out++;
    }
    expect(out).toBe(0);
  });
});
