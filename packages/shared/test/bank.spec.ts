import Decimal from 'decimal.js';
import { balanceBreak, findHeader, lineKeys, parseBankAmount, parseBankDate, parseCsv, readStatement, suggestMatches } from '../src';
import { rng } from './rng';

const HDFC = `HDFC BANK Ltd.
Statement of account
Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance
01/05/26,"NEFT CR-SHAH JEWELLERS, SURAT",N123456,01/05/26,,"1,18,000.00","6,18,000.00"
03/05/26,CHQ PAID-004417-GANESH,0000000000004417,03/05/26,"25,000.00",,"5,93,000.00"
03/05/26,CHARGES,,03/05/26,590.00,,"5,92,410.00"
,,,,,,
Total,,,,"25,590.00","1,18,000.00",`;
const SBI_NEWEST_FIRST = `Txn Date;Value Date;Description;Ref No./Cheque No.;Debit;Credit;Balance
03 May 2026;03 May 2026;BY CLEARING;77;;500.00;10,500.00 Cr
02 May 2026;02 May 2026;TO ATM;;1,000.00;;10,000.00 Cr
01 May 2026;01 May 2026;BY TRANSFER;;;11,000.00;11,000.00 Cr`;

describe('reading statements', () => {
  it('reads an HDFC export: headings found, Indian grouping, totals skipped', () => {
    const rows = parseCsv(HDFC), h = findHeader(rows)!;
    expect(h.row).toBe(2);
    const r = readStatement(rows, h.row, h.map);
    expect(r.errors).toEqual([]);
    expect(r.lines.map((l) => [l.date, l.amount, l.balance, l.ref])).toEqual([
      ['2026-05-01', '118000.00', '618000.00', 'N123456'], ['2026-05-03', '-25000.00', '593000.00', '0000000000004417'], ['2026-05-03', '-590.00', '592410.00', ''],
    ]);
    expect(r.lines[0].description).toBe('NEFT CR-SHAH JEWELLERS, SURAT');
  });
  it('turns round a newest-first file, checked by its balances', () => {
    const rows = parseCsv(SBI_NEWEST_FIRST), h = findHeader(rows)!;
    const r = readStatement(rows, h.row, h.map);
    expect(r.reversed).toBe(true);
    expect(r.lines.map((l) => l.amount)).toEqual(['11000.00', '-1000.00', '500.00']);
    expect(balanceBreak(r.lines)).toBe(-1);
  });
  it('refuses a file whose balances do not follow, which catches swapped columns', () => {
    const rows = parseCsv(HDFC), h = findHeader(rows)!;
    const r = readStatement(rows, h.row, { ...h.map, debit: h.map.credit, credit: h.map.debit });
    expect(r.errors[0]).toMatch(/^Row 5: the balance doesn't follow/);
  });
  it('reads one amount column with a Dr/Cr column', () => {
    const rows = parseCsv('Date\tParticulars\tAmount\tDr / Cr\n05-04-2026\tRent\t38000\tDR\n06-04-2026\tSale\t1500.5\tCR');
    const h = findHeader(rows)!;
    expect(readStatement(rows, h.row, h.map).lines.map((l) => l.amount)).toEqual(['-38000.00', '1500.50']);
  });
  it('dates: day first, many spellings, impossible dates refused', () => {
    expect(['05/04/2026', '5-4-26', '05.04.2026', '05 Apr 2026', '05-APR-26', '5 April 2026', '2026-04-05', '05/04/2026 14:22:01', '2026-04-05T10:00:00Z'].map(parseBankDate))
      .toEqual(Array(9).fill('2026-04-05'));
    expect(['31/02/2026', '13/13/2026', 'Total', '', '2026-4'].map(parseBankDate)).toEqual([null, null, null, null, null]);
  });
  it('amounts: grouping, brackets, signs and Dr/Cr', () => {
    expect(['1,23,456.78', '(500.00)', '-500', '500.00 Dr', '500.00Cr', '₹ 1,000', 'Rs.12.5', '0.00'].map((x) => parseBankAmount(x)!.toFixed(2)))
      .toEqual(['123456.78', '-500.00', '-500.00', '-500.00', '500.00', '1000.00', '12.50', '0.00']);
    expect(parseBankAmount('')).toBeNull();
    expect(parseBankAmount('-')).toBeNull();
    expect(() => parseBankAmount('12.345')).toThrow();
    expect(() => parseBankAmount('abc')).toThrow();
  });
  it('a line imported twice has the same key; two equal lines in one day stay two', () => {
    const l = { date: '2026-05-03', amount: '-590.00', ref: '', description: 'CHARGES', balance: null };
    expect(lineKeys([l, l])).toEqual(['2026-05-03|-590.00||CHARGES|#1', '2026-05-03|-590.00||CHARGES|#2']);
    expect(lineKeys([l, l])).toEqual(lineKeys([l, l]));
    expect(new Set(lineKeys([l, l])).size).toBe(2);
  });
});

describe('suggestMatches', () => {
  it('a cheque number beats the nearer date', () => {
    const s = suggestMatches(
      [{ id: 'L', date: '2026-05-10', amount: '-25000.00', ref: '000004417' }],
      [{ id: 'near', date: '2026-05-09', amount: '-25000', ref: '' }, { id: 'chq', date: '2026-05-01', amount: '-25000.00', ref: '4417' }],
    );
    expect(s).toEqual([{ lineId: 'L', entryId: 'chq', byRef: true, days: 9 }]);
  });
  it('two equally good candidates: no guess', () => {
    expect(suggestMatches([{ id: 'L', date: '2026-05-10', amount: '100' }], [{ id: 'a', date: '2026-05-08', amount: '100' }, { id: 'b', date: '2026-05-12', amount: '100' }])).toEqual([]);
  });
  it('monthly rent matches its own month; outside the date window nothing', () => {
    const e = ['04', '05', '06'].map((m) => ({ id: m, date: `2026-${m}-05`, amount: '-38000' }));
    const l = ['04', '05', '06'].map((m) => ({ id: 'L' + m, date: `2026-${m}-06`, amount: '-38000.00' }));
    expect(suggestMatches(l, e).map((x) => [x.lineId, x.entryId])).toEqual([['L04', '04'], ['L05', '05'], ['L06', '06']]);
    expect(suggestMatches([{ id: 'L', date: '2026-08-01', amount: '1' }], [{ id: 'e', date: '2026-05-01', amount: '1' }])).toEqual([]);
    expect(suggestMatches([{ id: 'L', date: '2026-05-01', amount: '1' }], [{ id: 'e', date: '2026-05-01', amount: '-1' }])).toEqual([]);
  });
  it('random: never the same line or entry twice, amounts always equal', () => {
    const r = rng(31);
    for (let n = 0; n < 300; n++) {
      const amt = () => r.pick(['100.00', '-100.00', '250.50', '-38000.00', '1.00']);
      const day = () => `2026-05-${String(r.int(1, 28)).padStart(2, '0')}`;
      const ls = Array.from({ length: r.int(0, 12) }, (_, i) => ({ id: 'l' + i, date: day(), amount: amt(), ref: r.pick(['', '4417', '12']) }));
      const es = Array.from({ length: r.int(0, 12) }, (_, i) => ({ id: 'e' + i, date: day(), amount: amt(), ref: r.pick(['', '4417']) }));
      const s = suggestMatches(ls, es);
      expect(new Set(s.map((x) => x.lineId)).size).toBe(s.length);
      expect(new Set(s.map((x) => x.entryId)).size).toBe(s.length);
      for (const x of s) expect(new Decimal(ls.find((l) => l.id === x.lineId)!.amount).eq(es.find((e) => e.id === x.entryId)!.amount)).toBe(true);
    }
  });
});
