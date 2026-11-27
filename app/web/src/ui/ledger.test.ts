import { describe, expect, it } from 'vitest';
import { isShort, netPerDay, RES_ORDER, sampleLedger, shortNum, signed } from './ledger';

describe('帳簿の見せ方', () => {
  it('資源は表の 12 種 (2b で光鉱)', () => {
    expect(RES_ORDER).toHaveLength(12);
    expect(RES_ORDER[0]).toBe('money');
  });
  it('数の短い形と増減', () => {
    expect(shortNum(9_876)).toBe('9,876');
    expect(shortNum(12_345)).toBe('1.23万');
    expect(shortNum(123_456)).toBe('12.3万');
    expect(shortNum(12_340_000)).toBe('1,234万');
    expect(signed(450)).toBe('+450');
    expect(signed(-30)).toBe('−30');
    expect(signed(0)).toBe('±0');
  });
  it('足りないもの: 電力は使う方が多いとき、ほかは残り 0 で減っているとき', () => {
    const l = sampleLedger(1, 0);
    expect(isShort('power', l.res.power)).toBe(true);
    expect(isShort('money', l.res.money)).toBe(false);
    expect(isShort('coal', { stock: 0, inPerDay: 0, outPerDay: 18 })).toBe(true);
    expect(netPerDay(l.res.money)).toBe(140);
  });
});
