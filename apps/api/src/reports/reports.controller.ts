import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { Kysely } from 'kysely';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { AppError } from '../common/app-error';
import { asOfOf, isoDate, UUID } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { health } from './health.service';
import * as st from './statements.service';
import { openBillsOfLedger, outstanding } from './outstanding.service';
import { costCentreReport } from './cost-centres.service';
import { cashFlow } from './cash-flow.service';

const rangeOf = (from: unknown, to: unknown) => {
  const f = isoDate(from, 'from'), t = isoDate(to, 'to');
  if (f > t) throw new AppError('INVALID_RANGE', 'From date must not be after To date.', 400, 'from');
  return [f, t] as const;
};
const notFound = () => new AppError('NOT_FOUND', 'Not found.', 404);

@Controller('companies/:companyId')
export class ReportsController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>) {}

  @Get('reports/cash-flow') @Requires('report.view')
  cashFlow(@Ctx() ctx: RequestCtx, @Query('from') from?: string, @Query('to') to?: string) {
    const [f, t] = rangeOf(from, to);
    return withOrgTx(this.db, ctx.orgId, (tx) => cashFlow(tx, ctx.companyId!, f, t));
  }

  @Get('reports/cost-centres') @Requires('report.view')
  costCentres(@Ctx() ctx: RequestCtx, @Query('categoryId') categoryId?: string, @Query('from') from?: string, @Query('to') to?: string) {
    if (!categoryId || !UUID.test(categoryId)) throw new AppError('COST_CATEGORY_NOT_FOUND', 'Choose a cost category.', 404, 'categoryId');
    const [f, t] = rangeOf(from, to);
    return withOrgTx(this.db, ctx.orgId, (tx) => costCentreReport(tx, ctx.companyId!, categoryId, f, t));
  }

  @Get('reports/outstanding') @Requires('report.view')
  report(@Ctx() ctx: RequestCtx, @Query('side') side?: string, @Query('asOf') asOf?: string) {
    if (side !== 'receivable' && side !== 'payable') {
      throw new AppError('BAD_REQUEST', 'side must be receivable or payable.', 400, 'side');
    }
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, (tx) => outstanding(tx, ctx.companyId!, side, d));
  }

  // voucher.create OR report.view: data entry needs this while entering vouchers.
  @Get('ledgers/:id/open-bills') @Requires('voucher.create', 'report.view')
  async openBills(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Query('asOf') asOf?: string, @Query('excludeVoucherId') exclude?: string) {
    if (!UUID.test(id) || (exclude !== undefined && !UUID.test(exclude))) throw notFound();
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const l = await tx.selectFrom('ledgers').select('id').where('id', '=', id).where('company_id', '=', ctx.companyId!).executeTakeFirst();
      if (!l) throw notFound();
      return openBillsOfLedger(tx, ctx.companyId!, id, d, exclude);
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

  @Get('reports/day-book') @Requires('voucher.create', 'report.view')
  dayBook(@Ctx() ctx: RequestCtx, @Query('from') from?: string, @Query('to') to?: string) {
    const [f, t] = rangeOf(from, to);
    return withOrgTx(this.db, ctx.orgId, (tx) => st.dayBook(tx, ctx.companyId!, f, t));
  }

  @Get('reports/cash-bank-book') @Requires('report.view')
  cashBankBook(@Ctx() ctx: RequestCtx, @Query('from') from?: string, @Query('to') to?: string) {
    const [f, t] = rangeOf(from, to);
    return withOrgTx(this.db, ctx.orgId, (tx) => st.cashBankBook(tx, ctx.companyId!, f, t));
  }

  @Get('ledgers/:id/statement') @Requires('report.view')
  async statement(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Query('from') from?: string, @Query('to') to?: string) {
    if (!UUID.test(id)) throw notFound();
    const [f, t] = rangeOf(from, to);
    const r = await withOrgTx(this.db, ctx.orgId, (tx) => st.ledgerStatement(tx, ctx.companyId!, id, f, t));
    if (!r) throw notFound();
    return r;
  }

  @Get('reports/health') @Requires('report.view')
  health(@Ctx() ctx: RequestCtx, @Query('asOf') asOf?: string) {
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, (tx) => health(tx, ctx.companyId!, d));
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
