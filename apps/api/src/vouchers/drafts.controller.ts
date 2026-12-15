import { Body, Controller, Get, Headers, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { formatINR, parseMoney } from '@bahi/shared';
import { Kysely, sql, Transaction } from 'kysely';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { PERMISSIONS } from '../auth/permissions';
import { AppError } from '../common/app-error';
import { UUID } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';
import { recordEdit } from '../audit/edit-log';
import { parseInput } from './dto';
import { PostingService } from './posting.service';
import { mapDbError } from './rules';

type Tx = Transaction<DB>;
const missing = () => new AppError('NOT_FOUND', 'Not found.', 404);
const versionOf = (s?: string) => {
  const n = Number(/^(?:W\/)?"?(\d+)"?$/.exec((s ?? '').trim())?.[1]);
  if (!s || !Number.isInteger(n)) throw new AppError('IF_MATCH_REQUIRED', 'Missing If-Match header.', 400);
  return n;
};
const normalized = (body: unknown) => {
  const { input, lines } = parseInput(body);
  return { ...input, lines: lines.map(({ signed: _signed, ...line }) => line) };
};

@Controller('companies/:companyId/voucher-drafts')
export class DraftsController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>, private readonly posting: PostingService) {}

  private canApprove(ctx: RequestCtx) { return (PERMISSIONS[ctx.role!] as string[]).includes('voucher.approve'); }
  private async row(tx: Tx, ctx: RequestCtx, id: string, lock = false) {
    if (!UUID.test(id)) throw missing();
    let q = tx.selectFrom('document_drafts').selectAll().where('id', '=', id).where('company_id', '=', ctx.companyId!);
    if (lock) q = q.forUpdate();
    const r = await q.executeTakeFirst();
    if (!r || (!this.canApprove(ctx) && r.created_by_user_id !== ctx.userId)) throw missing();
    return r;
  }
  private checkVersion(actual: number, header?: string) {
    if (actual !== versionOf(header)) throw new AppError('VERSION_CONFLICT', 'Someone else changed this draft. Reload it first.', 409);
  }
  private async change(tx: Tx, ctx: RequestCtx, id: string, action: 'alter' | 'cancel', before: unknown, after: unknown) {
    await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'voucher_draft', entityId: id, action, before, after });
  }

  @Post() @Requires('voucher.create')
  create(@Ctx() ctx: RequestCtx, @Body() body: unknown, @Headers('idempotency-key') key?: string) {
    if (!key || !UUID.test(key)) throw new AppError('IDEMPOTENCY_KEY_REQUIRED', 'Missing Idempotency-Key header.', 400);
    const draft = normalized(body);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const existing = await tx.selectFrom('document_drafts').selectAll()
        .where('company_id', '=', ctx.companyId!).where('idempotency_key', '=', key).executeTakeFirst();
      if (existing) return existing;
      const row = await tx.insertInto('document_drafts').values({
        org_id: ctx.orgId, company_id: ctx.companyId!, doc_type: 'voucher', body: JSON.stringify(draft),
        idempotency_key: key, created_by_user_id: ctx.userId, approved_by_user_id: null,
        voucher_id: null, return_reason: null,
      }).returningAll().executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'voucher_draft', entityId: row.id, action: 'create', after: row });
      return row;
    });
  }

  @Get() @Requires('voucher.create', 'voucher.approve')
  list(@Ctx() ctx: RequestCtx, @Query('status') status?: string) {
    if (status && !['draft', 'pending', 'posted', 'discarded'].includes(status)) throw new AppError('BAD_REQUEST', 'Unknown status.', 400, 'status');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      let q = tx.selectFrom('document_drafts').selectAll().where('company_id', '=', ctx.companyId!);
      if (!this.canApprove(ctx)) q = q.where('created_by_user_id', '=', ctx.userId);
      if (status) q = q.where('status', '=', status as 'draft' | 'pending' | 'posted' | 'discarded');
      return q.orderBy('updated_at', 'desc').limit(100).execute();
    });
  }

  @Get(':id') @Requires('voucher.create', 'voucher.approve')
  get(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return withOrgTx(this.db, ctx.orgId, (tx) => this.row(tx, ctx, id));
  }

  @Put(':id') @Requires('voucher.create')
  update(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body() body: unknown, @Headers('if-match') match?: string) {
    const draft = normalized(body);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const old = await this.row(tx, ctx, id, true);
      this.checkVersion(old.version, match);
      if (old.created_by_user_id !== ctx.userId) throw new AppError('FORBIDDEN', 'Only the maker can edit this draft.', 403);
      if (old.status !== 'draft') throw new AppError('DRAFT_NOT_EDITABLE', 'Send this draft back before editing it.', 409);
      const after = await tx.updateTable('document_drafts').set({ body: JSON.stringify(draft), return_reason: null,
        version: sql`version + 1`, updated_at: sql`now()` }).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
      await this.change(tx, ctx, id, 'alter', old, after);
      return after;
    });
  }

  @Post(':id/submit') @Requires('voucher.create')
  submit(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Headers('if-match') match?: string) {
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const old = await this.row(tx, ctx, id, true);
      this.checkVersion(old.version, match);
      if (old.created_by_user_id !== ctx.userId) throw new AppError('FORBIDDEN', 'Only the maker can submit this draft.', 403);
      if (old.status !== 'draft') throw new AppError('DRAFT_NOT_EDITABLE', 'This draft is already submitted.', 409);
      const after = await tx.updateTable('document_drafts').set({ status: 'pending', return_reason: null,
        version: sql`version + 1`, updated_at: sql`now()` }).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
      await this.change(tx, ctx, id, 'alter', old, after);
      return after;
    });
  }

  @Post(':id/return') @Requires('voucher.approve')
  sendBack(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body() body: any, @Headers('if-match') match?: string) {
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (!reason || reason.length > 500) throw new AppError('BAD_REQUEST', 'Give a reason up to 500 characters.', 400, 'reason');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const old = await this.row(tx, ctx, id, true);
      this.checkVersion(old.version, match);
      if (old.status !== 'pending') throw new AppError('DRAFT_NOT_PENDING', 'This draft is not waiting for approval.', 409);
      const after = await tx.updateTable('document_drafts').set({ status: 'draft', return_reason: reason,
        version: sql`version + 1`, updated_at: sql`now()` }).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
      await this.change(tx, ctx, id, 'alter', old, after);
      return after;
    });
  }

  @Post(':id/approve') @Requires('voucher.approve')
  async approve(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Headers('if-match') match?: string) {
    try { return await withOrgTx(this.db, ctx.orgId, async (tx) => {
      const old = await this.row(tx, ctx, id, true);
      this.checkVersion(old.version, match);
      if (old.status !== 'pending') throw new AppError('DRAFT_NOT_PENDING', 'This draft is not waiting for approval.', 409);
      if (old.created_by_user_id === ctx.userId) throw new AppError('SELF_APPROVAL', 'Another person must approve this draft.', 403);
      const { approve } = await this.posting.limits(tx, ctx), total = PostingService.total(parseInput(old.body).lines);
      if (approve != null && total.gt(parseMoney(approve))) {
        throw new AppError('OVER_APPROVAL_LIMIT',
          `This draft is ${formatINR(total)}; you can approve up to ${formatINR(approve)}. Ask someone with a higher limit.`, 403);
      }
      const posted = await this.posting.createIn(tx, ctx, old.body, old.idempotency_key, false);
      const after = await tx.updateTable('document_drafts').set({ status: 'posted', voucher_id: posted.voucher.id,
        approved_by_user_id: ctx.userId, version: sql`version + 1`, updated_at: sql`now()` })
        .where('id', '=', id).returningAll().executeTakeFirstOrThrow();
      await this.change(tx, ctx, id, 'alter', old, after);
      return { ...after, voucher: posted.voucher };
    }); } catch (e) { return mapDbError(e); }
  }

  @Post(':id/discard') @Requires('voucher.create')
  discard(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Headers('if-match') match?: string) {
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const old = await this.row(tx, ctx, id, true);
      this.checkVersion(old.version, match);
      if (old.created_by_user_id !== ctx.userId) throw new AppError('FORBIDDEN', 'Only the maker can discard this draft.', 403);
      if (old.status !== 'draft') throw new AppError('DRAFT_NOT_EDITABLE', 'Only an unsubmitted draft can be discarded.', 409);
      const after = await tx.updateTable('document_drafts').set({ status: 'discarded', version: sql`version + 1`,
        updated_at: sql`now()` }).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
      await this.change(tx, ctx, id, 'cancel', old, after);
      return after;
    });
  }
}
