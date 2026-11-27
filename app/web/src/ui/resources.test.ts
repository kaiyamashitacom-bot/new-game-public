// 資源の場所の数える関数 (11/13 00:4x ユーザーの頼み)
import { describe, expect, it } from 'vitest';
import { countByKind, depositKind, hexDistance, listDeposits, ownerText, type DepositCell } from './resources';

const cell = (hex: number, col: number, row: number, kind: number, owner: number, extra: Partial<DepositCell> = {}): DepositCell => ({
  hex,
  col,
  row,
  kind,
  amount: 1,
  owner,
  controller: owner,
  mined: false,
  ...extra,
});

describe('resources', () => {
  it('隠れた資源は光鉱だけ出す', () => {
    expect(depositKind(0)).toBe(0);
    expect(depositKind(1 | (2 << 3))).toBe(1);
    expect(depositKind(2 | 0x20)).toBe(0);
    expect(depositKind(6 | 0x20)).toBe(6);
  });

  it('マスの距離 (odd-r、列は 1 周する)', () => {
    expect(hexDistance(5, 5, 5, 5, 100)).toBe(0);
    expect(hexDistance(5, 5, 8, 5, 100)).toBe(3);
    expect(hexDistance(0, 4, 0, 6, 100)).toBe(2);
    expect(hexDistance(1, 0, 98, 0, 100)).toBe(3);
    expect(hexDistance(1, 0, 98, 0, 0)).toBe(97);
  });

  it('一覧: 首都から近い順・絞り・数', () => {
    const cs = [cell(1, 10, 0, 1, 1), cell(2, 3, 0, 2, 0), cell(3, 5, 0, 1, 2, { amount: 3 }), cell(4, 5, 0, 3, 0, { amount: 1 })];
    const all = listDeposits(cs, { kinds: new Set(), owners: new Set() }, 1, [0, 0], 0);
    expect(all.map((r) => r.hex)).toEqual([2, 3, 4, 1]);
    expect(all[0].who).toBe('free');
    const iron = listDeposits(cs, { kinds: new Set([1]), owners: new Set() }, 1, [0, 0], 0);
    expect(iron.map((r) => r.hex)).toEqual([3, 1]);
    const free = listDeposits(cs, { kinds: new Set(), owners: new Set(['free']) }, 1, [0, 0], 0);
    expect(free.map((r) => r.hex)).toEqual([2, 4]);
    const n = countByKind(cs, 1);
    expect(n[1]).toEqual({ self: 1, free: 0, other: 1 });
    expect(n[2].free).toBe(1);
    expect(n[6]).toEqual({ self: 0, free: 0, other: 0 });
  });

  it('誰の土地か: 空き地は部隊で取れる・占領中', () => {
    const name = (id: number) => `国${id}`;
    const [free, own, occ, other] = listDeposits(
      [cell(1, 1, 0, 1, 0), cell(2, 2, 0, 1, 1), cell(3, 3, 0, 1, 1, { controller: 4 }), cell(4, 4, 0, 1, 5)],
      { kinds: new Set(), owners: new Set() },
      1,
      [0, 0],
      0,
    );
    expect(ownerText(free, name)).toBe('空き地 — 部隊で取れる');
    expect(ownerText(own, name)).toBe('自国');
    expect(ownerText(occ, name)).toBe('自国 (国4が占領中)');
    expect(ownerText(other, name)).toBe('国5');
  });
});
