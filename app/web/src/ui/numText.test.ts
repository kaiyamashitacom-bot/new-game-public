// 大きな数の書き方 (11/16 ユーザーの一覧)
import { describe, expect, it } from 'vitest';
import { bigNum, signedNum } from './numText';
import { fmtMoney } from './market';
import { shortNum } from './ledger';

describe('bigNum', () => {
  it('1 万より小さいとそのまま (3 桁ごとに区切る)', () => {
    expect(bigNum(0)).toBe('0');
    expect(bigNum(950)).toBe('950');
    expect(bigNum(9_999)).toBe('9,999');
    expect(bigNum(9_999.4)).toBe('9,999');
  });
  it('万・億・兆 は上から 3 桁', () => {
    expect(bigNum(10_000)).toBe('1万');
    expect(bigNum(12_300)).toBe('1.23万');
    expect(bigNum(12_000)).toBe('1.2万');
    expect(bigNum(123_456)).toBe('12.3万');
    expect(bigNum(1_234_567)).toBe('123万');
    expect(bigNum(12_345_678)).toBe('1,234万');
    expect(bigNum(100_000_000)).toBe('1億');
    expect(bigNum(123_456_789)).toBe('1.23億');
    expect(bigNum(1_000_000_000_000)).toBe('1兆');
    expect(bigNum(4_560_000_000_000)).toBe('4.56兆');
  });
  it('端は切り捨てで、単位の境で 10,000万 にならない', () => {
    expect(bigNum(99_999_999)).toBe('9,999万');
    expect(bigNum(19_999)).toBe('1.99万');
  });
  it('負と増減', () => {
    expect(bigNum(-123_456_789)).toBe('−1.23億');
    expect(bigNum(-0.2)).toBe('0');
    expect(signedNum(45_000)).toBe('+4.5万');
    expect(signedNum(-30)).toBe('−30');
    expect(signedNum(0)).toBe('±0');
    expect(bigNum(NaN)).toBe('—');
  });
  it('お金・帳簿の数も同じ書き方', () => {
    expect(fmtMoney(24_600)).toBe('2.46万');
    expect(shortNum(320_000_000)).toBe('3.2億');
  });
});
