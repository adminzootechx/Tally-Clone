import { Body, Controller, Get, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { Kysely, sql, Transaction } from 'kysely';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { recordEdit } from '../audit/edit-log';
import { AppError } from '../common/app-error';
import { emailOf, isoDate, optStr, str, UUID } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { seedChart } from './seed-chart';
import { seedMasters } from './seed-masters';

const fmt = (c: string) => sql<string>`to_char(${sql.ref(c)}, 'YYYY-MM-DD')`;
const COLS = (tx: Transaction<DB>) =>
  tx.selectFrom('companies').select([
    'id', 'name', 'pan', 'state_code as stateCode', 'fy_start_month as fyStartMonth',
    fmt('books_from').as('booksFrom'), fmt('locked_until').as('lockedUntil'),
    'address', 'phone', 'email', 'bank_details as bankDetails', 'invoice_terms as invoiceTerms', 'credit_limit_mode as creditLimitMode',
    'voucher_correction as voucherCorrection',
  ]);
/** Shown on printed invoices: [request key, column, longest]. */
const PRINTED = [['address', 'address', 500], ['phone', 'phone', 40], ['email', 'email', 254], ['bankDetails', 'bank_details', 500], ['invoiceTerms', 'invoice_terms', 1000]] as const;

@Controller()
export class CompaniesController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>) {}

  @Post('companies')
  async create(@Ctx() ctx: RequestCtx, @Body() b: any) {
    const name = str(b, 'name');
    const stateCode = b?.stateCode;
    if (typeof stateCode !== 'string' || !/^\d{2}$/.test(stateCode) || +stateCode < 1 || +stateCode > 38) {
      throw new AppError('INVALID_STATE', 'Enter a valid GST state code (01 to 38).', 400, 'stateCode');
    }
    const booksFrom = isoDate(b?.booksFrom, 'booksFrom');
    const fy = b?.fyStartMonth ?? 4;
    if (!Number.isInteger(fy) || fy < 1 || fy > 12) throw new AppError('BAD_REQUEST', 'fyStartMonth must be 1 to 12.', 400, 'fyStartMonth');
    const pan = b?.pan == null ? null : str(b, 'pan', 10);

    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const u = await tx.selectFrom('users').select('is_org_owner').where('id', '=', ctx.userId).executeTakeFirstOrThrow();
      if (!u.is_org_owner) throw new AppError('FORBIDDEN', "You don't have access to do this.", 403);
      const { id } = await tx.insertInto('companies').values({
        org_id: ctx.orgId, name, pan, state_code: stateCode, books_from: booksFrom, fy_start_month: fy,
      }).returning('id').executeTakeFirstOrThrow();
      await tx.insertInto('memberships').values({ org_id: ctx.orgId, user_id: ctx.userId, company_id: id, role: 'owner' }).execute();
      await seedChart(tx, ctx.orgId, id);
      await seedMasters(tx, ctx.orgId, id, stateCode);
      const row = await COLS(tx).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: id, entity: 'company', entityId: id, action: 'create', after: row });
      return row;
    });
  }

  @Get('companies/:companyId')
  get(@Ctx() ctx: RequestCtx) {
    return withOrgTx(this.db, ctx.orgId, (tx) => COLS(tx).where('id', '=', ctx.companyId!).executeTakeFirstOrThrow());
  }

  @Patch('companies/:companyId') @Requires('company.manage')
  async patch(@Ctx() ctx: RequestCtx, @Param('companyId') id: string, @Body() b: any) {
    const set: { name?: string; locked_until?: string | null; credit_limit_mode?: 'warn' | 'block'; voucher_correction?: 'alter' | 'reverse_only' } & Partial<Record<(typeof PRINTED)[number][1], string | null>> = {};
    if (b?.name !== undefined) set.name = str(b, 'name');
    if (b?.creditLimitMode !== undefined) {
      if (b.creditLimitMode !== 'warn' && b.creditLimitMode !== 'block') throw new AppError('BAD_REQUEST', 'Choose warn or block.', 400, 'creditLimitMode');
      set.credit_limit_mode = b.creditLimitMode;
    }
    if (b?.voucherCorrection !== undefined) {
      if (b.voucherCorrection !== 'alter' && b.voucherCorrection !== 'reverse_only') {
        throw new AppError('BAD_REQUEST', 'Choose alter or reverse_only.', 400, 'voucherCorrection');
      }
      set.voucher_correction = b.voucherCorrection;
    }
    for (const [key, column, max] of PRINTED) {
      const v = key === 'email' && b?.email ? emailOf(b) : optStr(b, key, max);
      if (v !== undefined) set[column] = v;
    }
    if (b?.lockedUntil !== undefined) set.locked_until = b.lockedUntil === null ? null : isoDate(b.lockedUntil, 'lockedUntil');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const before = await COLS(tx).where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
      if ('locked_until' in set && before.lockedUntil && ctx.role !== 'owner'
        && (set.locked_until === null || set.locked_until! < before.lockedUntil)) {
        throw new AppError('FORBIDDEN', "You don't have access to do this.", 403);
      }
      // Like unlocking, letting posted entries be altered again is the owner's call.
      if (set.voucher_correction === 'alter' && before.voucherCorrection === 'reverse_only' && ctx.role !== 'owner') {
        throw new AppError('FORBIDDEN', "You don't have access to do this.", 403);
      }
      if (Object.keys(set).length) {
        await tx.updateTable('companies').set(set).where('id', '=', id).execute();
        const after = await COLS(tx).where('id', '=', id).executeTakeFirstOrThrow();
        await recordEdit(tx, ctx, { companyId: id, entity: 'company', entityId: id, action: 'alter', before, after });
        return after;
      }
      return before;
    });
  }

  @Get('companies/:companyId/edit-log') @Requires('editlog.view')
  list(@Ctx() ctx: RequestCtx, @Query('entity') entity?: string, @Query('entityId') entityId?: string, @Query('limit') limit?: string) {
    const n = Math.min(Math.max(parseInt(limit ?? '50', 10) || 50, 1), 200);
    if (entityId && !UUID.test(entityId)) throw new AppError('BAD_REQUEST', 'entityId must be an id.', 400, 'entityId');
    return withOrgTx(this.db, ctx.orgId, (tx) => {
      let q = tx.selectFrom('edit_log').select([
        'id', 'entity', 'entity_id as entityId', 'action', 'before', 'after', 'actor_user_id as actorUserId', 'ip', 'at',
      ]).where('company_id', '=', ctx.companyId!);
      if (entity) q = q.where('entity', '=', entity);
      if (entityId) q = q.where('entity_id', '=', entityId);
      return q.orderBy('at', 'desc').orderBy('id').limit(n).execute();
    });
  }
}
