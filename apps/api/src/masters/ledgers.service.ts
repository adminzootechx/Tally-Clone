import { parseMoney } from '@bahi/shared';
import { sql, Transaction } from 'kysely';
import type { DB } from '../db/database';

/** Signed balance (Dr +, Cr -) of a ledger as of `asOf` (YYYY-MM-DD). */
export async function ledgerBalance(tx: Transaction<DB>, ledgerId: string, asOf: string) {
  const l = await tx.selectFrom('ledgers').select('opening_amount').where('id', '=', ledgerId).executeTakeFirstOrThrow();
  const opening = parseMoney(l.opening_amount);
  const { total } = await tx.selectFrom('voucher_entries as e')
    .innerJoin('vouchers as v', 'v.id', 'e.voucher_id')
    .select(sql<string>`coalesce(sum(e.amount), 0)`.as('total'))
    .where('e.ledger_id', '=', ledgerId).where('v.status', '=', 'active').where('v.date', '<=', asOf)
    .executeTakeFirstOrThrow();
  return opening.plus(parseMoney(String(total)));
}
