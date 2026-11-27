// S2-01 表と状態を足す: 保存 → 読み込みで同じ指紋 (段階 2 の層・帳簿・列も入る)。版がちがう保存は読まない
import { describe, expect, it } from 'vitest';
import { stage2Tables } from '@game/data';
import {
  RESOURCE_KEYS,
  SAVE_VERSION,
  deserialize,
  emptyStock,
  hexAt,
  serialize,
  stateHash,
} from '../src/index';
import { testWorld } from './helpers';

describe('S2-01 段階 2 の状態', () => {
  it('帳簿は資源 10 種 + 弾薬、はじめは 0', () => {
    expect(RESOURCE_KEYS).toHaveLength(12);
    expect(Object.values(emptyStock()).every((v) => v === 0)).toBe(true);
    expect(SAVE_VERSION).toBe(5);
  });

  it('建物・防御物・帳簿・列を入れても、保存 → 読み込みで同じ指紋。どれか変えると指紋も変わる', () => {
    const w = testWorld();
    const h = hexAt(w.map, 5, 5);
    w.map.hex.building[h] = stage2Tables.buildings.find((b) => b.key === 'armsFactory')!.id;
    w.map.hex.buildingDamage[h] = 30;
    w.map.hex.fort[h] = stage2Tables.forts.find((f) => f.key === 'trench')!.id;
    w.map.hex.fortHp[h] = 1500;
    w.map.hex.railDamage[h] = 0b101;
    w.map.hex.deposit[h] = (2 << 3) | 1;
    w.countries[1].stock.money = 3_000_000;
    w.countries[1].stock.iron = -5;
    w.buildJobs.push({
      id: 1,
      country: 1,
      what: 'building',
      key: 'civFactory',
      hex: h,
      hexB: -1,
      daysLeft: 9,
      daysTotal: 100,
      progress: 91_000,
      pace: 'normal',
      base: { money: 600, iron: 60 },
      cost: { money: 600, iron: 60 },
      paid: true,
    });
    w.prodJobs.push({ id: 2, country: 1, unitType: 0, count: 3, done: 1, progress: 1234 });
    w.depots.push({ hex: h, country: 1, food: 1, fuel: 2, ammo: 3, priority: true });
    w.nextJobId = 3;
    const before = stateHash(w);
    const copy = deserialize(structuredClone(serialize(w)));
    expect(stateHash(copy)).toBe(before);
    expect(copy.map.hex.fortHp[h]).toBe(1500);
    copy.countries[1].stock.money += 1;
    expect(stateHash(copy)).not.toBe(before);
    const copy2 = deserialize(structuredClone(serialize(w)));
    copy2.map.hex.fort[h] = 0;
    expect(stateHash(copy2)).not.toBe(before);
  });
});
