import { cashFlowLines, parseMoney, splitDrCr, toMoneyString } from '@bahi/shared';
import Decimal from 'decimal.js';
import { sql, Transaction } from 'kysely';
import { addDays } from '../common/validate';
import type { DB } from '../db/database';
import { ledgerBalances } from './balances';

type Kind = 'operating' | 'investing' | 'financing';
const SECTIONS: [Kind, string][] = [['operating', 'Operating'], ['investing', 'Investing'], ['financing', 'Financing']];
const blank = (d: Decimal) => (d.isZero() ? '' : toMoneyString(d));
const drcr = (d: Decimal) => (d.isZero() ? { dr: '', cr: '' } : splitDrCr(toMoneyString(d)));

/**
 * Cash Flow by the direct method: each voucher that moves cash or bank, attributed to its other ledgers, and each ledger
 * classed by its group (inherited up the tree; operating by default). Opening plus net equals closing cash and bank.
 */
export async function cashFlow(tx: Transaction<DB>, companyId: string, from: string, to: string) {
  const groups = await tx.selectFrom('groups').select(['id', 'name', 'parent_id', 'behaves_as', 'cash_flow']).where('company_id', '=', companyId).execute();
  const byId = new Map(groups.map((g) => [g.id, g]));
  const classOf = (gid: string): Kind => {
    for (let g = byId.get(gid); g; g = g.parent_id ? byId.get(g.parent_id) : undefined) if (g.cash_flow) return g.cash_flow;
    return 'operating';
  };
  const ledgers = await tx.selectFrom('ledgers').select(['id', 'name', 'group_id']).where('company_id', '=', companyId).execute();
  const led = new Map(ledgers.map((l) => [l.id, l]));
  const isCash = (id: string) => ['cash', 'bank'].includes(byId.get(led.get(id)!.group_id)?.behaves_as ?? '');

  const { rows } = await sql<{ voucher_id: string; ledger_id: string; amount: string }>`
    select e.voucher_id, e.ledger_id, e.amount::text as amount
    from voucher_entries e join vouchers v on v.id = e.voucher_id
    where v.company_id = ${companyId} and v.status = 'active' and v.date between ${from}::date and ${to}::date
      and exists (select 1 from voucher_entries c join ledgers cl on cl.id = c.ledger_id join groups cg on cg.id = cl.group_id
                  where c.voucher_id = v.id and cg.behaves_as in ('cash', 'bank'))
    order by e.voucher_id, e.line_no`.execute(tx);
  const perVoucher = new Map<string, typeof rows>();
  for (const r of rows) perVoucher.set(r.voucher_id, [...(perVoucher.get(r.voucher_id) ?? []), r]);

  const flows = new Map<string, { inflow: Decimal; outflow: Decimal }>();
  for (const es of perVoucher.values()) {
    for (const f of cashFlowLines(es.map((e) => ({ ledgerId: e.ledger_id, amount: e.amount, cash: isCash(e.ledger_id) })))) {
      const a = parseMoney(f.amount), x = flows.get(f.ledgerId) ?? { inflow: new Decimal(0), outflow: new Decimal(0) };
      if (a.isNegative()) x.outflow = x.outflow.minus(a); else x.inflow = x.inflow.plus(a);
      flows.set(f.ledgerId, x);
    }
  }

  const cashIds = ledgers.filter((l) => isCash(l.id)).map((l) => l.id);
  const sumCash = (m: Map<string, Decimal>) => cashIds.reduce((s, id) => s.plus(m.get(id) ?? 0), new Decimal(0));
  const opening = sumCash(await ledgerBalances(tx, companyId, { to: addDays(from, -1) }));
  const closing = sumCash(await ledgerBalances(tx, companyId, { to }));

  let net = new Decimal(0);
  const sections = SECTIONS.map(([key, name]) => {
    const mine = [...flows].filter(([id]) => classOf(led.get(id)!.group_id) === key)
      .map(([id, f]) => ({ id, name: led.get(id)!.name, groupName: byId.get(led.get(id)!.group_id)!.name, ...f }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const inflow = mine.reduce((s, r) => s.plus(r.inflow), new Decimal(0)), outflow = mine.reduce((s, r) => s.plus(r.outflow), new Decimal(0));
    net = net.plus(inflow).minus(outflow);
    return {
      key, name, inflow: blank(inflow), outflow: blank(outflow), net: drcr(inflow.minus(outflow)),
      rows: mine.map((r) => ({ ledgerId: r.id, name: r.name, groupName: r.groupName, inflow: blank(r.inflow), outflow: blank(r.outflow) })),
    };
  });
  return { from, to, opening: drcr(opening), sections, net: drcr(net), closing: drcr(closing) };
}
