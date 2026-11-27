// 運河・海峡の封鎖 (STAGE5_NEW_RULES 7-5 の済んだ形)。本番の地図 (種 19350101) で。開発部 11/16
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fortsTable, straitDefs } from '@game/data';
import {
  blockadeFactor,
  councilOf,
  hexAt,
  lanePath,
  relationOf,
  setStraitMode,
  stateHash,
  straitOwner,
  straitPower,
  straitsDay,
  straitsOf,
  TICKS_PER_DAY,
  type World,
} from '@game/sim';
import { generateWorldFromData } from '../src/index';

const bytes = new Uint8Array(
  gunzipSync(readFileSync(fileURLToPath(new URL('../../data/world/map.bin.gz', import.meta.url)))),
);
const COASTAL = fortsTable.forts.findIndex((f) => f.key === 'coastal') + 1;

/** ザルド海峡を国 a に持たせ、岸に沿岸砲台を 1 つ置く */
function setup() {
  const w = generateWorldFromData(bytes);
  const s = straitsOf(w).find((x) => x.name === 'ザルド海峡')!;
  const alive = w.countries.filter((c) => c && c.alive).map((c) => c.id);
  const a = alive[0];
  const b = alive[1];
  for (const h of s.shoreHexes) {
    w.map.hex.owner[h] = a;
    w.map.hex.controller[h] = a;
  }
  w.countries[a].isPlayer = true; // コンピューターの国の見直し (1 週に 1 回) で戻らないように
  const gun = s.shoreHexes[0];
  w.map.hex.fort[gun] = COASTAL;
  w.map.hex.fortHp[gun] = 1000;
  return { w, s, a, b, gun };
}

/** 3 日 (形が効くまで) 0 時の straitsDay を回す */
function days(w: World, n: number) {
  for (let k = 0; k < n; k++) {
    w.tick += TICKS_PER_DAY;
    straitsDay(w);
  }
}

describe('運河・海峡 (S5-07)', () => {
  it('本番の地図でザルド海峡が見つかり、12 か所以内', () => {
    const straits = straitDefs.filter((s) => s.kind === 'strait');
    expect(straits.length).toBeGreaterThan(0);
    expect(straits.length).toBeLessThanOrEqual(12);
    expect(straits.some((s) => s.name === 'ザルド海峡')).toBe(true);
    for (const s of straitDefs) expect(s.water.length).toBeGreaterThanOrEqual(2);
  });

  it('持ち主と封鎖の力: 岸の半分以上 + 沿岸砲台。力がない・持ち主でないと断る', () => {
    const { w, s, a, b, gun } = setup();
    expect(straitOwner(w, s)).toBe(a);
    expect(straitPower(w, s, a)).toBe(true);
    expect(setStraitMode(w, b, { strait: s.id, mode: 'toll' })).toMatch(/半分以上/);
    w.map.hex.fortHp[gun] = 0;
    expect(setStraitMode(w, a, { strait: s.id, mode: 'toll' })).toMatch(/封鎖の力/);
  });

  it('閉じると相手の運送線は回り道で細る (回り道がなければ止まる)。開くと戻る', () => {
    const { w, s, a, b } = setup();
    // 海峡の両側の水のマスを端にした線 (いちばん近い道は海峡を通る)
    const def = straitDefs.find((x) => x.id === s.id)!;
    // 両側の水のマスの組から、いちばん近い道が海峡の水を通る物を 1 つ (表の順)
    let lane = { from: -1, to: -1, partner: b };
    find: for (const i of def.sides[0].filter((_, k) => k % 7 === 0))
      for (const j of def.sides[1].filter((_, k) => k % 7 === 0)) {
        const p = lanePath(w, hexOf(w, i), hexOf(w, j));
        if (p && p.length > 20 && p.some((h) => s.waterSet.has(h))) {
          lane = { from: hexOf(w, i), to: hexOf(w, j), partner: b };
          break find;
        }
      }
    expect(lane.from).toBeGreaterThanOrEqual(0);
    expect(blockadeFactor(w, b, lane)).toBe(1000);
    expect(setStraitMode(w, a, { strait: s.id, mode: 'closed', targets: [b] })).toBeNull();
    days(w, 2);
    expect(blockadeFactor(w, b, lane)).toBe(1000); // まだ 3 日たっていない
    days(w, 1);
    const f = blockadeFactor(w, b, lane);
    expect(f).toBeLessThan(1000);
    expect(f === 0 || f >= 250).toBe(true);
    expect(setStraitMode(w, a, { strait: s.id, mode: 'open' })).toBeNull();
    days(w, 3);
    expect(blockadeFactor(w, b, lane)).toBe(1000);
  });

  it('平和な国を閉じると緊張 +2・関係 −0.2/日・会議に「封鎖の解除」。砲台を壊されると開く。同じなら同じ指紋', () => {
    const run = () => {
      const { w, s, a, b, gun } = setup();
      const t0 = w.tension;
      const r0 = relationOf(w, a, b);
      setStraitMode(w, a, { strait: s.id, mode: 'closed', targets: [b] });
      days(w, 3);
      expect(w.straits!.s[s.id].mode).toBe('closed');
      expect(w.tension - t0).toBe(2_000);
      expect(councilOf(w).motions.some((m) => m.kind === 'unblock' && m.target === a)).toBe(true);
      days(w, 10);
      expect(relationOf(w, a, b) - r0).toBeLessThanOrEqual(-2_000);
      w.map.hex.fortHp[gun] = 0;
      days(w, 1);
      expect(w.straits!.s[s.id].mode).toBe('open');
      expect(w.log.some((e) => e.kind === 'strait' && e.text.includes('封鎖の力がなくなった'))).toBe(true);
      return stateHash(w);
    };
    expect(run()).toBe(run());
  });
});

/** 表のマス (行 × 1000 + 列) → 世界のマス */
function hexOf(w: World, i: number): number {
  return hexAt(w.map, i % 1000, Math.floor(i / 1000));
}
