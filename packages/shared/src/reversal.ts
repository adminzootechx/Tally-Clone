import { parseMoney, toMoneyString } from './money';

const flip = (a: string) => toMoneyString(parseMoney(a).neg());

/**
 * The entries of a reversing voucher: every line and every bill allocation with its sign flipped, nothing else changed.
 * Posted next to the original, each ledger and each bill nets to zero.
 */
export function mirrorEntries<B extends { amount: string }, E extends { amount: string; bills: B[] }>(entries: E[]): E[] {
  return entries.map((e) => ({ ...e, amount: flip(e.amount), bills: e.bills.map((b) => ({ ...b, amount: flip(b.amount) })) }));
}
