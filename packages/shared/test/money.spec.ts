import Decimal from 'decimal.js';
import { parseMoney, toMoneyString, formatINR, splitDrCr, fromDrCr } from '../src';

const code = (f: () => unknown) => { try { f(); } catch (e: any) { return e.code; } };

describe('money', () => {
  it('formatINR', () => {
    expect(formatINR('12480500')).toBe('₹1,24,80,500.00');
    expect(formatINR('-64210.5')).toBe('-₹64,210.50');
    expect(formatINR('9900000', { abbr: 'L' })).toBe('₹99.0 L');
    expect(formatINR('12000000', { abbr: 'Cr' })).toBe('₹1.2 Cr');
    expect(formatINR(new Decimal('999.5'))).toBe('₹999.50');
  });
  it('toMoneyString rounds half-up', () => {
    expect(toMoneyString(new Decimal('0.005'))).toBe('0.01');
    expect(toMoneyString(new Decimal('3'))).toBe('3.00');
  });
  it('parseMoney validates', () => {
    expect(parseMoney('-12.5').toString()).toBe('-12.5');
    for (const bad of ['1.234', '', 'abc', '1e3', '.5', '12345678901234567'])
      expect(code(() => parseMoney(bad))).toBe('INVALID_AMOUNT');
  });
  it('splitDrCr / fromDrCr', () => {
    expect(splitDrCr('-50.00')).toEqual({ dr: '', cr: '50.00' });
    expect(splitDrCr('50')).toEqual({ dr: '50.00', cr: '' });
    expect(fromDrCr('50.00', '').toString()).toBe('50');
    expect(fromDrCr(undefined, '50.00').toString()).toBe('-50');
    expect(code(() => fromDrCr('1', '2'))).toBe('INVALID_AMOUNT');
    expect(code(() => fromDrCr('', ''))).toBe('INVALID_AMOUNT');
    expect(code(() => fromDrCr())).toBe('INVALID_AMOUNT');
  });
});
