import Decimal from 'decimal.js';
import { amountInWords, computeInvoice, hsnSummary } from '../src';
import { rng } from './rng';

const ONES: Record<string, number> = Object.fromEntries(
  'Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen'.split(' ').map((w, i) => [w, i]));
'Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety'.split(' ').forEach((w, i) => (ONES[w] = (i + 2) * 10));
const SCALE: Record<string, bigint> = { Thousand: 1000n, Lakh: 100000n, Crore: 10000000n };

/** Reads the words back into a whole number. */
function read(words: string): bigint {
  const parts = words.split(' ').filter((w) => w !== 'and');
  const at = parts.lastIndexOf('Crore');
  if (at >= 0) return read(parts.slice(0, at).join(' ')) * SCALE.Crore + (at + 1 < parts.length ? read(parts.slice(at + 1).join(' ')) : 0n);
  let total = 0n, run = 0n;
  for (const w of parts) {
    if (w === 'Hundred') run *= 100n;
    else if (w in SCALE) { total += run * SCALE[w]; run = 0n; } else { expect(ONES).toHaveProperty(w); run += BigInt(ONES[w]); }
  }
  return total + run;
}

describe('amountInWords', () => {
  it('writes rupees the Indian way', () => {
    expect(amountInWords('118000.00')).toBe('Rupees One Lakh Eighteen Thousand Only');
    expect(amountInWords('25000000.50')).toBe('Rupees Two Crore Fifty Lakh and Fifty Paise Only');
    expect(amountInWords('101.05')).toBe('Rupees One Hundred One and Five Paise Only');
    expect(amountInWords('0.00')).toBe('Rupees Zero Only');
    expect(amountInWords('0.75')).toBe('Rupees Zero and Seventy Five Paise Only');
    expect(amountInWords('123456789012.00')).toBe('Rupees Twelve Thousand Three Hundred Forty Five Crore Sixty Seven Lakh Eighty Nine Thousand Twelve Only');
  });
  it('refuses a negative or malformed amount', () => {
    expect(() => amountInWords('-1.00')).toThrow();
    expect(() => amountInWords('1,000')).toThrow();
  });
  it('can always be read back', () => {
    const r = rng(11);
    for (let i = 0; i < 3000; i++) {
      const rupees = BigInt(r.int(0, 10 ** r.int(1, 8))) * (r.next() < 0.2 ? 10000000n : 1n), paise = r.int(0, 99);
      const w = amountInWords(`${rupees}.${String(paise).padStart(2, '0')}`);
      const m = /^Rupees (.*?)(?: and ([A-Za-z ]+) Paise)? Only$/.exec(w)!;
      expect(read(m[1])).toBe(rupees);
      expect(m[2] ? read(m[2]) : 0n).toBe(BigInt(paise));
    }
  });
});

describe('hsnSummary', () => {
  it('adds up lines of the same HSN and rate, and keeps rates apart', () => {
    const row = { cgst: '9.00', sgst: '9.00', igst: '0.00', cess: '0.00' };
    expect(hsnSummary([
      { ...row, hsn: '7108', gstRate: '18.000000', taxable: '100.00' },
      { ...row, hsn: '7108', gstRate: '18', taxable: '100.00' },
      { ...row, hsn: '7108', gstRate: '3', taxable: '10.00' },
      { ...row, hsn: null, gstRate: '18', taxable: '1.00' },
    ])).toEqual([
      { hsn: '7108', gstRate: '18', taxable: '200.00', cgst: '18.00', sgst: '18.00', igst: '0.00', cess: '0.00' },
      { hsn: '7108', gstRate: '3', taxable: '10.00', cgst: '9.00', sgst: '9.00', igst: '0.00', cess: '0.00' },
      { hsn: '', gstRate: '18', taxable: '1.00', cgst: '9.00', sgst: '9.00', igst: '0.00', cess: '0.00' },
    ]);
  });
  it('always totals to the invoice', () => {
    const r = rng(5);
    for (let n = 0; n < 300; n++) {
      const input = Array.from({ length: r.int(1, 12) }, () => ({ amount: (r.int(1, 999999) / 100).toFixed(2), gstRate: r.pick(['0', '3', '5', '18']), cessRate: r.pick(['0', '1']), hsn: r.pick(['1001', '2002', '']) }));
      const calc = computeInvoice({ interState: r.next() < 0.5, lines: input });
      const rows = hsnSummary(calc.lines.map((l, i) => ({ ...l, hsn: input[i].hsn, gstRate: input[i].gstRate })));
      for (const k of ['taxable', 'cgst', 'sgst', 'igst', 'cess'] as const) {
        expect(rows.reduce((s, x) => s.plus(x[k]), new Decimal(0)).toFixed(2)).toBe(calc.totals[k]);
      }
    }
  });
});
