import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { terrains } from '@game/data';
import { SITE, hexAt, neighbors, stateHash } from '@game/sim';
import { aggressiveOk, generateWorldFromData, gunzip, layoutFromWorldData } from '../src/index';

const gz = readFileSync(fileURLToPath(new URL('../../data/world/map.bin.gz', import.meta.url)));
const bytes = new Uint8Array(gunzipSync(gz));
const isLand = (t: number) => !terrains[t].water && terrains[t].passable;

describe('S1-03・04 世界づくり部のデータから作る', () => {
  const t0 = performance.now();
  const w = generateWorldFromData(bytes);
  const ms = performance.now() - t0;
  const L = w.map;

  it('読み込みから区画の形まで 1 秒以内 (S1-03)', () => {
    const t = performance.now();
    layoutFromWorldData(bytes);
    expect(performance.now() - t).toBeLessThan(1000);
  });

  it('3 秒以内。同じデータで同じ指紋。DecompressionStream で解いても同じ', async () => {
    expect(ms).toBeLessThan(3000);
    expect(stateHash(generateWorldFromData(bytes))).toBe(stateHash(w));
    const b2 = await gunzip(new Uint8Array(gz));
    expect(b2.length).toBe(bytes.length);
  });

  // 陸の割合: 33〜37% (世界づくり部 W13 = A、設計部 19:05)
  it('1000 × 500、陸 33〜37%、嵐の帯 (列 0〜49・950〜999) に陸がない', () => {
    expect([L.width, L.height]).toEqual([1000, 500]);
    let land = 0;
    let storm = 0;
    for (let y = 0; y < L.height; y++)
      for (let x = 0; x < L.width; x++)
        if (isLand(L.hex.terrain[hexAt(L, x, y)])) {
          land++;
          if (x < 50 || x >= 950) storm++;
        }
    expect(land / 500000).toBeGreaterThan(0.33);
    expect(land / 500000).toBeLessThan(0.37);
    expect(storm).toBe(0);
  });

  // 11/13 ユーザーの決定「スタートは NPC も小さい国から」: どの国も首都 1・町 2・60 マス (world/tools/smalllib.mjs)。
  // 部隊は建国と同じ 9 師団 (11/13 設計部 6ba18fa の 6。前は infraAndUnits の置き場所で 1 国 6) = 24 か国で 216。名前は首都と町の 72
  it('24 か国がそのまま入り、首都は自国の首都のマス。部隊の総数 216 (小さな国から 9 師団ずつ)', () => {
    const cs = w.countries.slice(1);
    expect(cs.length).toBe(24);
    for (const c of cs) {
      expect(L.hex.site[c.capital]).toBe(SITE.capital);
      expect(L.hex.owner[c.capital]).toBe(c.id);
    }
    expect(w.units.size).toBe(216);
    for (const u of w.units.values()) expect(u.upkeepFreeUntil).toBeGreaterThan(0); // 保護のあいだ維持なし (6ba18fa の 1)
    expect(w.places.length).toBe(72); // 首都・町すべてに名前 (DQ9 で世界づくり部が付けた)
  });

  it('川の太さ (D3): 太さ 1〜3 の川があり、太い川ほど越えるのが重い', () => {
    const sizes = new Set<number>();
    for (const cid of L.chunks.keys())
      for (let i = 0; i < 625; i++)
        if (L.hex.river[(cid << 10) + i]) sizes.add(L.hex.riverSize[(cid << 10) + i] || 1);
    expect([...sizes].sort()).toEqual([1, 2, 3]);
  });

  it('建国の候補地 10 か所', () => {
    expect(w.foundingSites.length).toBe(10);
  });

  // 11/13 小さな国から: はじめはどの国も首都から 8 マスまでで、首都どうしは 45 マス以上はなれているので、陸でとなり合う国はない。
  // RC-15 (となりに弱い国がある) は、はじめの世界では成り立たない (国が開拓で広がってからの話。設計部 2 代目に書き置き)。
  // ここでは「攻めっ気 7 以上が 3 国以上」と「はじめはどの国もとなり合わない」を見る
  it('攻めっ気 7 以上の国が 3 つ以上。はじめはどの国も陸でとなり合わない (小さな国から。前は RC-15 のとなりに弱い国)', () => {
    const w = generateWorldFromData(bytes, undefined, { jitter: false });
    const nb = new Int32Array(6);
    const neighborsOf = new Map<number, Set<number>>();
    for (const cid of L.chunks.keys())
      for (let i = 0; i < 625; i++) {
        const h = (cid << 10) + i;
        const o = L.hex.owner[h];
        if (!o || !isLand(L.hex.terrain[h])) continue;
        neighbors(L, h, nb);
        for (const n of nb) {
          const p = n >= 0 ? L.hex.owner[n] : 0;
          if (p && p !== o && isLand(L.hex.terrain[n]))
            (neighborsOf.get(o) ?? neighborsOf.set(o, new Set()).get(o)!).add(p);
        }
      }
    expect(w.countries.slice(1).filter((c) => c.personality.aggression >= 7).length).toBeGreaterThanOrEqual(
      3,
    );
    expect(neighborsOf.size).toBe(0);
    expect(aggressiveOk(w)).toBe(false);
  });
});

describe('S2-01 世界づくり部の層 (資源・人口・食料・flags)', () => {
  it('資源の産地・人口・食料を読み込む', () => {
    const w = generateWorldFromData(bytes);
    let dep = 0;
    let pop = 0;
    let food = 0;
    for (const cid of w.map.chunks.keys())
      for (let i = 0; i < 625; i++) {
        const h = (cid << 10) + i;
        if (w.map.hex.deposit[h] & 7) dep++;
        if (w.map.hex.population[h]) pop++;
        if (w.map.hex.food[h]) food++;
      }
    expect(dep).toBeGreaterThan(100);
    expect(pop).toBeGreaterThan(1000);
    expect(food).toBeGreaterThan(1000);
  });
});
