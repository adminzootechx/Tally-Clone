import Decimal from 'decimal.js';
import { mirrorEntries, parseMoney, toMoneyString } from '../src';
import { rng } from './rng';

type E = { ledgerId: string; amount: string; bills: { billName: string; amount: string }[] };

const sum = (xs: string[]) => xs.reduce((s, x) => s.plus(parseMoney(x)), new Decimal(0));

/** A balanced voucher: random lines, the last one balances the rest; some lines carry bills that add up to them. */
function voucher(seed: number): E[] {
  const r = rng(seed);
  const n = r.int(1, 6);
  const lines: E[] = [];
  for (let i = 0; i < n; i++) {
    const a = new Decimal(r.int(1, 9_999_999)).div(100).times(r.next() < 0.5 ? -1 : 1);
    lines.push({ ledgerId: `L${r.int(1, 4)}`, amount: toMoneyString(a), bills: [] });
  }
  const rest = sum(lines.map((l) => l.amount)).neg();
  lines.push({ ledgerId: 'L9', amount: toMoneyString(rest.isZero() ? new Decimal('0.01') : rest), bills: [] });
  if (rest.isZero()) lines.push({ ledgerId: 'L8', amount: '-0.01', bills: [] });
  for (const l of lines) {
    if (r.next() < 0.5) continue;
    const a = parseMoney(l.amount), part = a.times(r.int(1, 99)).div(100).toDecimalPlaces(2);
    l.bills = [{ billName: 'B1', amount: toMoneyString(part) }, { billName: 'B2', amount: toMoneyString(a.minus(part)) }];
  }
  return lines;
}

describe('mirrorEntries', () => {
  it('flips Dr to Cr and keeps everything else', () => {
    const out = mirrorEntries([
      { ledgerId: 'rent', amount: '1200.00', narration: 'Oct', bills: [] },
      { ledgerId: 'bank', amount: '-1200.00', bills: [{ billName: 'R1', amount: '-1200.00', kind: 'new_ref' }] },
    ]);
    expect(out).toEqual([
      { ledgerId: 'rent', amount: '-1200.00', narration: 'Oct', bills: [] },
      { ledgerId: 'bank', amount: '1200.00', bills: [{ billName: 'R1', amount: '1200.00', kind: 'new_ref' }] },
    ]);
  });

  it('for any balanced voucher: still balanced, every ledger and bill nets to zero, twice is the original', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const v = voucher(seed), m = mirrorEntries(v);
      expect(sum(m.map((l) => l.amount)).isZero()).toBe(true);
      for (const id of new Set(v.map((l) => l.ledgerId))) {
        const net = sum([...v, ...m].filter((l) => l.ledgerId === id).map((l) => l.amount));
        expect(net.isZero()).toBe(true);
      }
      const bills = [...v, ...m].flatMap((l) => l.bills.map((b) => `${l.ledgerId}|${b.billName}|${b.amount}`));
      for (const l of v) for (const b of l.bills) {
        const net = sum([...v, ...m].filter((x) => x.ledgerId === l.ledgerId)
          .flatMap((x) => x.bills.filter((y) => y.billName === b.billName).map((y) => y.amount)));
        expect(net.isZero()).toBe(true);
      }
      expect(bills.length).toBe(2 * v.reduce((s, l) => s + l.bills.length, 0));
      expect(mirrorEntries(m)).toEqual(v);
    }
  });

  it('refuses a malformed amount', () => {
    expect(() => mirrorEntries([{ ledgerId: 'x', amount: '1.234', bills: [] }])).toThrow('Enter an amount');
  });
});
