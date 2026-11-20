import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { Kysely } from 'kysely';
import { todayIST } from '@bahi/shared';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { PERMISSIONS } from '../auth/permissions';
import { UUID } from '../auth/session.guard';
import { AppError } from '../common/app-error';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import * as st from './statements.service';
import { openBillsOfLedger, outstanding } from './outstanding.service';

const dateOf = (v: unknown, field = 'asOf'): string => {
  if (v === undefined && field === 'asOf') return todayIST();
  const d = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T00:00:00Z') : null;
  if (!d || isNaN(+d) || d.toISOString().slice(0, 10) !== v) {
    throw new AppError('INVALID_DATE', 'Enter a valid date (YYYY-MM-DD).', 400, field);
  }
  return v as string;
};
export const asOfOf = (v: unknown) => dateOf(v);
const rangeOf = (from: unknown, to: unknown) => {
  const f = dateOf(from, 'from'), t = dateOf(to, 'to');
  if (f > t) throw new AppError('INVALID_RANGE', 'From date must not be after To date.', 400, 'from');
  return [f, t] as const;
};
const notFound = () => new AppError('NOT_FOUND', 'Not found.', 404);

@Controller('companies/:companyId')
export class ReportsController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>) {}

  @Get('reports/outstanding') @Requires('report.view')
  report(@Ctx() ctx: RequestCtx, @Query('side') side?: string, @Query('asOf') asOf?: string) {
    if (side !== 'receivable' && side !== 'payable') {
      throw new AppError('BAD_REQUEST', 'side must be receivable or payable.', 400, 'side');
    }
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, (tx) => outstanding(tx, ctx.companyId!, side, d));
  }

  // voucher.create OR report.view: data entry needs this while entering vouchers.
  @Get('ledgers/:id/open-bills')
  async openBills(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Query('asOf') asOf?: string) {
    const perms = PERMISSIONS[ctx.role!] as string[];
    if (!perms.includes('voucher.create') && !perms.includes('report.view')) {
      throw new AppError('FORBIDDEN', "You don't have access to do this.", 403);
    }
    if (!UUID.test(id)) throw notFound();
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const l = await tx.selectFrom('ledgers').select('id').where('id', '=', id).where('company_id', '=', ctx.companyId!).executeTakeFirst();
      if (!l) throw notFound();
      return openBillsOfLedger(tx, ctx.companyId!, id, d);
    });
  }

  @Get('reports/trial-balance') @Requires('report.view')
  trialBalance(@Ctx() ctx: RequestCtx, @Query('asOf') asOf?: string) {
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, (tx) => st.trialBalance(tx, ctx.companyId!, d));
  }

  @Get('reports/profit-loss') @Requires('report.view')
  profitLoss(@Ctx() ctx: RequestCtx, @Query('from') from?: string, @Query('to') to?: string) {
    const [f, t] = rangeOf(from, to);
    return withOrgTx(this.db, ctx.orgId, (tx) => st.profitLoss(tx, ctx.companyId!, f, t));
  }

  @Get('reports/balance-sheet') @Requires('report.view')
  balanceSheet(@Ctx() ctx: RequestCtx, @Query('asOf') asOf?: string) {
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, (tx) => st.balanceSheet(tx, ctx.companyId!, d));
  }

  @Get('reports/day-book') @Requires('report.view')
  dayBook(@Ctx() ctx: RequestCtx, @Query('from') from?: string, @Query('to') to?: string) {
    const [f, t] = rangeOf(from, to);
    return withOrgTx(this.db, ctx.orgId, (tx) => st.dayBook(tx, ctx.companyId!, f, t));
  }

  @Get('ledgers/:id/statement') @Requires('report.view')
  async statement(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Query('from') from?: string, @Query('to') to?: string) {
    if (!UUID.test(id)) throw notFound();
    const [f, t] = rangeOf(from, to);
    const r = await withOrgTx(this.db, ctx.orgId, (tx) => st.ledgerStatement(tx, ctx.companyId!, id, f, t));
    if (!r) throw notFound();
    return r;
  }

  @Get('reports/group-summary/:groupId') @Requires('report.view')
  async groupSummary(@Ctx() ctx: RequestCtx, @Param('groupId') id: string, @Query('asOf') asOf?: string) {
    if (!UUID.test(id)) throw notFound();
    const d = asOfOf(asOf);
    const r = await withOrgTx(this.db, ctx.orgId, (tx) => st.groupSummary(tx, ctx.companyId!, id, d));
    if (!r) throw notFound();
    return r;
  }
}
