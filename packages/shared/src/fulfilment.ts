import { parseQty } from './gst';
import { parseMoney, toMoneyString } from './money';

/** Exact pending quantities, shared by order entry, fulfilment and invoice matching. */
export function pendingQuantity(ordered: string, used: readonly string[]): string {
  const left = used.reduce((n, q) => n.minus(parseQty(q)), parseQty(ordered));
  if (left.isNegative()) throw new Error('Quantity exceeds the pending quantity.');
  return left.toString();
}
export function fulfilQuantity(ordered: string, used: readonly string[], requested: string): string {
  const q = parseQty(requested);
  if (q.isZero()) throw new Error('Enter a quantity greater than zero.');
  return pendingQuantity(ordered, [...used, requested]);
}
/** Scale an absolute discount when only part of a document line is fulfilled. */
export function partialDiscount(amount: string, totalQty: string, qty: string): string {
  return toMoneyString(parseMoney(amount).times(parseQty(qty)).div(parseQty(totalQty)));
}
