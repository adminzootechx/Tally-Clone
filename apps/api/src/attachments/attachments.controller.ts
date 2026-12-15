import { Body, Controller, Delete, Get, Headers, Inject, Param, Post, Query, StreamableFile } from '@nestjs/common';
import { createHash } from 'crypto';
import { Kysely, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { PERMISSIONS } from '../auth/permissions';
import { AppError } from '../common/app-error';
import { UUID } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';

type Tx = Transaction<DB>;
type Entity = 'voucher' | 'voucher_draft';
const notFound = () => new AppError('NOT_FOUND', 'Not found.', 404);
const COLS = ['id', 'entity', 'entity_id as entityId', 'name', 'content_type as contentType', 'size', 'sha256', 'created_by_user_id as createdBy', 'created_at as createdAt'] as const;

/** What a file really is, from its first bytes. Only these types are kept. */
function sniff(b: Buffer): string | null {
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}
const unsupported = () => new AppError('UNSUPPORTED_FILE', 'Attach a PDF, PNG, JPEG or WebP file.', 415);

/** Supplier bills, payment proof, quotations and receipts kept with the document they support. */
@Controller('companies/:companyId/attachments')
export class AttachmentsController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>) {}

  @Post() @Requires('voucher.create', 'voucher.alter_any', 'voucher.approve')
  upload(@Ctx() ctx: RequestCtx, @Query('entity') entity: string, @Query('entityId') entityId: string, @Query('name') name: string | undefined,
    @Body() body: unknown, @Headers('content-type') type?: string) {
    const e = this.entity(entity);
    if (!Buffer.isBuffer(body) || !body.length) throw unsupported();
    const real = sniff(body);
    if (!real || real !== (type ?? '').split(';')[0].trim()) throw unsupported();
    const file = (name ?? '').replace(/[\\/\r\n"]/g, '').trim().slice(0, 200) || 'attachment';
    const sha256 = createHash('sha256').update(body).digest('hex');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      await this.target(tx, ctx, e, entityId);
      await tx.insertInto('attachment_blobs').values({ org_id: ctx.orgId, company_id: ctx.companyId!, sha256, data: body })
        .onConflict((oc) => oc.columns(['company_id', 'sha256']).doNothing()).execute();
      const { id } = await tx.insertInto('attachments').values({
        org_id: ctx.orgId, company_id: ctx.companyId!, entity: e, entity_id: entityId, name: file, content_type: real,
        size: body.length, sha256, created_by_user_id: ctx.userId,
      }).returning('id').executeTakeFirstOrThrow();
      const after = await tx.selectFrom('attachments').select(COLS).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'attachment', entityId: id, action: 'create', after });
      return after;
    });
  }

  @Get()
  list(@Ctx() ctx: RequestCtx, @Query('entity') entity: string, @Query('entityId') entityId: string) {
    const e = this.entity(entity);
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      await this.target(tx, ctx, e, entityId);
      return tx.selectFrom('attachments').select(COLS).where('company_id', '=', ctx.companyId!).where('entity', '=', e)
        .where('entity_id', '=', entityId).where('removed_at', 'is', null).orderBy('created_at').execute();
    });
  }

  @Get(':id/file')
  async file(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    const a = await withOrgTx(this.db, ctx.orgId, async (tx) => {
      const r = await tx.selectFrom('attachments as a').innerJoin('attachment_blobs as b', (j) => j.onRef('b.company_id', '=', 'a.company_id').onRef('b.sha256', '=', 'a.sha256'))
        .select(['a.entity', 'a.entity_id', 'a.name', 'a.content_type', 'b.data'])
        .where('a.id', '=', id).where('a.company_id', '=', ctx.companyId!).where('a.removed_at', 'is', null).executeTakeFirst();
      if (!r) throw notFound();
      await this.target(tx, ctx, r.entity, r.entity_id);
      return r;
    });
    // A plain-ASCII name for old clients, the real one (any language) in filename*.
    const ascii = a.name.replace(/[^\x20-\x7e]/g, '_');
    return new StreamableFile(a.data, { type: a.content_type, disposition: `attachment; filename="${ascii}"${ascii === a.name ? '' : `; filename*=UTF-8''${encodeURIComponent(a.name)}`}` });
  }

  @Delete(':id') @Requires('voucher.create', 'voucher.alter_any')
  remove(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const before = await tx.selectFrom('attachments').select([...COLS, 'removed_at']).where('id', '=', id)
        .where('company_id', '=', ctx.companyId!).where('removed_at', 'is', null).forUpdate().executeTakeFirst();
      if (!before) throw notFound();
      const any = (PERMISSIONS[ctx.role!] as string[]).includes('voucher.alter_any');
      if (!any && before.createdBy !== ctx.userId) throw new AppError('FORBIDDEN', "You don't have access to do this.", 403);
      await tx.updateTable('attachments').set({ removed_at: new Date() }).where('id', '=', id).execute();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'attachment', entityId: id, action: 'delete', before });
      return { id };
    });
  }

  private entity(e: string): Entity {
    if (e !== 'voucher' && e !== 'voucher_draft') throw new AppError('BAD_REQUEST', 'Attach to a voucher or a voucher draft.', 400, 'entity');
    return e;
  }

  /** The document must be in this company and visible to the person: a draft only to its maker or an approver. */
  private async target(tx: Tx, ctx: RequestCtx, e: Entity, id: string) {
    if (!UUID.test(id ?? '')) throw notFound();
    if (e === 'voucher') {
      if (!await tx.selectFrom('vouchers').select('id').where('id', '=', id).where('company_id', '=', ctx.companyId!).executeTakeFirst()) throw notFound();
      return;
    }
    const d = await tx.selectFrom('document_drafts').select('created_by_user_id').where('id', '=', id).where('company_id', '=', ctx.companyId!).executeTakeFirst();
    const approver = (PERMISSIONS[ctx.role!] as string[]).includes('voucher.approve');
    if (!d || (!approver && d.created_by_user_id !== ctx.userId)) throw notFound();
  }
}
