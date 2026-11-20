import { parseMoney } from '@bahi/shared';
import Decimal from 'decimal.js';
import { sql, Transaction } from 'kysely';
import type { DB } from '../db/database';

export const addDays = (d: string, n: number): string =>
  new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

/**
 * Signed balance (Dr +, Cr -) of every ledger of the company, zero-balance ones included.
 * With `from`: movement of active vouchers in [from, to]. Without: opening_amount + all active movement up to `to`.
 */
export async function ledgerBalances(
  tx: Transaction<DB>, companyId: string, { from, to }: { from?: string; to: string },
): Promise<Map<string, Decimal>> {
  const { rows } = await sql<{ id: string; bal: string }>`
    select l.id, (${from ? sql`0` : sql`l.opening_amount`} + coalesce(m.s, 0))::text as bal
    from ledgers l
      left join (
        select e.ledger_id, sum(e.amount) as s
        from voucher_entries e join vouchers v on v.id = e.voucher_id
        where v.company_id = ${companyId} and v.status = 'active' and v.date <= ${to}::date
          ${from ? sql`and v.date >= ${from}::date` : sql``}
        group by e.ledger_id
      ) m on m.ledger_id = l.id
    where l.company_id = ${companyId}`.execute(tx);
  return new Map(rows.map((r) => [r.id, parseMoney(r.bal)]));
}
