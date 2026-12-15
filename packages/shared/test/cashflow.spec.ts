import Decimal from 'decimal.js';
import { cashFlowLines, toMoneyString } from '../src';
import { rng } from './rng';

describe('cashFlowLines', () => {
  it('gives each other line the cash it brought in or took out', () => {
    expect(cashFlowLines([
      { ledgerId: 'bank', amount: '1000.00', cash: true }, { ledgerId: 'rent', amount: '200.00', cash: false }, { ledgerId: 'cust', amount: '-1200.00', cash: false },
    ])).toEqual([{ ledgerId: 'rent', amount: '-200.00' }, { ledgerId: 'cust', amount: '1200.00' }]);
  });
  it('ignores a voucher that never touches cash, and a contra between cash accounts', () => {
    expect(cashFlowLines([{ ledgerId: 'a', amount: '5.00', cash: false }, { ledgerId: 'b', amount: '-5.00', cash: false }])).toEqual([]);
    expect(cashFlowLines([{ ledgerId: 'cash', amount: '5.00', cash: true }, { ledgerId: 'bank', amount: '-5.00', cash: true }])).toEqual([]);
  });
  it('for any balanced voucher touching cash: the flows add up to the cash movement', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const r = rng(seed);
      const lines = Array.from({ length: r.int(1, 6) }, (_, i) => ({ ledgerId: `L${i}`, amount: toMoneyString(new Decimal(r.int(-999999, 999999) || 1).div(100)), cash: r.next() < 0.4 }));
      const rest = lines.reduce((s, l) => s.plus(l.amount), new Decimal(0)).neg();
      lines.push({ ledgerId: 'Z', amount: toMoneyString(rest.isZero() ? new Decimal('0.01') : rest), cash: r.next() < 0.5 });
      if (rest.isZero()) lines.push({ ledgerId: 'Y', amount: '-0.01', cash: false });
      const cash = lines.filter((l) => l.cash).reduce((s, l) => s.plus(l.amount), new Decimal(0));
      const flows = cashFlowLines(lines).reduce((s, l) => s.plus(l.amount), new Decimal(0));
      expect(flows.eq(lines.some((l) => l.cash) && lines.some((l) => !l.cash) ? cash : 0)).toBe(true);
    }
  });
});
