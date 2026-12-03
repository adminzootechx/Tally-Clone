import { fulfilQuantity, pendingQuantity, partialDiscount } from '../src/fulfilment';
import { parseQty } from '../src/gst';

describe('partial fulfilment', () => {
  it('preserves exact fractional quantities and rejects excess and zero', () => {
    expect(pendingQuantity('0.3', ['0.1', '0.2'])).toBe('0');
    expect(() => fulfilQuantity('1', ['0.9'], '0.100001')).toThrow();
    expect(() => fulfilQuantity('1', [], '0')).toThrow();
    expect(() => fulfilQuantity('1', [], 1 as any)).toThrow();
    expect(partialDiscount('10.00', '4', '1')).toBe('2.50');
  });
  it('conserves quantities over generated partial deliveries', () => {
    for (let n = 1; n <= 1000; n++) {
      const total = parseQty(String(n)).div(1000).toString();
      const first = parseQty(total).div(2).toString();
      const left = fulfilQuantity(total, [], first);
      expect(parseQty(first).plus(left).toString()).toBe(total);
      expect(fulfilQuantity(total, [first], left)).toBe('0');
    }
  });
});
