import { fyOf, parseMoney, toMoneyString } from '@bahi/shared';
import { sql, Transaction } from 'kysely';
import type { DB } from '../db/database';
import { brs } from '../banking/banking.service';
import { stockValuation } from '../stock/stock.service';
import { balanceSheet, profitLoss, trialBalance } from './statements.service';

type Tx = Transaction<DB>;
export interface Check { id: string; label: string; ok: boolean; expected: string; actual: string; details: string[] }

/** Tie-outs: proves that the parts of the books agree. Each check reads its two sides by different routes. */
export async function health(tx: Tx, companyId: string, asOf: string): Promise<Check[]> {
  const out: Check[] = [];
  const add = (id: string, label: string, expected: string, actual: string, details: string[] = []) =>
    out.push({ id, label, ok: expected === actual && !details.length, expected, actual, details });
  const names = async (q: ReturnType<typeof sql<{ n: string }>>) => (await q.execute(tx)).rows.map((r) => r.n);
  const z = parseMoney('0.00');

  const off = await names(sql<{ n: string }>`select v.number as n from vouchers v join voucher_entries e on e.voucher_id = v.id
    where v.company_id = ${companyId} group by v.id, v.number having sum(e.amount) <> 0`);
  add('vouchers', 'Every voucher has equal debits and credits', '0', String(off.length), off);

  const tb = await trialBalance(tx, companyId, asOf);
  add('trial_balance', 'Trial Balance: debit total equals credit total', tb.totals.dr, tb.totals.cr);

  const bs = await balanceSheet(tx, companyId, asOf);
  add('balance_sheet', 'Balance Sheet: assets equal liabilities', bs.totals.assets, bs.totals.liabilities);

  const co = await tx.selectFrom('companies').select('fy_start_month').where('id', '=', companyId).executeTakeFirstOrThrow();
  const pl = await profitLoss(tx, companyId, fyOf(asOf, co.fy_start_month).start, asOf);
  add('profit', 'Profit in the P&L equals profit in the Balance Sheet', pl.netProfit, bs.profitAndLoss.currentPeriod);

  const { v, items } = await stockValuation(tx, companyId, asOf);
  add('closing_stock', 'Stock value equals closing stock in the P&L', v.total, pl.trading.closingStock);
  const broken = items.flatMap((i) => {
    const s = v.moves.filter((m) => m.item === i.id).reduce((a, m) => (m.dir === 'out' ? a.minus(parseMoney(m.value)) : a.plus(parseMoney(m.value))), z);
    return toMoneyString(s) === (v.items.get(i.id)?.value ?? '0.00') ? [] : [i.name];
  });
  add('stock_moves', 'Stock left equals stock in less stock out, item by item', '0', String(broken.length), broken);

  // Invoice header against its lines, and the party's entry against the invoice total.
  const hdr = await names(sql<{ n: string }>`select v.number as n from invoices i join vouchers v on v.id = i.voucher_id join invoice_lines l on l.voucher_id = i.voucher_id
    where i.company_id = ${companyId} group by v.id, v.number, i.taxable, i.cgst, i.sgst, i.igst, i.cess
    having sum(l.taxable) <> i.taxable or sum(l.cgst) <> i.cgst or sum(l.sgst) <> i.sgst or sum(l.igst) <> i.igst or sum(l.cess) <> i.cess`);
  add('invoice_lines', 'Invoice totals equal their lines', '0', String(hdr.length), hdr);
  const pty = await names(sql<{ n: string }>`select v.number as n from invoices i join vouchers v on v.id = i.voucher_id
    join voucher_entries e on e.voucher_id = v.id and e.line_no = 1
    where i.company_id = ${companyId} and (abs(e.amount) <> i.total - i.tds_amount or e.ledger_id <> v.party_ledger_id)`);
  add('invoice_party', 'Amount on the party equals the invoice', '0', String(pty.length), pty);

  // GST: invoices by head and registration against what invoice vouchers put in the tax ledgers.
  const { rows: gst } = await sql<{ label: string; inv: string; led: string }>`
    with inv as (
      select i.gst_registration_id as r, h.head,
        sum(case when i.kind = 'sales' and not i.reverse_charge then -h.amt when i.kind = 'credit_note' and not i.reverse_charge then h.amt else 0 end) as output,
        sum(case when l.itc_eligible and i.kind = 'purchase' then h.amt when l.itc_eligible and i.kind = 'debit_note' then -h.amt else 0 end) as input,
        sum(case when i.reverse_charge and i.kind = 'purchase' then -h.amt when i.reverse_charge and i.kind = 'debit_note' then h.amt else 0 end) as rcm
      from invoices i join vouchers v on v.id = i.voucher_id join invoice_lines l on l.voucher_id = i.voucher_id
        cross join lateral (values ('igst', l.igst), ('cgst', l.cgst), ('sgst', l.sgst), ('cess', l.cess)) as h(head, amt)
      where i.company_id = ${companyId} and v.status = 'active' and v.date <= ${asOf}::date group by 1, 2)
    select g.gstin || ' ' || t.kind || ' ' || t.head as label,
      coalesce(case t.kind when 'output' then inv.output when 'input' then inv.input else inv.rcm end, 0)::numeric(18,2)::text as inv,
      coalesce((select sum(e.amount) from voucher_entries e join vouchers v on v.id = e.voucher_id
        where e.ledger_id = t.ledger_id and v.status = 'active' and v.mode = 'invoice' and v.date <= ${asOf}::date), 0)::numeric(18,2)::text as led
    from gst_tax_ledgers t join gst_registrations g on g.id = t.gst_registration_id
      left join inv on inv.r = t.gst_registration_id and inv.head = t.head
    where t.company_id = ${companyId} order by 1`.execute(tx);
  const bad = gst.filter((r) => r.inv !== r.led).map((r) => `${r.label}: invoices ${r.inv}, ledger ${r.led}`);
  add('gst', 'GST on invoices equals GST ledgers, by GSTIN and head', '0', String(bad.length), bad);

  const bills = await names(sql<{ n: string }>`
    select l.name as n from ledgers l join voucher_entries e on e.ledger_id = l.id join vouchers v on v.id = e.voucher_id
      left join lateral (select sum(b.amount) as s from bill_allocations b where b.entry_id = e.id) b on true
    where l.company_id = ${companyId} and l.billwise and v.status = 'active' group by l.id, l.name having sum(e.amount) <> sum(coalesce(b.s, 0))`);
  add('bills', 'Bills add up to each party ledger', '0', String(bills.length), bills);

  const bm = await names(sql<{ n: string }>`
    select l.name || ' ' || to_char(s.txn_date, 'DD Mon YYYY') || ' ' || s.amount::text as n
    from bank_statement_lines s join ledgers l on l.id = s.ledger_id join bank_matches m on m.line_id = s.id join voucher_entries e on e.id = m.entry_id
    where s.company_id = ${companyId} group by s.id, l.name, s.txn_date, s.amount
    having sum(e.amount) <> s.amount or bool_or(e.bank_date is distinct from s.txn_date)`);
  add('bank_matches', 'Each matched bank statement line equals its book entries', '0', String(bm.length), bm);
  const { rows: banks } = await sql<{ id: string; name: string; last: string }>`
    select s.ledger_id as id, l.name, to_char(max(s.txn_date), 'YYYY-MM-DD') as last from bank_statement_lines s join ledgers l on l.id = s.ledger_id
    where s.company_id = ${companyId} and s.txn_date <= ${asOf}::date group by 1, 2 order by 2`.execute(tx);
  const bankOff: string[] = [];
  for (const b of banks) {
    const r = await brs(tx, companyId, b.id, b.last);
    if (r.difference !== null && r.difference !== '0.00') bankOff.push(`${b.name} on ${b.last}: differs by ${r.difference}`);
  }
  if (banks.length) add('bank_statement', 'Books, after items not yet through the bank, equal the bank statement', '0', String(bankOff.length), bankOff);

  const gaps = await names(sql<{ n: string }>`
    select t.name || ' ' || v.fy as n from vouchers v join voucher_types t on t.id = v.voucher_type_id
    where v.company_id = ${companyId} and t.numbering = 'auto' group by t.name, v.fy
    having max(substring(v.number from '[0-9]+$')::int) <> count(*)`);
  add('numbers', 'Voucher numbers have no gaps', '0', String(gaps.length), gaps);
  return out;
}
