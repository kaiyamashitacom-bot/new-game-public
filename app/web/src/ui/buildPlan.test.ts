// 建築のメニューの 1 マスの建物の見積もり (マスごとの確かめを足す)
import { describe, expect, it } from 'vitest';
import { MENU_BUILDINGS, MENU_FORTS, buildingPlan, type HexCheck } from './buildPlan';

const ok: HexCheck = { ok: true, cost: { money: 100, iron: 10 }, days: 20 };
const no = (reason: string): HexCheck => ({ ok: false, reason, cost: {}, days: 0 });

describe('建築のメニュー', () => {
  it('置けるマスだけ数えて足す・置けないマスは理由つきで飛ばす', () => {
    const checks = new Map<number, HexCheck>([
      [1, ok],
      [2, ok],
      [3, no('自国の土地ではない')],
      [4, no('このマスにはもう建物がある')],
    ]);
    const p = buildingPlan('civFactory', [1, 2, 2, 3, 4], (h) => checks.get(h), 'normal');
    expect(p.count).toBe(2);
    expect(p.hexes).toEqual([1, 2, 3, 4]);
    expect(p.bad).toEqual([3, 4]);
    expect(p.cost).toEqual({ money: 200, iron: 20 });
    expect(p.days).toBe(20);
    expect(p.reason).toMatch(/など \(2 マスは飛ばす\)/);
    expect(p.ok).toBe(true);
  });

  it('答えを待っているマスがあれば「調べている」で、まだ建てられない', () => {
    const p = buildingPlan('civFactory', [1, 9], (h) => (h === 1 ? ok : undefined), 'normal');
    expect(p.ok).toBe(false);
    expect(p.reason).toBe('調べている…');
  });

  it('急ぎは費用 ×1.6・日数 ×0.6 (buildings.json の pace)', () => {
    const p = buildingPlan('civFactory', [1], () => ok, 'rush');
    expect(p.cost.money).toBeCloseTo(160);
    expect(p.days).toBe(12);
  });

  it('一覧は 1 マスの物だけ (大要塞・城門・小さな造船所は出さない)', () => {
    expect(MENU_FORTS.map((f) => f.key)).not.toContain('fortress');
    expect(MENU_FORTS.map((f) => f.key)).not.toContain('gate');
    expect(MENU_BUILDINGS.map((b) => b.key)).not.toContain('smallShipyard');
    expect(MENU_BUILDINGS.every((b) => b.shape === 'single')).toBe(true);
  });
});
