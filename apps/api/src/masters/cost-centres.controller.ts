import { Body, Controller, Delete, Get, Inject, Param, Patch, Post } from '@nestjs/common';
import { Kysely, Transaction } from 'kysely';
import { recordEdit } from '../audit/edit-log';
import { Ctx, Requires, RequestCtx } from '../auth/current';
import { AppError } from '../common/app-error';
import { str, UUID } from '../common/validate';
import { DB } from '../db/database';
import { withOrgTx } from '../db/tx';

type Tx = Transaction<DB>;
const notFound = () => new AppError('NOT_FOUND', 'Not found.', 404);
const CATS = (tx: Tx) => tx.selectFrom('cost_categories').select(['id', 'name']);
const CENTRES = (tx: Tx) => tx.selectFrom('cost_centres').select(['id', 'category_id as categoryId', 'parent_id as parentId', 'name', 'active']);

/** Turns a unique-name violation into a readable error; rethrows anything else. */
async function named<T>(p: Promise<T>, name: string): Promise<T> {
  try { return await p; } catch (e: any) {
    if (e?.code === '23505' && /_name$/.test(String(e.constraint))) throw new AppError('DUPLICATE_NAME', `${name} already exists.`, 409, 'name');
    throw e;
  }
}

/** Cost categories (the axes) and cost centres (the points on each axis, nested within one category). */
@Controller('companies/:companyId')
export class CostCentresController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>) {}

  @Get('cost-centres')
  list(@Ctx() ctx: RequestCtx) {
    return withOrgTx(this.db, ctx.orgId, async (tx) => ({
      categories: await CATS(tx).where('company_id', '=', ctx.companyId!).orderBy('name').execute(),
      centres: await CENTRES(tx).where('company_id', '=', ctx.companyId!).orderBy('name').execute(),
    }));
  }

  @Post('cost-categories') @Requires('masters.manage')
  createCategory(@Ctx() ctx: RequestCtx, @Body() b: any) {
    const name = str(b, 'name');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const { id } = await named(tx.insertInto('cost_categories').values({ org_id: ctx.orgId, company_id: ctx.companyId!, name })
        .returning('id').executeTakeFirstOrThrow(), name);
      const after = await CATS(tx).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'cost_category', entityId: id, action: 'create', after });
      return after;
    });
  }

  @Patch('cost-categories/:id') @Requires('masters.manage')
  renameCategory(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body() b: any) {
    if (!UUID.test(id)) throw notFound();
    const name = str(b, 'name');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const before = await CATS(tx).where('id', '=', id).where('company_id', '=', ctx.companyId!).forUpdate().executeTakeFirst();
      if (!before) throw notFound();
      await named(tx.updateTable('cost_categories').set({ name }).where('id', '=', id).execute(), name);
      const after = await CATS(tx).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'cost_category', entityId: id, action: 'alter', before, after });
      return after;
    });
  }

  @Post('cost-centres') @Requires('masters.manage')
  createCentre(@Ctx() ctx: RequestCtx, @Body() b: any) {
    const name = str(b, 'name');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const categoryId = await this.category(tx, ctx, b?.categoryId);
      const parentId = await this.parent(tx, ctx, categoryId, b?.parentId, null);
      const { id } = await named(tx.insertInto('cost_centres').values({
        org_id: ctx.orgId, company_id: ctx.companyId!, category_id: categoryId, parent_id: parentId, name,
      }).returning('id').executeTakeFirstOrThrow(), name);
      const after = await CENTRES(tx).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'cost_centre', entityId: id, action: 'create', after });
      return after;
    });
  }

  @Patch('cost-centres/:id') @Requires('masters.manage')
  patchCentre(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body() b: any) {
    if (!UUID.test(id)) throw notFound();
    const name = b?.name === undefined ? undefined : str(b, 'name');
    if (b?.active !== undefined && typeof b.active !== 'boolean') throw new AppError('BAD_REQUEST', 'active must be true or false.', 400, 'active');
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const before = await CENTRES(tx).where('id', '=', id).where('company_id', '=', ctx.companyId!).forUpdate().executeTakeFirst();
      if (!before) throw notFound();
      const set: { name?: string; parent_id?: string | null; active?: boolean } = {};
      if (name !== undefined) set.name = name;
      if (b?.active !== undefined) set.active = b.active;
      if (b?.parentId !== undefined) set.parent_id = await this.parent(tx, ctx, before.categoryId, b.parentId, id);
      await named(tx.updateTable('cost_centres').set(set).where('id', '=', id).execute(), name ?? before.name);
      const after = await CENTRES(tx).where('id', '=', id).executeTakeFirstOrThrow();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'cost_centre', entityId: id, action: 'alter', before, after });
      return after;
    });
  }

  @Delete('cost-centres/:id') @Requires('masters.manage')
  deleteCentre(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    return withOrgTx(this.db, ctx.orgId, async (tx) => {
      const before = await CENTRES(tx).where('id', '=', id).where('company_id', '=', ctx.companyId!).forUpdate().executeTakeFirst();
      if (!before) throw notFound();
      const used = await tx.selectFrom('cost_allocations').select('id').where('centre_id', '=', id).limit(1).executeTakeFirst();
      const kids = await tx.selectFrom('cost_centres').select('id').where('parent_id', '=', id).limit(1).executeTakeFirst();
      if (used || kids) {
        throw new AppError('COST_CENTRE_IN_USE', used ? `${before.name} has entries. Make it inactive instead.` : `Move or delete the centres under ${before.name} first.`, 409);
      }
      await tx.deleteFrom('cost_centres').where('id', '=', id).execute();
      await recordEdit(tx, ctx, { companyId: ctx.companyId!, entity: 'cost_centre', entityId: id, action: 'delete', before });
      return { id };
    });
  }

  private async category(tx: Tx, ctx: RequestCtx, id: unknown) {
    const c = typeof id === 'string' && UUID.test(id)
      ? await CATS(tx).where('id', '=', id).where('company_id', '=', ctx.companyId!).executeTakeFirst() : undefined;
    if (!c) throw new AppError('COST_CATEGORY_NOT_FOUND', 'Choose a cost category.', 404, 'categoryId');
    return c.id;
  }

  /** A parent is a centre of the same category, and never the centre itself or one below it. */
  private async parent(tx: Tx, ctx: RequestCtx, categoryId: string, parentId: unknown, self: string | null) {
    if (parentId === undefined || parentId === null || parentId === '') return null;
    const p = typeof parentId === 'string' && UUID.test(parentId)
      ? await CENTRES(tx).where('id', '=', parentId).where('company_id', '=', ctx.companyId!).executeTakeFirst() : undefined;
    if (!p) throw new AppError('NOT_FOUND', 'Parent centre not found.', 404, 'parentId');
    if (p.categoryId !== categoryId) throw new AppError('PARENT_OTHER_CATEGORY', 'Choose a parent from the same cost category.', 400, 'parentId');
    for (let at: string | null = p.id; at; ) {
      if (at === self) throw new AppError('PARENT_LOOP', "A centre can't sit under itself or a centre below it.", 400, 'parentId');
      at = (await tx.selectFrom('cost_centres').select('parent_id').where('id', '=', at).executeTakeFirstOrThrow()).parent_id;
    }
    return p.id;
  }
}
