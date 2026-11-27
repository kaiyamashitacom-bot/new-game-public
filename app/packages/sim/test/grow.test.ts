// 段階 3a S3-12: 地図の広がり。帯を足しても、もとのマスの番号・持ち主・部隊が変わらない。サーバー部
import { describe, expect, it } from 'vitest';
import { TERRAIN } from '@game/data';
import {
  deserialize,
  growMap,
  growthOf,
  growthReasons,
  hexAt,
  serialize,
  stateHash,
  step,
  type NewColumn,
  type World,
} from '../src/index';
import { addUnit, country, testWorld } from './helpers';

/** 区画の列 4 本 (横 100 列)。真ん中は平地、持ち主の層は 9 (持ち込まれないはず) */
function strip(rows: number): NewColumn[] {
  return [0, 1, 2, 3].map((c) => ({
    chunks: Array.from({ length: rows }, () => ({
      terrain: new Uint8Array(625).fill(c === 0 ? TERRAIN.shallowSea : TERRAIN.plain),
      owner: new Uint8Array(625).fill(9),
    })),
  }));
}

describe('地図の広がり (S3-12)', () => {
  it('帯を足しても、もとのマスの番号・持ち主・部隊は変わらず、帯は無主地', () => {
    const w = testWorld();
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 10, 10));
    const before = new Map<number, number>();
    for (const id of w.map.chunks.keys())
      for (let i = 0; i < 625; i++) before.set((id << 10) + i, w.map.hex.owner[(id << 10) + i]);
    const v0 = w.mapVersion;
    const w0 = w.map.width;
    const cx = growMap(w, strip(w.map.rows));
    expect(cx).toHaveLength(4);
    expect(w.map.width).toBe(w0 + 100);
    expect(w.mapVersion).toBe(v0 + 1);
    expect(w.supply.length).toBe(w.map.capacity << 10);
    for (const [h, o] of before) expect(w.map.hex.owner[h]).toBe(o);
    expect(u.hex).toBe(hexAt(w.map, 10, 10));
    const nh = hexAt(w.map, w0 + 50, 10);
    expect(w.map.hex.owner[nh]).toBe(0);
    expect(w.map.hex.terrain[nh]).toBe(TERRAIN.plain);
    expect(w.log.at(-1)!.kind).toBe('mapGrown');
    expect(growthOf(w).strips).toBe(1);
    // 保存から戻しても同じ。続けて動く
    const b = deserialize(serialize(w));
    expect(stateHash(b)).toBe(stateHash(w));
    for (let t = 0; t < 30; t++) {
      step(w);
      step(b);
    }
    expect(stateHash(b)).toBe(stateHash(w));
  });

  it('足す理由: 人の国が 4 つ増えた・建国できる場所がない', () => {
    const w: World = testWorld();
    const h = JSON.stringify(w.stage3 ?? null);
    expect(growthReasons(w, { foundable: 8 })).toEqual([]);
    expect(JSON.stringify(w.stage3 ?? null)).toBe(h); // 読むだけ (世界を変えない)
    for (let k = 0; k < 4; k++) w.countries.push(country(w.countries.length, -1));
    expect(growthReasons(w, { foundable: 8 })[0]).toMatch(/6 増えた/);
    expect(growthReasons(w, { foundable: 7 })[0]).toMatch(/建国できる場所が 7/); // 11/13: 場所の数 < 8
    expect(growthReasons(w, { foundable: 1_000_000, noSite: true }).join()).toMatch(/選べなかった/);
  });
});
