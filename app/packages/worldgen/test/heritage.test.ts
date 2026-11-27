// S5-08 世界遺産 (design/STAGE5_NEW_RULES.md 8 章): 30 か所の場所・名前と、持ち主の移りの記録 (数には効かない)
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TERRAIN, heritageTable, worldHeritage } from '@game/data';
import {
  distance,
  hasHeritage,
  heritageCount,
  heritageDay,
  heritageHexes,
  heritageOwner,
  hexAt,
  deserialize,
  serialize,
  stateHash,
} from '@game/sim';
import { generateWorldFromData } from '../src/index';
import { testWorld } from '../../sim/test/helpers';

const bytes = new Uint8Array(
  gunzipSync(readFileSync(fileURLToPath(new URL('../../data/world/map.bin.gz', import.meta.url)))),
);

describe('世界遺産 30 か所 (世界づくりの道具 heritage.mjs の答え)', () => {
  const w = generateWorldFromData(bytes);
  it('30 か所・9 種類・名前はみな違い、種類の名前と説明がある', () => {
    expect(worldHeritage).toHaveLength(30);
    expect(new Set(worldHeritage.map((s) => s.name)).size).toBe(30);
    expect(new Set(worldHeritage.map((s) => s.kind)).size).toBe(9);
    expect(worldHeritage.map((s) => s.id)).toEqual(Array.from({ length: 30 }, (_, k) => k + 1));
    for (const s of worldHeritage) {
      expect(heritageTable.kinds[s.kind]?.name, s.kind).toBeTruthy();
      expect(heritageTable.kinds[s.kind]?.desc, s.kind).toBeTruthy();
    }
  });
  it('どの 2 つも 30 マス以上離れ、どれも陸のマス', () => {
    const hs = heritageHexes(w);
    expect(hs).toHaveLength(30);
    for (let a = 0; a < hs.length; a++) {
      const t = w.map.hex.terrain[hs[a]];
      expect([TERRAIN.deepSea, TERRAIN.shallowSea, TERRAIN.storm, TERRAIN.ice]).not.toContain(t);
      for (let b = a + 1; b < hs.length; b++)
        expect(
          distance(w.map, hs[a], hs[b]),
          `${worldHeritage[a].name}・${worldHeritage[b].name}`,
        ).toBeGreaterThanOrEqual(30);
    }
    expect(hs).toEqual(worldHeritage.map((s) => hexAt(w.map, s.q, s.r)));
  });

  it('最初の日は覚えるだけ。持ち主が変わった日に世界の記録 (朝刊の欄外) へ。数は何も変わらない', () => {
    const v = generateWorldFromData(bytes);
    expect(hasHeritage(v)).toBe(true);
    const n0 = v.log.length;
    heritageDay(v);
    expect(v.heritage?.owner).toHaveLength(30);
    expect(v.log.length).toBe(n0);
    // 国 1 の土地でない遺産を国 1 の土地にする
    const s = worldHeritage.find((x) => heritageOwner(v, x) !== 1)!;
    const h = heritageHexes(v)[s.id - 1];
    const before = heritageCount(v, 1);
    v.map.hex.owner[h] = 1;
    heritageDay(v);
    const e = v.log.at(-1)!;
    expect(e.kind).toBe('heritage');
    expect(e.hex).toBe(h);
    expect(e.countries[0]).toBe(1);
    expect(e.text).toContain(`〈${s.name}〉`);
    expect(e.text).toContain(v.countries[1].name);
    expect(heritageCount(v, 1)).toBe(before + 1);
    // 次の日は変わらないので記録なし
    const n1 = v.log.length;
    heritageDay(v);
    expect(v.log.length).toBe(n1);
  });

  it('保存して読んでも同じ指紋 (記録も残る)', () => {
    const v = generateWorldFromData(bytes);
    heritageDay(v);
    const back = deserialize(serialize(v));
    expect(back.heritage).toEqual(v.heritage);
    expect(stateHash(back)).toBe(stateHash(v));
  });

  it('試しの小さい地図には遺産がなく、状態も作らない (今までの指紋のまま)', () => {
    const t = testWorld();
    const h0 = stateHash(t);
    expect(hasHeritage(t)).toBe(false);
    heritageDay(t);
    expect(t.heritage).toBeUndefined();
    expect(stateHash(t)).toBe(h0);
  });
});
