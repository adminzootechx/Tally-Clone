import { fyOf, parseMoney } from '@bahi/shared';
import { sql, Transaction } from 'kysely';
import type { DB } from '../db/database';

/**
 * Signed balance (Dr +, Cr -) of a ledger as of `asOf` (YYYY-MM-DD). Income/expense ledgers
 * are per financial year (as in the Trial Balance): movement from the FY start of `asOf`, no opening.
 */
export async function ledgerBalance(tx: Transaction<DB>, ledgerId: string, asOf: string) {
  const l = await tx.selectFrom('ledgers as l')
    .innerJoin('groups as g', 'g.id', 'l.group_id').innerJoin('companies as c', 'c.id', 'l.company_id')
    .select(['l.opening_amount', 'g.nature', 'c.fy_start_month']).where('l.id', '=', ledgerId).executeTakeFirstOrThrow();
  const ie = l.nature === 'income' || l.nature === 'expense';
  const opening = ie ? parseMoney('0.00') : parseMoney(l.opening_amount);
  let q = tx.selectFrom('voucher_entries as e')
    .innerJoin('vouchers as v', 'v.id', 'e.voucher_id')
    .select(sql<string>`coalesce(sum(e.amount), 0)`.as('total'))
    .where('e.ledger_id', '=', ledgerId).where('v.status', '=', 'active').where('v.date', '<=', asOf);
  if (ie) q = q.where('v.date', '>=', fyOf(asOf, l.fy_start_month).start);
  const { total } = await q.executeTakeFirstOrThrow();
  return opening.plus(parseMoney(String(total)));
}
