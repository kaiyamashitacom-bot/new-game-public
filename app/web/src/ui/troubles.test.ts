// 困ることの一覧 (11/16 ユーザーの一覧「大事なことを赤で」)
import { describe, expect, it } from 'vitest';
import { isBadFor, troublesOf } from './troubles';
import { sampleLedger } from './ledger';
import type { CountryView, LogView, UnitInfo } from '../worker/protocol';

const country = (id: number, extra: Partial<CountryView> = {}): CountryView => ({
  id,
  name: `国${id}`,
  color: 0,
  capital: 100 + id,
  capitalName: `都${id}`,
  isPlayer: id === 1,
  alive: true,
  atWarWith: [],
  capitalHeldSince: -1,
  protectedUntilTick: 0,
  ...extra,
});
const unit = (id: number, c: number, extra: Partial<UnitInfo> = {}) => ({ id, country: c, hex: 5, ...extra }) as UnitInfo;

describe('troubles', () => {
  it('記録: 自国にとって悪い知らせだけ', () => {
    expect(isBadFor({ kind: 'war', countries: [2, 1] }, 1)).toBe(true);
    expect(isBadFor({ kind: 'war', countries: [1, 2] }, 1)).toBe(false);
    expect(isBadFor({ kind: 'cityCaptured', countries: [2, 1] }, 1)).toBe(true);
    expect(isBadFor({ kind: 'cityCaptured', countries: [1, 2] }, 1)).toBe(false);
    expect(isBadFor({ kind: 'sunk', countries: [1] }, 1)).toBe(true);
    expect(isBadFor({ kind: 'sunk', countries: [3] }, 1)).toBe(false);
    expect(isBadFor({ kind: 'built', countries: [1] }, 1)).toBe(false);
  });

  it('何もなければ空', () => {
    const l = sampleLedger(1, 0);
    l.res.food = { stock: 5000, inPerDay: 100, outPerDay: 50 };
    l.res.manpower = { stock: 50_000, inPerDay: 0, outPerDay: 0 };
    l.debt = 0;
    l.army = undefined;
    expect(troublesOf({ player: 1, tick: 100, ledger: l, countries: [country(1), country(2)], units: [], log: [] })).toEqual([]);
  });

  it('首都・宣戦・部隊・借金・食料・兵員', () => {
    const l = sampleLedger(1, 0);
    l.debt = 200;
    l.debtCap = 100;
    l.army = undefined;
    l.res.food = { stock: 0, inPerDay: 10, outPerDay: 40 };
    l.res.manpower = { stock: 0, inPerDay: 0, outPerDay: 0 };
    const log: LogView[] = [
      { tick: 990, kind: 'war', text: '国2、国1に宣戦を布告。', hex: -1, countries: [2, 1] },
      { tick: 980, kind: 'war', text: '国1、国3に宣戦を布告。', hex: -1, countries: [1, 3] },
    ];
    const cs = [country(1, { capitalHeldSince: 980, atWarWith: [2, 3] }), country(2), country(3)];
    const units = [unit(7, 1, { unreached: true }), unit(8, 1, { halted: 'fuel' }), unit(9, 2, { unreached: true })];
    const ts = troublesOf({ player: 1, tick: 1000, ledger: l, countries: cs, units, log });
    expect(ts.map((t) => t.key)).toEqual(['capital', 'war2', 'cut', 'halted', 'debt', 'food', 'manpower']);
    expect(ts[0].text).toBe('首都が取られかけ あと 52 時間');
    expect(ts[0].act).toEqual({ kind: 'hex', hex: 101 });
    expect(ts[2].act).toEqual({ kind: 'units', ids: [7] });
    expect(ts.every((t) => t.level === 'now')).toBe(true);
  });

  it('このままだと困る (橙) は後ろ、30 日より前の宣戦は出さない', () => {
    const l = sampleLedger(1, 0);
    l.debt = 85;
    l.debtCap = 100;
    l.army = undefined;
    l.res.food = { stock: 100, inPerDay: 10, outPerDay: 20 };
    l.res.manpower = { stock: 50_000, inPerDay: 0, outPerDay: 0 };
    const log: LogView[] = [{ tick: 0, kind: 'war', text: '', hex: -1, countries: [2, 1] }];
    const ts = troublesOf({ player: 1, tick: 24 * 31, ledger: l, countries: [country(1, { atWarWith: [2] }), country(2)], units: [unit(7, 1, { unreached: true })], log });
    expect(ts.map((t) => [t.key, t.level])).toEqual([
      ['cut', 'now'],
      ['debt', 'soon'],
      ['food', 'soon'],
    ]);
    expect(ts[2].text).toBe('食料 あと 10 日');
  });
});
