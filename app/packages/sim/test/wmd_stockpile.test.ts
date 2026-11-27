// 研究「灰燼弾の貯蔵庫」(灰燼弾の持てる数 ×2)・「発射炉の格納庫」(大陸間弾道ミサイルの在庫の上限 ×2) (11/19 ユーザーの頼み)
import { describe, expect, it } from 'vitest';
import { wmdTable } from '@game/data';
import { TECH_NODES, researchOf, wmdMax } from '../src/index';
import { orbitStockMaxOf, orbitStockRoom } from '../src/orbit_stock';
import { testWorld } from './helpers';

describe('灰燼弾と発射炉の上限を増やす研究', () => {
  it('2 つの節は新時代の木に隠しの段としてあり、前の節が要る', () => {
    const a = TECH_NODES.find((n) => n.key === 'wmdStockpile')!;
    const b = TECH_NODES.find((n) => n.key === 'icbmSilo')!;
    expect(a.req).toEqual(['wmd']);
    expect(b.req).toEqual(['icbm']);
    expect(a.tree).toBe('newEra');
    expect(b.tree).toBe('newEra');
  });

  it('済ませた国だけ上限が 2 倍', () => {
    const w = testWorld();
    expect(wmdMax(w, 1)).toBe(wmdTable.maxPerCountry);
    expect(orbitStockMaxOf(w, 1).icbm).toBe(wmdTable.icbm.stockMax);
    researchOf(w.countries[1]).done.push('wmdStockpile', 'icbmSilo');
    expect(wmdMax(w, 1)).toBe(wmdTable.maxPerCountry * 2);
    expect(orbitStockMaxOf(w, 1).icbm).toBe(wmdTable.icbm.stockMax * 2);
    expect(orbitStockMaxOf(w, 1).sat).toBe(wmdTable.satellite.stockMax);
    expect(orbitStockRoom(w, 1, 'icbmAmmo')!.max).toBe(wmdTable.icbm.stockMax * 2);
    expect(wmdMax(w, 2)).toBe(wmdTable.maxPerCountry);
    expect(orbitStockMaxOf(w, 2).icbm).toBe(wmdTable.icbm.stockMax);
  });
});
