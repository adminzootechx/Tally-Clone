import { parseMoney, splitDrCr, toMoneyString } from '@bahi/shared';
import { sql, Transaction } from 'kysely';
import type { DB } from '../db/database';
import { ledgerBalances } from './balances';

export type Side = 'receivable' | 'payable';
export interface Bill { billName: string; billDate: string; dueDate: string | null; pending: { dr: string; cr: string }; overdueDays: number; fxPending?: { currency: string; dr: string; cr: string } }

const day = (s: string) => Date.parse(s + 'T00:00:00Z') / 86400000;

/** Open bills (kind new_ref/agst_ref/advance, net <> 0) of the given party ledgers. `amount` is Dr+. */
async function openBills(tx: Transaction<DB>, companyId: string, ledgerIds: string[], asOf: string, excludeVoucherId?: string) {
  if (!ledgerIds.length) return [];
  const { rows } = await sql<{ party: string; bill_name: string; bill_date: string; due_date: string | null; amount: string; fx: string | null; currency: string | null }>`
    select b.party_ledger_id as party, b.bill_name,
           to_char(min(b.bill_date), 'YYYY-MM-DD') as bill_date,
           to_char(min(b.due_date) filter (where b.kind = 'new_ref'), 'YYYY-MM-DD') as due_date,
           sum(b.amount)::text as amount, sum(b.fx_amount)::text as fx, (select l.currency from ledgers l where l.id = b.party_ledger_id) as currency
    from bill_rows b
    where b.company_id = ${companyId} and b.posted_on <= ${asOf}::date
      ${excludeVoucherId ? sql`and b.voucher_id is distinct from ${excludeVoucherId}::uuid` : sql``}
      and b.kind in ('new_ref', 'agst_ref', 'advance')
      and b.party_ledger_id in (${sql.join(ledgerIds)})
    group by 1, 2 having sum(b.amount) <> 0
    order by 4 nulls last, 2`.execute(tx);
  return rows.map((r) => ({
    party: r.party, amount: parseMoney(r.amount),
    bill: {
      billName: r.bill_name, billDate: r.bill_date, dueDate: r.due_date,
      pending: splitDrCr(r.amount), ...(r.currency && r.fx ? { fxPending: { currency: r.currency, ...splitDrCr(r.fx) } } : {}),
      overdueDays: r.due_date ? Math.max(0, day(asOf) - day(r.due_date)) : 0,
    } as Bill,
  }));
}

export const openBillsOfLedger = async (tx: Transaction<DB>, companyId: string, ledgerId: string, asOf: string, excludeVoucherId?: string) =>
  (await openBills(tx, companyId, [ledgerId], asOf, excludeVoucherId)).map((r) => r.bill);

const bucketOf = (b: Bill) =>
  !b.dueDate || b.overdueDays === 0 ? 'notDue' : b.overdueDays <= 30 ? 'd1_30' : b.overdueDays <= 90 ? 'd31_90' : 'd90Plus';

/** Receivable: Dr positive. Payable: Cr positive. Buckets/total are signed for the side asked; party/bill pending is {dr,cr}. */
export async function outstanding(tx: Transaction<DB>, companyId: string, side: Side, asOf: string) {
  const sign = side === 'receivable' ? 1 : -1;
  const parties = await tx.selectFrom('ledgers as l').innerJoin('groups as g', 'g.id', 'l.group_id')
    .select(['l.id', 'l.name'])
    .where('l.company_id', '=', companyId)
    .where('g.behaves_as', '=', side === 'receivable' ? 'sundry_debtor' : 'sundry_creditor')
    .orderBy('l.name').execute();
  const bal = await ledgerBalances(tx, companyId, { to: asOf });
  const bills = await openBills(tx, companyId, parties.map((p) => p.id), asOf);

  const buckets: Record<string, ReturnType<typeof parseMoney>> = { notDue: parseMoney("0.00"), d1_30: parseMoney("0.00"), d31_90: parseMoney("0.00"), d90Plus: parseMoney("0.00") };
  let billTotal = parseMoney("0.00");
  let groupBalance = parseMoney("0.00");
  const out = [];
  for (const p of parties) {
    groupBalance = groupBalance.plus((bal.get(p.id) ?? parseMoney('0.00')).times(sign));
    const mine = bills.filter((b) => b.party === p.id);
    if (!mine.length) continue;
    let sum = parseMoney("0.00");
    for (const { amount, bill } of mine) {
      const s = amount.times(sign);
      sum = sum.plus(amount);
      billTotal = billTotal.plus(s);
      const k = bucketOf(bill);
      buckets[k] = buckets[k].plus(s);
    }
    out.push({ ledgerId: p.id, name: p.name, pending: splitDrCr(toMoneyString(sum)), bills: mine.map((m) => m.bill) });
  }
  const unallocated = groupBalance.minus(billTotal);
  return {
    parties: out,
    buckets: {
      notDue: toMoneyString(buckets.notDue), d1_30: toMoneyString(buckets.d1_30),
      d31_90: toMoneyString(buckets.d31_90), d90Plus: toMoneyString(buckets.d90Plus),
      unallocated: toMoneyString(unallocated),
    },
    total: toMoneyString(groupBalance),
  };
}
