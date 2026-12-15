import Decimal from 'decimal.js';
import { fxValue, mirrorEntries, parseRate, settleFx, toMoneyString } from '../src';
import { rng } from './rng';

describe('foreign currency', () => {
  it('values an amount at a rate, to the paisa', () => {
    expect(fxValue('1000.00', '82.5')).toBe('82500.00');
    expect(fxValue('0.33', '83.123456')).toBe('27.43');
  });
  it('reads rates of up to six decimals, above zero', () => {
    expect(parseRate('83.123456').toString()).toBe('83.123456');
    for (const bad of ['0', '-1', '1.1234567', 'abc', '', '1e2']) expect(() => parseRate(bad)).toThrow('Enter a rate');
  });
  it('relieves a bill at the rate it is carried at; the rest is the realised difference', () => {
    expect(settleFx({ fx: '1000.00', base: '80000.00' }, '1000.00', '82')).toEqual({ carried: '80000.00', value: '82000.00', difference: '2000.00' });
    expect(settleFx({ fx: '1000.00', base: '80000.00' }, '400.00', '79')).toEqual({ carried: '32000.00', value: '31600.00', difference: '-400.00' });
  });
  it('for any bill paid in parts: the base clears to zero with the currency, and value is carried plus difference', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const r = rng(seed);
      let fx = new Decimal(r.int(100, 9_999_999)).div(100);
      let base = new Decimal(fxValue(toMoneyString(fx), (r.int(1_000_000, 150_000_000) / 1e6).toFixed(6)));
      while (fx.gt(0)) {
        const part = r.next() < 0.4 ? fx : Decimal.min(fx, fx.times(r.int(1, 99)).div(100).toDecimalPlaces(2).plus('0.01'));
        const s = settleFx({ fx: toMoneyString(fx), base: toMoneyString(base) }, toMoneyString(part), (r.int(1_000_000, 150_000_000) / 1e6).toFixed(6));
        expect(new Decimal(s.carried).plus(s.difference).eq(s.value)).toBe(true);
        expect(new Decimal(s.carried).lte(base)).toBe(true);
        fx = fx.minus(part); base = base.minus(s.carried);
      }
      expect(base.isZero()).toBe(true);
    }
  });
  it('a reversal flips the foreign amounts too', () => {
    expect(mirrorEntries([{ amount: '80.00', fx_amount: '1.00', bills: [{ amount: '80.00', fx_amount: '1.00' }] }, { amount: '-80.00', fx_amount: null, bills: [] }]))
      .toEqual([{ amount: '-80.00', fx_amount: '-1.00', bills: [{ amount: '-80.00', fx_amount: '-1.00' }] }, { amount: '80.00', fx_amount: null, bills: [] }]);
  });
});
