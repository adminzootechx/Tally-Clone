import { parseMoney, toMoneyString } from '@bahi/shared';
import { sql, Transaction } from 'kysely';
import type { DB } from '../db/database';

type Tx = Transaction<DB>;
export interface BrsItem { kind: 'uncleared' | 'early' | 'missing'; id: string; date: string; amount: string; label: string | null; text: string | null; voucherId: string | null; bankDate: string | null }

/**
 * Bank reconciliation statement on a date, all amounts signed (money in +).
 * What the bank should show = books − entries not yet through the bank + entries the bank had before the books
 *   + statement lines that aren't in the books at all.
 */
export async function brs(tx: Tx, companyId: string, ledgerId: string, asOf: string) {
  const { rows: [b] } = await sql<{ books: string }>`
    select (l.opening_amount + coalesce((select sum(e.amount) from voucher_entries e join vouchers v on v.id = e.voucher_id
      where e.ledger_id = l.id and v.status = 'active' and v.date <= ${asOf}::date), 0))::numeric(18,2)::text as books
    from ledgers l where l.id = ${ledgerId} and l.company_id = ${companyId}`.execute(tx);
  const { rows: items } = await sql<BrsItem>`
    select case when v.date <= ${asOf}::date then 'uncleared' else 'early' end as kind, e.id, to_char(v.date, 'YYYY-MM-DD') as date,
      e.amount::text as amount, vt.name || ' ' || v.number as label,
      coalesce(v.narration, (select string_agg(l.name, ', ' order by o.line_no) from voucher_entries o join ledgers l on l.id = o.ledger_id
        where o.voucher_id = v.id and o.id <> e.id)) as text, v.id as "voucherId", to_char(e.bank_date, 'YYYY-MM-DD') as "bankDate"
    from voucher_entries e join vouchers v on v.id = e.voucher_id join voucher_types vt on vt.id = v.voucher_type_id
    where e.company_id = ${companyId} and e.ledger_id = ${ledgerId} and v.status = 'active'
      and ((v.date <= ${asOf}::date and (e.bank_date is null or e.bank_date > ${asOf}::date)) or (v.date > ${asOf}::date and e.bank_date <= ${asOf}::date))
    union all
    select 'missing', s.id, to_char(s.txn_date, 'YYYY-MM-DD'), s.amount::text, s.ref, s.description, null, null
    from bank_statement_lines s
    where s.company_id = ${companyId} and s.ledger_id = ${ledgerId} and s.txn_date <= ${asOf}::date and not exists (select 1 from bank_matches m where m.line_id = s.id)
    order by 3, 1, 2`.execute(tx);
  const { rows: [st] } = await sql<{ balance: string | null; date: string }>`
    select balance::text, to_char(txn_date, 'YYYY-MM-DD') as date from bank_statement_lines
    where company_id = ${companyId} and ledger_id = ${ledgerId} and txn_date <= ${asOf}::date order by txn_date desc, seq desc limit 1`.execute(tx);
  const sum = (k: BrsItem['kind']) => items.filter((i) => i.kind === k).reduce((a, i) => a.plus(parseMoney(i.amount)), parseMoney('0'));
  const books = parseMoney(b.books), uncleared = sum('uncleared'), early = sum('early'), missing = sum('missing');
  const bank = books.minus(uncleared).plus(early).plus(missing);
  const statement = st?.balance != null ? parseMoney(st.balance) : null;
  return {
    asOf, books: toMoneyString(books), items,
    effect: { uncleared: toMoneyString(uncleared.neg()), early: toMoneyString(early), missing: toMoneyString(missing) },
    bank: toMoneyString(bank), statement: statement && toMoneyString(statement), statementDate: st?.date ?? null,
    difference: statement ? toMoneyString(statement.minus(bank)) : null,
  };
}

/**
 * With a statement: the reconciliation agrees on the date and nothing on it is missing from the books.
 * Without one (bank dates entered by hand): every entry up to the date has a bank date.
 */
export async function isReconciled(tx: Tx, companyId: string, ledgerId: string, date: string): Promise<boolean> {
  const any = await tx.selectFrom('bank_statement_lines').select('id').where('ledger_id', '=', ledgerId).where('company_id', '=', companyId).limit(1).executeTakeFirst();
  if (any) {
    const r = await brs(tx, companyId, ledgerId, date);
    return r.difference === '0.00' && !r.items.some((i) => i.kind === 'missing');
  }
  const open = await sql<{ x: number }>`select 1 as x from voucher_entries e join vouchers v on v.id = e.voucher_id
    where e.ledger_id = ${ledgerId} and e.company_id = ${companyId} and v.status = 'active' and v.date <= ${date}::date and e.bank_date is null limit 1`.execute(tx);
  return !open.rows.length;
}
