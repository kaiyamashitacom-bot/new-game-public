// 段階 2 の下ごしらえ: 表が全部読めて形が正しい (STAGE2 S2-01 の済んだ形の 1 つめ)
import { describe, expect, it } from 'vitest';
import { buildingsTable, fortsTable, loadStage2Tables, resourcesTable, stage2Tables } from '../src/index';

describe('段階 2 の表', () => {
  it('建物 13 種・防御物 11 種 (城門を最後に)・資源 10 種 + 弾薬が読める', () => {
    expect(stage2Tables.buildings).toHaveLength(26); // 研究所 (22:46)・小さな造船所 (22:48)・作業所 (23:05)、2b の研究で開く 8 つ、監視塔 (S2-30)・ミサイル発射炉 (S2-39) を足した
    expect(stage2Tables.forts).toHaveLength(11);
    expect(stage2Tables.forts.at(-1)).toMatchObject({ id: 11, key: 'gate', hp: 1500 });
    expect(stage2Tables.resourceKeys).toHaveLength(12);
    expect(stage2Tables.buildings.filter((b) => b.slot === 'edge').map((b) => b.key)).toEqual([
      'road',
      'rail',
    ]);
    expect(stage2Tables.buildings[0]).toMatchObject({ id: 1, key: 'armsFactory', days: 120 });
  });

  it('形がちがうと止まる', () => {
    const bad = structuredClone({
      buildingsJson: buildingsTable,
      fortsJson: fortsTable,
      resourcesJson: resourcesTable,
    });
    (bad.buildingsJson.buildings[0] as { place: string }).place = 'sky';
    expect(() => loadStage2Tables(bad)).toThrow(/place/);
    const bad2 = structuredClone({
      buildingsJson: buildingsTable,
      fortsJson: fortsTable,
      resourcesJson: resourcesTable,
    });
    bad2.fortsJson.forts[0].cost = { gold: 1 } as never;
    expect(() => loadStage2Tables(bad2)).toThrow(/gold/);
  });
});
