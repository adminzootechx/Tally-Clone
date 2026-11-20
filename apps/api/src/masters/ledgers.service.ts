import { parseMoney } from '@bahi/shared';
import { Transaction } from 'kysely';
import type { DB } from '../db/database';

/** Signed balance (Dr +, Cr -) of a ledger as of `asOf` (YYYY-MM-DD). */
export async function ledgerBalance(tx: Transaction<DB>, ledgerId: string, asOf: string) {
  const l = await tx.selectFrom('ledgers').select('opening_amount').where('id', '=', ledgerId).executeTakeFirstOrThrow();
  const opening = parseMoney(l.opening_amount);
  // Task 8: add sum(voucher_entries.amount) of active vouchers with date <= asOf here
  // (Task 10 reuses this SQL in balances.ts). Until vouchers exist, opening is the whole balance.
  void asOf;
  return opening;
}
