import { Controller, Get, Inject, Query } from '@nestjs/common';
import { fyOf, parseMoney, toMoneyString, splitDrCr } from '@bahi/shared';
import { Kysely, sql } from 'kysely';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { addDays, asOfOf } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { ledgerBalances } from '../reports/balances';
import { outstanding } from '../reports/outstanding.service';
import { incomeExpense } from '../reports/statements.service';
import { stockTotals } from '../stock/stock.service';

@Controller('companies/:companyId/dashboard')
export class DashboardController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>) {}

  @Get('liquidity') @Requires('dashboard.view')
  liquidity(@Ctx() ctx: RequestCtx, @Query('asOf') asOf?: string) {
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const bal = await ledgerBalances(tx, ctx.companyId!, { to: d });
      const { rows } = await sql<{ id: string; name: string; last4: string | null; kind: 'bank' | 'cash'; reconciled_upto: string | null; reconciled: boolean }>`
        select l.id, l.name, l.bank_account_no_last4 as last4, g.behaves_as as kind,
               to_char(l.reconciled_upto, 'YYYY-MM-DD') as reconciled_upto,
               (g.behaves_as = 'bank' and l.reconciled_upto is not null
                 and not exists (select 1 from voucher_entries e join vouchers v on v.id = e.voucher_id
                                 where e.ledger_id = l.id and v.status = 'active'
                                   and v.date <= l.reconciled_upto and e.bank_date is null)) as reconciled
        from ledgers l join groups g on g.id = l.group_id
        where l.company_id = ${ctx.companyId!} and l.active and g.behaves_as in ('bank', 'cash')`.execute(tx);
      const z = parseMoney('0.00');
      const out = rows.map((r) => ({ r, b: bal.get(r.id) ?? z }))
        .sort((x, y) => (x.r.kind === y.r.kind ? y.b.comparedTo(x.b) : x.r.kind === 'bank' ? -1 : 1));
      const total = out.reduce((a, x) => a.plus(x.b), z);
      return {
        rows: out.map(({ r, b }) => ({
          ledgerId: r.id, name: r.name, last4: r.last4, kind: r.kind, balance: splitDrCr(toMoneyString(b)),
          reconciled: r.reconciled, reconciledUpto: r.reconciled_upto,
        })),
        total: splitDrCr(toMoneyString(total)),
      };
    });
  }

  @Get('receivables') @Requires('dashboard.view')
  receivables(@Ctx() ctx: RequestCtx, @Query('asOf') asOf?: string) {
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const { buckets, total } = await outstanding(tx, ctx.companyId!, 'receivable', d);
      return { buckets, total };
    });
  }

  @Get('payables') @Requires('dashboard.view')
  payables(@Ctx() ctx: RequestCtx, @Query('asOf') asOf?: string) {
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const { buckets, total, parties } = await outstanding(tx, ctx.companyId!, 'payable', d);
      const lim = addDays(d, 7);
      // Cr is what we owe; bills carry {dr,cr} pending, so side-positive = cr − dr.
      const dueThisWeek = parties.flatMap((p) => p.bills)
        .filter((b) => b.dueDate && b.dueDate <= lim)
        .reduce((a, b) => a.plus(parseMoney(b.pending.cr || '0')).minus(parseMoney(b.pending.dr || '0')), parseMoney('0.00'));
      return { buckets, total, dueThisWeek: toMoneyString(dueThisWeek) };
    });
  }

  @Get('pnl-trend') @Requires('dashboard.view')
  pnlTrend(@Ctx() ctx: RequestCtx, @Query('asOf') asOf?: string) {
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const co = await tx.selectFrom('companies').select('fy_start_month').where('id', '=', ctx.companyId!).executeTakeFirstOrThrow();
      const fy = fyOf(d, co.fy_start_month);
      const months: { month: string; income: string; expense: string }[] = [];
      for (let m = fy.start.slice(0, 7); m <= d.slice(0, 7); m = nextMonth(m)) {
        const from = m + '-01' > fy.start ? m + '-01' : fy.start;
        const to = m === d.slice(0, 7) ? d : addDays(nextMonth(m) + '-01', -1);
        const x = await incomeExpense(tx, ctx.companyId!, from, to);
        months.push({ month: m, income: toMoneyString(x.income), expense: toMoneyString(x.expense) });
      }
      const t = await incomeExpense(tx, ctx.companyId!, fy.start, d);
      const s = await stockTotals(tx, ctx.companyId!, [addDays(fy.start, -1), d]);
      const stockChange = s.at[1].minus(s.at[0]);
      return {
        months, income: toMoneyString(t.income), expense: toMoneyString(t.expense), stockChange: toMoneyString(stockChange),
        netProfit: toMoneyString(t.income.minus(t.expense).plus(stockChange)),
      };
    });
  }

  @Get('header') @Requires('dashboard.view')
  header(@Ctx() ctx: RequestCtx, @Query('asOf') asOf?: string) {
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const co = await sql<{ locked: string | null }>`select to_char(locked_until, 'YYYY-MM-DD') as locked from companies where id = ${ctx.companyId!}`.execute(tx);
      const last = await sql<{ at: string }>`select created_at as at from vouchers where company_id = ${ctx.companyId!} and source = 'api' order by created_at desc limit 1`.execute(tx);
      // appName stays null until api_apps exists (later plan).
      return { asOf: d, lockedUntil: co.rows[0]?.locked ?? null, lastApiPosting: last.rows[0] ? { at: new Date(last.rows[0].at).toISOString(), appName: null } : null };
    });
  }
}

const nextMonth = (m: string) => {
  const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7));
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
};
