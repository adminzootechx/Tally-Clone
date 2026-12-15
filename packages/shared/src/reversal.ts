import { parseMoney, toMoneyString } from './money';

const flip = (a: string) => toMoneyString(parseMoney(a).neg());

type Signed = { amount: string; fx_amount?: string | null };
const turn = <T extends Signed>(x: T): T => ({ ...x, amount: flip(x.amount), ...(x.fx_amount ? { fx_amount: flip(x.fx_amount) } : {}) });
/**
 * The entries of a reversing voucher: every line, bill allocation and cost allocation with its sign flipped, nothing else changed.
 * Posted next to the original, each ledger and each bill nets to zero.
 */
export function mirrorEntries<B extends Signed, C extends { amount: string }, E extends Signed & { bills: B[]; costs?: C[] }>(entries: E[]): E[] {
  return entries.map((e) => ({ ...turn(e), bills: e.bills.map(turn), ...(e.costs ? { costs: e.costs.map(turn) } : {}) }));
}
