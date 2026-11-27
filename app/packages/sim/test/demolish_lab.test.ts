// 研究所を自分で壊す (11/14 ユーザー「研究所壊せるようにして」)。壊すと研究所の数が減り、直す工事は取りやめになる
import { describe, expect, it } from 'vitest';
import { buildingId, economyDay, hexAt, step } from '../src/index';
import { testWorld } from './helpers';

describe('研究所を壊す', () => {
  it('壊すと数が減り、直す工事は残りの半分が戻って取りやめ', () => {
    const w = testWorld();
    const c = w.countries[1];
    c.stock.money = 1_000_000;
    c.stock.iron = 100_000;
    const a = hexAt(w.map, 20, 10);
    const b = hexAt(w.map, 21, 10);
    w.map.hex.building[a] = buildingId('lab');
    w.map.hex.building[b] = buildingId('lab');
    w.map.hex.buildingDamage[a] = 50;
    economyDay(w, 1);
    const before = c.ledger.labs;
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'repair', hex: a } }]);
    expect(w.buildJobs.some((j) => j.what === 'repair' && j.hex === a)).toBe(true);
    step(w, [{ country: 1, seq: 2, cmd: { kind: 'demolish', hex: a, what: 'building' } }]);
    expect(w.map.hex.building[a]).toBe(0);
    expect(w.map.hex.buildingDamage[a]).toBe(0);
    expect(w.buildJobs.some((j) => j.hex === a)).toBe(false);
    economyDay(w, 1);
    expect(c.ledger.labs).toBe(before - 1);
    expect(w.map.hex.building[b]).toBe(buildingId('lab'));
  });

  it('よその国の研究所は壊せない', () => {
    const w = testWorld();
    const h = hexAt(w.map, 60, 10);
    w.map.hex.building[h] = buildingId('lab');
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'demolish', hex: h, what: 'building' } }]);
    expect(w.map.hex.building[h]).toBe(buildingId('lab'));
  });
});
