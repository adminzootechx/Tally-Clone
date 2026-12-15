import { parseMoney, toMoneyString } from './money';

/**
 * Direct-method cash flow for one voucher. When a voucher moves cash or bank, every other line is where that cash came
 * from or went to: a credit to a customer is money in, a debit to rent is money out. Inflow is positive.
 * A balanced voucher's flows add up to its net cash movement. Vouchers with no cash line, or only cash lines, give nothing.
 */
export function cashFlowLines(entries: { ledgerId: string; amount: string; cash: boolean }[]): { ledgerId: string; amount: string }[] {
  if (!entries.some((e) => e.cash) || entries.every((e) => e.cash)) return [];
  return entries.filter((e) => !e.cash).map((e) => ({ ledgerId: e.ledgerId, amount: toMoneyString(parseMoney(e.amount).neg()) }));
}
