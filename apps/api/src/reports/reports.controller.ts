import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { Kysely } from 'kysely';
import { todayIST } from '@bahi/shared';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { PERMISSIONS } from '../auth/permissions';
import { UUID } from '../auth/session.guard';
import { AppError } from '../common/app-error';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { openBillsOfLedger, outstanding } from './outstanding.service';

const asOfOf = (v: unknown): string => {
  if (v === undefined) return todayIST();
  const d = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T00:00:00Z') : null;
  if (!d || isNaN(+d) || d.toISOString().slice(0, 10) !== v) {
    throw new AppError('INVALID_DATE', 'Enter a valid date (YYYY-MM-DD).', 400, 'asOf');
  }
  return v as string;
};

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
    const notFound = () => new AppError('NOT_FOUND', 'Not found.', 404);
    if (!UUID.test(id)) throw notFound();
    const d = asOfOf(asOf);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const l = await tx.selectFrom('ledgers').select('id').where('id', '=', id).where('company_id', '=', ctx.companyId!).executeTakeFirst();
      if (!l) throw notFound();
      return openBillsOfLedger(tx, ctx.companyId!, id, d);
    });
  }
}
