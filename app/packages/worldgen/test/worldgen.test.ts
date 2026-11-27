import { describe, expect, it } from 'vitest';
import { TERRAIN, terrains } from '@game/data';
import { SITE, colOf, findPath, hexAt, insertChunkColumns, mapHash, neighbors, stateHash } from '@game/sim';
import { generateMap, generateStrip, generateWorld } from '../src/index';

const isLand = (t: number) => !terrains[t].water && terrains[t].passable;

describe('S1-03 地図を作る', () => {
  for (const seed of [1, 2, 3]) {
    it(`種 ${seed}: 陸 27〜33%、嵐の帯に陸なし、3 秒以内、同じ種で同じ指紋`, () => {
      const t0 = performance.now();
      const a = generateMap({ seed });
      const ms = performance.now() - t0;
      expect(ms).toBeLessThan(3000);
      const L = a.layout;
      let land = 0;
      let stormLand = 0;
      for (let y = 0; y < L.height; y++)
        for (let x = 0; x < L.width; x++) {
          const t = L.hex.terrain[hexAt(L, x, y)];
          if (isLand(t)) {
            land++;
            if (x < 50 || x >= 950) stormLand++;
          }
        }
      const pct = (land * 1000) / (L.width * L.height);
      expect(pct).toBeGreaterThanOrEqual(270);
      expect(pct).toBeLessThanOrEqual(330);
      expect(stormLand).toBe(0);
      const b = generateMap({ seed });
      expect(mapHash({ map: b.layout })).toBe(mapHash({ map: L }));
    });
  }

  it('大きな陸のかたまり (3,000 マス以上) が 4〜7 個', () => {
    // 下書きではアルヴェンとカザルが陸続きなので、かたまりとしては 4 つ以上になる
    const { dense } = generateMap({ seed: 1 });
    const { W, H, terrain } = dense;
    const seen = new Uint8Array(W * H);
    let big = 0;
    const q = new Int32Array(W * H);
    for (let s = 0; s < W * H; s++) {
      if (seen[s] || !isLand(terrain[s])) continue;
      let qh = 0;
      let qt = 0;
      q[qt++] = s;
      seen[s] = 1;
      while (qh < qt) {
        const i = q[qh++];
        const y = (i / W) | 0;
        const x = i - y * W;
        for (const [dx, dy] of y & 1
          ? [
              [1, 0],
              [1, -1],
              [0, -1],
              [-1, 0],
              [0, 1],
              [1, 1],
            ]
          : [
              [1, 0],
              [0, -1],
              [-1, -1],
              [-1, 0],
              [-1, 1],
              [0, 1],
            ]) {
          const ny = y + dy;
          if (ny < 0 || ny >= H) continue;
          const j = ny * W + ((x + dx + W) % W);
          if (!seen[j] && isLand(terrain[j])) {
            seen[j] = 1;
            q[qt++] = j;
          }
        }
      }
      if (qt >= 3000) big++;
    }
    expect(big).toBeGreaterThanOrEqual(4);
    expect(big).toBeLessThanOrEqual(7);
  });

  it('果ての海に帯 (区画の列 4 本) を差し込んでも、もとのマスは変わらない', () => {
    const w = generateWorld({ seed: 5 });
    const L = w.map;
    const probe = [hexAt(L, 300, 120), hexAt(L, 700, 260), hexAt(L, 120, 350)];
    const before = probe.map((h) => [L.hex.terrain[h], L.hex.owner[h], L.hex.site[h], colOf(L, h)]);
    const units = [...w.units.values()].map((u) => u.hex);
    // 東の果ての海の真ん中 (列 975 = 区画の並び 39 の手前) に差し込む
    insertChunkColumns(L, 39, generateStrip(5, 0));
    expect(L.width).toBe(1100);
    probe.forEach((h, k) => {
      expect([L.hex.terrain[h], L.hex.owner[h], L.hex.site[h]]).toEqual(before[k].slice(0, 3));
      expect(colOf(L, h)).toBe(before[k][3]); // 差し込みより西なので列の数字も同じ
    });
    expect([...w.units.values()].map((u) => u.hex)).toEqual(units);
    // 新しい帯に陸がある
    let land = 0;
    for (let x = 975; x < 1075; x++)
      for (let y = 0; y < L.height; y++) if (isLand(L.hex.terrain[hexAt(L, x, y)])) land++;
    expect(land).toBeGreaterThan(5000);
  });
});

describe('S1-04 国を置く', () => {
  const w = generateWorld({ seed: 1 });
  const L = w.map;

  it('24 か国、それぞれ首都があり、部隊の総数 600〜800', () => {
    const cs = w.countries.slice(1);
    expect(cs.length).toBe(24);
    for (const c of cs) {
      expect(c.capital).toBeGreaterThanOrEqual(0);
      expect(L.hex.site[c.capital]).toBe(SITE.capital);
      expect(L.hex.owner[c.capital]).toBe(c.id);
    }
    expect(w.units.size).toBeGreaterThanOrEqual(600);
    expect(w.units.size).toBeLessThanOrEqual(800);
  });

  it('首都から自国の都市へ道 (道路・鉄道) でつながる (同じ陸の上の都市)', () => {
    const nb = new Int32Array(6);
    let checked = 0;
    for (const c of w.countries.slice(1)) {
      // 自国の陸だけを通る道があるのに、道路・鉄道がないマスを踏むかを調べる
      for (let h0 = 0; h0 < L.capacity << 10; h0++) {
        if (L.hex.site[h0] !== SITE.city || L.hex.owner[h0] !== c.id) continue;
        const land = findPath(
          L,
          c.capital,
          h0,
          (_f, t) => (L.hex.owner[t] === c.id && isLand(L.hex.terrain[t]) ? 1000 : -1),
          1000,
        );
        if (!land) continue; // 海の向こう (植民地など) は S1-12 の港の補給で
        const road = findPath(
          L,
          c.capital,
          h0,
          (_f, t) => (L.hex.owner[t] === c.id && L.hex.infra[t] > 0 ? 1000 : -1),
          1000,
        );
        expect(road, `${c.name} の都市 ${h0}`).not.toBeNull();
        checked++;
      }
      void nb;
      void neighbors;
    }
    expect(checked).toBeGreaterThan(50);
  });

  it('部隊は自国の陸にいて、1 マスの幅は 12 まで', () => {
    const width = new Map<number, number>();
    for (const u of w.units.values()) {
      expect(L.hex.owner[u.hex]).toBe(u.country);
      expect(isLand(L.hex.terrain[u.hex])).toBe(true);
      width.set(u.hex, (width.get(u.hex) ?? 0) + (u.type === 4 || u.type === 5 ? 1 : 2));
    }
    for (const v of width.values()) expect(v).toBeLessThanOrEqual(12);
  });

  it('同じ種なら世界の指紋が同じ', () => {
    expect(stateHash(generateWorld({ seed: 1 }))).toBe(stateHash(w));
  });

  it('建国の候補地 10 か所は無主地の陸', () => {
    expect(w.foundingSites.length).toBe(10);
    for (const s of w.foundingSites) {
      expect(L.hex.owner[s.hex]).toBe(0);
      expect(isLand(L.hex.terrain[s.hex])).toBe(true);
    }
    void TERRAIN;
  });
});
