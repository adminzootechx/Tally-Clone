import Decimal from 'decimal.js';
import { depreciationTo, toMoneyString } from '../src';
import { rng } from './rng';

const slm = { cost: '120000.00', salvage: '0.00', purchaseDate: '2026-04-01', method: 'slm' as const, lifeMonths: 60, ratePct: '0' };

describe('depreciationTo', () => {
  it('straight line: an even share of cost less salvage over the life, never more', () => {
    expect(depreciationTo(slm, '2026-03-31')).toBe('0.00');
    expect(depreciationTo(slm, '2027-03-31')).toBe('24000.00');
    expect(depreciationTo(slm, '2031-03-31')).toBe('120000.00');
    expect(depreciationTo(slm, '2040-01-01')).toBe('120000.00');
    expect(depreciationTo({ ...slm, salvage: '20000.00' }, '2031-03-31')).toBe('100000.00');
  });
  it('written-down value: the rate on what is left each year, down to salvage', () => {
    const wdv = { ...slm, method: 'wdv' as const, ratePct: '15', lifeMonths: 0 };
    expect(depreciationTo(wdv, '2027-03-31')).toBe('18000.00');
    expect(depreciationTo(wdv, '2028-03-31')).toBe('33300.00');
    expect(depreciationTo({ ...wdv, salvage: '119000.00' }, '2030-01-01')).toBe('1000.00');
  });
  it('for any asset: starts at zero, never goes down, never passes cost less salvage', () => {
    for (let seed = 1; seed <= 150; seed++) {
      const r = rng(seed);
      const cost = new Decimal(r.int(100, 99999999)).div(100), salvage = cost.times(r.int(0, 30)).div(100).toDecimalPlaces(2);
      const a = { cost: toMoneyString(cost), salvage: toMoneyString(salvage), purchaseDate: `2026-0${r.int(1, 9)}-1${r.int(0, 9)}`,
        method: r.pick(['slm', 'wdv'] as const), lifeMonths: r.int(1, 240), ratePct: String(r.int(1, 60)) };
      let prev = new Decimal(0);
      for (let y = 2025; y <= 2050; y++) for (const md of ['-03-31', '-09-30']) {
        const v = new Decimal(depreciationTo(a, `${y}${md}`));
        expect(v.gte(prev)).toBe(true);
        expect(v.lte(cost.minus(salvage))).toBe(true);
        prev = v;
      }
    }
  });
});
