import Decimal from 'decimal.js';
import { NegativeStockError, StockEvent, valueStock } from '../src';
import { rng } from './rng';

describe('valueStock', () => {
  it('worked example: landed cost, job work, sale', () => {
    const v = valueStock([
      { id: '1', type: 'in', item: 'RM', qty: '100', value: '100000' },
      { id: '2', type: 'cost', item: 'RM', forQty: '100', value: '2000' },
      { id: '3', type: 'convert', consume: [{ item: 'RM', qty: '60' }], produce: [{ item: 'FG', qty: '50' }], addCost: '10000' },
      { id: '4', type: 'out', item: 'FG', qty: '40' },
    ]);
    expect(v.items.get('RM')).toEqual({ qty: '40', value: '40800.00', rate: '1020' });
    expect(v.items.get('FG')).toEqual({ qty: '10', value: '14240.00', rate: '1424' });
    expect(v.total).toBe('55040.00');
    expect(v.moves.find((m) => m.event === '4')!.value).toBe('56960.00');
  });
  it('moving average blends receipts', () => {
    const v = valueStock([
      { id: 'a', type: 'in', item: 'X', qty: '10', value: '100' }, { id: 'b', type: 'in', item: 'X', qty: '10', value: '200' },
      { id: 'c', type: 'out', item: 'X', qty: '5' },
    ]);
    expect(v.moves[2].value).toBe('75.00');
    expect(v.total).toBe('225.00');
  });
  it('FIFO issues the oldest first', () => {
    const v = valueStock([
      { id: 'a', type: 'in', item: 'X', qty: '10', value: '100' }, { id: 'b', type: 'in', item: 'X', qty: '10', value: '200' },
      { id: 'c', type: 'out', item: 'X', qty: '15' },
    ], () => 'fifo');
    expect(v.moves[2].value).toBe('200.00');
    expect(v.total).toBe('100.00');
  });
  it('leaves no paisa behind when stock runs out (100 for 3)', () => {
    const v = valueStock([
      { id: 'a', type: 'in', item: 'X', qty: '3', value: '100' },
      ...['b', 'c', 'd'].map((id): StockEvent => ({ id, type: 'out', item: 'X', qty: '1' })),
    ]);
    expect(v.moves.slice(1).map((m) => m.value)).toEqual(['33.33', '33.34', '33.33']);
    expect(v.total).toBe('0.00');
  });
  it('a full return brings back exactly what the issue cost', () => {
    const v = valueStock([
      { id: 'a', type: 'in', item: 'X', qty: '3', value: '100' }, { id: 'b', type: 'out', item: 'X', qty: '1' },
      { id: 'c', type: 'in', item: 'X', qty: '1', value: '900' }, { id: 'd', type: 'return', item: 'X', qty: '1', of: 'b' },
    ]);
    expect(v.moves[3].value).toBe('33.33');
  });
  it('late landed cost skips goods already issued', () => {
    const v = valueStock([
      { id: 'a', type: 'in', item: 'X', qty: '10', value: '100' }, { id: 'b', type: 'out', item: 'X', qty: '4' },
      { id: 'c', type: 'cost', item: 'X', forQty: '10', value: '50' },
    ]);
    expect(v.total).toBe('90.00');
    expect(v.unabsorbed).toBe('20.00');
  });
  it('shares cost over several outputs without losing a paisa', () => {
    const v = valueStock([
      { id: 'a', type: 'in', item: 'X', qty: '1', value: '100' },
      { id: 'b', type: 'convert', consume: [{ item: 'X', qty: '1' }], produce: [{ item: 'P', qty: '1' }, { item: 'Q', qty: '1' }, { item: 'R', qty: '1' }], addCost: '0' },
    ]);
    expect([...'PQR'].map((i) => v.items.get(i)!.value)).toEqual(['33.33', '33.33', '33.34']);
  });
  it('refuses to go below zero', () => {
    expect(() => valueStock([{ id: 'a', type: 'out', item: 'X', qty: '1' }])).toThrow(NegativeStockError);
  });

  it.each(['average', 'fifo'] as const)('%s: value in - value out = value left, 600 random histories', (m) => {
    const r = rng(m === 'fifo' ? 7 : 99);
    const sum = (xs: { value: string }[]) => xs.reduce((a, x) => a.plus(x.value), new Decimal(0));
    for (let n = 0; n < 600; n++) {
      const ev: StockEvent[] = [];
      const have: Record<string, Decimal> = { A: new Decimal(0), B: new Decimal(0) };
      const outs: string[] = [];
      let added = new Decimal(0);
      for (let k = 0; k < 25; k++) {
        const item = r.pick(['A', 'B']);
        const id = `${k}`, q = (r.int(1, 50000) / 1000).toFixed(3), val = (r.int(0, 999999) / 100).toFixed(2);
        const t = r.int(0, 4);
        if (t === 1 && have[item].gt(0)) {
          const x = r.next() < 0.3 ? have[item] : Decimal.min(have[item], q);
          ev.push({ id, type: 'out', item, qty: x.toString() });
          have[item] = have[item].minus(x);
          outs.push(id);
        } else if (t === 2 && have.A.gt(0)) {
          const x = Decimal.min(have.A, q);
          ev.push({ id, type: 'convert', consume: [{ item: 'A', qty: x.toString() }], produce: [{ item: 'B', qty: q }], addCost: val });
          have.A = have.A.minus(x);
          have.B = have.B.plus(q);
          added = added.plus(val);
        } else if (t === 3) {
          ev.push({ id, type: 'cost', item, forQty: q, value: val });
          added = added.plus(val);
        } else if (t === 4 && outs.length) {
          ev.push({ id, type: 'return', item, qty: q, of: r.pick(outs) });
          have[item] = have[item].plus(q);
        } else {
          ev.push({ id, type: 'in', item, qty: q, value: val });
          have[item] = have[item].plus(q);
          added = added.plus(val);
        }
      }
      const v = valueStock(ev, () => m);
      for (const item of ['A', 'B']) {
        const s = (d: string) => sum(v.moves.filter((x) => x.item === item && x.dir === d));
        const left = v.items.get(item) ?? { qty: '0', value: '0.00' };
        expect(s('in').plus(s('cost')).minus(s('out')).toFixed(2)).toBe(left.value);
        expect(left.qty).toBe(have[item].toString());
        expect(new Decimal(left.value).gte(0)).toBe(true);
        if (left.qty === '0') expect(left.value).toBe('0.00');
      }
      // Across items: receipts + extra cost + returns - issues = stock + unabsorbed.
      const type = new Map(ev.map((e) => [e.id, e.type]));
      const back = sum(v.moves.filter((x) => type.get(x.event) === 'return'));
      const sold = sum(v.moves.filter((x) => type.get(x.event) === 'out'));
      expect(added.plus(back).minus(sold).minus(v.unabsorbed).toFixed(2)).toBe(v.total);
    }
  });
});
