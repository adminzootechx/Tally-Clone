import { parseMoney, rollUpCentres, splitDrCr } from '@bahi/shared';
import { sql, Transaction } from 'kysely';
import { AppError } from '../common/app-error';
import type { DB } from '../db/database';

const drcr = (a: string) => (parseMoney(a).isZero() ? { dr: '', cr: '' } : splitDrCr(a));

/**
 * Cost Centre Summary with breakup (Tally): for one category and period, each centre's total including the centres below it,
 * and the ledgers posted to the centre itself. Only active vouchers count; a reversal nets its original out.
 */
export async function costCentreReport(tx: Transaction<DB>, companyId: string, categoryId: string, from: string, to: string) {
  const cat = await tx.selectFrom('cost_categories').select(['id', 'name']).where('company_id', '=', companyId).where('id', '=', categoryId).executeTakeFirst();
  if (!cat) throw new AppError('COST_CATEGORY_NOT_FOUND', 'Choose a cost category.', 404, 'categoryId');
  const centres = await tx.selectFrom('cost_centres').select(['id', 'parent_id as parentId', 'name', 'active'])
    .where('company_id', '=', companyId).where('category_id', '=', categoryId).orderBy('name').execute();
  // Allocations of active vouchers in the period, for this category.
  const scope = sql`from cost_allocations a
      join cost_centres c on c.id = a.centre_id
      join voucher_entries e on e.id = a.entry_id
      join vouchers v on v.id = e.voucher_id
      join ledgers l on l.id = e.ledger_id
    where a.company_id = ${companyId} and c.category_id = ${categoryId} and v.status = 'active'
      and v.date between ${from}::date and ${to}::date`;
  const { rows } = await sql<{ centre_id: string; ledger_id: string; name: string; amount: string }>`
    select a.centre_id, e.ledger_id, l.name, sum(a.amount)::text as amount ${scope}
    group by a.centre_id, e.ledger_id, l.name order by l.name`.execute(tx);
  const { rows: own } = await sql<{ centre_id: string; amount: string }>`
    select a.centre_id, sum(a.amount)::text as amount ${scope} group by a.centre_id`.execute(tx);
  const { rows: [all] } = await sql<{ amount: string }>`select coalesce(sum(a.amount), 0)::text as amount ${scope}`.execute(tx);
  const rolled = rollUpCentres(centres, Object.fromEntries(own.map((o) => [o.centre_id, o.amount])));
  const out: object[] = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const c of centres.filter((x) => x.parentId === parentId)) {
      out.push({
        centreId: c.id, name: c.name, parentId: c.parentId, depth, active: c.active, amount: drcr(rolled[c.id]),
        ledgers: rows.filter((r) => r.centre_id === c.id).map((r) => ({ ledgerId: r.ledger_id, name: r.name, amount: drcr(r.amount) })),
      });
      walk(c.id, depth + 1);
    }
  };
  walk(null, 0);
  return { category: cat, from, to, rows: out, total: drcr(all.amount) };
}
