import Decimal from 'decimal.js';
import { computeInvoice, computeTds, gstSetOff, Heads, standardGstRates } from '../src';
import { rng } from './rng';

const D = (s: string) => new Decimal(s);
const add = (...xs: string[]) => xs.reduce((a, b) => a.plus(b), new Decimal(0));

describe('computeInvoice', () => {
  it('splits tax equally inside a state', () => {
    const r = computeInvoice({ interState: false, lines: [{ qty: '100', rate: '1000', gstRate: '18' }] });
    expect(r.totals).toEqual({
      taxable: '100000.00', cgst: '9000.00', sgst: '9000.00', igst: '0.00', cess: '0.00', tax: '18000.00', roundOff: '0.00', grandTotal: '118000.00',
    });
  });
  it('charges IGST across states', () => {
    const r = computeInvoice({ interState: true, lines: [{ qty: '40', rate: '2500', gstRate: '18' }] });
    expect(r.totals).toMatchObject({ igst: '18000.00', cgst: '0.00', sgst: '0.00', grandTotal: '118000.00' });
  });
  it('rounds each tax half-up per line, so half a paisa goes up', () => {
    // 33.00 x 2.5% = 0.825 (banker's rounding would give 0.82); 33.30 gives 0.8325; 33.40 gives 0.835
    expect(computeInvoice({ interState: false, lines: [{ amount: '33.00', gstRate: '5' }] }).lines[0].cgst).toBe('0.83');
    expect(computeInvoice({ interState: false, lines: [{ amount: '33.30', gstRate: '5' }] }).lines[0].cgst).toBe('0.83');
    expect(computeInvoice({ interState: false, lines: [{ amount: '33.40', gstRate: '5' }] }).lines[0].cgst).toBe('0.84');
  });
  it('handles jewellery rates: 3% and 0.25%', () => {
    // 10.125 x 9876.54 = 99999.9675
    expect(computeInvoice({ interState: false, lines: [{ qty: '10.125', rate: '9876.54', gstRate: '3' }] }).totals)
      .toMatchObject({ taxable: '99999.97', cgst: '1500.00', sgst: '1500.00', grandTotal: '102999.97' });
    expect(computeInvoice({ interState: false, lines: [{ amount: '100000', gstRate: '0.25' }] }).totals)
      .toMatchObject({ cgst: '125.00', sgst: '125.00' });
  });
  it('applies percentage and amount discounts before tax', () => {
    expect(computeInvoice({ interState: true, lines: [{ qty: '3', rate: '333.33', discountPct: '10', gstRate: '18' }] }).lines[0])
      .toEqual({ gross: '999.99', discount: '100.00', taxable: '899.99', cgst: '0.00', sgst: '0.00', igst: '162.00', cess: '0.00', total: '1061.99' });
    expect(computeInvoice({ interState: true, lines: [{ amount: '1000', discountAmount: '50', gstRate: '18' }] }).lines[0].taxable).toBe('950.00');
  });
  it('rounds to the rupee on request and reports the difference', () => {
    expect(computeInvoice({ interState: true, roundToRupee: true, lines: [{ amount: '899.99', gstRate: '18' }] }).totals)
      .toMatchObject({ grandTotal: '1062.00', roundOff: '0.01' });
    expect(computeInvoice({ interState: true, roundToRupee: true, lines: [{ amount: '100.40', gstRate: '0' }] }).totals)
      .toMatchObject({ grandTotal: '100.00', roundOff: '-0.40' });
  });
  it('an inclusive price costs the buyer exactly that price', () => {
    const r = computeInvoice({ interState: false, lines: [{ amount: '100', gstRate: '18', taxInclusive: true }] });
    expect(r.lines[0]).toMatchObject({ taxable: '84.75', cgst: '7.63', sgst: '7.63' });
    expect(r.totals).toMatchObject({ roundOff: '-0.01', grandTotal: '100.00' });
  });
  it('charges cess on the taxable value', () => {
    expect(computeInvoice({ interState: false, lines: [{ amount: '1000', gstRate: '28', cessRate: '12' }] }).totals)
      .toMatchObject({ cgst: '140.00', sgst: '140.00', cess: '120.00', grandTotal: '1400.00' });
  });
  it('reverse charge: tax is reported but not payable to the party', () => {
    expect(computeInvoice({ interState: false, reverseCharge: true, lines: [{ amount: '1000', gstRate: '5' }] }).totals)
      .toMatchObject({ cgst: '25.00', sgst: '25.00', tax: '50.00', grandTotal: '1000.00', roundOff: '0.00' });
  });
  it('refuses bad numbers', () => {
    const one = (l: object) => () => computeInvoice({ interState: true, lines: [{ gstRate: '18', ...l } as any] });
    expect(one({ amount: '-1' })).toThrow();
    expect(one({ amount: '10', discountAmount: '11' })).toThrow();
    expect(one({ amount: '10', discountPct: '5', discountAmount: '1' })).toThrow();
    expect(one({ amount: '10', gstRate: '101' })).toThrow();
    expect(one({ amount: 10 })).toThrow();
    expect(() => computeInvoice({ interState: true, lines: [] })).toThrow();
  });
  it('always adds up (4,000 random invoices)', () => {
    const r = rng(20261125);
    for (let n = 0; n < 4000; n++) {
      const interState = r.next() < 0.5, reverseCharge = r.next() < 0.15, roundToRupee = r.next() < 0.5;
      const lines = Array.from({ length: r.int(1, 8) }, () => ({
        qty: (r.int(1, 999999) / 1000).toFixed(3), rate: (r.int(1, 9999999) / 100).toFixed(2),
        gstRate: r.pick(['0', '0.25', '1.5', '3', '5', '12', '18', '28', '40']), cessRate: r.pick(['', '', '1', '12.5']),
        taxInclusive: r.next() < 0.3, discountPct: r.pick(['', '', '2.5', '10', '33.3333']),
      }));
      const c = computeInvoice({ interState, reverseCharge, roundToRupee, lines });
      const t = c.totals;
      for (const k of ['taxable', 'cgst', 'sgst', 'igst', 'cess'] as const) expect(add(...c.lines.map((l) => l[k])).toFixed(2)).toBe(t[k]);
      for (const [i, l] of c.lines.entries()) {
        expect(l.cgst).toBe(l.sgst);
        expect(add(l.taxable, l.cgst, l.sgst, l.igst, l.cess).toFixed(2)).toBe(l.total);
        expect(D(l.taxable).times(lines[i].gstRate).div(100).minus(add(l.cgst, l.sgst, l.igst)).abs().lte('0.01')).toBe(true);
      }
      expect(add(t.taxable, reverseCharge ? '0' : t.tax, t.roundOff).toFixed(2)).toBe(t.grandTotal);
      expect(add(t.cgst, t.sgst, t.igst, t.cess).toFixed(2)).toBe(t.tax);
      expect(D(t.roundOff).abs().lte(D('0.5').plus(D('0.02').times(lines.length)))).toBe(true);
      if (roundToRupee) expect(D(t.grandTotal).isInteger()).toBe(true);
    }
  });
});

describe('computeTds', () => {
  it('rounds to the nearest rupee', () => {
    expect(computeTds('10000', '2')).toBe('200.00');
    expect(computeTds('12345.00', '1')).toBe('123.00');
    expect(computeTds('12350.00', '1')).toBe('124.00');
    expect(computeTds('12250.00', '1')).toBe('123.00'); // half goes up, not to even
    expect(computeInvoice({ interState: true, roundToRupee: true, lines: [{ amount: '100.50', gstRate: '0' }] }).totals.grandTotal).toBe('101.00');
    expect(computeTds('100', '0')).toBe('0.00');
  });
});

describe('gstSetOff', () => {
  const H = (igst: number, cgst: number, sgst: number, cess = 0): Heads => ({ igst: `${igst}`, cgst: `${cgst}`, sgst: `${sgst}`, cess: `${cess}` });
  it('worked example: IGST paid by CGST, then SGST', () => {
    const r = gstSetOff(H(18000, 0, 0), H(0, 9900, 9900));
    expect(r.used.cgst.igst).toBe('9900.00');
    expect(r.used.sgst.igst).toBe('8100.00');
    expect(r.creditLeft).toEqual({ igst: '0.00', cgst: '0.00', sgst: '1800.00', cess: '0.00' });
    expect(r.cash).toEqual({ igst: '0.00', cgst: '0.00', sgst: '0.00', cess: '0.00' });
  });
  it('splits IGST credit to where cash would otherwise be needed', () => {
    const r = gstSetOff(H(1000, 300, 300), H(1300, 300, 0));
    expect(r.used.igst).toEqual({ igst: '1000.00', cgst: '0.00', sgst: '300.00' });
    expect(r.cash).toEqual({ igst: '0.00', cgst: '0.00', sgst: '0.00', cess: '0.00' });
    expect(r.creditLeft.igst).toBe('0.00');
  });
  it('never crosses CGST and SGST, and keeps cess apart', () => {
    const r = gstSetOff(H(0, 100, 0, 50), H(0, 0, 500, 20));
    expect(r.cash).toEqual({ igst: '0.00', cgst: '100.00', sgst: '0.00', cess: '30.00' });
    expect(r.creditLeft.sgst).toBe('500.00');
  });
  it('refuses negative figures', () => expect(() => gstSetOff(H(-1, 0, 0), H(0, 0, 0))).toThrow());
  it('needs the least cash possible and conserves every rupee (brute force, 15,625 cases)', () => {
    const v = [0, 1, 2, 4, 7];
    for (const li of v) for (const lc of v) for (const ls of v) for (const ci of v) for (const cc of v) for (const cs of v) {
      const r = gstSetOff(H(li, lc, ls), H(ci, cc, cs));
      const same = (a: number, b: number, what: string) => {
        if (a !== b) throw new Error(`${what}: ${a} is not ${b} for ${JSON.stringify({ li, lc, ls, ci, cc, cs })}`);
      };
      const ii = Math.min(li, ci), left = ci - ii;
      let best = Infinity;
      for (let toC = 0; toC <= Math.min(left, lc); toC++) {
        const toS = Math.min(left - toC, ls);
        if (toC + toS < Math.min(left, lc + ls)) continue; // IGST credit must be exhausted first
        const restI = li - ii, c = lc - toC, s = ls - toS;
        best = Math.min(best, Math.max(0, c - cc) + Math.max(0, s - cs) + Math.max(0, restI - Math.max(0, cc - c) - Math.max(0, cs - s)));
      }
      same(+r.cash.igst + +r.cash.cgst + +r.cash.sgst, best, 'least cash');
      const u = r.used;
      same(+u.igst.igst + +u.cgst.igst + +u.sgst.igst + +r.cash.igst, li, 'IGST paid');
      same(+u.igst.cgst + +u.cgst.cgst + +r.cash.cgst, lc, 'CGST paid');
      same(+u.igst.sgst + +u.sgst.sgst + +r.cash.sgst, ls, 'SGST paid');
      same(+u.igst.igst + +u.igst.cgst + +u.igst.sgst + +r.creditLeft.igst, ci, 'IGST credit');
      same(+u.cgst.cgst + +u.cgst.igst + +r.creditLeft.cgst, cc, 'CGST credit');
      same(+u.sgst.sgst + +u.sgst.igst + +r.creditLeft.sgst, cs, 'SGST credit');
      if (+u.sgst.igst > 0) same(+r.creditLeft.cgst, 0, 'CGST credit first on IGST');
      if (+u.cgst.cgst + +u.cgst.igst + +u.sgst.sgst + +u.sgst.igst > 0) same(+r.creditLeft.igst, 0, 'IGST credit first');
    }
  });
});

it('standard rates change on 22 Sep 2025', () => {
  expect(standardGstRates('2025-09-21')).toContain('12');
  expect(standardGstRates('2025-09-22')).not.toContain('12');
  expect(standardGstRates('2026-11-25')).toContain('40');
});
