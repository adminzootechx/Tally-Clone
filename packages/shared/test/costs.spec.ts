import Decimal from 'decimal.js';
import { costSplitGaps, mirrorEntries, rollUpCentres, toMoneyString } from '../src';
import { rng } from './rng';

describe('costSplitGaps', () => {
  it('passes a line split fully in each category it uses', () => {
    expect(costSplitGaps('-1000.00', [
      { categoryId: 'dept', amount: '600.00' }, { categoryId: 'dept', amount: '400.00' }, { categoryId: 'trip', amount: '1000.00' },
    ])).toEqual([]);
    expect(costSplitGaps('250.00', [])).toEqual([]);
  });
  it('names each category that is short or over', () => {
    expect(costSplitGaps('1000.00', [
      { categoryId: 'dept', amount: '600.00' }, { categoryId: 'trip', amount: '1000.01' }, { categoryId: 'ok', amount: '1000' },
    ])).toEqual([{ categoryId: 'dept', allocated: '600.00' }, { categoryId: 'trip', allocated: '1000.01' }]);
  });
  it('for random splits: exact ones pass, one paisa off fails', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed);
      const line = new Decimal(r.int(1, 99_999_999)).div(100);
      const parts: Decimal[] = [];
      let left = line;
      for (let k = r.int(1, 5); k > 1 && left.gt('0.01'); k--) {
        const p = left.times(r.int(1, 90)).div(100).toDecimalPlaces(2);
        if (p.isZero()) break;
        parts.push(p); left = left.minus(p);
      }
      parts.push(left);
      const allocs = parts.map((p) => ({ categoryId: 'c', amount: toMoneyString(p) }));
      const signed = toMoneyString(r.next() < 0.5 ? line.neg() : line);
      expect(costSplitGaps(signed, allocs)).toEqual([]);
      const off = allocs.map((a, i) => (i ? a : { ...a, amount: toMoneyString(new Decimal(a.amount).plus('0.01')) }));
      expect(costSplitGaps(signed, off)).toHaveLength(1);
    }
  });
});

describe('rollUpCentres', () => {
  it('adds each centre to every centre above it', () => {
    const centres = [
      { id: 'india', parentId: null }, { id: 'goa', parentId: 'india' }, { id: 'north-goa', parentId: 'goa' }, { id: 'kerala', parentId: 'india' }, { id: 'dubai', parentId: null },
    ];
    expect(rollUpCentres(centres, { 'north-goa': '100.00', goa: '-30.50', kerala: '20.00', dubai: '5.00' })).toEqual({
      india: '89.50', goa: '69.50', 'north-goa': '100.00', kerala: '20.00', dubai: '5.00',
    });
  });
  it('total of the roots equals the total of every own amount', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const r = rng(seed);
      const centres = Array.from({ length: r.int(1, 12) }, (_, i) => ({ id: `c${i}`, parentId: i && r.next() < 0.7 ? `c${r.int(0, i - 1)}` : null }));
      const own: Record<string, string> = {};
      for (const c of centres) if (r.next() < 0.8) own[c.id] = toMoneyString(new Decimal(r.int(-999999, 999999)).div(100));
      const out = rollUpCentres(centres, own);
      const roots = centres.filter((c) => !c.parentId).reduce((s, c) => s.plus(out[c.id]), new Decimal(0));
      const all = Object.values(own).reduce((s, v) => s.plus(v), new Decimal(0));
      expect(roots.eq(all)).toBe(true);
    }
  });
});

describe('mirrorEntries with cost allocations', () => {
  it('flips the allocations with the line', () => {
    expect(mirrorEntries([{ ledgerId: 'x', amount: '-10.00', bills: [], costs: [{ centreId: 'goa', amount: '-10.00' }] }]))
      .toEqual([{ ledgerId: 'x', amount: '10.00', bills: [], costs: [{ centreId: 'goa', amount: '10.00' }] }]);
  });
});
